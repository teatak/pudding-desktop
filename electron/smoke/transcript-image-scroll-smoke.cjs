// Source Electron + delayed local images; never contacts a daemon or provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');

const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-transcript-images-'));
app.setPath('userData', path.join(output, 'user-data'));
let vite, window, exitCode = 0;
const errors = [];
const js = (source) => window.webContents.executeJavaScript(source, true);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(source) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, []);
    if (await js(source)) return;
    await delay(30);
  }
  throw new Error('Timed out: ' + source);
}

async function run() {
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  const waitingImages = [];
  let released = false;
  const sendImage = (res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="140"><rect width="128" height="140" fill="#4285f4"/></svg>');
  };
  vite = await createServer({
    root: path.join(repo, 'web'), cacheDir: path.join(output, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, ws: false },
    plugins: [{
      name: 'transcript-image-fixture',
      resolveId(id) { if (id === '/__images.js') return '\0transcript-image-fixture'; },
      load(id) {
        if (id !== '\0transcript-image-fixture') return;
        return `
          import React, {useState} from 'react';
          import {createRoot} from 'react-dom/client';
          import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
          import {TranscriptList} from '/src/components/transcript/TranscriptList.tsx';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {setLocale} from '/src/i18n/index.ts';
          import '/src/styles.css';
          setLocale('zh-CN');
          const h=React.createElement, noop=()=>{}, createdAt='2026-09-29T00:00:00Z';
          const turns=Array.from({length:32},(_,i)=>({
            key:'turn-'+i,kind:'canonical',turnID:'turn-'+i,
            user:{text:'历史提问 '+i,createdAt},
            assistant:{kind:'canonical',messages:[{
              id:'answer-'+i,role:'assistant',createdAt,
              parts:[{type:'text',text:'回复 '+i+'：图片如下。'},
                {type:'attachment',id:'image-'+i,name:'image-'+i+'.png',mime:'image/png',size:1024,url:'/__blank-image'},
                {type:'text',text:'图片后的说明。'}]
            }]}
          }));
          function Fixture(){
            const [viewport,setViewport]=useState(null);
            return h(TooltipProvider,null,h('div',{
              id:'viewport',ref:setViewport,
              style:{height:450,overflowY:'auto',overflowAnchor:'none',contain:'strict',padding:'0 24px',
                '--pudding-composer-mask-height':'24px','--pudding-composer-overlay-height':'80px'}
            },h(TranscriptList,{turns,scrollElement:viewport,sessionID:'image-smoke',searchSlot:'primary',searchState:{terms:[]},
              token:'',hasMoreHistory:false,isLoadingHistory:false,jumpLatestSignal:0,onLoadHistory:noop})));
          }
          createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client:new QueryClient()},h(Fixture)));
        `;
      },
      configureServer(server) {
        server.middlewares.use('/__blank-image', (_req, res) => { res.statusCode = 204; res.end(); });
        server.middlewares.use('/__slow-image.svg', (_req, res) => released ? sendImage(res) : waitingImages.push(res));
        server.middlewares.use('/__release-images', (_req, res) => {
          released = true;
          for (const image of waitingImages.splice(0)) sendImage(image);
          res.end('ok');
        });
        server.middlewares.use('/__images-fixture', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await server.transformIndexHtml('/__images-fixture', '<!doctype html><html><body><div id="root"></div><script type="module" src="/__images.js"></script></body></html>'));
          } catch (error) { next(error); }
        });
      },
    }],
  });
  await vite.listen();
  window = new BrowserWindow({ width: 840, height: 620, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.on('console-message', (details) => { if (details.level === 'error') errors.push(details.message); });
  await window.loadURL('http://127.0.0.1:' + vite.httpServer.address().port + '/__images-fixture');
  await waitFor('!!document.querySelector("#viewport img")');
  await js('document.getElementById("viewport").dispatchEvent(new WheelEvent("wheel",{deltaY:-100,bubbles:true})); document.getElementById("viewport").scrollTop -= 360');
  await waitFor('!!document.querySelector("#viewport img")');
  const imageState = 'Array.from(document.querySelectorAll("#viewport img")).filter(image => image.closest("button")).map(image => ({alt:image.alt,loaded:image.naturalWidth>0,height:image.closest("button").getBoundingClientRect().height}))';
  const selectedAlt = await js(`(() => {
    const viewport = document.getElementById('viewport').getBoundingClientRect();
    const image = Array.from(document.querySelectorAll('#viewport img')).find((item) => {
      const box = item.getBoundingClientRect();
      return box.top < viewport.bottom && box.bottom > viewport.top;
    });
    if (!image) throw Error('No visible thumbnail');
    image.src = '/__slow-image.svg';
    return image.alt;
  })()`);
  await delay(100);
  const before = await js(imageState);
  const viewportState = `(() => {
    const viewport = document.getElementById('viewport');
    const image = Array.from(viewport.querySelectorAll('img')).find((item) => item.alt === ${JSON.stringify(selectedAlt)});
    return {scrollTop:viewport.scrollTop, imageTop:image.closest('button').getBoundingClientRect().top - viewport.getBoundingClientRect().top};
  })()`;
  const beforeViewport = await js(viewportState);
  assert.ok(before.length > 0 && before.some((image) => !image.loaded), 'history has a delayed thumbnail');
  await js('fetch("/__release-images").then(() => true)');
  await waitFor(`Array.from(document.querySelectorAll('#viewport img')).some(image => image.alt === ${JSON.stringify(selectedAlt)} && image.naturalWidth > 0)`);
  const after = await js(imageState);
  const matching = after.find((image) => image.alt === selectedAlt);
  assert.ok(matching, 'the same thumbnail remains visible');
  assert.ok(Math.abs(matching.height - before.find((image) => image.alt === selectedAlt).height) < 1, 'thumbnail height must be reserved before its image loads');
  const afterViewport = await js(viewportState);
  assert.ok(Math.abs(afterViewport.scrollTop - beforeViewport.scrollTop) < 1, 'image decoding must not move the history scroll position');
  assert.ok(Math.abs(afterViewport.imageTop - beforeViewport.imageTop) < 1, 'the visible thumbnail must remain at the same viewport position');
  fs.writeFileSync(path.join(output, 'history-image.png'), (await window.webContents.capturePage()).toPNG());
  assert.deepEqual(errors, []);
  console.log('PASS delayed history image keeps its thumbnail height while loading. Artifacts: ' + output);
}

app.whenReady().then(run).catch((error) => { console.error(error); exitCode = 1; }).finally(async () => {
  window?.destroy(); await vite?.close(); app.exit(exitCode);
});
