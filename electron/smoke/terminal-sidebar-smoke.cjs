// Canonical terminal snapshots must settle the real sidebar even without SSE.
// Uses current source Electron, an isolated Vite server and temporary user data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-terminal-sidebar-'));
app.setPath('userData', path.join(output, 'user-data'));
let vite, window, exitCode = 0;
const errors = [];
const js = source => window.webContents.executeJavaScript(source, true);
async function waitFor(source) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, []);
    if (await js(source)) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error('Timed out: ' + source);
}
async function run() {
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({
    root: path.join(repo, 'web'), cacheDir: path.join(output, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, ws: false },
    plugins: [{
      name: 'terminal-sidebar-fixture',
      resolveId(id) { if (id === '/__terminal.js') return '\0terminal-sidebar-fixture'; },
      load(id) {
        if (id !== '\0terminal-sidebar-fixture') return;
        return `
          import React from 'react'; import {createRoot} from 'react-dom/client';
          import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
          import {queryKeys} from '/src/api/queryKeys.ts';
          import {useTranscriptData} from '/src/components/transcript/useTranscriptData.ts';
          import {TranscriptTurn} from '/src/components/transcript/TranscriptTurn.tsx';
          import {SessionItem} from '/src/components/session-rail/SessionItem.tsx';
          import {isSessionTurnRunning} from '/src/components/session-rail/activity.ts';
          import {SidebarProvider} from '/src/components/ui/sidebar.tsx';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {useOverlayStore} from '/src/state/overlayStore.ts';
          import {setLocale} from '/src/i18n/index.ts';
          import {applyTheme} from '/src/theme/theme.ts';
          import '/src/styles.css';
          setLocale('zh-CN'); window.setTheme = applyTheme;
          const h=React.createElement, sessionID='terminal-sidebar', turnID='fast-turn', input='input';
          const createdAt=new Date().toISOString(), noop=()=>{};
          const session={id:sessionID,title:'你好',running:false,createdAt,lastActivityAt:createdAt,backgroundProcessCount:0};
          const queryClient=new QueryClient({defaultOptions:{queries:{retry:false}}});
          const snapshot=turns=>queryClient.setQueryData(queryKeys.turns(sessionID),{pages:[{turns,hasMore:false}],pageParams:[undefined]});
          snapshot([]);
          const store=useOverlayStore.getState();
          window.fixture={
            start(ack) {store.startSubmittingTurn(sessionID,input);if(ack)store.acceptSubmittingTurn(sessionID,input,turnID);},
            finish(status) {snapshot([{id:turnID,sessionID,clientMessageID:input,status,createdAt,updatedAt:createdAt,
              error:status==='failed'?'connect: connection refused':undefined,
              messages:[{id:'user',sessionID,turnID,clientMessageID:input,role:'user',createdAt,parts:[{type:'text',text:'你好'}]}]}]);},
            ack() {store.acceptSubmittingTurn(sessionID,input,turnID);},
            next() {store.startSubmittingTurn(sessionID,'next-input');},
          };
          function Fixture() {
            const state=useOverlayStore();
            const {transcript}=useTranscriptData({sessionID,sessionRunning:false,token:''});
            return h(TooltipProvider,null,
              h(SidebarProvider,{style:{minHeight:0,width:260}},h('ul',{id:'rail',style:{width:'100%'}},h(SessionItem,{
                session,running:isSessionTurnRunning(session,state.runningTurns,state.turnPhases),selected:true,completed:false,
                archivePending:false,hasProjects:false,projectChangePending:false,suppressInteractiveState:false,dragging:false,
                onSelect:noop,onOpenSplit:noop,onOpenProjectPicker:noop,onPinChange:noop,onRemoveProject:async()=>{},
                onArchive:noop,onRename:async()=>{},onPointerDragStart:noop,onPointerDragMove:noop,onPointerDragEnd:noop,onPointerDragCancel:noop
              }))),
              h('main',{style:{margin:32}},...transcript.turnVMs.map(turn=>h(TranscriptTurn,{key:turn.key,turn,sessionID,token:''}))));
          }
          createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client:queryClient},h(Fixture)));
        `;
      },
      configureServer(server) {
        server.middlewares.use('/__terminal-fixture', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await server.transformIndexHtml('/__terminal-fixture', '<!doctype html><html><body><div id="root"></div><script type="module" src="/__terminal.js"></script></body></html>'));
          } catch (error) { next(error); }
        });
      },
    }],
  });
  await vite.listen();
  window = new BrowserWindow({width:950,height:600,show:true,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  const url = 'http://127.0.0.1:' + vite.httpServer.address().port + '/__terminal-fixture';
  const spinner = `document.querySelector('#rail [aria-label="处理中"]')`;
  for (const status of ['failed', 'cancelled', 'completed']) {
    for (const ack of [false, true]) {
      await window.loadURL(url);
      await waitFor('!!window.fixture && !!document.querySelector("#rail")');
      await js(`window.setTheme(${JSON.stringify(ack ? 'dark' : 'light')}); window.fixture.start(${ack})`);
      await waitFor(`!!${spinner}`);
      await js(`window.fixture.finish(${JSON.stringify(status)})`);
      await waitFor(`!${spinner} && !!document.querySelector('[data-turn-header]')`);
      if (status === 'failed') await waitFor(`!!document.querySelector('[data-current-turn-error]')`);
      assert.equal(await js(`document.querySelector('main').textContent.includes('等待模型')`), false);
      await js('window.fixture.ack(); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      assert.equal(await js(`!!${spinner}`), false, 'late ACK must not revive the spinner');
      fs.writeFileSync(path.join(output, status + '-' + (ack ? 'dark' : 'light') + '.png'), (await window.webContents.capturePage()).toPNG());
      await js('window.fixture.next()');
      await waitFor(`!!${spinner}`);
    }
  }
  assert.deepEqual(errors, []);
  console.log('PASS terminal snapshots before/after ACK, failed/cancelled/completed, real sidebar + transcript, next submission, light/dark. Artifacts: ' + output);
}
app.whenReady().then(run).catch(error => { console.error(error); exitCode = 1; }).finally(async () => {
  window?.destroy(); await vite?.close(); app.exit(exitCode);
});
