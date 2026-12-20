const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),https=require('node:https');
const {execFileSync}=require('node:child_process');
const {X509Certificate}=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {BrowserWindow,ipcMain}=require('electron');
const {registerBrowserSiteInfoIPC}=require('../browser-site-info.cjs');

module.exports=async({host,tab,waitUntil,smokeHome})=>{
  const request={sessionID:tab.sessionID,tabID:tab.tabID};
  assert.equal(host.siteInfo.read(request).connection,'http');
  const config=path.join(smokeHome,'tls.cnf'),key=path.join(smokeHome,'tls.key'),cert=path.join(smokeHome,'tls.crt');
  fs.writeFileSync(config,'[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=extensions\n[dn]\nCN=Pudding Local Fixture\nO=Pudding Fixture Authority\n[extensions]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\n');
  execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-config',config,'-keyout',key,'-out',cert],{stdio:'ignore'});
  const pem=fs.readFileSync(cert),fingerprint=new X509Certificate(pem).fingerprint256;
  const server=https.createServer({key:fs.readFileSync(key),cert:pem},(_req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Site information fixture</title><main>Fixture page</main>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  // Use distinct hosts because Chromium caches certificate verification results.
  const origin='https://127.0.0.1:'+server.address().port, untrustedOrigin=origin.replace('127.0.0.1','localhost');
  const contents=host.getSlot(request).webContents,session=contents.session;
  const oldPrompt=host.permissions.prompt;
  try {
    await assert.rejects(host.loadURL({...request,url:untrustedOrigin}),/ERR_CERT_AUTHORITY_INVALID/);
    const failed=host.siteInfo.read(request);
    assert.equal(failed.connection,'error');assert.equal(failed.errorCode,'ERR_CERT_AUTHORITY_INVALID');assert.equal(failed.certificate,undefined);
    console.log('site info: real untrusted local TLS certificate stays blocked and is reported as a certificate error');
    await verifyUI({host,request,origin,waitUntil,smokeHome,trustAndLoad:async()=>{
      // Trust only this freshly generated fixture certificate, in the temporary
      // smoke partition. Production code does not install a verifier or bypass.
      session.setCertificateVerifyProc((details,callback)=>callback(details.hostname==='127.0.0.1' && new X509Certificate(details.certificate.data).fingerprint256===fingerprint ? 0 : -3));
      await host.loadURL({...request,url:origin});
      // Navigation can return after commit, before the loading/TLS snapshot settles.
      await waitUntil(()=>!host.getSlot(request).loading);
      const info=host.siteInfo.read(request);assert.equal(info.connection,'https');
      assert.ok(info.certificate?.protocol.startsWith('TLS'),'TLS metadata must come from the real document response');
      assert.equal(info.certificate.issuer,'Pudding Local Fixture');assert.ok(info.certificate.validTo> Date.now()/1000);
      host.permissions.prompt=async()=>false;
      await contents.executeJavaScript('window.geoDone=false;navigator.geolocation.getCurrentPosition(()=>window.geoDone=true,()=>window.geoDone=true);void 0');
      await waitUntil(()=>contents.executeJavaScript('window.geoDone'));
      assert.equal(host.siteInfo.read(request).permissions.length,1);
      console.log('site info: real TLS response metadata and native per-page permission decision available');
    }});
    assert.equal(contents.isDestroyed(),true);
    assert.equal((await session.cookies.get({domain:'127.0.0.1'})).length,0);
    assert.equal((await session.cookies.get({domain:'unrelated.test'}))[0].value,'keep');
    console.log('site info: scoped cleanup closed the selected page, removed its cookies, and preserved unrelated cookies');
  } finally {session.setCertificateVerifyProc(null);host.permissions.prompt=oldPrompt;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
};

async function verifyUI({host,request,origin,waitUntil,smokeHome,trustAndLoad}) {
  const repo=path.resolve(__dirname,'../..');const {createServer}=await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
  let window,vite;const oldUpdate=host.onUpdate,oldChanged=host.permissions.changed;
  const channels=['pudding:browser:site-info:get','pudding:browser:site-info:clear','pudding:browser:site-info:revoke','pudding:desktop:set-locale'];
  try {
    const initial=host.listTabs(request).tabs.find(tab=>tab.tabID===request.tabID);
    vite=await createServer({root:path.join(repo,'web'),cacheDir:path.join(smokeHome,'site-info-vite'),logLevel:'error',server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},plugins:[{
      name:'site-info-fixture',resolveId:id=>id==='/__info.js'?'\0site-info-fixture':undefined,
      load(id){if(id!=='\0site-info-fixture')return;return `
        import React,{useEffect,useState} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
        import {BrowserSiteInfo} from '/src/browser/BrowserSiteInfo.tsx';import {BrowserAddressField} from '/src/browser/BrowserAddressField.tsx';import {BrowserLoadErrorPage} from '/src/browser/ElectronWebviewBrowser.tsx';
        import {setLocale} from '/src/i18n/index.ts';import {applyTheme} from '/src/theme/theme.ts';import '/src/styles.css';setLocale('zh-CN');applyTheme('light');window.setFixtureTheme=applyTheme;
        const h=React.createElement,initial=${JSON.stringify(initial)};
        function Fixture(){const [page,setPage]=useState(initial),[draft,setDraft]=useState(initial.url);
          useEffect(()=>window.puddingElectronBrowser.onUpdated(next=>{if(next.sessionID===initial.sessionID&&next.tabID===initial.tabID){setPage(next);setDraft(next.url);}}),[]);
          return h('main',{className:'min-h-screen bg-background text-foreground'},h('header',{className:'p-4 border-b'},h(BrowserAddressField,{sessionID:page.sessionID,token:'',value:draft,onChange:setDraft,onSubmit:()=>{},leading:page.status==='lost'?null:h(BrowserSiteInfo,{key:page.url,sessionID:page.sessionID,tabID:page.tabID,url:page.url,active:true})})),
            h('section',{className:'relative h-[580px]'},page.loadError?h(BrowserLoadErrorPage,{error:{...page.loadError,url:page.url},onReload:()=>{}}):h('p',{className:'p-6 text-muted-foreground'},'Website fixture')));
        }
        createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false}}})},h(Fixture)));
      `;},configureServer(server){server.middlewares.use(async(req,res,next)=>{if(req.url!=='/__info')return next();res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml('/__info','<!doctype html><html><body><div id="root"></div><script type="module" src="/__info.js"></script></body></html>'));});},
    }]});await vite.listen();
    // Native input waits for the real animation/layout frames even if this
    // fixture window is occluded by another window on the test desktop.
    window=new BrowserWindow({show:false,width:900,height:760,webPreferences:{preload:path.join(repo,'electron/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
    const errors=[];window.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
    registerBrowserSiteInfoIPC(ipcMain,{siteInfo:host.siteInfo,authorize:event=>{assert.equal(event.sender,window.webContents);assert.equal(event.senderFrame,window.webContents.mainFrame);}});
    ipcMain.handle('pudding:desktop:set-locale',()=>{});
    host.onUpdate=next=>{oldUpdate(next);if(!window.isDestroyed())window.webContents.send('pudding:browser:updated',next);};
    host.permissions.changed=()=>{oldChanged();if(!window.isDestroyed())window.webContents.send('pudding:browser:permissions-changed');};
    await window.loadURL('http://127.0.0.1:'+vite.httpServer.address().port+'/__info');
    console.log('site info UI: fixture loaded');
    const run=script=>window.webContents.executeJavaScript(script,true);
    const visible=selector=>run(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
    const painted=()=>run('Promise.allSettled(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
    const click=async selector=>{
      // Visibility alone is insufficient while the popover/modal is moving.
      // Keep native input and verify the intended control is actually hit.
      console.log('site info UI: preparing click', selector);
      await painted();
      const point=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.disabled)return {error:'control is not ready'};const r=e.getBoundingClientRect(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2),hit=document.elementFromPoint(x,y);if(!e.contains(hit))return {error:'control is covered',hit:hit?.outerHTML.slice(0,500)};return {x,y}})()`);
      assert.equal(point.error,undefined,`${selector}: ${JSON.stringify(point)}`);
      window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    };
    await waitUntil(()=>visible('[data-browser-error="ERR_CERT_AUTHORITY_INVALID"]'));
    console.log('site info UI: certificate error page visible');
    assert.equal(await run('document.querySelector("[data-browser-error]").querySelectorAll("button").length'),1,'error page must not offer a certificate bypass');
    await click('[data-browser-site-info-trigger]');await waitUntil(()=>visible('[data-site-connection=error]'));
    assert.equal(await run('Boolean(document.querySelector("[data-site-certificate]"))'),false);
    console.log('site info UI: certificate error panel verified');
    await trustAndLoad();await waitUntil(async()=>!(await visible('[data-browser-site-info]')));
    await click('[data-browser-site-info-trigger]');await waitUntil(()=>visible('[data-site-certificate]'));
    const issuer=await run('(()=>{const e=document.querySelector("[data-site-certificate] dd[title]");return {name:e?.title,display:e?.textContent.trim()}})()');
    assert.equal(issuer.name,'Pudding Local Fixture','issuer must come from the real main-document TLS certificate');
    // Organization enrichment is optional and bounded to 500 ms. Native CDP
    // can miss that deadline under load; exact success/fallback behavior is
    // covered deterministically by the service and production UI tests.
    assert.ok(['Pudding Fixture Authority',issuer.name].includes(issuer.display),'display must match this certificate, including the supported common-name fallback');
    const permission=host.siteInfo.read(request).permissions[0];
    await waitUntil(()=>visible('[data-permission-id="'+permission.id+'"]'));
    await click('[data-permission-id="'+permission.id+'"] button');
    await waitUntil(()=>host.siteInfo.read(request).permissions.length===0 && !host.getSlot(request).loading);
    await waitUntil(async()=>!(await visible('[data-browser-site-info]')));
    // Editing the address field must not change which native origin is managed.
    await click('input');await run('document.querySelector("input").select()');window.webContents.insertText('https://unsubmitted.test/private');
    await click('[data-browser-site-info-trigger]');await waitUntil(()=>visible('[data-site-info-action=clear]'));
    await painted();fs.writeFileSync('/tmp/pudding-browser-site-info-light.png',(await window.webContents.capturePage()).toPNG());
    await run("window.setFixtureTheme('dark')");
    await waitUntil(()=>run('getComputedStyle(document.querySelector("[data-browser-site-info-trigger] svg")).color === getComputedStyle(document.querySelector("[data-browser-site-info]")).color'));
    await painted();fs.writeFileSync('/tmp/pudding-browser-site-info-dark.png',(await window.webContents.capturePage()).toPNG());
    await click('[data-site-info-action=clear]');await waitUntil(()=>visible('[role=alertdialog]'));
    const confirmation=await run('document.querySelector("[role=alertdialog] [data-slot=alert-dialog-description]").textContent');
    assert.ok(confirmation.includes(origin));
    assert.ok(!confirmation.includes('unsubmitted.test'));
    await click('[role=alertdialog] [data-dialog-cancel]');await waitUntil(async()=>!(await visible('[role=alertdialog]')));
    assert.ok(host.getSlot(request),'cancel preserves the page');
    const oldAction=host.siteInfo.read(request);await host.loadURL({...request,url:origin+'/next'});
    await waitUntil(()=>!host.getSlot(request).loading);
    assert.throws(()=>host.siteInfo.clear(oldAction),/changed/,'same-origin new document invalidates old clear requests');
    const contents=host.getSlot(request).webContents;
    const browserSession=contents.session;
    await contents.session.cookies.set({url:origin,name:'clear-me',value:'fixture'});
    await contents.session.cookies.set({url:'https://unrelated.test',name:'keep',value:'keep'});
    await click('[data-browser-site-info-trigger]');await waitUntil(()=>visible('[data-site-info-action=clear]'));
    await click('[data-site-info-action=clear]');await waitUntil(()=>visible('[role=alertdialog]'));await click('[data-site-data-action=confirm]');
    await waitUntil(()=>!host.getSlot(request));
    await waitUntil(async()=>(await browserSession.cookies.get({domain:'127.0.0.1'})).length===0);
    assert.deepEqual(errors,[]);
    console.log('site info UI: source address field/panel/error page + production preload/IPC; native reset, draft isolation, cancel, stale-document rejection and clear verified; screenshots /tmp/pudding-browser-site-info-{light,dark}.png');
  } finally {host.onUpdate=oldUpdate;host.permissions.changed=oldChanged;window?.destroy();for(const channel of channels)ipcMain.removeHandler(channel);await vite?.close();}
}
