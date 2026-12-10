const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {BrowserWindow}=require('electron');
const {runBrowserOperation}=require('../browser-operation.cjs');

module.exports=async({host,tab,waitUntil,smokeHome})=>{
  const received=[],lateResponses=new Map();
  const server=http.createServer((req,res)=>{
    if(req.url==='/upload') {
      const chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>{received.push(Buffer.concat(chunks).toString());res.end('uploaded')});return;
    }
    if(req.url.startsWith('/download-late/')) {
      const pending={response:res,closed:false};lateResponses.set(req.url,pending);
      res.on('close',()=>{pending.closed=true;});return;
    }
    if(req.url.startsWith('/download')) {
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="report.txt"'});
      if(req.url==='/download-slow') {
        const timer=setInterval(()=>res.write('progress\n'),50);req.on('close',()=>clearInterval(timer));return;
      }
      if(req.url==='/download-fail') {res.write('partial');setTimeout(()=>res.destroy(),30);return;}
      res.end('download-payload');return;
    }
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><input id="single" type="file"><input id="multi" type="file" multiple hidden><div id="shadow"></div><button id="export">Export</button><div id="status"></div><script>document.querySelector("#shadow").attachShadow({mode:"open"}).innerHTML="<input id=shadow-file type=file>";document.querySelector("#export").onclick=()=>location.href="/download";window.changes=[];document.querySelector("#single").onchange=async e=>{changes.push(e.isTrusted);const data=new FormData();data.append("file",e.target.files[0]);await fetch("/upload",{method:"POST",body:data});document.querySelector("#status").textContent="uploaded"};</script>');
  });
  await new Promise(resolve=>server.listen(0,'0.0.0.0',resolve));
  const base=`http://127.0.0.1:${server.address().port}`, cross=base.replace('127.0.0.1','localhost');
  const request={sessionID:tab.sessionID,tabID:tab.tabID};
  const file=path.join(smokeHome,'upload-one.txt'), other=path.join(smokeHome,'upload-two.txt');
  fs.writeFileSync(file,'snapshot-one');fs.writeFileSync(other,'snapshot-two');
  const upload=(extra={})=>host.upload({...request,_fileAuthorized:true,selector:'#single',files:[file],...extra});
  const list=(extra={})=>host.download({...request,action:'list',...extra});
  let phase='uploads';
  try {
    await host.loadURL({...request,url:base});
    const contents=host.getSlot(request).webContents;
    await upload();
    await host.wait({...request,condition:'text',selector:'#status',text:'uploaded'});
    assert.ok(received[0].includes('snapshot-one'));
    assert.deepEqual(await contents.executeJavaScript('window.changes'),[true]);
    const observed=await host.observe(request);
    const multi=observed.elements.find(el=>el.selector==='#multi');
    assert.equal(multi.hidden,true);assert.equal(multi.multiple,true);
    assert.equal((await upload({selector:multi.ref,files:[file,other]})).result.files.length,2);
    assert.equal((await upload({selector:'#shadow-file'})).result.files[0].name,path.basename(file));
    await assert.rejects(upload({files:[file,other]}),/multiple/);
    await contents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<iframe id="frame" src="${cross}"></iframe>')`);
    await waitUntil(()=>contents.mainFrame.frames.some(frame=>frame.url.startsWith(cross) && !frame.detached));
    const frame=contents.mainFrame.frames.find(frame=>frame.url.startsWith(cross));
    assert.notEqual(frame.processId,contents.mainFrame.processId);
    await waitUntil(async()=>await frame.executeJavaScript('Boolean(document.querySelector("#single"))'));
    const frameID=(await host.observe(request)).frames.find(item=>item.url.startsWith(cross)).frameID;
    await upload({frameID});
    await host.wait({...request,frameID,condition:'text',selector:'#status',text:'uploaded'});
    assert.deepEqual(await frame.executeJavaScript('window.changes'),[true]);
    const abort=new AbortController();let release;
    host.inputQueue=new Promise(resolve=>{release=resolve});
    const cancelled=runBrowserOperation(abort.signal,()=>upload({selector:'#multi',files:[other]}));
    const rejected=assert.rejects(cancelled,{code:'browser_operation_cancelled'});
    abort.abort();release();await rejected;
    assert.equal(await contents.executeJavaScript('document.querySelector("#multi").files.length'),2);
    await contents.executeJavaScript(`document.body.insertAdjacentHTML('beforeend','<input id="removed" type="file">');window.removedChanges=0;document.querySelector('#removed').onchange=e=>{window.removedChanges++;e.target.remove()};void 0`);
    await assert.rejects(upload({selector:'#removed'}),{code:'browser_action_outcome_unknown'});
    assert.equal(await contents.executeJavaScript('window.removedChanges'),1,'an uncertain upload must not be replayed');
    console.log('file upload: native trusted change and server payload; hidden multiple, Shadow DOM, OOPIF and cancelled queued selection passed');

    for(let i=0;i<2;i++) {
      phase=`download ${i+1}: click`;
      const knownIDs=(await list()).downloads.map(item=>item.id);
      await host.click({...request,selector:'#export'});
      phase=`download ${i+1}: wait`;
      const result=await host.download({...request,action:'wait',knownIDs,timeoutMs:5000});
      const download=result.downloads[0];assert.equal(download.state,'completed');
      assert.equal(download.filename,i===0?'report.txt':'report (1).txt');
      assert.equal(path.basename(download.path),download.filename);
      assert.equal(fs.readFileSync(download.path,'utf8'),'download-payload');
    }
    const downloads=(await list()).downloads;
    assert.equal(downloads.length,2);
    assert.notEqual(downloads[0].path,downloads[1].path);
    assert.ok(downloads.every(item=>fs.readFileSync(item.path,'utf8')==='download-payload'));
    phase='late download ownership';
    const nativeDirectory=path.join(smokeHome,'native-downloads');
    fs.mkdirSync(nativeDirectory);
    contents.session.setDownloadPath(nativeDirectory);
    const lateWindow=new BrowserWindow({show:false,webPreferences:{session:contents.session,contextIsolation:true,nodeIntegration:false,sandbox:true}});
    let lateSlot;
    try {
      await lateWindow.loadURL(base);
      for(const ownership of ['unowned','disposed']) {
        if(ownership==='disposed') {
          host.bindPopupWindow(host.getSlot(request),lateWindow);
          lateSlot=host.downloads.slotForContents(lateWindow.webContents);
          assert.ok(lateSlot,'the delayed request starts with a real popup owner');
          await host.ensureDebugger(lateSlot);
        }
        const source=lateWindow.webContents,route=`/download-late/${ownership}`;
        const knownIDs=[...host.downloads.records.keys()];
        const savedFiles=fs.readdirSync(path.join(smokeHome,'downloads'),{recursive:true}).sort();
        let download;
        // Observe the real event after the production listener. Do not provide a
        // save path or cancel from the fixture: only BrowserDownloads may prevent it.
        const observed=(event,item,origin)=>{
          if(origin===source) download={prevented:event.defaultPrevented,item,url:item.getURL(),savePath:item.getSavePath()};
        };
        contents.session.on('will-download',observed);
        try {
          source.downloadURL(base+route);
          await waitUntil(()=>lateResponses.has(route));
          assert.equal(download,undefined,'the response remains pending before ownership changes');
          // Full closure can abort the request before will-download. Keep this
          // native window alive while invalidating its owner to cover late delivery.
          if(lateSlot) lateSlot.disposed=true;
          assert.equal(Boolean(host.downloads.slotForContents(source)),false);
          const pending=lateResponses.get(route);
          pending.response.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="late-${ownership}.txt"`});
          pending.response.write('late-download-payload');
          await waitUntil(()=>download);
          assert.equal(download.url,base+route);
          assert.equal(download.prevented,true,'orphaned native downloads must not enter the save dialog flow');
          assert.equal(download.savePath,'');
          await waitUntil(()=>pending.closed);
          await new Promise(resolve=>setImmediate(resolve));
          assert.throws(()=>download.item.getState(),/destroyed/i,'preventDefault must dispose the native DownloadItem');
          assert.deepEqual([...host.downloads.records.keys()],knownIDs);
          assert.deepEqual(fs.readdirSync(path.join(smokeHome,'downloads'),{recursive:true}).sort(),savedFiles);
          assert.deepEqual(fs.readdirSync(nativeDirectory),[]);
        } finally {contents.session.off('will-download',observed);}
      }
      console.log('late file download: native will-download cancelled for unowned and disposed sources; no save path, record or file retained');
    } finally {
      if(lateSlot) {lateSlot.disposed=false;host.destroySlot(lateSlot);}
      else if(!lateWindow.isDestroyed()) lateWindow.destroy();
    }
    const slow=async(target=request)=>{
      const slot=host.getSlot(target), known=new Set((await list()).downloads.map(item=>item.id));
      await slot.webContents.executeJavaScript(`location.href=${JSON.stringify(base+'/download-slow')};void 0`);
      let download;
      await waitUntil(async()=>{download=(await list()).downloads.find(item=>!known.has(item.id));return download && download.receivedBytes>0});
      return download;
    };
    phase='download progress and cancellation';
    const active=await slow();assert.equal(active.path,undefined);
    const activePath=host.downloads.records.get(active.id).path;
    assert.ok(activePath,'the active download has a private save path');
    await assert.rejects(host.download({sessionID:'foreign',action:'cancel',downloadID:active.id}),/not found/);
    const waitingAbort=new AbortController();
    const waiting=runBrowserOperation(waitingAbort.signal,()=>host.download({...request,action:'wait',downloadID:active.id}));
    const stopped=assert.rejects(waiting,{code:'browser_operation_cancelled'});waitingAbort.abort();await stopped;
    phase='download UI';
    await require('./browser-downloads-ui.cjs')({host,sessionID:tab.sessionID,activeID:active.id,completedID:downloads[0].id,waitUntil,smokeHome});
    phase='cancel and failed download';
    const cancelledDownload=await host.download({...request,action:'cancel',downloadID:active.id});
    assert.equal(cancelledDownload.downloads[0].state,'cancelled');
    await waitUntil(()=>host.downloads.records.get(active.id).item===null);
    assert.equal(fs.existsSync(activePath),false);
    assert.equal(fs.existsSync(activePath+'.crdownload'),false);
    const failedKnown=(await list()).downloads.map(item=>item.id);
    await contents.executeJavaScript(`location.href=${JSON.stringify(base+'/download-fail')};void 0`);
    const failure=await host.download({...request,action:'wait',knownIDs:failedKnown,timeoutMs:5000}).catch(async error=>{
      console.error('download failure diagnostics',JSON.stringify((await list()).downloads));throw error;
    });
    assert.equal(failure.downloads[0].state,'failed');assert.equal(failure.downloads[0].path,undefined);
    phase='popup upload and download';
    await contents.executeJavaScript(`window.open(${JSON.stringify(base)},'file-popup','width=400,height=300');void 0`,true);
    await waitUntil(()=>host.listWindows(host.getSlot(request)).length===1);
    const windowID=host.listWindows(host.getSlot(request))[0].windowID;
    const popup={...request,windowID};
    await waitUntil(()=>!host.getSlot(popup).webContents.isLoading());
    await upload({windowID});
    await host.wait({...popup,condition:'text',selector:'#status',text:'uploaded'});
    assert.deepEqual(await host.getSlot(popup).webContents.executeJavaScript('window.changes'),[true]);
    const popupDownload=await slow(popup);
    assert.equal(popupDownload.windowID,windowID);
    await host.closeTab(popup);
    await waitUntil(async()=>(await list()).downloads.find(item=>item.id===popupDownload.id).state==='cancelled');
    phase='tab close and download history';
    const closing=await slow();await host.closeTab(request);
    await waitUntil(async()=>(await list()).downloads.find(item=>item.id===closing.id).state==='cancelled');
    assert.equal((await list()).downloads.filter(item=>item.state==='completed').length,2);
    console.log('file download: real saved bytes, same-name isolation, progress, failure, explicit/wait cancellation, foreign-session denial, popup and tab-close cleanup passed');
    await waitUntil(()=>[...host.downloads.records.values()].every(item=>!item.item));
    const {BrowserDownloads}=require('../browser-files.cjs');
    const restored=new BrowserDownloads({slotForContents:()=>null,directory:()=>path.join(smokeHome,'downloads'),historyFile:path.join(smokeHome,'download-history.json')});
    try {
      const saved=restored.listForUI();
      assert.equal(saved.historyError,null);assert.equal(saved.downloads.length,(await list()).downloads.length);
      assert.equal(saved.downloads.filter(item=>item.fileStatus==='available').length,2);
      assert.ok(saved.downloads.some(item=>item.windowID===windowID && item.state==='cancelled'));
      const completed=saved.downloads.find(item=>item.state==='completed');
      fs.renameSync(completed.path,completed.path+'.moved');
      assert.equal(restored.listForUI().downloads.find(item=>item.id===completed.id).fileStatus,'missing');
      console.log('file download history: real completed/cancelled/failed records and popup ownership restored; moved files detected');
    } finally {restored.close();}
  } catch(error) {throw new Error(`browser files failed during ${phase}: ${error?.message || String(error)}`,{cause:error});}
  finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
};
