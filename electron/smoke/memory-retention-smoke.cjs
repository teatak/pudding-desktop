// Isolated real React/WorkspaceLibrary regression; no daemon, model or user data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-memory-smoke-'));
app.setPath('userData', path.join(output, 'user-data'));
let vite, win, exitCode = 0;
const errors = [], samples = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const js = source => win.webContents.executeJavaScript(source, true);
const fixture = `
import React,{useState,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {createRootRoute,createRouter,RouterProvider,createMemoryHistory} from '@tanstack/react-router';
import {WorkspaceLibrary} from '/src/components/workspace/WorkspaceLibrary.tsx';
import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
import '/src/styles.css';
const h=React.createElement, noop=()=>{}, empty=[];
function Fixture(){
 const [tick,update]=useState(0), [active,setActive]=useState(false), searchRef=useRef(null);
 window.setActive=value=>flushSync(()=>setActive(value));
 window.update=()=>flushSync(()=>update(value=>value+1));
 const query={isLoading:false,isError:false,refetch:noop};
 return h(TooltipProvider,null,h('div',{style:{position:'relative',height:500}},
  h(WorkspaceLibrary,{active,sessionID:'memory-fixture',token:'',entries:empty,savedQuery:query,
   browserTabsQuery:query,childrenQuery:query,scheduledTasksQuery:query,childSessions:empty,
   scheduledTasks:empty,sessionRunning:false,onOpenSaved:()=>{},onOpenBrowserURL:()=>{},searchRef}),
  h('span',null,'Background polling updates: '+tick)));
}
const route=createRootRoute({component:Fixture});
createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client:new QueryClient()},h(RouterProvider,{router:createRouter({routeTree:route,history:createMemoryHistory({initialEntries:['/']})})})));
window.run=async count=>{for(let i=0;i<count;i++){window.update();if(i%10===0)await new Promise(resolve=>setTimeout(resolve,0));}};
window.stats=()=>({measures:performance.getEntriesByType('measure').length,nodes:document.querySelectorAll('*').length});
window.fix=async()=>{await import('/src/dev/reactPerformance.ts');};
`;
async function sample(label) {
  await win.webContents.debugger.sendCommand('HeapProfiler.collectGarbage');
  const heap = await win.webContents.debugger.sendCommand('Runtime.getHeapUsage');
  const stats = await js('window.stats()');
  const memory = await js('window.memoryProbe.read()');
  const gpu = app.getAppMetrics().find(entry => entry.type === 'GPU');
  const result = { label, ...stats, heapMiB: heap.usedSize / 1048576, privateMiB: memory.private / 1024,
    gpuWorkingSetMiB: (gpu?.memory.workingSetSize || 0) / 1024 };
  samples.push(result); console.log(JSON.stringify(result));
  return result;
}
async function run() {
  const preload = path.join(output, 'preload.cjs');
  fs.writeFileSync(preload, "require('electron').contextBridge.exposeInMainWorld('memoryProbe',{read:()=>process.getProcessMemoryInfo()});");
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({root:path.join(repo,'web'),cacheDir:path.join(output,'vite-cache'),logLevel:'error',
    server:{host:'127.0.0.1',port:0,watch:null,hmr:false,ws:false},plugins:[{
      name:'memory-fixture',resolveId(id){if(id==='/__retention-entry.js')return '\0memory-fixture';},
      load(id){if(id==='\0memory-fixture')return fixture;},
      configureServer(server){server.middlewares.use('/__memory',async(_req,res,next)=>{try{
        res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml('/__memory',
          '<!doctype html><html><head><title>Pudding memory regression</title></head><body><div id="root"></div><script type="module" src="/__retention-entry.js"></script></body></html>'));
      }catch(error){next(error);}});},
    }]});
  await vite.listen();
  win = new BrowserWindow({width:850,height:600,show:false,webPreferences:{preload,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
  win.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message);});
  await win.loadURL('http://127.0.0.1:'+vite.httpServer.address().port+'/__memory');
  for(let i=0;i<300&&!await js('!!window.update');i++)await delay(50);
  assert.ok(await js('!!window.update'),'real workspace fixture mounted');
  win.webContents.debugger.attach('1.3');
  await js('window.run(20)');
  const baseline = await sample('baseline');
  await js('window.run(500)');
  const leaking = await sample('without-cleanup-500');
  assert.ok(leaking.measures > baseline.measures + 500, 'unpatched React retains per-render records');
  await js('window.fix()');
  const cleaned = await sample('cleanup-installed');
  for (let i=1;i<=3;i++) {
    await js('window.run(500)');
    const result = await sample('with-cleanup-'+i*500);
    assert.equal(result.measures, 0, 'React timing buffer stays empty after repeated updates');
    assert.equal(result.nodes, cleaned.nodes, 'background updates do not accumulate DOM nodes');
    assert.ok(result.heapMiB < cleaned.heapMiB + 16, 'live JS heap stays bounded');
  }
  // Check repeated visible/hidden workspace paints, without disabling the GPU.
  const gpuSamples = [];
  for (let i=1;i<=3;i++) {
    win.showInactive(); await js('window.setActive(true);window.run(100)');
    win.hide(); await js('window.setActive(false)'); await delay(1000);
    gpuSamples.push(await sample('hidden-after-visible-updates-'+i));
  }
  assert.ok(gpuSamples[2].gpuWorkingSetMiB < gpuSamples[0].gpuWorkingSetMiB + 32, 'GPU working set plateaus across visibility cycles');
  assert.deepEqual(errors, []);
  console.log('PASS real workspace updates: retained records removed; heap and DOM stay bounded');
}
app.whenReady().then(run).catch(error=>{console.error(error);exitCode=1;}).finally(async()=>{
  win?.destroy();await vite?.close();fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({samples,errors},null,2));
  console.log('Artifacts: '+output);app.exit(exitCode);
});
