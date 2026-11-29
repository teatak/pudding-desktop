// Production TranscriptView, virtualizer and reset history in source Electron.
// Isolated controlled history; no daemon, model, user profile or installed app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {app, BrowserWindow} = require('electron');
const repo = path.resolve(__dirname, '../..');
// Vite resolves HTML inputs through realpath; keep its root on the same path
// when macOS exposes the temporary directory through the /var symlink.
const output = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-subagent-reset-')));
app.setPath('userData', path.join(output, 'user-data'));
let window;
const errors = [], checks = [];
const js = source => window.webContents.executeJavaScript(source, true);
const frame = () => js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const fixture = `
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {createRootRoute,createRoute,createRouter,createMemoryHistory,RouterProvider} from '@tanstack/react-router';
import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
import {TranscriptView} from '/src/components/transcript/TranscriptView.tsx';
import {useTranscriptViewModel} from '/src/components/transcript/useTranscriptViewModel.ts';
import {setLocale} from '/src/i18n/index.ts';
import '/src/styles.css';
const h=React.createElement, at='2026-10-15T00:00:00Z', id='reset-fixture';
const message=(turn,role,text)=>({id:turn+'-'+role,turnID:turn,sessionID:id,role,kind:'text',text,parts:[{type:'text',text}],createdAt:at,turnIndex:1});
const turn=(tid,text)=>({id:tid,sessionID:id,clientMessageID:tid,status:'completed',createdAt:at,updatedAt:at,messages:[message(tid,'user',text),message(tid,'assistant','Result: '+text)]});
const reset=tid=>({id:tid,sessionID:id,clientMessageID:tid,status:'completed',createdAt:at,updatedAt:at,messages:[{...message(tid,'summary','Subagent context reset'),kind:'summary',metadata:{subagent_reset:{version:1,parent_session_id:'parent',parent_turn_id:'request',call_id:tid,expected_turn_id:'old-24',request_hash:'controlled'}}}]});
const old=Array.from({length:24},(_,i)=>turn('old-'+String(i+1).padStart(2,'0'),'PRE_RESET_HISTORY '+(i+1)));
const initial=[...old,reset('reset-1'),turn('fresh-1','FRESH_CONTEXT_TASK')];
const client=new QueryClient({defaultOptions:{queries:{enabled:false,retry:false},mutations:{retry:false}}});
window.fixture={historyLoads:0,resetNumber:1,original:JSON.stringify(initial)};
function Fixture(){
 const [turns,setTurns]=useState(initial),[reveal,setReveal]=useState(),[jump,setJump]=useState(0);
 const view=useTranscriptViewModel({sessionID:id,sessionRunning:false,turns,assistantOverlays:[],pendingUsers:[]});
 Object.assign(window.fixture,{
  locale:setLocale,
  reveal:tid=>setReveal({sessionID:id,turnID:tid,serial:Date.now(),messageRole:'user'}),
  latest:()=>{setReveal(undefined);setJump(n=>n+1)},
  reset:()=>{const n=++window.fixture.resetNumber;setReveal(undefined);setTurns(previous=>[...previous,reset('reset-'+n),turn('fresh-'+n,'NEW_CONTEXT_'+n)])},
  current:()=>JSON.stringify(turns),
 });
 return h('main',{className:'pudding-chat-pane bg-background',style:{height:'100vh',display:'flex',flexDirection:'column'}},
  h('div',{className:'pudding-conversation relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background',style:{'--pudding-composer-overlay-height':'0px'}},
   h(TranscriptView,{turns:view.turnVMs,hasItems:true,hasMoreHistory:true,isError:false,isFetchingNextPage:false,isLoading:false,isLoadingHistory:false,isPending:false,newMessageCount:0,showJumpLatest:false,searchSlot:'primary',searchState:{terms:[]},sessionID:id,token:'fixture',jumpLatestSignal:jump,turnReveal:reveal,onTurnRevealComplete:()=>setReveal(undefined),onJumpLatest:()=>setJump(n=>n+1),onLoadHistory:()=>{window.fixture.historyLoads++}})),
  h('textarea',{'aria-label':'Fixture draft',defaultValue:'PRESERVED_DRAFT',style:{height:50,flexShrink:0}}));
}
setLocale('en');
const root=createRootRoute(),index=createRoute({getParentRoute:()=>root,path:'/',component:Fixture});
const router=createRouter({routeTree:root.addChildren([index]),history:createMemoryHistory({initialEntries:['/']})});
createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(TooltipProvider,null,h(RouterProvider,{router}))));
`;
async function waitFor(source, label) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, [], 'renderer errors');
    if (await js(source)) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('Timed out: ' + label);
}
async function click(selector) {
  const point = await js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;return {x:Math.round(x),y:Math.round(y),hit:e.contains(document.elementFromPoint(x,y))}})()`);
  assert.ok(point.hit, 'real pointer can reach '+selector);
  for (const type of ['mouseMove','mouseDown','mouseUp']) window.webContents.sendInputEvent({type,x:point.x,y:point.y,button:'left',clickCount:1});
  await frame();
}
async function build() {
  const input = path.join(output, 'index.html');
  const webSource = path.join(repo, 'web/src').replaceAll('\\','/');
  fs.symlinkSync(path.join(repo,'web/node_modules'),path.join(output,'node_modules'),'junction');
  fs.writeFileSync(input,'<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="root"></div><script type="module" src="/__reset.js"></script></body></html>');
  const {build} = await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
  await build({root:output,configFile:path.join(repo,'web/vite.config.ts'),base:'./',publicDir:false,logLevel:'warn',
    build:{outDir:path.join(output,'build'),rollupOptions:{input}},
    plugins:[{name:'subagent-reset-fixture',enforce:'pre',
      resolveId:id=>id==='/__reset.js'?'\0reset-fixture':id.startsWith('/src/')?webSource+id.slice(4):undefined,
      load:id=>id==='\0reset-fixture'?fixture:id===webSource+'/styles.css'?fs.readFileSync(id,'utf8')+'\n@source "'+webSource+'";\n':undefined,
    }],
  });
}
async function run() {
  const binary = process.platform==='win32'?'electron.exe':process.platform==='darwin'?'Electron.app/Contents/MacOS/Electron':'electron';
  assert.equal(fs.realpathSync(process.execPath).toLowerCase(),fs.realpathSync(path.join(repo,'web/node_modules/electron/dist',binary)).toLowerCase(),'use source Electron from this checkout');
  await build();
  window=new BrowserWindow({width:1100,height:800,show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message)});
  window.showInactive();
  await window.loadFile(path.join(output,'build/index.html'));
  const button='[data-subagent-context-reset] button';
  await waitFor('!!window.fixture?.current && !!document.querySelector("[data-subagent-context-reset] button")','real virtualized transcript loaded');
  for(const locale of ['zh-CN','zh-TW','en']) for(const dark of [false,true]) for(const width of [1100,380]) {
    window.setContentSize(width,700);
    await js(`window.fixture.locale(${JSON.stringify(locale)});document.documentElement.classList.toggle('dark',${dark});window.fixture.latest()`);
    await frame();
    await waitFor('!!document.querySelector("[data-subagent-context-reset] button")','collapsed marker reachable');
    assert.equal(await js(`document.querySelector(${JSON.stringify(button)}).getAttribute('aria-expanded')`),'false');
    assert.equal(await js('document.body.textContent.includes("PRE_RESET_HISTORY")'),false,'old tasks are not in the rendered list');
    assert.equal(await js('window.fixture.historyLoads'),0,'collapsed history does not auto-page');
    assert.equal(await js('document.documentElement.scrollWidth>innerWidth'),false,'no horizontal overflow');
    await click(button);
    await waitFor('!!document.querySelector("[data-transcript-turn-id^=old-]")','history expands through the real virtualizer');
    await waitFor(`!!document.querySelector(${JSON.stringify(button)})`,'expanded marker retained');
    assert.equal(await js(`document.querySelector(${JSON.stringify(button)}).getAttribute('aria-expanded')`),'true');
    await click(button);
    await waitFor('!document.querySelector("[data-transcript-turn-id^=old-]")','history collapses');
    assert.equal(await js('document.querySelector("textarea").value'),'PRESERVED_DRAFT');
    checks.push(locale+'/'+(dark?'dark':'light')+'/'+width+': collapse, expansion, draft and layout');
  }
  await js('window.fixture.reveal("old-03")');
  await waitFor('!!document.querySelector("[data-transcript-turn-id=old-03] [data-transcript-turn-reveal]")','explicit old turn reveal crosses reset boundary');
  assert.equal(await js('window.fixture.current()===window.fixture.original'),true,'view changes never mutate canonical history');
  checks.push('explicit historical reveal retains the old canonical task');
  await js('window.fixture.reset();window.fixture.latest()');
  await waitFor('!!document.querySelector("[data-subagent-context-reset=reset-2-summary]")','second reset visible');
  assert.equal(await js('document.body.textContent.includes("PRE_RESET_HISTORY")'),false);
  assert.equal(await js('document.body.textContent.includes("FRESH_CONTEXT_TASK")'),false);
  assert.equal(await js('document.querySelector("textarea").value'),'PRESERVED_DRAFT');
  checks.push('a new reset hides every earlier context without touching draft');
  fs.writeFileSync(path.join(output,'reset.png'),(await window.webContents.capturePage()).toPNG());
  await window.loadFile(path.join(output,'build/index.html'));
  await waitFor('!!document.querySelector("[data-subagent-context-reset=reset-1-summary]")','reset history boundary restored from canonical fixture on reload');
  assert.equal(await js('document.body.textContent.includes("PRE_RESET_HISTORY")'),false);
  checks.push('reload reconstructs collapsed history from canonical reset metadata');
}
app.whenReady().then(async()=>{
  const watchdog=setTimeout(()=>app.exit(1),180000);
  let error;
  try{await run();}catch(cause){error=cause;console.error(cause);if(window&&!window.isDestroyed())fs.writeFileSync(path.join(output,'failure.png'),(await window.webContents.capturePage()).toPNG());}
  finally{fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:!error,error:error?.stack,platform:process.platform,arch:process.arch,checks,errors,fixture:'production virtualized transcript; controlled canonical messages; no daemon'},null,2));window?.destroy();clearTimeout(watchdog);console.log('Subagent reset report: '+output);app.exit(error?1:0);}
});
