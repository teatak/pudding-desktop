// Real Chromium animation regression; isolated renderer, no daemon or user profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-transcript-activity-'));
app.setPath('userData', path.join(output, 'profile'));
let server, window;
const errors = [];
const js = source => window.webContents.executeJavaScript(source, true);
const frame = () => js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
const fixture = `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {TurnParts, partsFromOverlay} from '/src/components/transcript/TurnParts.tsx';
import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
import {setLocale,translate} from '/src/i18n/index.ts';
import '/src/styles.css';
setLocale('zh-CN');
const h = React.createElement;
function Fixture() {
  const [spec, setSpec] = useState({session:'one', name:'builtin_file_slice', path:'internal/api/external_agents.go', phase:'ok'});
  window.fixture = next => flushSync(() => setSpec(current => ({...current,...next})));
  const {session,name,path,phase,thought,open,dark,done,operations} = spec;
  document.documentElement.classList.toggle('dark', Boolean(dark));
  const overlay = {sessionID:session, turnID:session, status:done?'completed':'streaming', text:'', parts:operations?operations.map((toolKind,index)=>({
    type:'tool',callID:String(index),name:'acp_example.action',toolKind,argsText:'{}',phase:index?'ok':'error',resultOk:index!==0,
  })):[
    {type:'thought',text:'Inspect the implementation'},
    ...thought?[]:[{type:'tool',callID:name,name,phase,argsText:JSON.stringify({path}),resultOk:phase==='ok'?true:undefined,resultContent:'{}'}],
  ]};
  const activePhase = done?undefined:thought?'thinking':phase==='running'?'executing_tool':phase==='streaming_args'?'streaming_tool_args':'awaiting_followup';
  return h('main',{style:{padding:32,width:'100%',minHeight:240}},h(TurnParts,{
    key:session,parts:partsFromOverlay(overlay,'',activePhase),token:'',disclosureRootKey:session,
    displaySettings:{showRawToolInfo:false},
    disclosure:{hasState:()=>true,isOpen:()=>Boolean(open),setOpen:()=>{}},
  }));
}
window.hasVisibleError = () => {
  const header=document.querySelector('summary');
  const error=Array.from(header.querySelectorAll('span')).find(el=>el.textContent===translate('transcript.processHasErrors'));
  return error && error.clientWidth>0 && error.scrollWidth<=error.clientWidth &&
    error.getBoundingClientRect().right<=header.getBoundingClientRect().right;
};
createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client:new QueryClient()},h(TooltipProvider,null,h(Fixture))));
`;

async function activity() {
  return js(`Array.from(document.querySelectorAll('[data-transcript-activity-label]'), element => {
    const animation=element.getAnimations().find(a=>a.animationName==='pudding-transcript-title-sweep');
    const style=getComputedStyle(element);
    return {text:element.textContent,start:animation?.startTime,current:animation?.currentTime,
      clock:document.timeline.currentTime,fill:style.webkitTextFillColor,background:style.backgroundImage,
      position:style.backgroundPosition,clip:style.backgroundClip};
  })`);
}

async function run() {
  const {createServer} = await import(pathToFileURL(path.join(repo,'web/node_modules/vite/dist/node/index.js')));
  server = await createServer({root:path.join(repo,'web'),cacheDir:path.join(output,'vite-cache'),logLevel:'error',
    optimizeDeps:{entries:[],noDiscovery:true,include:['react','react-dom','react-dom/client','react/jsx-runtime','react-markdown','@tanstack/react-query','@tanstack/react-router','@tanstack/react-virtual','radix-ui','clsx','tailwind-merge','unified','remark-parse','remark-gfm']},
    server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},plugins:[{
      name:'transcript-activity-fixture',enforce:'pre',
      resolveId:id=>id==='/__activity-entry.js'?'\0activity':undefined,
      load:id=>id==='\0activity'?fixture:undefined,
      configureServer(vite){vite.middlewares.use('/__activity',async(req,res,next)=>{
        try{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await vite.transformIndexHtml('/__activity',
          '<!doctype html><html><body><div id="root"></div><script type="module" src="/__activity-entry.js"></script></body></html>'));
        }catch(error){next(error);}
      });},
    }]});
  await server.listen();
  window = new BrowserWindow({width:900,height:360,show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.showInactive();
  window.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message)});
  await window.loadURL(`http://127.0.0.1:${server.httpServer.address().port}/__activity`);
  const deadline=Date.now()+20000;
  while(!await js('Boolean(window.fixture)')){assert.ok(Date.now()<deadline,`fixture loaded: ${errors.join('; ')}`);await new Promise(r=>setTimeout(r,50));}
  window.webContents.debugger.attach('1.3');
  const media=features=>window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features});
  await media([{name:'prefers-reduced-motion',value:'no-preference'}]);
  for(const dark of [false,true]) for(const width of [900,380]) {
    window.setContentSize(width,360);
    for(const spec of [
      {thought:true},
      {thought:false,name:'builtin_file_slice',path:'internal/api/external_agents.go',phase:'ok'},
      {name:'builtin_file_search',path:'internal/api',phase:'ok'},
      {name:'builtin_file_list',path:'cmd/puddingd',phase:'ok'},
      {phase:'streaming_args'}, {phase:'running'},
      {session:'expanded-'+dark+width,open:true},
      {name:'builtin_browser_observe'},
      {session:'returned-'+dark+width,open:false},
    ]) {
      await js(`window.fixture(${JSON.stringify({...spec,dark,done:false})})`);
      await frame();
      const rows=await activity();
      assert.equal(rows.length,1,JSON.stringify(spec));
      assert.equal(rows[0].start,0,'new tools, expanded children and remounted sessions share the document timeline');
      assert.ok(Math.abs(rows[0].current-rows[0].clock)<1,'animation never restarts on a tool change');
      assert.equal(rows[0].clip,'text');
      assert.match(rows[0].background,/linear-gradient/);
      const overflow=await js('document.documentElement.scrollWidth > innerWidth');
      assert.equal(overflow,false,'long tool summaries stay within narrow windows');
    }
  }
  // Compare actual pixels at controlled sweep positions, in both themes.
  // The title and the file path must both brighten; the row background stays unchanged.
  window.setContentSize(900,360);
  for(const dark of [false,true]) {
    await js(`window.fixture(${JSON.stringify({session:'visual-'+dark,thought:false,name:'builtin_file_slice',path:'internal/api/external_agents.go',phase:'ok',open:false,dark})})`);
    await frame();
    const geometry=await js(`(()=>{const el=document.querySelector('[data-transcript-activity-label]'),r=el.getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height),split:el.children[0].getBoundingClientRect().right-r.left}})()`);
    const images=[];
    for(const progress of [0,0.35,0.65]) {
      await js(`(()=>{const animation=document.querySelector('[data-transcript-activity-label]').getAnimations()[0];animation.pause();animation.currentTime=2400*${progress}})()`);
      await frame();
      const shot=await window.webContents.capturePage({x:geometry.x,y:geometry.y,width:geometry.width,height:geometry.height});
      images.push(shot);
    }
    const base=images[0].toBitmap(),size=images[0].getSize(),scale=size.width/geometry.width;
    const brightened=[0,0];
    for(const shot of images.slice(1)) {
      const pixels=shot.toBitmap();
      for(let y=0;y<size.height;y++)for(let x=0;x<size.width;x++) {
        const i=(y*size.width+x)*4;
        if(pixels[i]+pixels[i+1]+pixels[i+2] > base[i]+base[i+1]+base[i+2]+45) brightened[x<geometry.split*scale?0:1]++;
      }
    }
    assert.ok(brightened[0]>20&&brightened[1]>20,`bright sweep is visible on title AND path (${dark?'dark':'light'}): ${brightened}`);
    fs.writeFileSync(path.join(output,`${dark?'dark':'light'}-sweep.png`),images[1].toPNG());
  }
  await media([{name:'prefers-reduced-motion',value:'reduce'}]);await frame();
  let rows=await activity();
  assert.equal(rows[0].start,undefined,'reduced motion disables sweep');
  assert.notEqual(rows[0].fill,'rgba(0, 0, 0, 0)','text remains readable without animation');
  await media([{name:'prefers-reduced-motion',value:'no-preference'}]);await frame();
  assert.equal((await activity())[0].start,0,'reenabling motion rejoins the global clock');
  await media([{name:'forced-colors',value:'active'}]);await frame();
  assert.equal((await activity())[0].start,undefined,'forced colors retain ordinary text');
  await media([]);
  await js('window.fixture({done:true})');await frame();
  assert.equal((await activity()).length,0,'finished history stops animating');
  window.setContentSize(340,360);
  await js(`window.fixture({session:'grouped',operations:['read','search','execute','edit','delete','move']})`);
  await frame();
  assert.equal(await js('window.hasVisibleError()'),true,'long operation counts leave room for the error status');
  assert.deepEqual(errors,[],'renderer has no errors');
  console.log(JSON.stringify({ok:true,checks:'activity coverage, global timeline, remounts, expand/collapse, narrow layout, light/dark pixels, reduced motion, forced colors, completion',output}));
}
app.whenReady().then(run).then(()=>finish(0),error=>{console.error(error);finish(1)});
async function finish(code){window?.destroy();await server?.close();app.exit(code);}
