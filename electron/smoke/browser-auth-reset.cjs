const assert=require('node:assert/strict');
const http=require('node:http'),path=require('node:path'),fs=require('node:fs');
const {pathToFileURL}=require('node:url');
const {BrowserWindow,ipcMain}=require('electron');
const {registerBrowserAuthResetIPC}=require('../browser-auth-reset.cjs');

module.exports=async({host,tab,waitUntil,smokeHome})=>{
  const request={sessionID:tab.sessionID,tabID:tab.tabID},contents=host.getSlot(request).webContents,session=contents.session;
  const authorization='Basic '+Buffer.from('fixture:secret').toString('base64');
  let challenges=0,ui,vite,other,proxy,pending,hold=false;
  const oldPrompt=host.networkAuth.prompt;
  host.networkAuth.prompt=(_contents,data,signal)=>{
    challenges++;
    if(hold) return new Promise(resolve=>{pending={signal,resolve};signal.addEventListener('abort',()=>resolve({accept:false}),{once:true});});
    return Promise.resolve({accept:true,username:'fixture',password:'secret'});
  };
  const server=http.createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');
    if(req.url==='/download') {
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="reset.bin"','Content-Length':'999999'});
      res.write(Buffer.alloc(1024));const timer=setInterval(()=>res.write(Buffer.alloc(1024)),100);res.once('close',()=>clearInterval(timer));return;
    }
    if(req.url.startsWith('/protected') || req.url==='/pending') {
      if(req.url==='/pending' || req.headers.authorization!==authorization) {res.writeHead(401,{'WWW-Authenticate':`Basic realm="${req.url==='/pending'?'pending':'shared'}"`});res.end('unauthorized');return;}
    }
    res.end('<!doctype html><title>fixture ready</title><button id="fixture">ready</button>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  const open=async(sessionID,url)=>{
    const page=host.createTab({sessionID,url});const request={sessionID,tabID:page.tabID};
    await host.requireWebContents(host.getSlot(request));await host.getSlot(request).webContents.loadURL(url);return request;
  };
  const repo=path.resolve(__dirname,'../..');
  try {
    await contents.loadURL(base+'/protected');assert.equal(challenges,1);
    await contents.loadURL(base+'/protected-again');assert.equal(challenges,1,'successful HTTP auth is cached before reset');
    await session.cookies.set({url:base,name:'preserved',value:'cookie'});
    await contents.executeJavaScript('localStorage.setItem("preserved","storage");void 0');
    const second=await open('auth-reset-other-conversation',base+'/public');
    const secondContents=host.getSlot(second).webContents;
    await contents.executeJavaScript(`window.open(${JSON.stringify(base+'/public')},'reset-popup','popup,width=400,height=300');void 0`,true);
    await waitUntil(()=>host.popupTargets.size===1);
    const popup=[...host.popupTargets.values()][0];
    other=new BrowserWindow({show:false,webPreferences:{partition:'auth-reset-unrelated',sandbox:true,contextIsolation:true,nodeIntegration:false}});
    let otherChallenges=0;
    other.webContents.on('login',(event,_details,_info,callback)=>{event.preventDefault();otherChallenges++;callback('fixture','secret');});
    await other.loadURL(base+'/protected');assert.equal(otherChallenges,1);
    contents.downloadURL(base+'/download');await waitUntil(()=>host.downloads.listForUI(request.sessionID).downloads.some(item=>item.state==='progressing'));
    hold=true;await contents.executeJavaScript('fetch("/pending").catch(()=>{});void 0');await waitUntil(()=>pending);

    const {createServer}=await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
    vite=await createServer({root:path.join(repo,'web'),cacheDir:path.join(smokeHome,'auth-reset-vite'),logLevel:'error',server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},plugins:[{
      name:'auth-reset-fixture',resolveId:id=>id==='/__auth.js'?'\0auth-reset-fixture':undefined,
      load(id){if(id!=='\0auth-reset-fixture')return;return `
        import React from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
        import {BrowserAuthenticationSettings} from '/src/components/settings/BrowserAuthenticationSettings.tsx';
        import {setLocale} from '/src/i18n/index.ts';import {applyTheme} from '/src/theme/theme.ts';import '/src/styles.css';setLocale('zh-CN');applyTheme('light');
        createRoot(document.getElementById('root')).render(React.createElement(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false}}})},React.createElement('main',{className:'p-6 bg-background text-foreground'},React.createElement(BrowserAuthenticationSettings))));`;},
      configureServer(server){server.middlewares.use(async(req,res,next)=>{if(req.url!=='/__auth')return next();res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml('/__auth','<!doctype html><html><body><div id="root"></div><script type="module" src="/__auth.js"></script></body></html>'));});},
    }]});await vite.listen();
    ui=new BrowserWindow({width:720,height:500,show:false,webPreferences:{preload:path.join(repo,'electron/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
    const errors=[];ui.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
    registerBrowserAuthResetIPC(ipcMain,{authReset:host.authReset,authorize:event=>{assert.equal(event.sender,ui.webContents);assert.equal(event.senderFrame,ui.webContents.mainFrame);}});
    ipcMain.handle('pudding:desktop:set-locale',()=>{});
    await ui.loadURL(`http://127.0.0.1:${vite.httpServer.address().port}/__auth`);
    const run=script=>ui.webContents.executeJavaScript(script,true);
    const visible=selector=>run(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
    const painted=()=>run('Promise.allSettled(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
    const click=async selector=>{
      // A mounted control can precede its first painted hit-test region.
      // Keep native input, wait for layout/animation, and reject covered targets.
      await painted();
      const point=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)throw new Error('control is not ready: '+${JSON.stringify(selector)});const r=e.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);if(!e.contains(document.elementFromPoint(x,y)))throw new Error('control is covered: '+${JSON.stringify(selector)});return {x,y}})()`);
      ui.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});ui.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    };
    // First Vite dependency optimization is outside the browser interaction
    // latency budget. Wait for the real component, retaining renderer errors.
    const readyDeadline=Date.now()+15000;
    while(!await visible('[data-browser-auth-action=reset]')) {
      assert.deepEqual(errors,[]);assert.ok(Date.now()<readyDeadline,'authentication settings did not mount');
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    await click('[data-browser-auth-action=reset]');await waitUntil(()=>visible('[role=alertdialog]'));
    await click('[data-dialog-cancel]');await waitUntil(async()=>!await visible('[role=alertdialog]'));assert.equal(contents.isDestroyed(),false);assert.equal(pending.signal.aborted,false);
    await click('[data-browser-auth-action=reset]');await waitUntil(()=>visible('[role=alertdialog]'));
    await painted();
    fs.writeFileSync('/tmp/pudding-browser-auth-reset.png',(await ui.webContents.capturePage()).toPNG());
    await click('[data-browser-auth-action=confirm]');await waitUntil(()=>visible('[role=status]'));
    assert.equal(contents.isDestroyed(),true);assert.equal(secondContents.isDestroyed(),true);assert.equal(popup.webContents.isDestroyed(),true);
    assert.equal(pending.signal.aborted,true);assert.equal(host.slots.size,0);assert.equal(host.popupTargets.size,0);
    assert.equal(host.downloads.listForUI(request.sessionID).downloads.some(item=>item.state==='progressing'),false);
    assert.equal((await session.cookies.get({url:base})).find(cookie=>cookie.name==='preserved').value,'cookie');
    await other.loadURL(base+'/protected-again');assert.equal(otherChallenges,1,'another browser partition keeps its cached auth');
    hold=false;const prior=challenges;
    const reopened=await open(request.sessionID,base+'/protected');assert.equal(challenges,prior+1,'HTTP auth must be requested again');
    assert.equal(await host.getSlot(reopened).webContents.executeJavaScript('localStorage.getItem("preserved")'),'storage');
    console.log('auth reset: production settings/preload/IPC cancellation and confirmation; all conversations/popups/downloads closed; pending auth cancelled; HTTP re-challenged; cookies/storage and unrelated partition preserved');

    proxy=http.createServer((req,res)=>{if(req.headers['proxy-authorization']!==authorization){res.writeHead(407,{'Proxy-Authenticate':'Basic realm="reset proxy"'});res.end();return;}res.end('<title>proxy ready</title>');});
    await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));
    await session.setProxy({proxyRules:`http=127.0.0.1:${proxy.address().port}`,proxyBypassRules:'<-loopback>'});await session.closeAllConnections();
    const proxied=host.getSlot(reopened).webContents;
    await proxied.loadURL('http://reset-target.invalid/first');const proxyPrior=challenges;
    await proxied.loadURL('http://reset-target.invalid/second');assert.equal(challenges,proxyPrior);
    await click('[data-browser-auth-action=reset]');await waitUntil(()=>visible('[role=alertdialog]'));await click('[data-browser-auth-action=confirm]');await waitUntil(()=>visible('[role=status]'));
    await open(request.sessionID,'http://reset-target.invalid/third');assert.equal(challenges,proxyPrior+1,'proxy credentials must be requested again');
    assert.deepEqual(errors,[]);
    console.log('auth reset: real proxy 407 cached before reset and challenged again afterwards');
  } finally {
    for(const target of [...host.slots.values(),...host.popupTargets.values()]) host.networkAuth.cancel(target.webContents);
    host.closeAll();
    host.networkAuth.prompt=oldPrompt;ui?.destroy();other?.destroy();
    ipcMain.removeHandler('pudding:browser:auth-reset');ipcMain.removeHandler('pudding:desktop:set-locale');await vite?.close();
    await session.setProxy({mode:'direct'});await session.closeAllConnections();
    for(const serverToClose of [server,proxy]) if(serverToClose){serverToClose.closeAllConnections();await new Promise(resolve=>serverToClose.close(resolve));}
  }
};
