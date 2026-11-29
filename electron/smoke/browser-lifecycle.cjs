const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {app,BrowserWindow,webContents}=require('electron');

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const mib=bytes=>Math.round(bytes/1024/1024*10)/10;

module.exports=async({host,window,waitUntil,smokeHome})=>{
  const cycles=Number(process.env.PUDDING_BROWSER_SOAK_CYCLES || 20);
  const durationMS=Number(process.env.PUDDING_BROWSER_SOAK_DURATION_MS || 0);
  const reportPath=process.env.PUDDING_BROWSER_SOAK_REPORT || path.join(smokeHome,'lifecycle.json');
  assert.ok(Number.isInteger(cycles) && cycles>=20 && cycles<=1000);
  assert.ok(Number.isInteger(durationMS) && durationMS>=0 && durationMS<=3600000);
  // GC is enabled only in this disposable test process, for post-cleanup heap
  // samples. RSS also records Chromium/renderer memory that JS GC cannot free.
  require('node:v8').setFlagsFromString('--expose_gc');
  const gc=require('node:vm').runInNewContext('gc');
  const report={status:'running',requestedCycles:cycles,minimumDurationMS:durationMS,cycles:0,samples:[],
    bounds:{heapGrowthMiB:32,totalWorkingSetGrowthMiB:128,extraProcesses:2},
    scope:'local fixtures, repeated navigation/popup/frame/download/auth/crash cleanup; not a multi-day or real-site benchmark'};
  const save=()=>fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
  const activePrompts=new Set(),oldPrompt=host.networkAuth.prompt;
  const ownedListeners=new WeakMap(),bindSlot=host.bindSlotEvents,bindPopup=host.bindPopupWindow;
  const capture=(contents,bind)=>{
    const before=new Set(contents.eventNames().flatMap(event=>contents.listeners(event)));
    const result=bind();
    ownedListeners.set(contents,new Map(contents.eventNames().map(event=>[event,contents.listeners(event).filter(listener=>!before.has(listener))])));
    return result;
  };
  host.bindSlotEvents=function(slot){return capture(slot.webContents,()=>bindSlot.call(this,slot));};
  host.bindPopupWindow=function(slot,popup,...args){return capture(popup.webContents,()=>bindPopup.call(this,slot,popup,...args));};
  host.networkAuth.prompt=(_contents,_data,signal)=>new Promise(resolve=>{
    activePrompts.add(signal);signal.addEventListener('abort',()=>{activePrompts.delete(signal);resolve({accept:false});},{once:true});
  });
  let base;
  const server=http.createServer((req,res)=>{
    if(req.url==='/auth') {res.writeHead(401,{'WWW-Authenticate':'Basic realm="lifetime"'});res.end();return;}
    if(req.url==='/download') {
      res.writeHead(200,{'Content-Disposition':'attachment; filename="lifetime.bin"','Content-Type':'application/octet-stream','Content-Length':10000000});
      res.write(Buffer.alloc(1024));const timer=setInterval(()=>res.write(Buffer.alloc(1024)),100);res.once('close',()=>clearInterval(timer));return;
    }
    res.setHeader('Content-Type','text/html');
    res.end(req.url==='/frame'?'<title>Child</title><button id="child">Child</button>':
      `<!doctype html><title>Lifecycle</title><button id="ready">Ready</button><iframe src="${base?.replace('127.0.0.1','localhost')}/frame"></iframe>`);
  });
  await new Promise(resolve=>server.listen(0,'0.0.0.0',resolve));base=`http://127.0.0.1:${server.address().port}`;
  const started=Date.now();
  let baseline,session,sessionListeners,retired=[];
  const counts=emitter=>Object.fromEntries(['will-download','select-webauthn-account','select-hid-device','select-serial-port','select-usb-device'].map(name=>[name,emitter.listenerCount(name)]));
  const sample=async()=>{
    await delay(200);gc();await delay(0);gc();
    const processes=app.getAppMetrics();
    const value={cycle:report.cycles,elapsedMS:Date.now()-started,heapMiB:mib(process.memoryUsage().heapUsed),
      workingSetMiB:Math.round(processes.reduce((sum,item)=>sum+(item.memory?.workingSetSize || 0),0)/1024*10)/10,
      processes:processes.length,liveContents:webContents.getAllWebContents().length,
      retainedClosedGuests:retired.filter(ref=>ref.deref()).length};
    retired=[];report.samples.push(value);save();
    if(baseline) {
      assert.ok(value.heapMiB<=baseline.heapMiB+report.bounds.heapGrowthMiB,'post-GC main heap exceeded growth budget');
      assert.ok(value.workingSetMiB<=baseline.workingSetMiB+report.bounds.totalWorkingSetGrowthMiB,'total Chromium working set exceeded growth budget');
      assert.ok(value.processes<=baseline.processes+report.bounds.extraProcesses,'renderer processes accumulate after closure');
      assert.equal(value.retainedClosedGuests,0,'closed guest JS wrappers remain retained');
    } else baseline=value;
    console.log('lifecycle sample '+JSON.stringify(value));
  };
  const cycle=async index=>{
    const request={sessionID:'lifecycle-stability',tabID:'page',url:base+'/page'};
    await host.ensure(request);
    const slot=host.getSlot(request),contents=slot.webContents;
    session=contents.session;sessionListeners ||= counts(session);
    const listeners=Object.fromEntries(contents.eventNames().map(name=>[name,contents.listenerCount(name)]));
    await host.reload(request);
    await waitUntil(()=>!contents.isLoading());
    assert.deepEqual(Object.fromEntries(contents.eventNames().map(name=>[name,contents.listenerCount(name)])),listeners,'reload adds listeners');
    await waitUntil(()=>contents.mainFrame.frames.length===1);
    await contents.executeJavaScript(`window.open(${JSON.stringify(base+'/page')},'lifetime-popup','popup,width=320,height=240');void 0`,true);
    await waitUntil(()=>host.popupTargets.size===1);
    const popup=[...host.popupTargets.values()][0],popupContents=popup.webContents;
    await waitUntil(()=>!popupContents.isLoading());
    if(index%10===0) {
      contents.forcefullyCrashRenderer();
      await waitUntil(()=>slot.runtime.error?.code==='browser_renderer_crashed');
      await host.reload(request);assert.equal(slot.runtime.error,null);
    }
    if(index%5===0) {
      contents.downloadURL(base+'/download');
      await waitUntil(()=>[...host.downloads.records.values()].some(record=>record.state==='progressing'));
      await contents.executeJavaScript('fetch("/auth").catch(()=>{});void 0');
      await waitUntil(()=>activePrompts.size===1);
    }
    const guests=[contents,popupContents].map(guest=>({guest,debug:guest.debugger}));
    host.destroySlot(slot);
    await waitUntil(()=>host.popupTargets.size===0 && host.popupWindows.size===0 && activePrompts.size===0 &&
      [...host.downloads.records.values()].every(record=>!record.item && !record.contents));
    await waitUntil(async()=>await window.webContents.executeJavaScript('document.querySelectorAll("webview").length')===0);
    assert.equal(host.slots.size,0);assert.equal(host.permissions.states.size,0);
    assert.equal(slot.fileContexts.contexts.size,0);assert.equal(popup.fileContexts.contexts.size,0);
    assert.equal(slot.runtime.listeners.size,0);assert.equal(popup.runtime.listeners.size,0);
    for(const {guest,debug} of guests) {
      assert.equal(guest.isDestroyed(),true);assert.equal(debug.listenerCount('message'),0);assert.equal(debug.listenerCount('detach'),0);
      // Track the actual listeners added by Pudding, not Electron's unrelated
      // forwarding or view-deletion hooks (some are installed after binding).
      for(const [event,listeners] of ownedListeners.get(guest)) for(const listener of listeners) assert.ok(!guest.listeners(event).includes(listener),`retained product listener: ${String(event)}`);
      retired.push(new WeakRef(guest));
    }
    assert.deepEqual(counts(session),sessionListeners,'session listeners grow between pages');
    assert.equal(BrowserWindow.getAllWindows().length,1);assert.deepEqual(webContents.getAllWebContents().map(item=>item.id),[window.webContents.id]);
  };
  try {
    // Remove the common harness's initial pages; the stable baseline is the
    // host UI and a warmed Chromium session, never an accumulating hidden tab.
    for(const slot of [...host.slots.values()]) host.destroySlot(slot);
    await waitUntil(async()=>await window.webContents.executeJavaScript('document.querySelectorAll("webview").length')===0);
    do {
      await cycle(++report.cycles);
      if(report.cycles===10 || report.cycles%25===0) await sample();
    } while(report.cycles<cycles || Date.now()-started<durationMS);
    await sample();host.closeAll();
    assert.equal(session.listenerCount('will-download'),0);assert.equal(session.listenerCount('select-webauthn-account'),0);
    report.status='passed';
  } catch(error) {report.status='failed';report.error=error.message;throw error;}
  finally {
    report.durationMS=Date.now()-started;save();host.networkAuth.prompt=oldPrompt;host.closeAll();
    host.bindSlotEvents=bindSlot;host.bindPopupWindow=bindPopup;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
  console.log(`lifecycle passed: ${report.cycles} cycles in ${report.durationMS}ms; report ${reportPath}`);
};
