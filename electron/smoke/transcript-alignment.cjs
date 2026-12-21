// Native Electron layout regression using production ChatColumn, navigation and CSS.
// No daemon, real conversations, profile or installed app is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {app, BrowserWindow} = require('electron');
require('./background-shell.cjs')();
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-transcript-alignment-'));
app.setPath('userData', path.join(output, 'user-data'));
let server, window;
const results = [], errors = [];
const js = source => window.webContents.executeJavaScript(source, true);
const fixture = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {createMemoryHistory,createRootRoute,createRoute,createRouter,RouterProvider} from '@tanstack/react-router';
import {queryKeys} from '/src/api/queryKeys.ts';
import {ChatColumn} from '/src/components/ChatColumn.tsx';
import {ConversationActivity} from '/src/components/ConversationActivity.tsx';
import {TranscriptNavigation} from '/src/components/transcript/TranscriptNavigation.tsx';
import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
import '/src/styles.css';
const h=React.createElement, root=createRoot(document.getElementById('root'));
const queryClient=new QueryClient();
queryClient.setQueryData(queryKeys.turnOutline('layout'),{turns:Array.from({length:4},(_,index)=>({
 id:'layout-turn-'+index,prompt:'Layout prompt '+index,answer:'Layout answer '+index,createdAt:'2026-01-01T00:00:00Z',
}))});
document.documentElement.dataset.shell=${JSON.stringify(process.platform === 'win32' ? 'electron-windows' : 'electron-macos')};
function Fixture(){
 const [{width,rail,long,classic,inlineGap},setSpec]=useState({width:1100,long:true});
 window.fixture=spec=>flushSync(()=>setSpec(spec));
 document.documentElement.dataset.classic=classic?'true':'false';
 return h('div',{className:'pudding-chat-pane',style:{width,height:520,'--pudding-chat-column-inline-gap':inlineGap===undefined?undefined:inlineGap+'px'}},
  h('div',{className:'pudding-conversation relative flex h-full min-h-0 flex-col overflow-hidden bg-background','data-activity-rail':rail||undefined,style:{'--pudding-composer-overlay-height':'140px'}},
   h('div',{className:'pudding-transcript-shell relative min-h-0 flex-1 overflow-hidden'},
    h(TranscriptNavigation,{sessionID:'layout',token:'',turns:[],onNavigate:()=>{}}),
    h('div',{className:'pudding-transcript-viewport h-full overflow-x-hidden overflow-y-auto overscroll-none [contain:strict] [overflow-anchor:none]','data-transcript-viewport':''},
     h(ChatColumn,null,h('div',{style:{height:long?1400:120,paddingTop:24}},h('p',null,'正文与输入框应保持同一列。'),h('p',null,'Conversation text and composer alignment.')))),
    h('div',{id:'dock',className:'absolute inset-x-0',style:{bottom:148}},h(ChatColumn,null,'↓'))),
   rail&&h(ConversationActivity,{sessionID:'layout',token:'fixture',children:[],scheduledTasks:[],presentation:rail,hasCards:true,outputs:[],
    artifacts:[{kind:'browser',resourceID:'layout-tab',sessionID:'layout',createdAt:'2026-01-01T00:00:00Z',title:'产物 / Artifact',url:'about:blank'}]}),
   h('div',{id:'composer',className:'pointer-events-none absolute inset-x-0 bottom-0'},
    h('form',{className:'relative pb-4'},h(ChatColumn,null,h('div',{className:'pudding-composer-shell rounded-[18px] border bg-background p-3',style:{height:124}},'消息 / Message'))))));
}
const rootRoute=createRootRoute();
const route=createRoute({getParentRoute:()=>rootRoute,path:'/',component:Fixture});
const router=createRouter({routeTree:rootRoute.addChildren([route]),history:createMemoryHistory({initialEntries:['/']})});
root.render(h(QueryClientProvider,{client:queryClient},h(TooltipProvider,null,h(RouterProvider,{router}))));
`;
async function run() {
  const expected = path.join(repo, process.platform === 'win32' ? 'web/node_modules/electron/dist/electron.exe' : 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
  assert.equal(process.execPath.toLowerCase(), expected.toLowerCase(), 'use this checkout\'s source Electron');
  const {createServer} = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  server = await createServer({root:path.join(repo,'web'),cacheDir:path.join(output,'vite-cache'),logLevel:'error',
    optimizeDeps:{entries:[],noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','@tanstack/react-query','@tanstack/react-router','@tanstack/react-virtual','radix-ui','clsx','tailwind-merge','unified','remark-parse','remark-gfm']},
    server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},plugins:[{
      name:'transcript-alignment',enforce:'pre',
      resolveId:id=>id==='/__layout-entry.js'?'\0alignment':undefined,
      load:id=>id==='\0alignment'?fixture:undefined,
      configureServer(vite) { vite.middlewares.use('/__alignment',async(req,res,next)=>{
        try { res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await vite.transformIndexHtml('/__alignment',
          '<!doctype html><html><head><style>html[data-classic="true"] .pudding-transcript-viewport{scrollbar-color:auto}html[data-classic="true"] .pudding-transcript-viewport::-webkit-scrollbar{width:17px}</style></head><body><div id="root"></div><script type="module" src="/__layout-entry.js"></script></body></html>'));
        } catch(error) { next(error); }
      }); },
    }]});
  await server.listen();
  window = new BrowserWindow({width:1600,height:900,show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message)});
  await window.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/__alignment`);
  const until = Date.now()+20000;
  while(!await js("!!window.fixture && document.querySelectorAll('nav [data-navigation-turn]').length===4")) {assert.ok(Date.now()<until,'fixture and navigation loaded');await new Promise(resolve=>setTimeout(resolve,50));}
  const wideMinimumWidth=await js(`(()=>{
    const style=getComputedStyle(document.querySelector('.pudding-conversation'));
    return parseFloat(style.getPropertyValue('--pudding-activity-rail-min-width'));
  })()`);
  for (const classic of [false,true]) for (const zoom of [1,1.25,1.5]) for (const width of [1440,552,wideMinimumWidth,wideMinimumWidth-1,920,919,864,863,730,520,412,411,380]) for (const rail of ['', 'toolbar', ...(width>=wideMinimumWidth?['wide']:[])]) for (const long of [true,false]) {
    window.webContents.setZoomFactor(zoom);
    window.setContentSize(Math.ceil((width+20)*zoom),Math.ceil(540*zoom));
    const spec={classic,zoom,width,rail,long};
    await js(`window.fixture(${JSON.stringify(spec)});new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const geometry = await js(`(()=>{
      const viewport=document.querySelector('[data-transcript-viewport]');
      const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,top:r.top,bottom:r.bottom}};
      const card=document.querySelector('[data-conversation-activity-card]');
      const navigation=document.querySelector('nav');
      return {text:rect(viewport.firstElementChild),composer:rect(document.querySelector('#composer .pudding-chat-column')),dock:rect(document.querySelector('#dock .pudding-chat-column')),viewport:rect(viewport),gutter:viewport.offsetWidth-viewport.clientWidth,scrolls:viewport.scrollHeight>viewport.clientHeight,
        navigation:navigation?{...rect(navigation),visibility:getComputedStyle(navigation).visibility,inert:navigation.inert}:null,
        card:card?.getClientRects().length?rect(card):null};
    })()`);
    results.push({...spec,...geometry});
    assert.equal(geometry.scrolls,long,'fixture genuinely enters/leaves overflow');
    if(classic&&long)assert.ok(geometry.gutter>0,'classic scrollbar consumes layout width');
    for(const edge of ['left','right']) {
      assert.ok(Math.abs(geometry.text[edge]-geometry.composer[edge])<1,`${JSON.stringify(spec)}: transcript/composer ${edge} drift ${geometry.text[edge]-geometry.composer[edge]}px`);
      assert.ok(Math.abs(geometry.text[edge]-geometry.dock[edge])<1,`jump-latest ${edge} alignment`);
    }
    // A classic 17px scrollbar can overlap the 16px right margin by one pixel.
    const scrollbarOverlap = Math.max(0, geometry.text.right - (geometry.viewport.right - geometry.gutter));
    assert.ok(scrollbarOverlap <= (classic && long ? 1 : 0), 'only a classic scrollbar may overlap the column edge by one pixel');
    const reserve=rail==='wide'?256:0, available=width-reserve;
    assert.ok(Math.abs(geometry.text.left+geometry.text.right-geometry.viewport.left-geometry.viewport.right+reserve)<1,'text and composer are centered beside the artifact rail');
    const preferredGap=32;
    const expectedWidth=Math.min(832,available-preferredGap);
    assert.ok(Math.abs(geometry.text.width-expectedWidth)<1,'reading column uses the two gutters and exactly one artifact reserve');
    assert.ok(geometry.navigation,'four-turn fixture mounts the production navigation');
    const navigationFits=geometry.text.left-geometry.navigation.right>=16;
    const showNavigation=navigationFits;
    assert.equal(geometry.navigation.visibility,showNavigation?'visible':'hidden',`${JSON.stringify(spec)}: navigation uses the actual left gutter and keeps clear of text`);
    assert.equal(geometry.navigation.inert,!showNavigation,'hidden navigation cannot receive focus');
    assert.ok(Math.abs(geometry.text.left-geometry.viewport.left-Math.max(preferredGap/2,(available-832)/2))<1,'reading gutters follow the centered column with a 16px minimum');
    if(available<=832+preferredGap){
      assert.ok(Math.abs(geometry.text.left-geometry.viewport.left-16)<1&&Math.abs(geometry.viewport.right-geometry.text.right-reserve-16)<1,'folded and absent artifacts leave 16px gutters without reserving space for navigation');
    }
    if(available>=920){
      assert.equal(geometry.navigation.visibility,'visible','navigation appears when centering leaves its 44px clearance, with or without artifacts');
    }else{
      assert.equal(geometry.navigation.visibility,'hidden','navigation hides when the natural gutter is too narrow');
    }
    if(rail==='wide'){
      assert.ok(geometry.card,'artifact card is visible');
      assert.ok(geometry.card.left-geometry.text.right>=7.5,'artifact card keeps clear of text');
      assert.ok(Math.abs(geometry.viewport.right-geometry.card.right-16)<1,'artifact outer gap clears the expanded scrollbar');
      assert.equal(geometry.card.width,240,'wide cards retain their original fixed width');
    }else assert.equal(geometry.card,null,'folded and absent artifacts do not mount a side rail');
    if(!long)continue;
    // Draw a red stripe spanning the real content column behind the composer,
    // then hide only the composer. The production transcript mask must remove
    // the entire stripe, including the left edge that leaked on Windows.
    const stripe=await js(`(()=>{const v=document.querySelector('[data-transcript-viewport]'),c=v.firstElementChild,r=c.getBoundingClientRect(),vr=v.getBoundingClientRect();const y=vr.height-70;const probe=document.createElement('div');probe.style.cssText='position:absolute;background:rgb(255,0,0);height:8px;left:'+(r.left-vr.left)+'px;top:'+(v.scrollTop+y)+'px;width:'+r.width+'px';v.append(probe);document.querySelector('#composer').style.visibility='hidden';return {x:r.left,y:vr.top+y,width:r.width}})()`);
    const screenshot=await window.webContents.capturePage();
    const size=screenshot.getSize(),bitmap=screenshot.toBitmap();
    const viewportWidth=await js('innerWidth'), scale=size.width/viewportWidth;
    for(let y=Math.ceil((stripe.y+2)*scale);y<Math.floor((stripe.y+6)*scale);y++) for(let x=Math.ceil((stripe.x+1)*scale);x<Math.floor((stripe.x+stripe.width-1)*scale);x++) {
      const i=(y*size.width+x)*4;
      assert.ok(!(bitmap[i+2]>200&&bitmap[i+1]<80&&bitmap[i]<80),`${JSON.stringify(spec)}: content leaks through composer mask at ${x},${y}`);
    }
    await js(`document.querySelector('[data-transcript-viewport]').lastElementChild.remove();document.querySelector('#composer').style.visibility=''`);
  }
  assert.deepEqual(errors,[],'renderer errors');
  window.webContents.setZoomFactor(1);
  // Floating Studio inherits a 16px total gap from its surrounding surface.
  // The normal conversation gutter must not override it at either pane width.
  for(const width of [520,760]){
    window.setContentSize(width+20,540);
    await js(`window.fixture(${JSON.stringify({width,rail:'',long:false,inlineGap:16})});new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const geometry=await js(`(()=>{
      const viewport=document.querySelector('[data-transcript-viewport]'),column=viewport.firstElementChild.getBoundingClientRect(),bounds=viewport.getBoundingClientRect();
      const composer=document.querySelector('#composer .pudding-chat-column').getBoundingClientRect(),navigation=document.querySelector('nav');
      const style=getComputedStyle(viewport);
      return {left:column.left-bounds.left,right:bounds.right-column.right,width:column.width,composerLeft:composer.left-column.left,composerWidth:composer.width,
        maskStart:parseFloat(style.getPropertyValue('--pudding-chat-column-edge-start')),maskEnd:parseFloat(style.getPropertyValue('--pudding-chat-column-edge-end')),
        visibility:getComputedStyle(navigation).visibility,inert:navigation.inert};
    })()`);
    assert.ok(Math.abs(geometry.left-8)<1&&Math.abs(geometry.right-8)<1,'Studio retains its inherited 8px side gutters');
    assert.ok(Math.abs(geometry.width-(width-16))<1&&Math.abs(geometry.composerLeft)<1&&Math.abs(geometry.composerWidth-geometry.width)<1,'Studio transcript and composer keep their inherited alignment');
    assert.ok(Math.abs(geometry.maskStart-geometry.left)<1&&Math.abs(geometry.maskEnd-geometry.right)<1,'Studio mask edges share the inherited gutter');
    assert.equal(geometry.visibility,'hidden','Studio gutters remain too narrow for turn navigation');
    assert.equal(geometry.inert,true);
    results.push({width,inlineGap:16,...geometry});
  }
  for(const [name,width,rail] of [['toolbar',1000,'toolbar'],['wide',1440,'wide'],['narrow',520,'toolbar']]){
    window.setContentSize(width+20,540);
    await js(`window.fixture(${JSON.stringify({width,rail,long:true})});new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    fs.writeFileSync(path.join(output,name+'.png'),(await window.webContents.capturePage()).toPNG());
  }
  assert.deepEqual(errors,[],'renderer errors after inherited gutter checks');
}
app.whenReady().then(async()=>{
  let error;
  try {await run();} catch(cause) {error=cause;console.error(cause);if(window)fs.writeFileSync(path.join(output,'failure.png'),(await window.webContents.capturePage()).toPNG());}
  finally {fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:!error,error:error?.message,platform:process.platform,arch:process.arch,results,errors},null,2));window?.destroy();await server?.close();console.log('Transcript alignment report: '+output);app.exit(error?1:0);}
});
