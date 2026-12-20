const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {BrowserWindow,ipcMain}=require('electron');
const {runBrowserOperation}=require('../browser-operation.cjs');

module.exports=async({host,tab,waitUntil,smokeHome})=>{
  let posts=0;
  const server=http.createServer((req,res)=>{
    if(req.method==='POST'){posts++;res.end('submitted');return;}
    res.setHeader('Content-Type','text/html');
    res.end('<!doctype html><title>Recovery fixture</title><button id="submit">Submit</button><button id="safe">Safe</button><script>document.querySelector("#submit").onclick=()=>{fetch("/submit",{method:"POST"});while(true){}};document.querySelector("#safe").onclick=()=>document.body.dataset.clicked="yes"</script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port,request={sessionID:tab.sessionID,tabID:tab.tabID};
  try {
    await host.loadURL({...request,url});
    const contents=host.getSlot(request).webContents;
    const before=await host.observe(request),ref=before.elements.find(item=>item.selector==='#safe').ref;
    const click=runBrowserOperation(new AbortController().signal,()=>host.click({...request,selector:'#submit'}));
    const unknown=assert.rejects(click,{code:'browser_action_outcome_unknown'});
    await waitUntil(()=>posts===1);
    const start=Date.now();contents.forcefullyCrashRenderer();await unknown;
    assert.ok(Date.now()-start<2000,'crash must release pending input before its normal command timeout');
    await waitUntil(()=>host.listTabs(request).tabs.find(item=>item.tabID===tab.tabID).loadError?.code==='browser_renderer_crashed');
    await assert.rejects(host.observe(request),{code:'browser_renderer_crashed'});
    await verifyRecoveryUI({host,request,waitUntil,smokeHome});
    await assert.rejects(host.click({...request,selector:ref}),/expired/);
    await assert.rejects(host.click({...request,x:10,y:10,observationID:before.observationID}),/observation expired/);
    assert.equal(posts,1,'reloading recovery must not replay the POST');
    await host.click({...request,selector:'#safe'});
    assert.equal(await contents.executeJavaScript('document.body.dataset.clicked'),'yes');
    console.log('recovery: real renderer crash releases pending input, preserves URL, rejects old refs/coordinates, reloads without replaying POST');

    const current=await host.observe(request),oldRef=current.elements.find(item=>item.selector==='#safe').ref;
    // Deterministic responsive/unresponsive events protect the same-document path.
    // A truly blocked renderer is exercised above with the submitted page.
    contents.emit('unresponsive');contents.emit('responsive');
    await assert.rejects(host.click({...request,selector:oldRef}),/expired/);
    // Electron may leave this evaluation pending after its renderer is gone.
    // Recovery must be independent of that obsolete renderer callback.
    void contents.executeJavaScript('while(true){}').catch(()=>{});
    contents.emit('unresponsive');
    await host.navigateUserTab(request,'reload');
    assert.equal((await host.observe(request)).readyState,'complete');
    const pending=host.wait({...request,condition:'visible',selector:'#absent',timeoutMs:15000});
    const interrupted=assert.rejects(pending,{code:'browser_renderer_crashed'});
    contents.forcefullyCrashRenderer();await interrupted;await host.reload(request);
    console.log('recovery: read-only waits stop on crash; responsive recovery invalidates same-document observations');

    await contents.executeJavaScript(`window.open(${JSON.stringify(url)},'recovery-popup','width=440,height=400');void 0`,true);
    await waitUntil(()=>host.listWindows(host.getSlot(request)).length===1);
    const popupID=host.listWindows(host.getSlot(request))[0].windowID,popup=host.getSlot({...request,windowID:popupID});
    await waitUntil(()=>!popup.webContents.isLoading());
    const sharedProcess=popup.webContents.getProcessId()===contents.getProcessId();
    popup.webContents.forcefullyCrashRenderer();
    let prompt;
    await waitUntil(()=>{prompt=BrowserWindow.getAllWindows().find(window=>window.webContents.getURL().endsWith('/browser-prompt.html'));return Boolean(prompt);});
    await waitUntil(()=>prompt.isVisible());
    // Verify the production prompt response IPC belongs to this trusted prompt.
    ipcMain.emit('pudding:browser:prompt-response',{sender:prompt.webContents,senderFrame:prompt.webContents.mainFrame},{accept:true,text:''});
    await waitUntil(()=>!popup.runtime.error && !popup.webContents.isLoading());
    assert.equal(popup.webContents.getURL(),url+'/');
    if(sharedProcess) {
      assert.equal(host.getSlot(request).runtime.error?.code,'browser_renderer_crashed','all pages affected by Chromium process loss must show their own failure');
      await host.reload(request);
    } else assert.equal(host.getSlot(request).runtime.error,null);
    await host.click({...request,windowID:popupID,selector:'#safe'});
    assert.equal(await popup.webContents.executeJavaScript('document.body.dataset.clicked'),'yes');
    await host.closeTab({...request,windowID:popupID});
    assert.equal(posts,1);
    console.log('recovery: native popup prompt reloads the selected popup; shared-process peers retain their error until explicitly reloaded');
  } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
};

async function verifyRecoveryUI({host,request,waitUntil,smokeHome}) {
  const repo=path.resolve(__dirname,'../..');
  const {createServer}=await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
  let window,vite;
  const channels=['pudding:browser:list-tabs','pudding:browser:reload','pudding:desktop:set-locale'];
  try {
    vite=await createServer({root:path.join(repo,'web'),cacheDir:path.join(smokeHome,'recovery-vite'),logLevel:'error',
      server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},
      plugins:[{name:'recovery-fixture',
        resolveId:id=>id==='/__recovery.js'?'\0recovery-fixture':undefined,
        load(id){if(id!=='\0recovery-fixture')return;return `
          import React,{useEffect,useState} from 'react';import {createRoot} from 'react-dom/client';
          import {BrowserLoadErrorPage} from '/src/browser/ElectronWebviewBrowser.tsx';
          import {setLocale} from '/src/i18n/index.ts';import {applyTheme} from '/src/theme/theme.ts';import '/src/styles.css';
          const request=${JSON.stringify(request)},bridge=window.puddingElectronBrowser,h=React.createElement;
          setLocale('zh-CN');applyTheme('light');
          function Fixture(){
            const [tab,setTab]=useState(null),[busy,setBusy]=useState(false);
            useEffect(()=>{bridge.listTabs(request).then(result=>setTab(result.tabs.find(tab=>tab.tabID===request.tabID)));},[]);
            const reload=async()=>{setBusy(true);try{setTab(await bridge.reload(request));}finally{setBusy(false);}};
            return tab?.loadError?h(BrowserLoadErrorPage,{error:{...tab.loadError,url:tab.url},onReload:reload,reloading:busy}):h('div',{'data-recovered':!!tab});
          }
          createRoot(document.getElementById('root')).render(h(Fixture));
        `;},
        configureServer(server){server.middlewares.use(async(req,res,next)=>{
          if(req.url!=='/__recovery') return next();res.setHeader('Content-Type','text/html');
          res.end(await server.transformIndexHtml('/__recovery','<!doctype html><div id="root"></div><script type="module" src="/__recovery.js"></script>'));
        });},
      }],
    });
    await vite.listen();
    window=new BrowserWindow({show:false,width:760,height:650,webPreferences:{preload:path.join(repo,'electron/preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}});
    const authorize=(event,input)=>{
      assert.equal(event.sender,window.webContents);assert.equal(event.senderFrame,window.webContents.mainFrame);
      assert.equal(input.sessionID,request.sessionID);assert.equal(input.tabID,request.tabID);
    };
    ipcMain.handle(channels[0],(event,input)=>{authorize(event,input);return host.listTabs(request);});
    ipcMain.handle(channels[1],(event,input)=>{authorize(event,input);return host.navigateUserTab(request,'reload');});
    ipcMain.handle(channels[2],()=>{});
    await window.loadURL('http://127.0.0.1:'+vite.httpServer.address().port+'/__recovery');
    const run=script=>window.webContents.executeJavaScript(script,true);
    await waitUntil(()=>run('Boolean(document.querySelector("[data-browser-error]"))'));
    fs.writeFileSync('/tmp/pudding-browser-recovery.png',(await window.webContents.capturePage()).toPNG());
    const point=await run('(()=>{const r=document.querySelector("button").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
    window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
    window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    await waitUntil(()=>run('Boolean(document.querySelector("[data-recovered=true]"))'));
    console.log('recovery UI: source error page and production preload/native reload click passed; screenshot /tmp/pudding-browser-recovery.png');
  } finally {window?.destroy();for(const channel of channels)ipcMain.removeHandler(channel);await vite?.close();}
}
