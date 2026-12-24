// Run: web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron electron/smoke/transcript-history-smoke.cjs
// Source Electron + production Transcript/query pagination with isolated HTTP
// fixtures. Record every painted frame, not only the final restored anchor.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-history-smoke-'));
const output = process.env.PUDDING_SMOKE_OUTPUT || path.join(home, 'results');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(home, 'user-data'));
let vite, window;
const errors = [];
const js = async code => { try { return await window.webContents.executeJavaScript(code, true); } catch (error) { throw new Error('Page evaluation failed: ' + code.slice(0, 600), {cause:error}); } };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(code, label) {
  const until = Date.now() + 15000;
  while (Date.now() < until) {
    assert.deepEqual(errors, []);
    if (await js(code)) return;
    await delay(20);
  }
  try {
    fs.writeFileSync(path.join(output, 'failure.png'), (await window.webContents.capturePage()).toPNG());
  } catch (error) {
    console.error('Failure screenshot unavailable:', error);
  }
  throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await js(`(() => {
    const nav=document.querySelector('.pudding-turn-navigation'),column=document.querySelector('.pudding-chat-column');
    return {text:document.body.innerText.slice(0,250),limits:window.fixture?.limits,url:location.href,
      navigation:nav && {visibility:getComputedStyle(nav).visibility,height:nav.clientHeight,rail:(()=>{const rail=nav.querySelector('.pudding-turn-navigation-scroll');return {scroll:rail.scrollTop,height:rail.clientHeight,total:rail.scrollHeight,top:rail.dataset.overflowTop,bottom:rail.dataset.overflowBottom,dots:nav.querySelectorAll('[data-navigation-turn]').length}})(),gutter:column.getBoundingClientRect().left-nav.getBoundingClientRect().right},
      focus:document.activeElement?.outerHTML.slice(0,700),preview:document.querySelector('.pudding-turn-navigation-preview')?.innerText.slice(0,200)};
  })()`)));
}

async function run() {
  const electronDirectory = path.join(repo, 'web/node_modules/electron');
  const electronExecutable = path.join(electronDirectory, 'dist', fs.readFileSync(path.join(electronDirectory, 'path.txt'), 'utf8').trim());
  assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(electronExecutable));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({
    root: path.join(repo, 'web'), cacheDir: path.join(home, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false },
    plugins: [{
      name: 'history-fixture',
      resolveId(id) { if (id === '/__history.js') return '\0history-fixture'; },
      load(id) {
        if (id !== '\0history-fixture') return;
        return `
          import React from 'react';
          import {createRoot} from 'react-dom/client';
          import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
          import {createRootRoute, createRoute, createRouter, createMemoryHistory, RouterProvider} from '@tanstack/react-router';
          import {Transcript} from '/src/components/Transcript.tsx';
          import {queryKeys} from '/src/api/queryKeys.ts';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {setLocale} from '/src/i18n/index.ts';
          import '/src/styles.css';
          setLocale('zh-CN');
          const h=React.createElement, sessionID='history-fixture';
          const params=new URLSearchParams(location.search);
          const short=params.has('short'), cards=params.has('cards'), count=Number(params.get('count')||60);
          const turns=Array.from({length:count},(_,i)=>{
            const id='turn-'+i, createdAt=new Date(Date.UTC(2026,8,14,0,i)).toISOString();
            const text=short?'第 '+i+' 轮的短回复。':i===0?'第一轮的短回复。':'第 '+i+' 轮的历史回复。\\n\\n'+Array.from({length:[1,12,3,24,2][i%5]},(_,j)=>
              '**段落 '+j+'**：'+ '每条历史消息的高度不同，加载更早的内容时应保持正在阅读的位置。'.repeat(4)).join('\\n\\n');
            const clientMessageID=cards?'external-mcp:binding:turn-'+i:'input-'+i;
            const prompt=cards?'gemini-mcp-client · '+'同步调整输入框顶部间距。'.repeat([1,2,4][i%3]):'第 '+i+' 轮问题';
            const fileChanges=cards?Array.from({length:[0,1,2,6][i%4]},(_,fileIndex)=>({
              id:id+'-file-'+fileIndex, sessionID, turnID:id, rootPath:'/fixture', path:'web/src/Example'+fileIndex+'.tsx',
              kind:'modified', additions:2, deletions:2, binary:false, tooLarge:false, oldSize:1, newSize:2,
              oldContent:'a', newContent:'bb', createdAt,
            })):undefined;
            return {id,sessionID,clientMessageID,status:'completed',createdAt,updatedAt:createdAt,fileChanges,messages:[
              {id:'user-'+i,turnID:id,sessionID,role:'user',clientMessageID,kind:'text',createdAt,turnIndex:0,text:prompt,parts:[{type:'text',text:prompt}]},
              {id:'answer-'+i,turnID:id,sessionID,role:'assistant',kind:'text',createdAt,turnIndex:1,text,parts:[...short?[]:[{type:'thought',text:'已完成分析。'}], {type:'text',text}]}
            ]};
          });
          const originalFetch=window.fetch;
          window.fixture={limits:[],release:null,autoRelease:false};
          window.fetch=(url,options)=>{
            const target=new URL(String(url),location.href);
            if(target.pathname==='/settings')return Promise.resolve(Response.json({settings:{}}));
            if(target.pathname==='/sessions/'+sessionID+'/turn-outline')return Promise.resolve(Response.json({turns:window.fixture.outline || turns.map(turn=>({
              id:turn.id,createdAt:turn.createdAt,prompt:turn.messages[0].text,answer:turn.messages[1].text.slice(0,512)
            }))}));
            if(target.pathname==='/sessions/'+sessionID+'/turns'){
              const before=target.searchParams.get('before');
              const end=before ? turns.findIndex(turn=>turn.id===before) : turns.length;
              const limit=Number(target.searchParams.get('limit'));
              const page={turns:turns.slice(Math.max(0,end-limit),end),hasMore:end>limit};
              window.fixture.limits.push(limit);
              if(!before || window.fixture.autoRelease)return Promise.resolve(Response.json(page));
              return new Promise(resolve=>{window.fixture.release=()=>{window.fixture.release=null;resolve(Response.json(page));};});
            }
            return originalFetch(url,options);
          };
          const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
          // The touch tests need a full page already mounted for repeated swipes.
          if(params.has('preloaded'))client.setQueryData(queryKeys.turns(sessionID),{
            pages:[{turns:turns.slice(-20),hasMore:count>20}],pageParams:[undefined],
          });
          window.fixture.client=client;
          function Fixture(){return h('main',{className:'pudding-conversation',style:{height:Number(params.get('height')) || (short?400:640),display:'flex',flexDirection:'column',
            '--pudding-composer-mask-height':'24px','--pudding-composer-overlay-height':'100px'}},
            h(Transcript,{sessionID,token:'fixture-token',searchSlot:'primary',searchState:{terms:[]}}));}
          const root=createRootRoute();
          const route=createRoute({getParentRoute:()=>root,path:'/',component:Fixture});
          const router=createRouter({routeTree:root.addChildren([route]),history:createMemoryHistory({initialEntries:['/']})});
          createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(TooltipProvider,null,h(RouterProvider,{router}))));
          window.fixture.viewport=()=>document.querySelector('[data-transcript-viewport]');
          window.fixture.atTurn=id=>{
            const v=window.fixture.viewport(),row=v.querySelector('[data-transcript-turn-id="'+id+'"]');
            if(!row || !(row.hasAttribute('data-transcript-turn-reveal') || row.querySelector('[data-transcript-turn-reveal]')))return false;
            const offset=row.getBoundingClientRect().top-v.getBoundingClientRect().top;
            return offset>=0 && offset<v.clientHeight/2;
          };
          window.fixture.anchor=()=>{
            const v=window.fixture.viewport(),top=v.getBoundingClientRect().top;
            return Array.from(v.querySelectorAll('[data-transcript-turn-id]')).find(row=>row.getBoundingClientRect().bottom>top+1);
          };
          window.fixture.sample=()=>{
            const v=window.fixture.viewport(),top=v.getBoundingClientRect().top;
            const row=v.querySelector('[data-transcript-turn-id="'+window.fixture.anchorID+'"]');
            return {offset:row ? row.getBoundingClientRect().top-top : null,first:window.fixture.anchor()?.dataset.transcriptTurnId,
              scroll:v.scrollTop,height:v.scrollHeight,width:v.clientWidth,bottom:v.scrollHeight-v.scrollTop-v.clientHeight,rows:v.querySelectorAll('[data-transcript-turn-id]').length,
              jump:Boolean(document.querySelector('.pudding-conversation-bottom-dock button'))};
          };
          window.fixture.watch=()=>{
            window.fixture.anchorID=window.fixture.anchor().dataset.transcriptTurnId;
            window.fixture.frames=[window.fixture.sample()];
            const frame=()=>{
              window.fixture.timer=setTimeout(()=>window.fixture.frames.push(window.fixture.sample()),0);
              window.fixture.raf=requestAnimationFrame(frame);
            };
            window.fixture.raf=requestAnimationFrame(frame);
          };
        `;
      },
      configureServer(server) {
        server.middlewares.use('/__fixture', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await server.transformIndexHtml('/__fixture', '<!doctype html><html><head><title>History pagination regression</title></head><body><div id="root"></div><script type="module" src="/__history.js"></script></body></html>'));
          } catch (error) { next(error); }
        });
      },
    }],
  });
  await vite.listen();
  window = new BrowserWindow({ width: 1000, height: 800, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  const url = 'http://127.0.0.1:' + vite.httpServer.address().port + '/__fixture';
  for (const count of [1, 2, 3, 4, 15, 20, 40]) {
    await window.loadURL(url + '?count=' + count);
    await waitFor(`window.fixture?.limits.length > 0 && document.querySelectorAll('[data-transcript-turn-id]').length > 0`, 'small conversation loads');
    await delay(200);
    if (count <= 3) assert.equal(await js(`document.querySelector('.pudding-turn-navigation')`), null, 'one to three turns hide the rail');
    else {
      await waitFor(`document.querySelectorAll('[data-navigation-turn]').length === ${count}`, 'all fitting turns are dots');
      assert.equal(await js(`document.querySelectorAll('[data-navigation-group], .pudding-turn-navigation-pager').length`), 0, 'no bars or scroll hints when all dots fit');
    }
  }
  // Five short replies can leave a tall viewport with no way to scroll.
  await window.loadURL(url + '?short&height=2000');
  await waitFor(`document.querySelector('[data-transcript-turn-id="turn-59"]') && Boolean(window.fixture.release)`, 'short replies trigger automatic loading in a tall viewport');
  assert.equal(await js('window.fixture.viewport().scrollHeight - window.fixture.viewport().clientHeight'), 0);
  assert.deepEqual(await js('window.fixture.limits'), [5, 20], 'fill an unscrollable viewport without a gesture');
  await js('window.fixture.release()');
  await waitFor('window.fixture.viewport().scrollTop > 0 && Math.abs(window.fixture.sample().bottom) < 2', 'filling the viewport keeps the newest reply visible');
  assert.deepEqual(await js('window.fixture.limits'), [5, 20], 'stop once the viewport can scroll');
  await window.loadURL(url + '?short&height=600');
  await waitFor(`document.querySelector('[data-transcript-turn-id="turn-59"]') && window.fixture.viewport().scrollTop > 0`, 'scrollable first page of short replies');
  await delay(250);
  const distance = await js('window.fixture.viewport().scrollTop');
  assert.ok(distance > 120 && distance < 600, 'exercise the prefetch range at ' + distance + 'px from the top');
  assert.deepEqual(await js('window.fixture.limits'), [5], 'a scrollable first page near the top must not prefetch at rest');
  await js(`window.fixture.viewport().dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}))`);
  await waitFor('Boolean(window.fixture.release)', 'start prefetching on the first upward gesture');
  assert.deepEqual(await js('window.fixture.limits'), [5, 20]);
  await js('window.fixture.release()');
  // A clicked group near the lower edge must be visible as a whole. Otherwise
  // every subsequent turn scrolls the rail even though the expansion is fixed.
  await window.loadURL(url + '?short&count=200');
  await waitFor(`document.querySelector('[data-navigation-turn="turn-199"][aria-current="step"]')`, 'long short-turn conversation at latest');
  await delay(250);
  await js(`window.fixture.autoRelease=true; document.querySelector('.pudding-turn-navigation-scroll').scrollTop=240`);
  await waitFor(`document.querySelector('[data-navigation-group="turn-150"]')`, 'earlier group is mounted');
  await js(`(() => {const rail=document.querySelector('.pudding-turn-navigation-scroll'), target=document.querySelector('[data-navigation-group="turn-150"]');rail.scrollTop += target.getBoundingClientRect().bottom-rail.getBoundingClientRect().bottom+16;})()`);
  await waitFor(`(() => {const rail=document.querySelector('.pudding-turn-navigation-scroll'), target=document.querySelector('[data-navigation-group="turn-150"]');return target && Math.abs(target.getBoundingClientRect().bottom-rail.getBoundingClientRect().bottom+16)<1;})()`, 'clicked group is verified at the lower fade boundary');
  const lowerGroupPoint=await js(`(() => {const r=document.querySelector('[data-navigation-group="turn-150"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
  window.webContents.sendInputEvent({type:'mouseMove',...lowerGroupPoint});
  window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...lowerGroupPoint});
  window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...lowerGroupPoint});
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await waitFor(`window.fixture.atTurn('turn-150') && document.querySelector('[data-navigation-turn="turn-150"][aria-current="step"]')`, 'jump to the first turn in the lower-edge group');
  await delay(200);
  const expandedEdge = await js(`(() => {
    const rail=document.querySelector('.pudding-turn-navigation-scroll').getBoundingClientRect();
    return Array.from({length:10},(_,i)=>{const r=document.querySelector('[data-navigation-turn="turn-'+(150+i)+'"]')?.getBoundingClientRect();return {turn:150+i,top:r?.top,bottom:r?.bottom,visible:Boolean(r && r.top>=rail.top+16 && r.bottom<=rail.bottom-16)};});
  })()`);
  assert.ok(expandedEdge.every(turn=>turn.visible), 'the complete expanded group stays clear of both edge masks: '+JSON.stringify(expandedEdge));
  const stableRail = await js(`({scroll:document.querySelector('.pudding-turn-navigation-scroll').scrollTop,positions:Array.from(document.querySelectorAll('[data-navigation-turn]')).map(node=>({id:node.dataset.navigationTurn,top:node.getBoundingClientRect().top}))})`);
  await js(`document.querySelector('[data-navigation-turn="turn-159"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-159') && document.querySelector('[data-navigation-turn="turn-159"][aria-current="step"]')`, 'read the far edge of the same expanded group');
  assert.deepEqual(await js(`({scroll:document.querySelector('.pudding-turn-navigation-scroll').scrollTop,positions:Array.from(document.querySelectorAll('[data-navigation-turn]')).map(node=>({id:node.dataset.navigationTurn,top:node.getBoundingClientRect().top}))})`), stableRail, 'reading inside an expanded group cannot scroll the rail');
  // A bar click owns the final alignment even when its rows are short and
  // initially unmounted. Observe beyond the first successful paint: a stale
  // scroll-to-index correction must not move focus back into the previous page.
  await window.loadURL(url + '?short');
  await waitFor(`document.querySelector('[data-navigation-turn="turn-59"][aria-current="step"]')`, 'short transcript at latest');
  await js(`document.querySelector('[data-navigation-group="turn-20"]').click()`);
  await waitFor('Boolean(window.fixture.release)', 'short history request');
  assert.ok(await js(`Boolean(document.querySelector('[data-navigation-turn="turn-20"][aria-current="step"]'))`), 'requested short page expands immediately');
  await js('window.fixture.autoRelease=true;window.fixture.release()');
  await waitFor(`window.fixture.atTurn('turn-20')`, 'short target initially aligns');
  const shortFrames = await js(`new Promise(resolve=>{
    const frames=[],start=performance.now();
    const sample=()=>{const v=window.fixture.viewport(),row=v.querySelector('[data-transcript-turn-id="turn-20"]');
      frames.push({focus:document.querySelector('[aria-current="step"].pudding-turn-navigation-marker')?.getAttribute('data-navigation-turn'),
        offset:row?.getBoundingClientRect().top-v.getBoundingClientRect().top,readingLine:v.clientHeight*0.38});
      if(performance.now()-start<1200)requestAnimationFrame(sample);else resolve(frames);};sample();
  })`);
  fs.writeFileSync(path.join(output,'short-navigation.json'),JSON.stringify(shortFrames,null,2));
  assert.ok(shortFrames.every(frame=>frame.focus==='turn-20'), 'a settled short-turn jump must never select the preceding turn: '+JSON.stringify(shortFrames.at(-1)));
  assert.ok(shortFrames.every(frame=>Math.abs(frame.offset-frame.readingLine)<2), 'a settled short-turn jump must keep its reading-line alignment');
  await window.loadURL(url);
  assert.equal(window.webContents.getURL(), url);
  await waitFor(`document.querySelectorAll('[data-transcript-turn-id]').length > 0`, 'initial transcript');
  await delay(400);
  const results = [];
  for (const mode of ['idle', 'scrolling']) {
    await js(`(() => { const v=window.fixture.viewport(); v.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}));v.scrollTop=60; })()`);
    await waitFor('Boolean(window.fixture.release)', 'older history request');
    await delay(300);
    // Reposition after initial above-fold rows have mounted and been measured.
    await js('window.fixture.viewport().scrollTop = 60');
    await delay(300);
    if (mode === 'scrolling') {
      await js('window.fixture.viewport().scrollTop -= 1');
      await delay(20); // Response arrives while the virtualizer is still scrolling.
    }
    await js('window.fixture.watch()');
    const before = await js('window.fixture.sample()');
    await js('window.fixture.release()');
    await delay(500);
    const frames = await js('cancelAnimationFrame(window.fixture.raf);clearTimeout(window.fixture.timer);window.fixture.frames');
    const drift = Math.max(...frames.map(frame => frame.offset === null ? Infinity : Math.abs(frame.offset - before.offset)));
    fs.writeFileSync(path.join(output, mode + '.json'), JSON.stringify({ before, drift, frames }, null, 2));
    fs.writeFileSync(path.join(output, mode + '.png'), (await window.webContents.capturePage()).toPNG());
    console.info('[history-scroll]', JSON.stringify({ mode, drift, before, after: frames.at(-1), frames: frames.length }));
    results.push({mode,drift,before,frames});
  }
  for (const {mode,drift,before,frames} of results) {
    assert.ok(frames.length > 10, 'captured the pagination transition');
    assert.ok(drift < 2, mode + ': reading anchor must remain in place in every painted frame');
    assert.ok(frames.every(frame => frame.first === before.first && frame.jump), 'history loading must preserve the reading turn and never resume following');
  }
  for (const mode of ['reading', 'latest']) {
    if (mode === 'latest') {
      await js('window.fixture.viewport().scrollTop = window.fixture.viewport().scrollHeight');
      await waitFor('Math.abs(window.fixture.sample().bottom) < 2 && !window.fixture.sample().jump', 'following latest');
      await delay(300);
    }
    await js('window.fixture.anchorID = window.fixture.anchor().dataset.transcriptTurnId');
    const before = await js('window.fixture.sample()');
    // Resize at the start of a frame and sample at the next frame, before any
    // deferred row measurements. This checks the intervening paint without
    // mistaking layout between a React commit and ResizeObserver for a jump.
    const frames = await js(`(async () => {
      const main = document.querySelector('main'), original = main.getBoundingClientRect().width;
      const narrow = Math.min(original, 560), frames = [];
      const widths = Array.from({length:8}, (_,index) => original-(original-narrow)*index/7);
      for (const width of [...widths.slice(1), ...widths.slice(0,-1).reverse()]) {
        frames.push(await new Promise(resolve => requestAnimationFrame(() => {
          main.style.width = width+'px';
          requestAnimationFrame(() => resolve(window.fixture.sample()));
        })));
      }
      main.style.width = '';
      return frames;
    })()`);
    const drift = Math.max(...frames.map(frame => frame.offset === null ? Infinity : Math.abs(frame.offset-before.offset)));
    const bottomGap = Math.max(...frames.map(frame => Math.abs(frame.bottom)));
    fs.writeFileSync(path.join(output, 'resize-' + mode + '.json'), JSON.stringify({before,drift,bottomGap,frames}, null, 2));
    if (mode === 'reading') {
      assert.ok(drift < 2, 'pane resizing must retain the reading anchor in every painted frame');
      assert.ok(frames.every(frame => frame.first === before.first && frame.jump), 'pane resizing must not resume following');
    } else {
      assert.ok(bottomGap < 2, 'pane resizing must keep latest visible in every painted frame');
      assert.ok(frames.every(frame => !frame.jump), 'pane resizing must not flash the jump-to-latest button');
    }
    console.info('[history-resize]', JSON.stringify({mode,drift,bottomGap,frames:frames.length}));
  }
  assert.deepEqual(errors, []);
  // Reload to prove that the outline can navigate to history that has never
  // been loaded, using the production query/reveal/virtualizer chain.
  await window.loadURL(url);
  await waitFor(`document.querySelector('[data-navigation-group]') && document.querySelector('[data-navigation-turn="turn-59"][aria-current="step"]')`, 'outline with current turn');
  assert.deepEqual(await js('window.fixture.limits'), [5], 'outline must not load historical message pages');
  const beforeFirstJump = await js('window.fixture.viewport().scrollTop');
  const firstPoint = await js(`(() => {const r=document.querySelector('[data-navigation-group="turn-0"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:'mouseMove',...firstPoint});
  window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...firstPoint});
  window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...firstPoint});
  await waitFor('Boolean(window.fixture.release)', 'first-page click starts loading history');
  await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.ok(await js(`Boolean(document.querySelector('[data-navigation-turn="turn-0"][aria-current="step"]'))`), 'first-page click expands immediately, without moving the pointer or waiting for history');
  assert.equal(await js(`document.querySelectorAll('[data-navigation-turn]').length`),30,'the clicked group and complete neighbors fill the capped rail');
  await delay(500);
  assert.ok(await js(`Boolean(document.querySelector('[data-navigation-turn="turn-0"][aria-current="step"]'))`), 'pending history cannot revert the selected page');
  assert.ok(Math.abs(await js('window.fixture.viewport().scrollTop')-beforeFirstJump)<2,'body waits for history without jumping');
  await js('window.fixture.release()');
  await waitFor('window.fixture.limits.length===3 && Boolean(window.fixture.release)', 'first-page click requests the next page');
  await js('window.fixture.release()');
  await waitFor('window.fixture.limits.length===4 && Boolean(window.fixture.release)', 'first-page click requests the oldest page');
  await js('window.fixture.release()');
  await waitFor(`window.fixture.viewport().scrollTop<=1 && window.fixture.viewport().querySelector('[data-transcript-turn-id="turn-0"]')`, 'first turn reaches the top after history loads');
  assert.ok(await js(`Boolean(document.querySelector('[data-navigation-turn="turn-0"][aria-current="step"]'))`), 'selection stays on the first dot after loading');
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  // Clicking a page below selects its last turn; clicking one above selects
  // its first. Preview rows later in this test retain their exact targets.
  await js(`document.querySelector('[data-navigation-group="turn-40"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-49') && document.querySelector('[data-navigation-turn="turn-49"][aria-current="step"]')`, 'a lower page bar jumps to its last turn');
  await js(`document.querySelector('[data-navigation-group="turn-10"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-10') && document.querySelector('[data-navigation-turn="turn-10"][aria-current="step"]')`, 'an upper page bar jumps to its first turn');
  await window.loadURL(url);
  await waitFor(`document.querySelector('[data-navigation-turn="turn-59"][aria-current="step"]')`, 'reset after first-page click');
  const beforeBoundaryJump = await js('window.fixture.viewport().scrollTop');
  await js(`document.querySelector('[data-navigation-turn="turn-55"]').click()`);
  await waitFor('Boolean(window.fixture.release)', 'load context before the first loaded turn');
  assert.ok(Math.abs(await js('window.fixture.viewport().scrollTop') - beforeBoundaryJump) < 2, 'wait for leading history without jumping to the top');
  await js('window.fixture.release()');
  await waitFor(`window.fixture.atTurn('turn-55') && document.querySelector('[data-navigation-turn="turn-55"][aria-current="step"]')`, 'reveal the first previously loaded turn');
  await delay(300);
  const boundaryOffset = await js(`(() => {const v=window.fixture.viewport();return v.querySelector('[data-transcript-turn-id="turn-55"]').getBoundingClientRect().top-v.getBoundingClientRect().top;})()`);
  assert.ok(boundaryOffset > 100, 'leading history lets the target settle inside the reading area');
  await window.loadURL(url);
  await waitFor(`document.querySelector('[data-navigation-turn="turn-59"][aria-current="step"]')`, 'reset navigation fixture');
  const groupPoint = await js(`(() => { const r=document.querySelector('[data-navigation-group]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(groupPoint.x),y:Math.round(groupPoint.y)});
  await waitFor(`document.querySelector('.pudding-turn-navigation-preview')?.innerText.includes('第 5 轮问题')`, 'group hover preview');
  const markersBefore = await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(b=>({label:b.getAttribute('aria-label'),top:b.getBoundingClientRect().top}))`);
  await js('window.fixture.viewport().scrollTop -= 500');
  await delay(350);
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(b=>({label:b.getAttribute('aria-label'),top:b.getBoundingClientRect().top}))`), markersBefore, 'hover freezes marker geometry');
  fs.writeFileSync(path.join(output, 'navigation-group.png'), (await window.webContents.capturePage()).toPNG());
  const targetPoint = await js(`(() => {
    window.fixture.autoRelease=true;
    const r=Array.from(document.querySelectorAll('.pudding-turn-navigation-preview button')).find(b=>b.innerText.includes('第 5 轮问题')).getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(targetPoint.x),y:Math.round(targetPoint.y)});
  window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:Math.round(targetPoint.x),y:Math.round(targetPoint.y)});
  window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:Math.round(targetPoint.x),y:Math.round(targetPoint.y)});
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await waitFor(`window.fixture.atTurn('turn-5') && document.querySelector('[data-navigation-turn="turn-5"][aria-current="step"]')`, 'jump to unloaded turn and expand group');
  assert.deepEqual(await js('window.fixture.limits'), [5, 20, 20, 20], 'jump loads only the required history pages');
  const navigation = await js(`(() => {
    const viewport=window.fixture.viewport(), row=viewport.querySelector('[data-transcript-turn-id="turn-5"]');
    const active=document.querySelector('[aria-current="step"].pudding-turn-navigation-marker');
    return {offset:row.getBoundingClientRect().top-viewport.getBoundingClientRect().top,viewport:viewport.clientHeight,
      activeColor:getComputedStyle(active.firstElementChild).backgroundColor,grouped:active.hasAttribute('data-navigation-group')};
  })()`);
  assert.ok(navigation.offset >= 0 && navigation.offset < navigation.viewport / 2, 'target is in the reading area');
  assert.equal(navigation.grouped, false, 'settled current turn is a dot');
  await js(`window.fixture.viewport().scrollTop=0`);
  await waitFor(`window.fixture.viewport().scrollTop<=1 && document.querySelector('[data-navigation-turn="turn-0"][aria-current="step"]')`, 'the real history start always selects the first dot');
  assert.ok(await js(`(() => {
    const v=window.fixture.viewport(), first=v.querySelector('[data-transcript-turn-id="turn-0"]');
    return first.getBoundingClientRect().bottom-v.getBoundingClientRect().top < v.clientHeight*0.38;
  })()`), 'short first turn ends above the normal reading line');
  await js(`window.fixture.viewport().scrollTop=100`);
  await waitFor(`document.querySelector('[data-navigation-turn="turn-1"][aria-current="step"]')`, 'leaving the top resumes normal reading focus');
  await js(`document.querySelector('[data-navigation-turn="turn-5"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-5') && document.querySelector('[data-navigation-turn="turn-5"][aria-current="step"]')`, 'restore the reading position after the top boundary check');
  const expandedBefore = await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(b=>({label:b.getAttribute('aria-label'),top:b.getBoundingClientRect().top}))`);
  const edgePoint = await js(`(() => { const r=document.querySelector('[data-navigation-turn="turn-9"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(edgePoint.x),y:Math.round(edgePoint.y)});
  window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:Math.round(edgePoint.x),y:Math.round(edgePoint.y)});
  window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:Math.round(edgePoint.x),y:Math.round(edgePoint.y)});
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await waitFor(`window.fixture.atTurn('turn-9') && document.querySelector('[data-navigation-turn="turn-9"][aria-current="step"]')`, 'select the edge of the expanded page');
  await delay(400);
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(b=>({label:b.getAttribute('aria-label'),top:b.getBoundingClientRect().top}))`), expandedBefore, 'selecting an expanded edge dot preserves every marker after leaving the rail');
  await js(`document.querySelector('[data-navigation-turn="turn-15"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-15') && document.querySelector('[data-navigation-turn="turn-15"][aria-current="step"]')`, 'cross a ten-turn boundary inside the expanded window');
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(b=>({label:b.getAttribute('aria-label'),top:b.getBoundingClientRect().top}))`), expandedBefore, 'expanded neighbors stay fixed across group boundaries');
  await js(`document.querySelector('[data-navigation-turn="turn-5"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-5') && document.querySelector('[data-navigation-turn="turn-5"][aria-current="step"]')`, 'return within the same expanded window');
  // A hidden macOS window can change activeElement without firing focus events.
  // Keep keyboard navigation inside the fixture without taking desktop focus.
  window.webContents.debugger.attach();
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await js(`document.querySelector('[data-navigation-turn="turn-5"]').focus()`);
  await waitFor(`document.querySelector('.pudding-turn-navigation-preview')?.innerText.includes('第 5 轮的历史回复')`, 'single turn answer preview');
  await js(`document.documentElement.classList.add('dark')`);
  await delay(100);
  fs.writeFileSync(path.join(output, 'navigation-dark.png'), (await window.webContents.capturePage()).toPNG());
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(`!document.querySelector('.pudding-turn-navigation-preview')`, 'Escape closes preview');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Down'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Down'});
  await waitFor(`document.activeElement?.getAttribute('data-navigation-turn') === 'turn-6'`, 'keyboard moves to the next turn');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Right'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Right'});
  await waitFor(`Boolean(document.activeElement?.closest('.pudding-turn-navigation-preview'))`, 'keyboard enters the preview');
  // Arrows only indicate rail overflow. Browsing the rail cannot scroll the transcript.
  await js(`document.activeElement.blur(); document.querySelector('main').style.height='340px'`);
  await waitFor(`document.querySelector('.pudding-turn-navigation-scroll')?.dataset.overflowBottom === 'true'`, 'scrollable rail in a short pane');
  assert.equal(await js(`document.querySelectorAll('button.pudding-turn-navigation-pager').length`), 0, 'scroll hints are not buttons');
  const beforeRailScroll = await js(`window.fixture.viewport().scrollTop`);
  const railWheelPoint=await js(`(() => {const r=document.querySelector('.pudding-turn-navigation-scroll').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
  window.webContents.sendInputEvent({type:'mouseMove',...railWheelPoint});
  window.webContents.sendInputEvent({type:'mouseWheel',...railWheelPoint,deltaY:-1000,deltaX:0});
  await waitFor(`document.querySelector('[data-navigation-group="turn-50"]') && document.querySelector('.pudding-turn-navigation-scroll').dataset.overflowTop === 'true'`, 'scroll to later groups');
  assert.equal(await js(`window.fixture.viewport().scrollTop`), beforeRailScroll, 'rail scrolling preserves the transcript');
  await delay(250);
  assert.ok(await js(`document.querySelector('.pudding-turn-navigation-scroll').scrollTop > 0`), 'alignment must not undo manual navigation scrolling');
  assert.equal(await js(`getComputedStyle(document.querySelector('.pudding-turn-navigation-scroll')).getPropertyValue('--navigation-mask-top').trim()`), 'transparent', 'overflow edge fades under a mask');
  await js(`document.querySelector('[data-navigation-group="turn-50"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-59') && document.querySelector('[data-navigation-turn="turn-59"][aria-current="step"]')`, 'clicking a later group jumps to its last turn');
  await js(`document.querySelector('.pudding-turn-navigation-scroll').scrollTop=0`);
  await waitFor(`document.querySelector('[data-navigation-group="turn-0"]')`, 'scroll to earlier groups');
  await js(`document.querySelector('[data-navigation-group="turn-0"]').click()`);
  await waitFor(`window.fixture.atTurn('turn-0') && document.querySelector('[data-navigation-turn="turn-0"][aria-current="step"]')`, 'clicking an earlier group jumps to its first turn');
  await js(`document.querySelector('main').style.height='640px'`);
  await delay(300);
  // Very long conversations retain ten-turn pages and a bounded visible rail.
  await js(`document.activeElement.blur(); window.fixture.client.setQueryData(['session','history-fixture','turn-outline'],previous=>({turns:[
    ...previous.turns,...Array.from({length:9940},(_,i)=>({id:'turn-'+(i+60),createdAt:'2026-09-15T00:00:00Z',prompt:'Outline '+(i+60),answer:''}))
  ]}))`);
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await delay(500);
  const beforeLongPreview = await js('window.fixture.viewport().scrollTop');
  const lastPageStart = await js(`(() => {const b=Array.from(document.querySelectorAll('[data-navigation-group]')).at(-1);b.focus();return Number(b.getAttribute('data-navigation-group').slice(5));})()`);
  await waitFor(`Boolean(document.querySelector('.pudding-turn-navigation-preview [role="menu"]'))`, 'fixed page preview');
  await delay(150);
  fs.writeFileSync(path.join(output, 'navigation-page-dark.png'), (await window.webContents.capturePage()).toPNG());
  await js(`document.documentElement.classList.remove('dark')`);
  await delay(100);
  fs.writeFileSync(path.join(output, 'navigation-page-light.png'), (await window.webContents.capturePage()).toPNG());
  await js(`document.documentElement.classList.add('dark')`);
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Right'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Right'});
  await waitFor(`document.activeElement?.getAttribute('role') === 'menu'`, 'keyboard enters page');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'End'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'End'});
  await waitFor(`document.querySelector('.pudding-turn-navigation-preview')?.innerText.includes('Outline ${lastPageStart + 9}')`, 'last turn of a ten-turn page');
  assert.ok(await js(`document.querySelectorAll('.pudding-turn-navigation-preview button').length <= 10`), 'a preview never combines pages');
  assert.ok(await js(`document.querySelectorAll('.pudding-turn-navigation-marker').length <= Math.ceil(document.querySelector('.pudding-turn-navigation-scroll').clientHeight/10)+4`), 'long histories keep a bounded rail');
  assert.equal(await js('window.fixture.viewport().scrollTop'), beforeLongPreview, 'browsing a distant group preview does not move the reading position');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(`!document.querySelector('.pudding-turn-navigation-preview')`, 'close distant preview before rail keyboard navigation');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'End'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'End'});
  await waitFor(`document.activeElement?.getAttribute('data-navigation-group') === 'turn-9990'`, 'End reaches the virtualized end of the navigation');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Home'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Home'});
  await waitFor(`document.activeElement?.getAttribute('data-navigation-turn') === 'turn-0'`, 'Home returns to the virtualized start without moving the transcript');
  assert.equal(await js('window.fixture.viewport().scrollTop'), beforeLongPreview, 'keyboard browsing leaves the transcript in place');
  await js(`window.fixture.viewport().scrollTop=window.fixture.viewport().scrollHeight`);
  await waitFor(`document.querySelector('[data-navigation-group][aria-current="step"]')`, 'reading moves into a collapsed group while the rail is frozen');
  const currentShapes = await js(`Array.from(document.querySelector('.pudding-turn-navigation-marker[aria-current="step"]').children).map(node=>{
    const r=node.getBoundingClientRect();return {width:r.width,height:r.height};
  }).filter(r=>r.width>0&&r.height>0)`);
  assert.equal(currentShapes.length, 1, 'current marker must not draw a dot on top of a group bar');
  assert.ok(Math.abs(currentShapes[0].width-currentShapes[0].height) < 1, 'current marker remains a dot');
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(`!document.querySelector('.pudding-turn-navigation-preview') && document.querySelector('[data-navigation-turn="turn-59"][aria-current="step"]')`, 'closing a preview releases its old expanded page even while its button keeps focus');
  // A reader's upward wheel gesture also releases follow-latest.
  await js(`(() => {
    const viewport=window.fixture.viewport();
    viewport.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}));
    viewport.scrollTop=0;
  })()`);
  await waitFor(`document.querySelector('[data-navigation-turn="turn-0"][aria-current="step"]')`, 'scrolling to the other end expands the current page after preview dismissal');
  await js(`window.fixture.viewport().scrollTop=window.fixture.viewport().scrollHeight`);
  await waitFor(`document.querySelector('[data-navigation-turn="turn-59"][aria-current="step"]')`, 'scrolling back restores the current page without a stale block of dots');
  const barGeometry = `(() => {
    const marker=Array.from(document.querySelectorAll('[data-navigation-group]')).find(node=>{const r=node.getBoundingClientRect(),s=document.querySelector('.pudding-turn-navigation-scroll').getBoundingClientRect();return r.top>=s.top+16 && r.bottom<=s.bottom-16});
    const r=marker.firstElementChild.getBoundingClientRect();
    return {width:r.width,height:r.height,x:r.x+r.width/2,y:r.y+r.height/2,slots:Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(node=>node.getBoundingClientRect().top)};
  })()`;
  assert.ok(await js(`document.querySelector('.pudding-turn-navigation').getBoundingClientRect().height <= 440`), 'the rail has a fixed maximum height even in tall windows');
  await js(`document.activeElement?.blur()`);
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await delay(150);
  assert.ok(await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-pager')).every(node=>getComputedStyle(node).opacity==='0')`), 'scroll hints are hidden while idle');
  const idleActiveColor=await js(`getComputedStyle(document.querySelector('[aria-current="step"] > span')).backgroundColor`);
  fs.writeFileSync(path.join(output,'navigation-idle.png'),(await window.webContents.capturePage()).toPNG());
  const beforeBar=await js(barGeometry);
  window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(beforeBar.x),y:Math.round(beforeBar.y)});
  await waitFor(`Math.abs((${barGeometry}).width-6)<0.01`, 'hover widens a bar');
  const afterBar=await js(barGeometry);
  // The bar can be within its width tolerance before the opacity transition finishes.
  await waitFor(`(() => {
    const hints = Array.from(document.querySelectorAll('.pudding-turn-navigation-pager'));
    return hints.length > 0 && hints.every(node => getComputedStyle(node).opacity === '1');
  })()`, 'hover reveals available scroll hints');
  assert.notEqual(await js(`getComputedStyle(document.querySelector('[aria-current="step"] > span')).backgroundColor`),idleActiveColor,'the active dot brightens with the whole navigation');
  fs.writeFileSync(path.join(output,'navigation-hover.png'),(await window.webContents.capturePage()).toPNG());
  assert.equal(afterBar.height,beforeBar.height,'bar hover never grows vertically');
  assert.deepEqual(afterBar.slots,beforeBar.slots,'bar hover never changes marker positions');
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await waitFor(`!document.querySelector('.pudding-turn-navigation-preview')`, 'leave bar hover');
  const dotGeometry = `(() => {
    const current=document.querySelector('[data-navigation-turn="turn-59"]'), dot=current.firstElementChild.getBoundingClientRect();
    const ordinary=document.querySelector('[data-navigation-turn]:not([aria-current])').firstElementChild.getBoundingClientRect();
    return {diameter:dot.width,ordinaryDiameter:ordinary.width,center:{x:dot.x+dot.width/2,y:dot.y+dot.height/2},
      railHeight:document.querySelector('.pudding-turn-navigation').getBoundingClientRect().height,
      slots:Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(node=>{const r=node.getBoundingClientRect();return {top:r.top,height:r.height}})};
  })()`;
  const beforeHover=await js(dotGeometry);
  assert.equal(beforeHover.diameter,6,'current dot has an even diameter');
  assert.equal(beforeHover.ordinaryDiameter,beforeHover.diameter,'current and ordinary dots have the same size');
  window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(beforeHover.center.x),y:Math.round(beforeHover.center.y)});
  await waitFor(`document.querySelector('[data-navigation-turn="turn-59"]').firstElementChild.getBoundingClientRect().width>7.99`, 'hover enlarges only the circle');
  const afterHover=await js(dotGeometry);
  assert.ok(Math.abs(afterHover.center.x-beforeHover.center.x)<0.01 && Math.abs(afterHover.center.y-beforeHover.center.y)<0.01,'hover enlargement retains the circle center');
  assert.deepEqual(afterHover.slots,beforeHover.slots,'hover enlargement leaves every marker slot unchanged');
  assert.equal(afterHover.railHeight,beforeHover.railHeight,'hover enlargement never changes rail height');
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await waitFor(`document.querySelector('[data-navigation-turn="turn-59"]').firstElementChild.getBoundingClientRect().width===6 && !document.querySelector('.pudding-turn-navigation-preview')`, 'leaving hover restores the normal dot and closes the preview');
  const dotSpacing = await js(`(() => {
    const dots=Array.from(document.querySelectorAll('[data-navigation-turn]'));
    return dots[1].getBoundingClientRect().top-dots[0].getBoundingClientRect().top;
  })()`);
  assert.ok(dotSpacing < 15, 'individual turns use compact spacing');
  await js(`document.querySelector('main').style.width='940px'`);
  await waitFor(`getComputedStyle(document.querySelector('.pudding-turn-navigation')).visibility === 'visible'`, 'navigation fits when the natural gutter has room');
  await js(`document.querySelector('main').style.width='420px'`);
  await waitFor(`getComputedStyle(document.querySelector('.pudding-turn-navigation')).visibility === 'hidden' && !document.querySelector('.pudding-turn-navigation-preview')`, 'hide navigation and preview when the text gutter is too narrow');
  fs.writeFileSync(path.join(output, 'navigation-narrow.png'), (await window.webContents.capturePage()).toPNG());
  await js(`document.querySelector('main').style.width=''`);
  await waitFor(`getComputedStyle(document.querySelector('.pudding-turn-navigation')).visibility === 'visible'`, 'restore navigation when the text gutter has room');

  // A topic marker restarts ten-turn grouping even in the middle of an old
  // page. The outline is independent of body loading, as in a real long chat.
  await js(`(() => {
    const previous=window.fixture.client.getQueryData(['session','history-fixture','turn-outline']).turns;
    window.fixture.outline=previous.slice(0,301).map((turn,i)=>({...turn,topicTitle:i===95?'主题 A':i===295?'主题 B':undefined}));
    window.fixture.client.setQueryData(['session','history-fixture','turn-outline'],{turns:window.fixture.outline});
    document.activeElement?.blur();
  })()`);
  await waitFor(`document.querySelector('[data-navigation-group="turn-90"]')?.getAttribute('aria-label').includes('91–95')`, 'unclassified history ends with a five-turn group');
  await js(`document.querySelector('[data-navigation-group="turn-95"]').focus()`);
  await waitFor(`document.querySelector('.pudding-turn-navigation-preview')?.innerText.includes('主题 A')`, 'topic title appears in the first group');
  assert.equal(await js(`document.querySelectorAll('.pudding-turn-navigation-preview [role="menuitem"]').length`),10,'topic preview shows exactly one ten-turn group');
  assert.equal(await js(`document.querySelectorAll('.pudding-turn-navigation-preview button:not([role="menuitem"])').length`),0,'long topics have no nested page controls');
  assert.ok(await js(`document.querySelector('[data-navigation-group="turn-105"]')?.getAttribute('aria-label').includes('主题 A')`),'long topic continues as another separate bar');
  await delay(150);
  fs.writeFileSync(path.join(output,'navigation-topic.png'),(await window.webContents.capturePage()).toPNG());
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
  await waitFor(`!document.querySelector('.pudding-turn-navigation-preview')`,'close topic preview');
  await js(`(() => {
    document.activeElement?.blur();
    window.fixture.outline=window.fixture.outline.map((turn,i)=>({...turn,topicTitle:i===25?'主题 A':i===225?'主题 B':undefined}));
    window.fixture.client.setQueryData(['session','history-fixture','turn-outline'],{turns:window.fixture.outline});
  })()`);
  await waitFor(`document.querySelector('[data-navigation-group="turn-35"]')?.getAttribute('aria-label').includes('主题 A')`,'topic boundaries refresh without changing turn count');
  await js(`document.querySelector('[data-navigation-group="turn-35"]').click()`);
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await waitFor(`window.fixture.atTurn('turn-35') && document.querySelector('[data-navigation-turn="turn-35"][aria-current="step"]')`,'topic group jumps to its first turn when above the reader');
  const topicMarkers=await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(b=>({label:b.getAttribute('aria-label'),top:b.getBoundingClientRect().top}))`);
  assert.equal(await js(`document.querySelectorAll('[data-navigation-turn]').length`),10,'only the active topic group expands');
  await js(`document.querySelector('[data-navigation-turn="turn-40"]').click()`);
  window.webContents.sendInputEvent({type:'mouseMove',x:700,y:100});
  await waitFor(`window.fixture.atTurn('turn-40') && document.querySelector('[data-navigation-turn="turn-40"][aria-current="step"]')`,'move within a topic group');
  await delay(250);
  assert.deepEqual(await js(`Array.from(document.querySelectorAll('.pudding-turn-navigation-marker')).map(b=>({label:b.getAttribute('aria-label'),top:b.getBoundingClientRect().top}))`),topicMarkers,'within-group navigation preserves every marker');
  assert.deepEqual(errors, []);
  window.webContents.debugger.detach();
  await window.loadURL(url);
  await waitFor("window.fixture?.viewport()?.scrollTop > 500 && !window.fixture.sample().jump", "long transcript at latest for touch gestures");
  await verifyMobileJump();
  await verifyTouchReading(url);
  console.info('PASS history pagination, pane resizing, navigation previews, frozen markers and unloaded-turn jump. Artifacts: ' + output);
}
async function verifyTouchReading(url) {
  window.setContentSize(390, 760);
  // Exercise the virtualizer's iOS branch with Chromium's real touch input.
  window.webContents.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148');
  const driver = window.webContents.debugger;
  driver.attach();
  const touch = (type, y) => driver.sendCommand('Input.dispatchTouchEvent', {
    type, touchPoints: y === undefined ? [] : [{ x: 180, y }],
  });
  const load = async query => {
    await window.loadURL(url + query + '&preloaded');
    await driver.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true });
    await waitFor('window.fixture?.viewport()?.scrollTop > 500 && !window.fixture.sample().jump', 'narrow transcript at latest');
  };
  const beginWatch = async () => {
    await js('window.fixture.watch()');
    return js('window.fixture.sample()');
  };
  const finishWatch = async (before, expectedOffset, label) => {
    const frames = await js('cancelAnimationFrame(window.fixture.raf);clearTimeout(window.fixture.timer);window.fixture.frames');
    const drift = Math.max(...frames.map(frame => frame.offset === null ? Infinity : Math.abs(frame.offset - before.offset)));
    assert.ok(drift < 2, label + ' moved visible content by ' + drift + 'px');
    assert.ok(frames.every(frame => frame.jump), label + ' resumed following latest');
    assert.notEqual(frames.at(-1).scroll, expectedOffset, label + ' must exercise a real offset correction');
    return drift;
  };
  try {
    for (const cards of [false, true]) {
      await load('?short&count=20' + (cards ? '&cards' : ''));
      assert.equal(await js('Boolean(window.fixture.viewport().querySelector("article[data-transcript-message-role=user]"))'), cards);
      const startingOffset = await js('window.fixture.viewport().scrollTop');
      for (let swipe = 0; swipe < 3; swipe++) {
        await touch('touchStart', 36);
        for (const y of [90, 160, 220, 300, 370]) {
          await touch('touchMove', y);
          await delay(35);
        }
        // Hold until the finger motion has completely stopped, then look for
        // any visible movement from late measurement corrections.
        await delay(220);
        const before = await beginWatch();
        await touch('touchEnd');
        await delay(420);
        const drift = await finishWatch(before, before.scroll, cards ? 'files in older turns' : 'older text turns');
        console.info('[touch-reading]', JSON.stringify({ cards, swipe, drift }));
      }
      assert.ok(await js('window.fixture.viewport().scrollTop') < startingOffset - 500, 'touch scroll can read earlier turns');
    }

    await load('?short&count=20');
    await touch('touchStart', 36);
    await touch('touchMove', 150);
    // Drive the native offset to the history boundary while the finger is
    // still down, so any padding left by earlier estimates stays observable.
    for (const offset of [1920, 1280, 640, 320, 160, 0]) {
      await js(`window.fixture.viewport().scrollTop = ${offset}`);
      await delay(70);
    }
    await waitFor(`(() => {
      const viewport=window.fixture.viewport(), first=viewport.querySelector('[data-transcript-turn-id="turn-0"]');
      return first && first.getBoundingClientRect().top - viewport.getBoundingClientRect().top < 50;
    })()`, 'the first turn remains visible before touch release');
    await touch('touchEnd');

    await load('?short&count=40&cards');
    await js(`(() => {
      const viewport=window.fixture.viewport();
      viewport.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}));
      viewport.scrollTop=60;
    })()`);
    await waitFor('Boolean(window.fixture.release)', 'request for earlier turns');
    await delay(220);
    await js('window.fixture.viewport().scrollTop = 60');
    await delay(220);
    await touch('touchStart', 200);
    const before = await beginWatch();
    await js('window.fixture.release()');
    await delay(230);
    assert.equal(await js('window.fixture.viewport().scrollTop'), before.scroll, 'prepending a page during touch must preserve the native offset');
    await touch('touchEnd');
    await delay(420);
    const drift = await finishWatch(before, before.scroll, 'history page arriving during touch');
    assert.ok(await js('window.fixture.viewport().scrollTop') > before.scroll + 1000, 'earlier page becomes reachable after the gesture');
    console.info('[touch-history-page]', JSON.stringify({ drift }));
  } finally {
    driver.detach();
  }
}
async function verifyMobileJump() {
  // Start a compositor fling, then activate the button without a second tap
  // incidentally cancelling it. Observe offsets before the app's scroll handler.
  const debuggerAPI = window.webContents.debugger;
  debuggerAPI.attach();
  const touch = (type, y) => debuggerAPI.sendCommand('Input.dispatchTouchEvent', {
    type, touchPoints: y === undefined ? [] : [{ x: 350, y }],
  });
  const swipe = async () => {
    await touch('touchStart', 150);
    for (const y of [200, 260, 320, 380]) {
      await touch('touchMove', y);
      await delay(8);
    }
    await touch('touchEnd');
  };
  try {
    await debuggerAPI.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:true});
    const jumpDuringFling = async motion => {
      await debuggerAPI.sendCommand('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: motion }],
      });
      await swipe();
      return js(`(async () => {
      const viewport = window.fixture.viewport();
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const lift = viewport.scrollTop, start = performance.now();
      while (viewport.scrollTop >= lift - 5) {
        await frame();
        if (!document.querySelector('[data-transcript-jump-latest]') || viewport.scrollTop === 0) throw Error('no active fling');
        if (performance.now() - start > 1000) throw Error('no momentum after lift');
      }
      const gap = () => viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      const initial = gap(), gaps = [];
      document.querySelector('[data-transcript-jump-latest]').click();
      const onScroll = event => { if (event.target === viewport) gaps.push(gap()); };
      document.addEventListener('scroll', onScroll, true);
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        while (gap() >= 2 && performance.now() - start < 1000) { await frame(); gaps.push(gap()); }
      }
      const settled = gaps.length;
      for (let i=0; i<20; i++) { await frame(); gaps.push(gap()); }
      document.removeEventListener('scroll', onScroll, true);
      return { initial, gaps, settled };
    })()`);
    };
    // Reduced motion jumps immediately. The default smooth jump must cancel
    // momentum too, moving only toward the latest turn until it settles.
    const smooth = await jumpDuringFling('no-preference');
    assert.ok(smooth.gaps.some(gap => gap > 2 && gap < smooth.initial), 'smooth jump has intermediate frames');
    assert.ok(smooth.gaps.every((gap, i) => gap <= (smooth.gaps[i-1] ?? smooth.initial) + 1), 'smooth jump never drifts backwards: '+smooth.gaps);
    assert.ok(smooth.gaps.slice(smooth.settled).every(gap => Math.abs(gap) < 2), 'smooth jump stays at latest: '+smooth.gaps);
    // The immediate drag below targets the thumb at its final position.
    const instant = await jumpDuringFling('reduce');
    assert.ok(instant.gaps.every(gap => Math.abs(gap) < 2), 'no residual fling offsets after jump: '+instant.gaps);
    await swipe();
    await waitFor('window.fixture.sample().bottom >= 100 && window.fixture.sample().jump', 'a fresh swipe can read history');
    await debuggerAPI.sendCommand('Emulation.setTouchEmulationEnabled', {enabled:false});

    // Force a real draggable scrollbar even on hosts using overlay scrollbars.
    const thumb = await js(`(async () => {
      const style = document.createElement('style');
      style.textContent = '.pudding-transcript-viewport{scrollbar-color:auto!important}.pudding-transcript-viewport::-webkit-scrollbar{width:16px!important}.pudding-transcript-viewport::-webkit-scrollbar-thumb{min-height:40px;background:#888!important}.pudding-transcript-viewport::-webkit-scrollbar-button{display:none}';
      document.head.append(style);
      await new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const v = window.fixture.viewport(), r = v.getBoundingClientRect();
      document.querySelector('[data-transcript-jump-latest]').click();
      return {x:Math.floor(r.right-8), y:Math.floor(r.bottom-16)};
    })()`);
    const mouse = (type, y, buttons) => debuggerAPI.sendCommand('Input.dispatchMouseEvent', {
      type, x:thumb.x, y, button:'left', buttons, clickCount:1,
    });
    for (const hold of [0, 300]) {
      if (hold) {
        await js(`document.querySelector('[data-transcript-jump-latest]').click()`);
        await waitFor('window.fixture.sample().bottom < 2 && !window.fixture.sample().jump', 'reset before held drag');
      }
      await mouse('mousePressed', thumb.y, 1);
      if (hold) await delay(hold);
      for (let dy=20; dy<=100; dy+=20) { await mouse('mouseMoved', thumb.y-dy, 1); await delay(12); }
      await mouse('mouseReleased', thumb.y-100, 0);
      await waitFor('window.fixture.sample().bottom >= 100 && window.fixture.sample().jump', 'scrollbar drag after ' + hold + 'ms hold reads history');
    }
  } finally {
    debuggerAPI.detach();
  }
}
app.whenReady().then(run).then(() => finish(0), error => { console.error(error); return finish(1); });
async function finish(code) {
  window?.destroy();
  await vite?.close();
  app.exit(code);
}
