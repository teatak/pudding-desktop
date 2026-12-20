const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {BrowserWindow,ipcMain,session} = require('electron');
const {managedBrowserPartition} = require('../browser-permissions.cjs');
const {registerBrowserSiteDataIPC} = require('../browser-site-data.cjs');

const seed = `(async()=>{
  localStorage.setItem('fixture','kept'); sessionStorage.setItem('fixture','kept');
  await new Promise((resolve,reject)=>{const r=indexedDB.open('fixture',1);r.onupgradeneeded=()=>r.result.createObjectStore('items');r.onsuccess=()=>{r.result.close();resolve()};r.onerror=()=>reject(r.error)});
  await (await caches.open('fixture')).put('/entry',new Response('kept'));
  await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
  return true;
})()`;
const read = `(async()=>({local:localStorage.getItem('fixture'), session:sessionStorage.getItem('fixture'), databases:(await indexedDB.databases()).map(x=>x.name), caches:await caches.keys(), workers:(await navigator.serviceWorker.getRegistrations()).length}))()`;
const empty = {local:null,session:null,databases:[],caches:[],workers:0};

module.exports = async({host,tab,waitUntil,smokeHome}) => {
  const server=http.createServer((req,res)=>{
    if(req.url==='/sw.js'){res.setHeader('Content-Type','text/javascript');res.end('self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",event=>event.waitUntil(clients.claim()));');return;}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Storage fixture</title><main>Storage fixture</main>');
  });
  const otherPortServer=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Other port</title>');});
  await new Promise(resolve=>server.listen(0,'0.0.0.0',resolve));
  await new Promise(resolve=>otherPortServer.listen(0,'0.0.0.0',resolve));
  const origin='http://127.0.0.1:'+server.address().port,other=origin.replace('127.0.0.1','localhost');
  const portOrigin='http://127.0.0.1:'+otherPortServer.address().port;
  const request={sessionID:tab.sessionID,tabID:tab.tabID};
  const browserSession=session.fromPartition(managedBrowserPartition);
  const windows=[];
  const open=async(url,partition=managedBrowserPartition)=>{
    const window=new BrowserWindow({show:false,webPreferences:{partition,contextIsolation:true,nodeIntegration:false,sandbox:true}});windows.push(window);
    await window.loadURL(url);return window.webContents;
  };
  try {
    // Domain/path semantics are tested through Electron's real CookieManager,
    // without navigating to external sites or using any existing credentials.
    await browserSession.cookies.set({url:'https://app.example.test/private',name:'private',value:'secret',httpOnly:true,path:'/private',secure:true});
    await browserSession.cookies.set({url:'https://app.example.test',domain:'.example.test',name:'shared',value:'secret',secure:true});
    await browserSession.cookies.set({url:'https://sibling.example.test',name:'sibling',value:'kept',secure:true});
    await browserSession.cookies.set({url:'https://notexample.test',name:'lookalike',value:'kept',secure:true});
    await host.siteData.clear('https://app.example.test');
    const domainCookies=await browserSession.cookies.get({});
    assert.deepEqual(domainCookies.map(x=>x.name).sort(),['lookalike','sibling']);
    console.log('site data: real HttpOnly/path/secure/shared-domain cookies removed; sibling host-only and lookalike cookies preserved');

    await host.loadURL({...request,url:origin});
    const contents=host.getSlot(request).webContents;
    await contents.executeJavaScript(seed);
    // A distinct website and another Electron partition must remain intact.
    const preserved=await open(other),isolated=await open(origin,'site-data-isolated');
    await preserved.executeJavaScript(seed);await isolated.executeJavaScript(seed);
    const portContents=await open(portOrigin);await portContents.executeJavaScript("localStorage.setItem('fixture','kept');void 0");
    portContents.destroy();
    const isolatedSession=isolated.session;
    await isolatedSession.cookies.set({url:origin,name:'isolated',value:'kept'});
    await browserSession.cookies.set({url:origin,name:'httpOnly',value:'secret',httpOnly:true,path:'/private'});
    await browserSession.cookies.set({url:other,name:'unrelated',value:'kept'});
    await contents.executeJavaScript(`document.cookie='partitioned=top; Secure; SameSite=None; Path=/; Partitioned';void 0`);
    await contents.executeJavaScript(`window.open(${JSON.stringify(origin+'/popup')},'site-data-popup','width=400,height=300');void 0`,true);
    await waitUntil(()=>host.popupTargets.size===1);
    const popup=[...host.popupTargets.values()][0];await waitUntil(()=>popup.webContents.getURL().startsWith(origin));
    const embedding=await host.ensure({sessionID:'site-data-other-conversation',tabID:'embedding',url:other});
    const embedRequest={sessionID:embedding.sessionID,tabID:embedding.tabID},embedContents=host.getSlot(embedRequest).webContents;
    await embedContents.executeJavaScript(`document.body.innerHTML='<iframe src="${origin}/embedded"></iframe>';void 0`);
    await waitUntil(()=>embedContents.mainFrame.frames.some(frame=>frame.url.startsWith(origin)));
    const frame=embedContents.mainFrame.frames.find(frame=>frame.url.startsWith(origin));
    await frame.executeJavaScript(seed);
    await frame.executeJavaScript("document.cookie='partitioned=embedded; Secure; SameSite=None; Path=/; Partitioned';void 0");
    assert.equal((await browserSession.cookies.get({})).filter(cookie=>cookie.name==='partitioned').length,2,'fixture must include distinct CHIPS partitions');
    const updates=[],oldUpdate=host.onUpdate;host.onUpdate=value=>{updates.push(value);oldUpdate(value);};
    try {await verifyUI({host,origin,waitUntil,smokeHome});} finally {host.onUpdate=oldUpdate;}
    assert.equal(contents.isDestroyed(),true);assert.equal(popup.webContents.isDestroyed(),true);assert.equal(embedContents.isDestroyed(),true);
    assert.equal(updates.filter(x=>x.status==='lost').length,2,'all affected conversations receive closed-tab updates');
    assert.deepEqual((await browserSession.cookies.get({})).map(x=>x.name).sort(),['lookalike','sibling','unrelated']);
    assert.equal((await isolatedSession.cookies.get({})).find(x=>x.name==='isolated').value,'kept');
    assert.deepEqual(await isolated.executeJavaScript(read),{local:'kept',session:'kept',databases:['fixture'],caches:['fixture'],workers:1});
    assert.deepEqual(await preserved.executeJavaScript(read),{local:'kept',session:'kept',databases:['fixture'],caches:['fixture'],workers:1});
    const portAgain=await open(portOrigin);assert.equal(await portAgain.executeJavaScript("localStorage.getItem('fixture')"),'kept');
    const again=await open(origin);assert.deepEqual(await again.executeJavaScript(read),empty);
    await preserved.executeJavaScript(`document.body.innerHTML='<iframe src="${origin}/embedded-again"></iframe>';void 0`);
    await waitUntil(()=>preserved.mainFrame.frames.some(frame=>frame.url.startsWith(origin)));
    const embeddedAgain=preserved.mainFrame.frames.find(frame=>frame.url.startsWith(origin));
    assert.deepEqual(await embeddedAgain.executeJavaScript(read),empty,'partitioned iframe storage is cleared too');
    console.log('site data: localStorage/sessionStorage/IndexedDB/CacheStorage/service workers and partitioned cookies/storage cleared; other website, port storage and session partition preserved; tab/popup/iframe-owner closure verified');
    // A stored-only site is clearable after its last page closes.
    await again.executeJavaScript(seed);again.destroy();
    await host.siteData.clear(origin);
    assert.deepEqual(await (await open(origin)).executeJavaScript(read),empty);
    console.log('site data: manually entered closed website can be cleared without an active target');
  } finally {
    for(const window of windows)if(!window.isDestroyed())window.destroy();
    server.closeAllConnections();otherPortServer.closeAllConnections();
    await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>otherPortServer.close(resolve))]);
  }
};

async function verifyUI({host,origin,waitUntil,smokeHome}) {
  const repo=path.resolve(__dirname,'../..');
  const {createServer}=await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
  let window,vite;
  const channels=['pudding:browser:site-data:list','pudding:browser:site-data:clear','pudding:desktop:set-locale'];
  try {
    vite=await createServer({root:path.join(repo,'web'),cacheDir:path.join(smokeHome,'site-data-vite'),logLevel:'error',server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},plugins:[{
      name:'site-data-fixture',resolveId:id=>id==='/__site-data.js'?'\0site-data-fixture':undefined,
      load(id){if(id!=='\0site-data-fixture')return;return `
        import React from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
        import {BrowserSiteDataSettings} from '/src/components/settings/BrowserSiteDataSettings.tsx';import {setLocale,translate} from '/src/i18n/index.ts';import {applyTheme} from '/src/theme/theme.ts';import '/src/styles.css';
        setLocale('zh-CN');applyTheme('light');window.setFixtureTheme=applyTheme;
        const h=React.createElement;createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false}}})},h('main',{className:'min-h-screen bg-background text-foreground p-8'},h('h2',{className:'mb-4 text-lg font-medium'},translate('browser.siteDataTitle')),h(BrowserSiteDataSettings))));
      `;},
      configureServer(server){server.middlewares.use(async(req,res,next)=>{if(req.url!=='/__site-data')return next();res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml('/__site-data','<!doctype html><html><body><div id="root"></div><script type="module" src="/__site-data.js"></script></body></html>'));});},
    }]});
    await vite.listen();
    window=new BrowserWindow({show:false,width:800,height:650,webPreferences:{preload:path.join(repo,'electron/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
    const errors=[];window.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
    registerBrowserSiteDataIPC(ipcMain,{siteData:host.siteData,authorize:event=>{assert.equal(event.sender,window.webContents);assert.equal(event.senderFrame,window.webContents.mainFrame);}});
    ipcMain.handle('pudding:desktop:set-locale',()=>{});
    await window.loadURL('http://127.0.0.1:'+vite.httpServer.address().port+'/__site-data');
    const run=script=>window.webContents.executeJavaScript(script,true);
    // Dialog presence precedes its animated, clickable hit-test region.
    // Theme changes may cancel transitions; both outcomes settle painting.
    const painted=()=>run("Promise.allSettled(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))");
    const click=async selector=>{
      await painted();
      const point=await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el||el.disabled)return {error:'control is not ready'};const r=el.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2),hit=document.elementFromPoint(x,y);if(!el.contains(hit))return {error:'control is covered',hit:hit?.outerHTML.slice(0,500)};return {x,y}})()`);
      assert.equal(point.error,undefined,`${selector}: ${JSON.stringify(point)}`);
      window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    };
    const row='[data-site-origin='+JSON.stringify(origin)+'] button';
    await waitUntil(()=>run(`Boolean(document.querySelector(${JSON.stringify(row)}))`));
    await click(row);await waitUntil(()=>run('Boolean(document.querySelector("[role=alertdialog]"))'));
    await painted();fs.writeFileSync('/tmp/pudding-browser-site-data-light.png',(await window.webContents.capturePage()).toPNG());
    await run("window.setFixtureTheme('dark')");await painted();fs.writeFileSync('/tmp/pudding-browser-site-data-dark.png',(await window.webContents.capturePage()).toPNG());
    await click('[role=alertdialog] [data-dialog-cancel]');await waitUntil(()=>run('!document.querySelector("[role=alertdialog]")'));
    assert.ok(host.siteData.list().includes(origin),'cancel must not clear/close the target');
    await click(row);await waitUntil(()=>run('Boolean(document.querySelector("[role=alertdialog]"))'));
    await click('[data-site-data-action=confirm]');
    await waitUntil(()=>run('Boolean(document.querySelector("[role=status]"))'));
    assert.equal(await run('Boolean(document.querySelector("[role=alert]"))'),false);
    assert.deepEqual(errors,[]);
    console.log('site data UI: source React + production preload/IPC; real confirmation, cancel and clear clicks passed; light/dark screenshots /tmp/pudding-browser-site-data-{light,dark}.png');
  } finally {window?.destroy();for(const channel of channels)ipcMain.removeHandler(channel);await vite?.close();}
}
