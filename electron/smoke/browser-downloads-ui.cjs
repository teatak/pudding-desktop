const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {BrowserWindow,ipcMain}=require('electron');
const {registerBrowserDownloadIPC}=require('../browser-download-ipc.cjs');

// Source component + production preload/IPC with real downloads from browser-files.
module.exports=async({host,sessionID,activeID,completedID,waitUntil,smokeHome})=>{
  const repo=path.resolve(__dirname,'../..'),revealed=[],errors=[];
  const {createServer}=await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
  let window,vite;
  const previousChanged=host.downloads.onChanged,previousReveal=host.downloads.revealFile,previousList=host.downloads.listForUI;
  let releaseRefresh;
  const channels=['list','cancel','reveal','remove','clear'].map(action=>'pudding:browser:downloads:'+action);
  channels.push('pudding:desktop:set-locale');
  try {
    vite=await createServer({root:path.join(repo,'web'),cacheDir:path.join(smokeHome,'downloads-vite'),logLevel:'error',
      server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},
      plugins:[{name:'browser-downloads-fixture',
        resolveId(id){if(id==='/__downloads.js')return '\0browser-downloads-fixture';},
        load(id){if(id!=='\0browser-downloads-fixture')return;return `
          import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
          import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
          import {BrowserDownloads} from '/src/browser/BrowserDownloads.tsx';
          import {setLocale,translate} from '/src/i18n/index.ts';
          import {applyTheme} from '/src/theme/theme.ts';
          import '/src/styles.css';
          setLocale('zh-CN');applyTheme('light');
          const h=React.createElement,client=new QueryClient({defaultOptions:{queries:{retry:false}}});
          function Fixture(){
            const [session,setSession]=useState(${JSON.stringify(sessionID)}),[active,setActive]=useState(true);
            window.fixture={setSession,setActive,setTheme:applyTheme,downloadsLabel:translate('browser.downloadsTitle'),refreshLabel:translate('browser.downloadsRefresh'),refresh:()=>client.invalidateQueries()};
            return h('main',{className:'bg-background text-foreground min-h-screen p-6'},
              h('div',{className:'flex justify-end border-b pb-2'},h(BrowserDownloads,{key:session,active})));
          }
          createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(Fixture)));
        `;},
        configureServer(server){server.middlewares.use(async(req,res,next)=>{
          if(req.url!=='/__downloads') return next();
          res.setHeader('Content-Type','text/html');
          res.end(await server.transformIndexHtml('/__downloads','<!doctype html><html><body><div id="root"></div><script type="module" src="/__downloads.js"></script></body></html>'));
        });},
      }],
    });
    await vite.listen();
    window=new BrowserWindow({width:760,height:680,show:false,webPreferences:{preload:path.join(repo,'electron/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
    window.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message);});
    registerBrowserDownloadIPC(ipcMain,{downloads:host.downloads,authorize:event=>{
      assert.equal(event.sender,window.webContents);assert.equal(event.senderFrame,window.webContents.mainFrame);
    }});
    ipcMain.handle('pudding:desktop:set-locale',()=>{});
    host.downloads.onChanged=event=>{previousChanged(event);if(!window.isDestroyed())window.webContents.send('pudding:browser:downloads-changed',event);};
    host.downloads.revealFile=file=>revealed.push(file);
    await window.loadURL('http://127.0.0.1:'+vite.httpServer.address().port+'/__downloads');
    const run=script=>window.webContents.executeJavaScript(script,true);
    const visible=selector=>run(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`);
    const click=async selector=>{
      const point=await run(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('missing target');const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
      window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    };
    await waitUntil(()=>run('Boolean(window.fixture)'));
    const label=await run('window.fixture.downloadsLabel'),trigger='button[data-download-indicator][aria-label^='+JSON.stringify(label)+']';
    const refreshButton='[role="dialog"] button[aria-label='+JSON.stringify(await run('window.fixture.refreshLabel'))+']';
    await click(trigger);
    const row=id=>'[data-download-id="'+id+'"]';
    await waitUntil(()=>visible(row(activeID)));
    assert.equal(await run(`document.querySelector(${JSON.stringify(row(activeID))}).querySelector('progress').hasAttribute('value')`),false,'unknown-length transfers have indeterminate progress');
    // Wait for the panel's entrance/theme animation, not transient child
    // transitions: normal progress refreshes cancel button opacity animations.
    // Keep unexpected renderer errors readable across Electron's boundary.
    const painted=()=>run("Promise.all(document.querySelector('[role=dialog]').getAnimations().filter(animation=>animation.effect.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(error=>{throw new Error('download UI animation wait: '+error.name+': '+error.message)}))).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))");
    await painted();
    // Keep the real refresh pending, and explicitly hold a child animation.
    // Polling the short CSS transition can miss its entire lifetime on CI.
    await waitUntil(()=>visible(refreshButton+':enabled'));
    const refreshGate=new Promise(resolve=>{releaseRefresh=resolve;});
    host.downloads.listForUI=async function(...args){await refreshGate;return previousList.apply(this,args);};
    await run('void window.fixture.refresh()');
    await waitUntil(()=>visible(refreshButton+':disabled'));
    await run(`window.refreshAnimation=document.querySelector(${JSON.stringify(refreshButton)}).animate([{opacity:1},{opacity:0.5}],{duration:1000});window.refreshAnimation.pause();void 0`);
    const refreshingPaint=painted();
    await run("window.refreshAnimation.cancel();delete window.refreshAnimation");
    host.downloads.listForUI=previousList;releaseRefresh();
    await refreshingPaint;
    await waitUntil(()=>visible(refreshButton+':enabled'));
    console.log('download UI: a refresh reversing child animations does not interrupt panel paint readiness');
    const lightBackground=await run("getComputedStyle(document.querySelector('[role=dialog]')).backgroundColor");
    fs.writeFileSync('/tmp/pudding-browser-downloads-light.png',(await window.webContents.capturePage()).toPNG());
    await run("window.fixture.setTheme('dark')");await painted();
    assert.notEqual(await run("getComputedStyle(document.querySelector('[role=dialog]')).backgroundColor"),lightBackground);
    fs.writeFileSync('/tmp/pudding-browser-downloads-dark.png',(await window.webContents.capturePage()).toPNG());
    console.log('download UI screenshots: /tmp/pudding-browser-downloads-light.png /tmp/pudding-browser-downloads-dark.png');
    await click(row(completedID)+' [data-download-action="reveal"]');
    await waitUntil(()=>revealed.length===1);
    assert.equal(revealed[0],host.downloads.records.get(completedID).path);
    // Reveal reaches the host before its query refresh re-enables the row actions.
    const cancelButton=row(activeID)+' [data-download-action="cancel"]';
    await waitUntil(()=>visible(cancelButton+':enabled'));
    await click(cancelButton);
    await waitUntil(()=>host.downloads.records.get(activeID).state==='cancelled');
    await waitUntil(async()=>!(await visible(cancelButton)));
    await run("window.fixture.setSession('foreign')");
    await waitUntil(async()=>!(await visible('[role="dialog"]')));
    await click(trigger);
    await waitUntil(()=>visible(row(completedID)));
    assert.equal(await visible(row(activeID)),true,'an ended download remains visible after switching conversations');
    await run("window.fixture.setActive(false)");
    await waitUntil(async()=>!(await visible('[role="dialog"]')));
    assert.deepEqual(errors,[]);
    console.log('download UI: source React, production preload/IPC, native clicks, progress, exact-file reveal, cancellation and conversation/surface switch passed');
  } finally {
    host.downloads.onChanged=previousChanged;host.downloads.revealFile=previousReveal;
    host.downloads.listForUI=previousList;releaseRefresh?.();
    window?.destroy();for(const channel of channels)ipcMain.removeHandler(channel);await vite?.close();
  }
};
