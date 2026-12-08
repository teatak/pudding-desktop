const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {BrowserDownloads,BrowserFileContexts}=require('../browser-files.cjs');
const {runBrowserOperation}=require('../browser-operation.cjs');

class Item extends EventEmitter {
  constructor(name='same.txt'){super();this.name=name;this.bytes=0;this.cancelCalls=0;}
  getFilename(){return this.name;}
  getURL(){return 'https://fixture/export';}
  getTotalBytes(){return 12;}
  getReceivedBytes(){return this.bytes;}
  setSavePath(file){this.file=file;fs.writeFileSync(file,'partial');}
  cancel(){this.cancelCalls++;queueMicrotask(()=>this.emit('done',{},'cancelled'));}
}
function fixture(t,options={}) {
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-download-unit-'));
 const session=new EventEmitter(),contents=Object.assign(new EventEmitter(),{session});
 const slot={sessionID:'s',tabID:'tab',windowID:'popup',title:'Export source'};
 const historyFile=options.persistent?path.join(directory,'history.json'):undefined;
 const trackers=[];
 const restore=()=>{const tracker=new BrowserDownloads({directory:()=>directory,slotForContents:source=>source===contents?slot:null,historyFile,changed:options.changed,reveal:options.reveal});trackers.push(tracker);return tracker;};
 const tracker=restore();tracker.bind(contents);
 t.after(async()=>{for(const item of trackers) item.close();await new Promise(resolve=>setImmediate(resolve));fs.rmSync(directory,{recursive:true,force:true})});
 const start=(item=new Item())=>{session.emit('will-download',{preventDefault:()=>{}},item,contents);return item;};
 return {tracker,start,contents,session,slot,directory,historyFile,restore};
}
test('downloads preserve owners, unique filenames, progress, completed paths and post-close history',async t=>{
 const {tracker,start,contents}=fixture(t);const a=start(),b=start(new Item('../same.txt'));
 assert.notEqual(a.file,b.file);assert.equal(path.dirname(a.file),path.dirname(b.file));assert.equal(path.basename(a.file),'same.txt');assert.equal(path.basename(b.file),'same (1).txt');
 let listed=await tracker.operate({sessionID:'s',action:'list'});
 assert.equal(listed.downloads.length,2);assert.ok(listed.downloads.every(row=>row.path===undefined && row.windowID==='popup'));
 a.bytes=12;a.emit('updated',{},'progressing');a.emit('done',{},'completed');
 const completed=(await tracker.operate({sessionID:'s',action:'wait',downloadID:listed.downloads[0].id})).downloads[0];
 assert.equal(a.listenerCount('updated'),0);assert.equal(a.listenerCount('done'),0);
 assert.equal(completed.path,a.file);assert.equal(completed.receivedBytes,12);
 assert.deepEqual((await tracker.operate({sessionID:'other',action:'list'})).downloads,[]);
 await assert.rejects(tracker.operate({sessionID:'other',action:'cancel',downloadID:completed.id}),/not found/);
 contents.emit('destroyed');await new Promise(resolve=>setImmediate(resolve));
 assert.equal(contents.listenerCount('render-process-gone'),0);
 assert.equal(b.cancelCalls,1);assert.equal(fs.existsSync(b.file),false);assert.equal(fs.existsSync(a.file),true);
 assert.equal((await tracker.operate({sessionID:'s',action:'list'})).downloads[1].state,'cancelled');
});
test('orphaned downloads are prevented before saving or accessing a cancelled item',t=>{
 const {tracker,contents,session,slot,directory}=fixture(t);
 for(const source of [undefined,{},contents]) {
   if(source===contents) {slot.disposed=true;contents.emit('destroyed');}
   const item=new Item();let prevented=0;
   session.emit('will-download',{preventDefault:()=>{prevented++;}},item,source);
   assert.equal(prevented,1,'an unowned download must not enter the native save flow');
   assert.equal(item.cancelCalls,0,'preventDefault already cancels the item');
   assert.equal(item.file,undefined);
   assert.equal(item.listenerCount('updated'),0);
   assert.equal(item.listenerCount('done'),0);
   assert.equal(tracker.records.size,0);
   assert.deepEqual(fs.readdirSync(directory),[]);
 }
});

test('download waits exclude old IDs, distinguish failures and abort without reissuing input',async t=>{
 const {tracker,start}=fixture(t);const old=start();old.emit('done',{},'completed');
 const knownIDs=(await tracker.operate({sessionID:'s',action:'list'})).downloads.map(row=>row.id);
 await assert.rejects(tracker.operate({sessionID:'s',action:'wait',knownIDs,timeoutMs:20}),{code:'browser_wait_timeout'});
 const wait=tracker.operate({sessionID:'s',action:'wait',knownIDs,timeoutMs:500});
 const item=start();item.emit('updated',{},'interrupted');
 assert.equal(item.cancelCalls,0,'do not re-enter Chromium download observers while handling updated');
 const failed=(await wait).downloads[0];assert.equal(failed.state,'failed');assert.equal(failed.path,undefined);assert.equal(fs.existsSync(item.file),false);assert.equal(item.cancelCalls,1);
 const active=start();const id=[...tracker.records.keys()].at(-1);
 const abort=new AbortController();const pending=runBrowserOperation(abort.signal,()=>tracker.operate({sessionID:'s',action:'wait',downloadID:id}));
 const rejected=assert.rejects(pending,{code:'browser_operation_cancelled'});abort.abort();await rejected;
 assert.equal(active.cancelCalls,0,'stopping a read-only wait must not cancel an independent download');
 await tracker.operate({sessionID:'s',action:'cancel',downloadID:id});await new Promise(resolve=>setImmediate(resolve));
 assert.equal(active.cancelCalls,1);
 await tracker.operate({sessionID:'s',action:'cancel',downloadID:id});assert.equal(active.cancelCalls,1);
});
test('CDP upload contexts discard navigated and detached frame identities',()=>{
 const contents=new EventEmitter();contents.debugger=new EventEmitter();
 const contexts=new BrowserFileContexts(contents),debug=contents.debugger;
 debug.emit('message',{},'Runtime.executionContextCreated',{context:{id:1,uniqueId:'a',auxData:{isDefault:true}}});
 debug.emit('message',{},'Runtime.executionContextCreated',{context:{id:2,uniqueId:'b',auxData:{isDefault:true}}},'child');
 assert.equal(contexts.contexts.size,2);
 debug.emit('message',{},'Target.detachedFromTarget',{sessionId:'child'});assert.equal(contexts.contexts.size,1);
 debug.emit('message',{},'Runtime.executionContextsCleared',{});assert.equal(contexts.contexts.size,0);
 contents.emit('destroyed');assert.equal(debug.listenerCount('message'),0);
});

test('download filesystem failures remain visible without escaping event handlers',async t=>{
 const {tracker,start,contents,directory}=fixture(t);
 const item=start(),record=[...tracker.records.values()][0];
 const targetPath=record.path;
 const remove=fs.rmSync;
 const mocked=t.mock.method(fs,'rmSync',(target,options)=>{
   if(target===targetPath) throw Object.assign(new Error('permission denied'),{code:'EACCES'});
   return remove(target,options);
 });
 item.emit('done',{},'cancelled');
 const result=(await tracker.operate({sessionID:'s',action:'list'})).downloads[0];
 assert.equal(result.state,'cancelled');assert.equal(result.path,undefined);
 assert.match(result.error,/cleanup failed/);assert.equal(record.item,null);
 mocked.mock.restore();
 const blocked=path.join(directory,'not-a-directory');fs.writeFileSync(blocked,'file');
 tracker.directory=()=>blocked;let prevented=false;
 tracker.started({preventDefault:()=>{prevented=true}},new Item(),contents);
 const failed=[...tracker.records.values()].at(-1);
 assert.equal(prevented,true);assert.equal(failed.state,'failed');assert.equal(failed.item,null);
 assert.ok(failed.finishedAt);assert.ok(failed.error);
});

test('download history restores ownership and completed files, interrupts unfinished transfers and checks moved files',async t=>{
 const revealed=[],events=[];
 const write=t.mock.method(fs,'writeFileSync');
 const {tracker,start,contents,restore,historyFile}=fixture(t,{persistent:true,reveal:file=>revealed.push(file),changed:change=>events.push(change)});
 const finished=start();finished.bytes=12;finished.emit('done',{},'completed');
 const partial=start();fs.writeFileSync(partial.file+'.crdownload','partial');
 const completed=tracker.listForUI('s').downloads.find(row=>row.state==='completed');
 const pending=tracker.listForUI('s').downloads.find(row=>row.state==='progressing');
 const historyWrites=write.mock.calls.filter(call=>String(call.arguments[0]).startsWith(`${historyFile}.`));
 assert.ok(historyWrites.length>0);
 for(const call of historyWrites) assert.equal(call.arguments[2].mode,0o600);
 write.mock.restore();
 // Windows exposes read/write flags, not POSIX owner/group/other permissions or ACLs.
 assert.equal(fs.statSync(historyFile).mode & (process.platform==='win32'?0o600:0o777),0o600);
 assert.deepEqual(events.at(-1),{sessionID:'s'});
 // Model abrupt process loss: no done/destroyed callbacks or orderly cancellation.
 tracker.records.clear();tracker.close();
 const restarted=restore();
 const rows=restarted.listForUI('s').downloads;
 const restored=rows.find(row=>row.id===completed.id),interrupted=rows.find(row=>row.id===pending.id);
 assert.equal(restored.fileStatus,'available');assert.equal(restored.sourceTitle,'Export source');
 assert.equal(restored.tabID,'tab');assert.equal(restored.windowID,'popup');
 assert.equal(interrupted.state,'failed');assert.equal(interrupted.errorCode,'interrupted_on_restart');
 assert.ok(interrupted.finishedAt);assert.equal(interrupted.path,undefined);
 assert.equal(fs.existsSync(partial.file),false);
 assert.equal(fs.existsSync(partial.file+'.crdownload'),false);
 assert.equal(fs.existsSync(finished.file),true);
 contents.emit('destroyed');
 restarted.reveal(completed.id);assert.deepEqual(revealed,[finished.file]);
 fs.renameSync(finished.file,finished.file+'.moved');
 assert.throws(()=>restarted.reveal(completed.id),/moved or deleted/);
 assert.equal(restarted.listForUI().downloads.find(row=>row.id===completed.id).fileStatus,'missing');
 assert.equal(revealed.length,1,'reveal rechecks the actual file, not a stale UI status');
});

test('nonempty interrupted-download directories preserve unrelated files and do not stop history restoration',t=>{
 const {tracker,start,restore}=fixture(t,{persistent:true});
 const partial=start(),sentinel=path.join(path.dirname(partial.file),'keep.txt');
 fs.writeFileSync(sentinel,'unrelated');
 const finished=start();finished.bytes=12;finished.emit('done',{},'completed');
 tracker.records.clear();tracker.close();
 const restarted=restore(), rows=restarted.listForUI('s').downloads;
 assert.equal(rows.length,2);
 assert.equal(rows.filter(row=>row.state==='completed').length,1);
 assert.equal(rows.filter(row=>row.state==='failed').length,1);
 assert.equal(fs.readFileSync(sentinel,'utf8'),'unrelated');
 assert.equal(fs.existsSync(partial.file),false);
});

test('unreadable history is preserved, new downloads still work and repaired history can be merged',async t=>{
 const {tracker,contents,restore,historyFile}=fixture(t,{persistent:true});
 tracker.close();const corrupt='{not-json';fs.writeFileSync(historyFile,corrupt);
 const restarted=restore();
 assert.equal(restarted.listForUI('s').historyError.operation,'read');
 // Runtime records must not be lost while storage is unavailable.
 const item=new Item();restarted.started({preventDefault(){}},item,contents);item.emit('done',{},'completed');
 assert.equal(restarted.listForUI('s').downloads[0].state,'completed');
 assert.equal(fs.readFileSync(historyFile,'utf8'),corrupt);
 fs.writeFileSync(historyFile,JSON.stringify({version:1,downloads:[]}));
 assert.equal(restarted.listForUI('s').historyError,null);
 assert.equal(JSON.parse(fs.readFileSync(historyFile,'utf8')).downloads.length,1);
 assert.equal(fs.existsSync(item.file),true);
});

test('atomic history write failure is visible and retry preserves downloaded files',async t=>{
 const {tracker,start,historyFile}=fixture(t,{persistent:true});
 const original=fs.readFileSync(historyFile,'utf8'),rename=fs.renameSync;
 const mocked=t.mock.method(fs,'renameSync',(from,to)=>{
   if(to===historyFile) throw Object.assign(new Error('read-only storage'),{code:'EACCES'});
   return rename(from,to);
 });
 const item=start();item.emit('done',{},'completed');
 assert.equal(tracker.listForUI('s').historyError.operation,'write');
 assert.equal(tracker.listForUI('s').downloads[0].fileStatus,'available');
 assert.equal(fs.readFileSync(historyFile,'utf8'),original);
 assert.equal(fs.readdirSync(path.dirname(historyFile)).some(name=>name.endsWith('.tmp')),false);
 mocked.mock.restore();
 assert.equal(tracker.listForUI('s').historyError,null);
 assert.equal(JSON.parse(fs.readFileSync(historyFile,'utf8')).downloads[0].state,'completed');
});

test('history retention removes only old ended records, never saved files or active transfers',async t=>{
 const {tracker,start,historyFile}=fixture(t,{persistent:true});
 const item=start();item.emit('done',{},'completed');
 const template=tracker.listForUI('s').downloads[0],oldID=template.id;
 tracker.records.get(oldID).startedAt=new Date(0).toISOString();
 for(let i=1;i<=500;i++) {
   const id=require('node:crypto').randomUUID();
   tracker.records.set(id,{...template,id,state:'failed',path:undefined,startedAt:new Date(i).toISOString(),item:null,contents:null});
 }
 const active=start();
 assert.equal(tracker.records.size,501);
 assert.equal(tracker.records.has(oldID),false);
 assert.equal(fs.existsSync(item.file),true);
 assert.equal([...tracker.records.values()].find(row=>row.path===active.file).state,'progressing');
 assert.equal(JSON.parse(fs.readFileSync(historyFile,'utf8')).downloads.length,501);
});

test('restart cleanup rejects paths outside managed downloads and does not remove unrelated files',async t=>{
 const {tracker,start,restore,historyFile,directory}=fixture(t,{persistent:true});
 const item=start();const record=[...tracker.records.values()][0];
 const unknown=path.join(path.dirname(item.file),'keep.txt');fs.writeFileSync(unknown,'unrelated');
 tracker.records.clear();tracker.close();
 const restarted=restore();
 assert.equal(fs.existsSync(item.file),false);assert.equal(fs.readFileSync(unknown,'utf8'),'unrelated');
 restarted.records.clear();restarted.close();
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-download-outside-'));
 t.after(()=>fs.rmSync(outside,{recursive:true,force:true}));
 const protectedFile=path.join(outside,record.filename);fs.writeFileSync(protectedFile,'keep');
 const json=JSON.parse(fs.readFileSync(historyFile,'utf8'));json.downloads[0].savePath=protectedFile;
 fs.writeFileSync(historyFile,JSON.stringify(json));
 const rejected=restore().listForUI().downloads[0];
 assert.match(rejected.error,/outside the managed location/);
 assert.equal(fs.readFileSync(protectedFile,'utf8'),'keep');
 assert.ok(fs.existsSync(directory));
});

test('download IPC authorizes the sender and routes only IDs from the request',async()=>{
 const handlers=new Map(),calls=[];
 const {registerBrowserDownloadIPC}=require('../browser-download-ipc.cjs');
 registerBrowserDownloadIPC({handle:(name,fn)=>handlers.set(name,fn)},{
   authorize:event=>{if(!event.trusted) throw new Error('untrusted sender');},
   downloads:{
     listForUI:()=>calls.push(['list']),
     cancelForUI:id=>calls.push(['cancel',id]),
     reveal:id=>calls.push(['reveal',id]),
     remove:id=>calls.push(['remove',id]),
     clear:()=>calls.push(['clear']),
   },
 });
 for(const fn of handlers.values()) assert.throws(()=>fn({}, {downloadID:'d'}),/untrusted/);
 for(const name of ['pudding:browser:downloads:cancel','pudding:browser:downloads:reveal','pudding:browser:downloads:remove']) {
   assert.throws(()=>handlers.get(name)({trusted:true},{downloadID:''}),/invalid/);
 }
 handlers.get('pudding:browser:downloads:list')({trusted:true});
 handlers.get('pudding:browser:downloads:cancel')({trusted:true},{downloadID:'d',action:'list'});
 handlers.get('pudding:browser:downloads:reveal')({trusted:true},{downloadID:'d',path:'/arbitrary'});
 handlers.get('pudding:browser:downloads:remove')({trusted:true},{downloadID:'d'});
 handlers.get('pudding:browser:downloads:clear')({trusted:true});
 assert.deepEqual(calls,[['list'],['cancel','d'],['reveal','d'],['remove','d'],['clear']]);
});

test('download remove and clear drop finished records while keeping active downloads and files intact',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'pudding-dl-clear-'));
 const historyFile=path.join(root,'history.json');
 const dir=path.join(root,'downloads');
 const changes=[];
 const downloads=new BrowserDownloads({slotForContents:()=>({sessionID:'s',tabID:'t'}),directory:()=>dir,historyFile,changed:c=>changes.push(c)});
 const session=new EventEmitter();
 const contents=Object.assign(new EventEmitter(),{session});
 downloads.bind(contents);
 const start=(name)=>{
   const item=Object.assign(new EventEmitter(),{
     savePath:'',
     getFilename:()=>name,
     getURL:()=>`https://example.test/${name}`,
     getTotalBytes:()=>4,
     getReceivedBytes:()=>4,
     setSavePath(p){this.savePath=p;},
     cancel(){},
   });
   session.emit('will-download',{preventDefault(){}},item,contents);
   return item;
 };
 const activeItem=start('active.txt');
 const doneItem=start('done.txt');
 fs.writeFileSync(doneItem.savePath,'data');
 doneItem.emit('done',{},'completed');
 const doneItem2=start('done2.txt');
 fs.writeFileSync(doneItem2.savePath,'data');
 doneItem2.emit('done',{},'completed');

 const activeID=downloads.listForUI().downloads.find(d=>d.filename==='active.txt').id;
 const doneID=downloads.listForUI().downloads.find(d=>d.filename==='done.txt').id;
 assert.throws(()=>downloads.remove(activeID),/cannot remove active download/);
 assert.deepEqual(downloads.remove(doneID),{removed:1});
 assert.ok(fs.existsSync(doneItem.savePath));
 assert.deepEqual(downloads.clear(),{removed:1});
 assert.ok(fs.existsSync(doneItem2.savePath));
 assert.deepEqual(downloads.listForUI().downloads.map(d=>d.filename),['active.txt']);
 assert.ok(activeItem);
 fs.rmSync(root,{recursive:true,force:true});
});
