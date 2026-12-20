// Cross-platform source update UI acceptance. Store and download actions are mocked;
// no real home, app update or Store installation is used.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, ipcMain } = require("electron");
const { UpdateManager, updateSimulationOptions } = require("../update-manager.cjs");
const { storeProductURL, storeUpdateDialogOptions } = require("../windows-store-updates.cjs");

const repo = path.resolve(__dirname, "../..");
const output = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-store-ui-"));
app.setPath("userData", path.join(output, "user-data"));
let window, server, manager;
const opened = [], results = [], calls = { downloads: 0, restarts: 0 }, errors = [];
const js = script => window.webContents.executeJavaScript(script, true);
async function wait(script) {
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) { if (typeof script === 'function' ? await script() : await js(script)) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error("UI wait failed: " + script);
}

async function run() {
  const preload = path.join(output, "preload.cjs");
  fs.writeFileSync(preload, 'const {contextBridge,ipcRenderer}=require("electron");contextBridge.exposeInMainWorld("puddingElectronDesktop",{getUpdateState:()=>ipcRenderer.invoke("state"),openStoreUpdate:()=>ipcRenderer.invoke("store"),downloadUpdate:()=>ipcRenderer.invoke("download"),activateUpdate:()=>ipcRenderer.invoke("restart"),onUpdateState:listener=>{const f=(_,state)=>listener(state);ipcRenderer.on("state",f);return()=>ipcRenderer.off("state",f)}});');
  const { createServer } = await import(pathToFileURL(path.join(repo, "web/node_modules/vite/dist/node/index.js")));
  server = await createServer({ root: path.join(repo, "web"), cacheDir: path.join(output, "cache"), logLevel: "error", server: {host:"127.0.0.1",port:0,watch:null,hmr:false,ws:false},
    plugins: [{ name:"store-update-fixture", enforce:"pre", resolveId:id=>id==="/__store.js"?"\0store-fixture":undefined,
      load:id=>id!=="\0store-fixture"?undefined:`
        import React from 'react'; import {createRoot} from 'react-dom/client';
        import {ActivityUpdateButton} from '/src/components/ActivityRail.tsx';
        import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
        import {setLocale,translate} from '/src/i18n/index.ts'; import '/src/styles.css';
        import {useOverlayStore} from '/src/state/overlayStore.ts';
        let locale='en';const root=createRoot(document.getElementById('root'));
        const render=()=>root.render(React.createElement(TooltipProvider,null,React.createElement(ActivityUpdateButton)));
        window.fixture={label:key=>translate(key,locale),locale:value=>{locale=value;setLocale(value);render()},
          running:value=>{useOverlayStore.setState({runningTurns:value?{fixture:true}:{},turnPhases:{}});render()}};
        setLocale('en');document.documentElement.dataset.shell='electron-windows';render();`,
      configureServer: vite=>{vite.middlewares.use('/__acceptance',(req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><div style="padding:28px"><h1>Store update UI acceptance</h1><p>Isolated source instance · running conversation fixture</p><div id="root"></div></div><script type="module" src="/__store.js"></script>');});} }], });
  await server.listen();
  manager = new UpdateManager({ isPackaged:true, store:{check:async()=>true,open:async()=>opened.push(storeProductURL),downloadSilent:async()=>"requires-user",download:async progress=>{calls.downloads++;progress(50);return "completed"},install:async installing=>{calls.restarts++;installing();return "canceled"}},
    onStateChange:state=>window?.webContents.send('state',state), onInteractiveResult:result=>results.push(storeUpdateDialogOptions(result,'en')) });
  ipcMain.handle('state',()=>manager.getState()); ipcMain.handle('store',()=>manager.openStore());
  ipcMain.handle('download',()=>manager.getState().source==='store'?manager.download():(calls.downloads++,false));ipcMain.handle('restart',()=>manager.getState().source==='store'?manager.install():(calls.restarts++,false));
  window = new BrowserWindow({width:820,height:540,show:false,webPreferences:{preload,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.webContents.on('console-message',details=>{if(details.level==='error')errors.push(details.message)});
  await window.loadURL('http://127.0.0.1:'+server.httpServer.address().port+'/__acceptance');
  await wait('!!window.fixture');
  assert.equal(await js('document.querySelectorAll("button").length'),0);
  await manager.check(false);
  const label=await js("window.fixture.label('update.storeAvailable')");
  await wait('document.querySelector("button")?.getAttribute("aria-label")==='+JSON.stringify(label));
  await js('document.querySelector("button").click()');
  await wait(()=>manager.getState().status==='downloaded');
  assert.deepEqual(opened,[]);
  assert.deepEqual(calls,{downloads:1,restarts:0});
  await js('window.fixture.running(false)');
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.deepEqual(calls,{downloads:1,restarts:0},'Store never automatically installs after downloading');
  await wait('document.querySelector("button")?.getAttribute("aria-label")===window.fixture.label("update.storeInstall")');
  await js('document.querySelector("button").click()');
  await wait(()=>calls.restarts===1);
  await wait(()=>manager.getState().status==='downloaded');
  manager.setState({status:'available'});
  await manager.check(true);
  assert.deepEqual(results.at(-1),storeUpdateDialogOptions({kind:'store-available'},'en'));
  await js("window.fixture.locale('zh-CN')");
  await wait('document.querySelector("button")?.getAttribute("aria-label")===window.fixture.label("update.storeAvailable")');
  fs.writeFileSync(path.join(output,'store-update.png'),(await window.webContents.capturePage()).toPNG());
  const beforeSilent = {...calls}, beforeResults = results.length;
  manager.store.downloadSilent=async progress=>{progress(50);return 'completed'};
  await manager.check(false);
  await wait('document.querySelector("button")?.getAttribute("aria-label")===window.fixture.label("update.storeInstall")');
  assert.deepEqual(calls,beforeSilent,'silent path cannot call manual download or installation');
  assert.equal(results.length,beforeResults,'silent completion cannot open a dialog');
  manager.setState({status:'available',percent:null});
  manager.store.check=async()=>false;await manager.check(false);
  await wait('document.querySelectorAll("button").length===0');
  manager.store.check=async()=>{throw new Error('offline')};await manager.check(true);
  assert.equal(results.at(-1).type,'warning');assert.equal(results.at(-1).detail,'offline');
  manager.setState({source:'self',status:'available',version:'0.4.2'});
  await wait('document.querySelector("button")?.getAttribute("aria-label")===window.fixture.label("update.available").replace("{version}","0.4.2")');
  await js('document.querySelector("button").click()');await wait(()=>calls.downloads===2);
  manager.setState({status:'downloaded',percent:100,version:''});
  await wait('document.querySelector("button")?.getAttribute("aria-label")===window.fixture.label("update.restart")');
  manager.setState({version:'0.4.2'});
  const restartLabel = 'window.fixture.label("update.restartToVersion").replace("{version}","0.4.2")';
  await wait(`document.querySelector("button")?.getAttribute("aria-label")===${restartLabel}`);
  await js('document.querySelector("button").focus()');
  await wait(`document.querySelector('[role="tooltip"]')?.textContent===${restartLabel}`);
  await js('document.activeElement.blur()');
  await js('window.fixture.running(true)'); await js('window.fixture.running(false)');
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.equal(calls.restarts,1,'self-update remains pending even after active turns become idle');
  await js('document.querySelector("button").click()');await wait(()=>calls.restarts===2);
  // A 16px white glyph on a 24px blue circle, inside a normal 36px rail button.
  await js('window.fixture.running(true)');
  const shape = selector => js(`(() => {
    const el=document.querySelector(${JSON.stringify(selector)}), s=getComputedStyle(el), r=el.getBoundingClientRect();
    const icon=el.querySelector('[data-slot="update-icon"]'), iconStyle=getComputedStyle(icon), iconRect=icon.getBoundingClientRect();
    const color = name => {const probe=document.createElement('span');probe.style.backgroundColor='var('+name+')';el.appendChild(probe);const value=getComputedStyle(probe).backgroundColor;probe.remove();return value;};
    return {width:r.width,height:r.height,radius:parseFloat(s.borderRadius),background:s.backgroundColor,
      blue:color('--info'),hover:color('--interactive-hover'),pressed:color('--interactive-pressed'),
      iconWidth:iconRect.width,iconHeight:iconRect.height,iconRadius:parseFloat(iconStyle.borderRadius),iconBackground:iconStyle.backgroundColor,
      glyph:getComputedStyle(icon.firstElementChild).color,glyphWidth:parseFloat(getComputedStyle(icon.firstElementChild).width)};
  })()`);
  const assertFilledIcon = async (selector, glyphWidth = 16) => {
    const s=await shape(selector);
    assert.equal(s.width,36);assert.equal(s.height,36);assert.ok(s.radius<18);
    assert.equal(s.iconWidth,24);assert.equal(s.iconHeight,24);assert.ok(s.iconRadius>=12);
    assert.equal(s.iconBackground,s.blue);assert.equal(s.glyph,'rgb(255, 255, 255)');assert.equal(s.glyphWidth,glyphWidth);
    return s;
  };
  for (const theme of ['light','dark']) {
    window.webContents.sendInputEvent({type:'mouseMove',x:400,y:400});
    await js('document.activeElement?.blur()');
    await js(`document.documentElement.classList.toggle('dark',${theme==='dark'})`);
    for (const status of ['available','downloading','downloaded','installing']) {
      manager.setState({source:'self',status,version:'0.4.2',percent:35,downloadMode:'manual'});
      const selector=['downloading','installing'].includes(status)?'[role="status"]':'button';
      const icon=status==='downloading'?'svg[role="progressbar"]':status==='installing'?'[data-slot="spinner"]':`svg.lucide-${status==='downloaded'?'rotate-cw':'download'}`;
      await wait(`Boolean(document.querySelector(${JSON.stringify(selector+' '+icon)}))`);
      // The rendered icon/state can precede the compositor.
      await new Promise(resolve=>setTimeout(resolve,250));
      if(status==='downloading') {
        manager.setState({version:''});
        await js('document.querySelector("[role=status]").focus()');
        await wait('document.querySelector("[role=tooltip]")?.textContent===window.fixture.label("update.downloading").replace("{percent}","35")');
        manager.setState({version:'0.4.2'});
        for(const percent of [0,35,100,35]) {
          manager.setState({percent});
          await wait(`document.querySelector('svg[role="progressbar"]')?.getAttribute('aria-valuenow') === '${percent}'`);
          const progress=await js(`(() => {
            const outer=document.querySelector('[role="status"]'), ring=outer.querySelector('svg[role="progressbar"]'), arc=ring.lastElementChild;
            const style=getComputedStyle(ring);
            return {outerSize:outer.getBoundingClientRect().width,size:style.width,background:style.backgroundColor,
              blue:style.getPropertyValue('--info').trim(),color:style.color,radius:parseFloat(style.borderRadius),
              ringDiameters:[...ring.querySelectorAll('circle')].map(c=>(2*c.r.baseVal.value+parseFloat(getComputedStyle(c).strokeWidth))*parseFloat(style.width)/24),
              ringStrokes:[...ring.querySelectorAll('circle')].map(c=>parseFloat(getComputedStyle(c).strokeWidth)),
              hasArrow:!!outer.querySelector('.lucide-download'),hasLinearBar:!!outer.querySelector('[data-slot="progress"]'),
              label:ring.getAttribute('aria-label'),tooltip:document.querySelector('[role="tooltip"]')?.textContent,
              offset:arc.getAttribute('stroke-dashoffset'),opacity:arc.getAttribute('opacity'),
              pathLength:arc.getAttribute('pathLength'),dashArray:arc.getAttribute('stroke-dasharray')};
          })()`);
          assert.equal(progress.outerSize,36);assert.equal(progress.size,'24px');
          assert.deepEqual(progress.ringDiameters,[14,14]);
          assert.deepEqual(progress.ringStrokes,[1.5,1.5]);
          assert.equal(progress.background,progress.blue);assert.equal(progress.color,'rgb(255, 255, 255)');assert.ok(progress.radius>=12);
          assert.equal(progress.hasArrow,false);assert.equal(progress.hasLinearBar,false);
          assert.ok(progress.label.includes('0.4.2'));assert.equal(progress.tooltip,progress.label);
          assert.ok(progress.label.includes(percent+'%'));assert.equal(progress.offset,String(100-percent));
          assert.equal(progress.opacity,percent===0?'0':'1');assert.equal(progress.pathLength,'100');assert.equal(progress.dashArray,'100');
        }
        await js('document.activeElement.blur()');
        await new Promise(resolve=>setTimeout(resolve,300));
      } else {
        const shape=await assertFilledIcon(selector,status==='installing'?14:16);
        assert.equal(shape.background,'rgba(0, 0, 0, 0)');
      }
      fs.writeFileSync(path.join(output,`update-${theme}-${status}.png`),(await window.webContents.capturePage()).toPNG());
    }
    manager.setState({source:'self',status:'available',version:'0.4.2'});
    await wait('Boolean(document.querySelector("button svg.lucide-download"))');
    const point=await js('(()=>{const r=document.querySelector("button").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()');
    window.webContents.sendInputEvent({type:'mouseMove',...point});
    await wait(async()=>{const s=await shape('button');return s.background===s.hover;});
    const hover=await assertFilledIcon('button');assert.equal(hover.background,hover.hover);
    fs.writeFileSync(path.join(output,`update-${theme}-hover.png`),(await window.webContents.capturePage()).toPNG());
    window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
    await wait(async()=>{const s=await shape('button');return s.background===s.pressed;});
    const pressed=await assertFilledIcon('button');assert.equal(pressed.background,pressed.pressed);
    window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
    window.webContents.sendInputEvent({type:'mouseMove',x:400,y:400});
  }
  // Exercise the same development flag as main, for both native UI variants.
  // No update transport or install/preparation callback may run in this mode.
  for (const platform of ['darwin','win32']) for (const downloadMode of ['automatic','manual']) {
    manager.stop();
    let simulatedInstalls=0;
    manager=new UpdateManager({isPackaged:false, initialDelayMs:25,
      ...updateSimulationOptions({isPackaged:false,platform,env:{PUDDING_UPDATE_TEST_STATE:'available'}}),
      beforeInstall:()=>assert.fail('simulation cannot stop services'),
      onStateChange:state=>window.webContents.send('state',state),
      onSimulatedInstall:()=>{simulatedInstalls++},
    });
    // Use the same bridge actions for real and simulated manager operations.
    ipcMain.removeHandler('download');ipcMain.handle('download',()=>manager.download());
    ipcMain.removeHandler('restart');ipcMain.handle('restart',()=>manager.install());
    let manualDownload;
    if(downloadMode==='automatic') manager.start();
    else manualDownload=manager.check(true);
    await wait(()=>manager.getState().status==='downloading');
    if(downloadMode==='automatic') {
      await wait('document.querySelector("#root").childElementCount===0');
      assert.equal(await manager.check(true),false,'a check cannot change an active download origin');
      await wait(()=>manager.getState().percent>=33);
      assert.equal(await js('document.querySelector("#root").childElementCount'),0,'automatic progress stays invisible');
    } else {
      await wait('Boolean(document.querySelector("[role=progressbar]"))');
      await manualDownload;
    }
    await wait(()=>manager.getState().status==='downloaded');
    assert.equal(manager.getState().downloadMode,downloadMode);
    const labelKey=platform==='win32'?'update.storeInstall':'update.restartToVersion';
    const readyLabel=(await js(`window.fixture.label(${JSON.stringify(labelKey)})`)).replace('{version}',manager.getState().version);
    const readyCheck=`document.querySelector("button")?.getAttribute("aria-label")===${JSON.stringify(readyLabel)}`;
    await wait(readyCheck);
    assert.equal(simulatedInstalls,0);
    await js('window.fixture.running(false)');
    assert.equal(simulatedInstalls,0);
    await js('document.querySelector("button").click()');
    await wait(()=>simulatedInstalls===1);
    assert.equal(manager.getState().status,'downloaded');
    assert.equal(await manager.openStore(),false);
    manager.setState({status:'available',downloadMode:'automatic',percent:null});
    await wait('document.querySelector("#root").childElementCount===0');
    manager.setState({downloadMode:null});
    await wait('Boolean(document.querySelector("button"))');
    assert.equal(await js('Boolean(document.querySelector("[role=progressbar]"))'),false,'failed silent offers retain a download action without progress');
    await js('document.querySelector("button").click()');
    await wait('Boolean(document.querySelector("[role=progressbar]"))');
    assert.equal(manager.getState().downloadMode,'manual','a retry from the rail uses visible progress');
    await wait(readyCheck);
    assert.equal(manager.getState().status,'downloaded');
    assert.equal(simulatedInstalls,1,'retry completion must not install automatically');
  }
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,opened,calls,themes:['light','dark'],states:['available','downloading','downloaded','installing'],pointer:['hover','pressed']},null,2));
  console.log('PASS update actions, automatic hidden/manual visible progress, Mac/Store simulation ready actions, retry action, light/dark');
}

app.whenReady().then(async()=>{let exitCode=0;try{await run()}catch(error){console.error(error);exitCode=1}finally{manager?.stop();window?.destroy();await server?.close();console.log('Store UI report: '+output);app.exit(exitCode)}});
