const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {readDownloadHistory,writeDownloadHistory,historyLimit}=require('./browser-download-history.cjs');
const {pageTargets} = require('./page-targets.cjs');
const {evaluateJSON} = require('./page-operations.cjs');
const {frameContext} = require('./browser-page-context.cjs');
const {checkCancellation, markInputDispatched, operationDelay} = require('./browser-operation.cjs');
const {browserContentsLifetime}=require('./browser-contents-lifetime.cjs');

// Observe contexts on the existing debugger connection; WebAuthn's iframe
// auto-attach owns session setup. Never create a second debugger connection.
class BrowserFileContexts {
  constructor(contents) {
    this.contexts = new Map();
    const debug = contents.debugger;
    const clearSession = id => { for (const [key, value] of this.contexts) if (value.sessionID === id) this.contexts.delete(key); };
    const message = (_event, method, params, sessionID = '') => {
      if (method === 'Runtime.executionContextCreated' && params.context.auxData?.isDefault) {
        this.contexts.set(`${sessionID}:${params.context.id}`, {sessionID, contextID:params.context.id, uniqueContextId:params.context.uniqueId});
      } else if (method === 'Runtime.executionContextDestroyed') this.contexts.delete(`${sessionID}:${params.executionContextId}`);
      else if (method === 'Runtime.executionContextsCleared') clearSession(sessionID);
      else if (method === 'Target.detachedFromTarget') clearSession(params.sessionId);
    };
    const detached = () => this.contexts.clear();
    const lifetime=browserContentsLifetime(contents);
    lifetime.on(debug,'message',message);lifetime.on(debug,'detach',detached);
    lifetime.add(detached);
  }
}

function uploadTargetScript(selector, token, count) {
  return `(() => {
    const page=(${pageTargets.toString()})();
    const el=page.resolve(${JSON.stringify(selector)});
    if (!el || !el.matches('input[type="file"]')) throw new Error('upload requires an observed file input');
    if (page.disabled(el)) throw new Error('upload input is disabled');
    if (el.webkitdirectory) throw new Error('directory upload is not supported');
    if (${count} > 1 && !el.multiple) throw new Error('upload input does not accept multiple files');
    const ref=page.ref(el);
    globalThis[Symbol.for('pudding.browser.upload')]= {token:${JSON.stringify(token)},el,ref};
    return JSON.stringify({ref});
  })()`;
}

async function uploadFiles(slot, input) {
  if (!input.selector || !Array.isArray(input.files) || !input.files.length || input.files.length > 10) throw new Error('invalid upload: selector and 1..10 files required');
  // Paths are private Core snapshots, never model-supplied bridge arguments.
  for (const file of input.files) {
    if (!path.isAbsolute(file) || !fs.statSync(file).isFile()) throw new Error('invalid upload file');
  }
  const page = await frameContext(slot, input.frameID);
  const token = crypto.randomUUID();
  await evaluateJSON(page, uploadTargetScript(input.selector, token, input.files.length));
  let remote, dispatched=false;
  try {
    for (const context of slot.fileContexts.contexts.values()) {
      checkCancellation();
      const evaluated = await slot.sendCDP('Runtime.evaluate', {
        expression:`globalThis[Symbol.for('pudding.browser.upload')]?.token===${JSON.stringify(token)} ? globalThis[Symbol.for('pudding.browser.upload')].el : null`,
        ...(context.uniqueContextId ? {uniqueContextId:context.uniqueContextId} : {contextId:context.contextID}),
      }, {sessionID:context.sessionID});
      if (evaluated.result?.subtype === 'node') {remote={...context,objectId:evaluated.result.objectId};break;}
    }
    if (!remote) throw new Error('upload target document changed; observe again');
    // Validate the original node immediately before dispatch, including a
    // renderer swap, disabled/multiple changes and replacement of its ref.
    const expression=`(() => {
      const saved=globalThis[Symbol.for('pudding.browser.upload')];
      const page=(${pageTargets.toString()})();
      if (saved?.token!==${JSON.stringify(token)} || page.resolve(saved.ref)!==saved.el || page.disabled(saved.el) || !saved.el.matches('input[type="file"]') || saved.el.webkitdirectory || (${input.files.length}>1 && !saved.el.multiple)) throw new Error('upload target changed; observe again');
      return JSON.stringify({ok:true});
    })()`;
    await evaluateJSON(page, expression);
    await slot.sendCDP('DOM.setFileInputFiles', {objectId:remote.objectId, files:input.files}, {sessionID:remote.sessionID, onDispatch:()=>{markInputDispatched();dispatched=true;}});
    const result = await evaluateJSON(page, `(() => {
      const saved=globalThis[Symbol.for('pudding.browser.upload')];
      const page=(${pageTargets.toString()})();
      if (saved?.token!==${JSON.stringify(token)} || page.resolve(saved.ref)!==saved.el) throw new Error('upload outcome unknown: target changed after file selection');
      return JSON.stringify({files:Array.from(saved.el.files,file=>({name:file.name,size:file.size,type:file.type}))});
    })()`);
    const expected=input.files.map(file=>({name:path.basename(file),size:fs.statSync(file).size}));
    if (result.files.length!==expected.length || result.files.some((file,i)=>file.name!==expected[i].name || file.size!==expected[i].size)) throw new Error('upload selection did not retain the requested files; observe before retrying');
    return {...result,delivered:true,effect:'unverified'};
  } catch (error) {
    if (dispatched) throw Object.assign(new Error('upload outcome unknown after file selection; observe before retrying: '+error.message),{code:'browser_action_outcome_unknown'});
    throw error;
  } finally {
    // A document teardown already releases its remote objects. Cleanup must
    // not replace the original action error or dispatch further page input.
    if (remote) slot.webContents.debugger.sendCommand('Runtime.releaseObject',{objectId:remote.objectId},remote.sessionID || undefined).catch(()=>{});
  }
}

class BrowserDownloads {
  constructor({slotForContents, directory, historyFile, changed=()=>{}, reveal}) {
    this.slotForContents=slotForContents;
    this.directory=directory || (()=>path.join(require('electron').app.getPath('downloads'),'Pudding'));
    this.sessions=new Map(); this.records=new Map();
    this.sources=new WeakSet();
    this.historyFile=historyFile;this.onChanged=changed;this.revealFile=reveal;
    this.historyError=null;this.dirty=false;this.historyReadable=true;this.timer=null;this.pendingSessions=new Set();this.closed=false;
    if(historyFile) this.restoreHistory();
  }
  restoreHistory() {
    try {
      for(const record of readDownloadHistory(this.historyFile)) {
        if(this.records.has(record.id)) continue;
        this.records.set(record.id,record);
        if(record.state==='progressing') {
          record.state='failed';record.error='download interrupted when the application stopped';record.errorCode='interrupted_on_restart';record.finishedAt=new Date().toISOString();
        }
        if(record.state!=='completed' && (record.directory || record.path)) this.removeRecoveredPartial(record);
      }
      this.historyReadable=true;this.historyError=null;this.trimHistory();this.dirty=true;this.flush();
    } catch(error) {this.historyReadable=false;this.historyError={operation:'read',message:error.message};}
  }

  bind(contents) {
    if(this.sources.has(contents)) return;
    this.sources.add(contents);
    const session=contents.session;
    if (session && !this.sessions.has(session)) {
      const listener=(event,item,source)=>this.started(event,item,source);
      session.on('will-download',listener); this.sessions.set(session,listener);
    }
    const cancelSource=()=>{
      for (const record of this.records.values()) if (record.contents===contents && record.state==='progressing') this.cancel(record);
    };
    const lifetime=browserContentsLifetime(contents);
    lifetime.add(cancelSource);
    lifetime.on(contents,'render-process-gone',cancelSource);
  }
  started(event,item,contents) {
    const slot=contents && this.slotForContents(contents);
    if (!slot || slot.disposed) {
      event.preventDefault();
      return;
    }
    const id=crypto.randomUUID();
    const candidate=path.basename(item.getFilename().replace(/\\/g,'/')).replace(/[\x00-\x1f<>:"|?*]/g,'_');
    const filename=!candidate || candidate==='.' || candidate==='..' ? 'download' : candidate;
    const record={id,sessionID:slot.sessionID,tabID:slot.tabID,windowID:slot.windowID || '',url:item.getURL(),filename,state:'progressing',receivedBytes:0,totalBytes:item.getTotalBytes(),item,contents,sourceTitle:slot.title || '',startedAt:new Date().toISOString()};
    this.records.set(id,record);
    try {
      const root=this.directory();
      fs.mkdirSync(root,{recursive:true});
      const realRoot=fs.realpathSync(root);
      const uniqueFilename=this.allocateFilename(realRoot,filename);
      record.filename=uniqueFilename;
      record.path=path.join(realRoot,uniqueFilename);
      item.setSavePath(record.path);
    } catch (error) {
      record.state='failed';record.error=error.message;record.errorCode='save_failed';
      record.finishedAt=new Date().toISOString();
      event.preventDefault();this.removePartial(record);
      record.item=null;record.contents=null;this.changed(record,true);return;
    }
    const updated=(_event,state)=>{
      if (record.state!=='progressing') return;
      record.receivedBytes=item.getReceivedBytes();record.totalBytes=item.getTotalBytes();
      record.interrupted=state==='interrupted';
      if (record.interrupted) {
        // Resume/retry is not automatic: an interrupted item can otherwise
        // remain paused indefinitely without ever emitting done.
        record.state='failed';record.error='download interrupted';record.errorCode='interrupted';
        // Cancel after Chromium finishes notifying download observers; a
        // synchronous cancel re-enters its observer list from updated.
        setImmediate(()=>{if (record.item===item) item.cancel();});
      }
      this.changed(record);
    };
    item.on('updated',updated);
    item.once('done',(_event,state)=>{
      item.off('updated',updated);
      record.receivedBytes=item.getReceivedBytes();record.totalBytes=item.getTotalBytes();
      record.state=record.state==='failed' ? 'failed' : state==='completed' ? 'completed' : state==='cancelled' ? 'cancelled' : 'failed';
      record.finishedAt=new Date().toISOString();
      if (state!=='completed') {record.error=state==='interrupted' ? 'download interrupted' : record.error;this.removePartial(record);}
      record.item=null;record.contents=null;this.changed(record,true);
    });
    this.changed(record,true);
  }
  allocateFilename(root, filename) {
    const activePaths=new Set([...this.records.values()].map(item=>item.path).filter(Boolean));
    const ext=path.extname(filename);
    const stem=ext ? filename.slice(0,-ext.length) : filename;
    for(let index=0;index<10000;index++) {
      const candidate=index===0 ? filename : `${stem} (${index})${ext}`;
      const fullPath=path.join(root,candidate);
      if(!activePaths.has(fullPath) && !fs.existsSync(fullPath) && !fs.existsSync(fullPath+'.crdownload')) {
        return candidate;
      }
    }
    return `${stem}-${crypto.randomUUID().slice(0,8)}${ext}`;
  }
  removePartial(record) {
    try {
      if (record.directory) {
        fs.rmSync(record.directory,{recursive:true,force:true});
      } else if (record.path) {
        fs.rmSync(record.path,{force:true});
        fs.rmSync(record.path+'.crdownload',{force:true});
      }
    } catch (error) {
      record.error=[record.error,`partial download cleanup failed: ${error.message}`].filter(Boolean).join('; ');
      return;
    }
    record.path=undefined;
  }
  cancel(record) {
    if (record.state!=='progressing') return;
    // Electron emits done asynchronously. Expose cancellation immediately;
    // partial-file deletion waits for done, after Chromium closes its handle.
    record.state='cancelled';
    record.item.cancel();this.changed(record,true);
  }
  trimHistory() {
    const ended=[...this.records.values()].filter(record=>record.state!=='progressing' && !record.item)
      .sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt));
    for(const record of ended.slice(historyLimit)) this.records.delete(record.id);
  }
  flush() {
    if(!this.historyFile || !this.dirty || !this.historyReadable) return;
    try {writeDownloadHistory(this.historyFile,[...this.records.values()]);this.dirty=false;this.historyError=null;}
    catch(error) {this.historyError={operation:'write',message:error.message};}
  }
  changed(record, immediate=false) {
    this.dirty=true;this.trimHistory();this.pendingSessions.add(record.sessionID);
    const publish=()=>{
      clearTimeout(this.timer);this.timer=null;this.flush();
      for(const sessionID of this.pendingSessions) this.onChanged({sessionID});
      this.pendingSessions.clear();
    };
    if(immediate || this.closed) publish();
    else if(!this.timer) {this.timer=setTimeout(publish,500);this.timer.unref?.();}
  }
  removeRecoveredPartial(record) {
    // Recovery never recursively deletes a path taken from history. Only the
    // two known file names inside the managed downloads root may be removed.
    try {
      const root=fs.realpathSync(this.directory());
      if(record.directory) {
        if(path.dirname(record.directory)!==root || !fs.lstatSync(record.directory).isDirectory()) throw new Error('partial download directory is outside the managed location');
        fs.rmSync(record.path,{force:true});fs.rmSync(record.path+'.crdownload',{force:true});
        fs.rmdirSync(record.directory);record.path=undefined;
      } else if(record.path) {
        if(path.dirname(record.path)!==root) throw new Error('partial download directory is outside the managed location');
        fs.rmSync(record.path,{force:true});fs.rmSync(record.path+'.crdownload',{force:true});
        record.path=undefined;
      }
    } catch(error) {
      if(error.code==='ENOENT') {record.path=undefined;return;}
      record.error=[record.error,`partial download cleanup failed: ${error.message}`].filter(Boolean).join('; ');
    }
  }
  fileStatus(record) {
    if(record.state!=='completed') return undefined;
    try {return fs.statSync(record.path).isFile() ? 'available' : 'unavailable';}
    catch(error) {return ['ENOENT','ENOTDIR'].includes(error.code)?'missing':'unavailable';}
  }
  listForUI() {
    if(!this.historyReadable) this.restoreHistory();
    this.flush();
    const downloads=[...this.records.values()]
      .sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt))
      .map(record=>({...this.snapshot(record),fileStatus:this.fileStatus(record)}));
    return {downloads,historyError:this.historyError,historyLimit};
  }
  cancelForUI(downloadID) {
    const record=this.records.get(downloadID);
    if(!record) throw new Error('browser download not found');
    this.cancel(record);
    return {download:this.snapshot(record)};
  }
  reveal(downloadID) {
    const record=this.records.get(downloadID);
    if(!record) throw new Error('browser download not found');
    const status=this.fileStatus(record);
    if(status!=='available') throw new Error(status==='missing'?'download file was moved or deleted':'download file is unavailable');
    this.revealFile(record.path);
  }
  remove(downloadID) {
    const record=this.records.get(downloadID);
    if(!record) throw new Error('browser download not found');
    if(record.state==='progressing' || record.item) throw new Error('cannot remove active download');
    this.records.delete(downloadID);
    this.dirty=true;this.flush();this.onChanged({sessionID:record.sessionID});
    return {removed:1};
  }
  clear() {
    let removed=0;
    for(const [id,record] of [...this.records.entries()]) {
      if(record.state!=='progressing' && !record.item) {
        this.records.delete(id);
        removed++;
      }
    }
    if(removed>0) {this.dirty=true;this.flush();this.onChanged({});}
    return {removed};
  }
  snapshot(record) {
    const {item,contents,directory,path:savePath,...publicRecord}=record;
    return {...publicRecord,...(record.state==='completed'?{path:savePath}:{})};
  }
  async operate(input) {
    checkCancellation();
    if (!['list','wait','cancel'].includes(input.action)) throw new Error('invalid download action');
    const matches=record=>record.sessionID===input.sessionID && (!input.tabID || record.tabID===input.tabID) && (input.windowID===undefined || record.windowID===input.windowID);
    const selected=()=>{
      if (input.downloadID) {
        const record=this.records.get(input.downloadID);
        if (!record || !matches(record)) throw new Error('browser download not found');
        return [record];
      }
      return [...this.records.values()].filter(matches).filter(record=>!input.knownIDs?.includes(record.id));
    };
    if (input.action==='cancel') {
      if (!input.downloadID) throw new Error('downloadID required to cancel');
      this.cancel(selected()[0]);
    }
    if (input.action==='wait') {
      if (!input.downloadID && (!Array.isArray(input.knownIDs) || input.knownIDs.some(id=>typeof id!=='string'))) throw new Error('downloadID or knownIDs baseline required to wait');
      const timeout=input.timeoutMs ?? 15000;
      if (!Number.isInteger(timeout) || timeout<1 || timeout>15000) throw new Error('invalid download timeoutMs');
      const deadline=Date.now()+timeout;
      while (!selected().some(record=>record.state!=='progressing')) {
        if (Date.now()>=deadline) throw Object.assign(new Error('browser download wait timed out; inspect downloads before retrying'),{code:'browser_wait_timeout'});
        await operationDelay(Math.min(100,deadline-Date.now()));
      }
    }
    return {downloads:selected().map(record=>this.snapshot(record))};
  }
  close() {
    this.closed=true;clearTimeout(this.timer);this.timer=null;
    for (const record of this.records.values()) this.cancel(record);
    for (const [session,listener] of this.sessions) session.off('will-download',listener);
    this.sessions.clear();this.flush();
  }
}
module.exports={BrowserFileContexts,BrowserDownloads,uploadFiles};
