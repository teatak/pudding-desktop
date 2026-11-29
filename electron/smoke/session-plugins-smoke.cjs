// Source Electron/Vite fixture; no daemon, accounts or real app mutations.
// Run: web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron electron/smoke/session-plugins-smoke.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");
const repo = path.resolve(__dirname, "../..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-session-plugins-"));
app.setPath("userData", path.join(home, "user-data"));
let vite, window;
const js = (source) => window.webContents.executeJavaScript(source, true);
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

async function run() {
  assert.equal(process.execPath, path.join(repo, "web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
  const { createServer } = await import(pathToFileURL(path.join(repo, "web/node_modules/vite/dist/node/index.js")));
  vite = await createServer({
    root: path.join(repo, "web"), cacheDir: path.join(home, "vite-cache"), logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "session-plugins-fixture",
      resolveId(id) { if (id === "/__session_plugins.js") return "\0session-plugins-fixture"; },
      load(id) {
        if (id !== "\0session-plugins-fixture") return;
        return `
          import React from 'react'; import {createRoot} from 'react-dom/client';
          import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {SessionPluginsControl} from '/src/components/SessionPluginsControl.tsx';
          import '/src/styles.css';
          const root=createRoot(document.getElementById('root')), client=new QueryClient();
          window.renderApps=(count,width)=>{
            document.activeElement?.blur();
            document.getElementById('pane').style.width=width+'px';
            root.render(React.createElement(QueryClientProvider,{client},React.createElement(TooltipProvider,null,
              React.createElement(SessionPluginsControl,{token:'',session:{id:'fixture',loadedPluginIDs:Array.from({length:count},(_,i)=>'app-'+i)}}))));
          };
        `;
      },
      configureServer(server) {
        server.middlewares.use("/__session_plugins.html", async (_req, res) => {
          res.setHeader("Content-Type", "text/html");
          res.end(await server.transformIndexHtml("/__session_plugins.html", '<html class="dark"><body style="margin:40px"><div id="pane" style="container:chat-pane / inline-size"><div id="root"></div></div><script type="module" src="/__session_plugins.js"></script></body></html>'));
        });
      },
    }],
  });
  await vite.listen();
  await app.whenReady();
  window = new BrowserWindow({width: 960, height: 480, show: false, webPreferences: {backgroundThrottling: false}});
  window.webContents.on("console-message", details => {
    if (details.level === "error" || details.level === 3) console.error(details.message);
  });
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`;
  await window.loadURL(origin + "/__session_plugins.html");
  assert.equal(new URL(window.webContents.getURL()).origin, origin);
  for (let i = 0; i < 100 && !(await js("typeof window.renderApps === 'function'")); i++) await delay(50);
  assert.equal(await js("typeof window.renderApps"), "function", "production fixture loaded");
  for (const width of [400, 800]) {
    for (const count of [0, 1, 2, 3, 6, 7]) {
      await js(`window.renderApps(${count},${width})`);
      await delay(180);
      const state = await js(`(() => {
        const visible=el=>el.getBoundingClientRect().width>0;
        const icons=[...document.querySelectorAll('.pudding-session-plugins-wide > div')].filter(visible);
        const compact=document.querySelector('.pudding-session-plugins-compact');
        const overflow=document.querySelector('.pudding-session-plugins-wide > button');
        const boxes=[...icons,...(overflow&&visible(overflow)?[overflow]:[])].map(el=>el.getBoundingClientRect());
        return {icons:icons.length, compact:Boolean(compact&&visible(compact)),
          count:overflow&&visible(overflow)?overflow.textContent:'',
          stacked:boxes.every((box,i)=>i===0||box.left<boxes[i-1].right)};
      })()`);
      const shown = width === 400 ? 0 : Math.min(count, 5);
      assert.deepEqual(state, {icons: shown, compact:width === 400 && count > 0,
        count:count > shown && width === 800 ? '+' + (count-shown) : '', stacked:true}, `${width}px / ${count} plugins`);
    }
  }
  await js("window.renderApps(3,400)");
  await delay(180);
  const point = await js(`(() => {const r=document.querySelector('.pudding-session-plugins-compact').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:"mouseMove", x:500, y:300});
  await delay(180);
  const restingBackground = await js("getComputedStyle(document.querySelector('.pudding-session-plugins-compact')).backgroundColor");
  window.webContents.sendInputEvent({type:"mouseMove", ...point});
  await delay(180);
  const compactState = await js(`(() => {
    const button=document.querySelector('.pudding-session-plugins-compact');
    return {generic:Boolean(button.querySelector('svg.lucide-plugin')), variant:button.dataset.variant,
      size:button.dataset.size, hoverBackground:getComputedStyle(button).backgroundColor};
  })()`);
  assert.equal(compactState.generic, true, "compact entry uses the fixed plugin icon");
  assert.equal(compactState.variant, "ghost", "compact entry uses the standard icon button variant");
  assert.equal(compactState.size, "icon-sm", "compact entry uses the standard icon button size");
  assert.notEqual(compactState.hoverBackground, restingBackground, "hover styling matches the standard icon button");
  for (const type of ["mouseDown", "mouseUp"]) window.webContents.sendInputEvent({type, ...point, button:"left", clickCount:1});
  await delay(180);
  assert.equal(await js("document.querySelectorAll('[role=dialog] button').length"), 3, "compact icon opens all loaded plugins");
  await js("window.renderApps(3,800)");
  await delay(180);
  const hoverPoint = await js(`(() => {const r=document.querySelector('.pudding-session-plugins-wide > div').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:"mouseMove", ...hoverPoint});
  await delay(180);
  const closeState = await js(`(() => {
    const icon=document.querySelector('.pudding-session-plugins-wide > div');
    const close=icon.querySelectorAll('button')[1];
    const a=icon.getBoundingClientRect(), b=close.getBoundingClientRect();
    const boxes=[...document.querySelectorAll('.pudding-session-plugins-wide > div')].map(el=>el.getBoundingClientRect());
    const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
    const context=canvas.getContext('2d');context.fillStyle=getComputedStyle(close.firstElementChild).backgroundColor;context.fillRect(0,0,1,1);
    return {visible:getComputedStyle(close).opacity, centered:Math.abs(a.x+a.width/2-b.x-b.width/2)<1&&Math.abs(a.y+a.height/2-b.y-b.height/2)<1,
      separated:boxes.every((box,i)=>i===0||box.left>=boxes[i-1].right), opaque:context.getImageData(0,0,1,1).data[3]===255};
  })()`);
  assert.deepEqual(closeState, {visible:"1", centered:true, separated:true, opaque:true}, "hover separates icons and shows an opaque centered close action");
  console.log("PASS: narrow/wide 0, 1, 2, 3, 6, 7 plugins; standard compact plugin icon button; popover click; separated icons and opaque centered hover close");
}
void run().then(() => finish(0), error => {console.error(error); return finish(1);});
async function finish(code) {
  window?.destroy();
  await vite?.close();
  fs.rmSync(home, {recursive:true, force:true});
  app.exit(code);
}
