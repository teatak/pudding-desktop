// Real source Electron + Transcript; isolated canonical fixtures, no user data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-notification-scroll-'));
const output = process.env.PUDDING_SMOKE_OUTPUT || path.join(home, 'results');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(home, 'user-data'));
app.on('window-all-closed', () => {});
const baseline = process.env.PUDDING_SMOKE_BASELINE_REF;
const baselineFiles = baseline && new Map([
  'TranscriptList.tsx', 'TranscriptTurn.tsx', 'WidgetNotificationCard.tsx',
].map(name => [name, execFileSync('git', ['show', baseline + ':web/src/components/transcript/' + name], { cwd: repo, encoding: 'utf8' })]));
let vite, window;
const errors = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const js = code => window.webContents.executeJavaScript(code, true);
async function waitFor(code, label) {
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    assert.deepEqual(errors, []);
    if (await js(code)) return;
    await delay(20);
  }
  throw new Error('Timed out: ' + label);
}

function rendererFixture() {
  setLocale('zh-CN');
  const compact = new URLSearchParams(location.search).get('scenario') === 'compact';
  const h = React.createElement, sessionID = 'notification-scroll-' + (compact ? 'compact' : 'payload');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const fixture = window.fixture = { formats: 0, itemRequests: 0, frames: [], watching: false };
  const data = { history: Array.from({ length: compact ? 1 : 1000 }, (_, round) => ({ round, seat: 'West', cards: [3, 5, 7, 9], summary: '轮到西席出牌，保留完整业务上下文。' })) };
  Object.defineProperty(data, 'toJSON', { value() { fixture.formats++; return { history: data.history }; } });
  function turn(id, index, metadata, text) {
    const createdAt = new Date(Date.UTC(2026, 9, 28, 0, index)).toISOString();
    const userText = compact ? '出牌' : '完整小组件通知';
    return { id, sessionID, clientMessageID: id, status: 'completed', createdAt, updatedAt: createdAt, messages: [
      { id: id + '-user', turnID: id, sessionID, role: 'user', clientMessageID: id, kind: 'text', createdAt, turnIndex: 0, text: userText, parts: [{ type: 'text', text: userText }], metadata },
      ...(text ? [{ id: id + '-answer', turnID: id, sessionID, role: 'assistant', kind: 'text', createdAt, turnIndex: 1, text, parts: [
        ...(compact ? [] : [
          { type: 'tool_use', id: id + '-call', name: 'builtin_widget_invoke', args: { name: 'play', input: {} } },
          { type: 'tool_result', id: id + '-call', name: 'builtin_widget_invoke', ok: true, content: '{"ok":true}' },
        ]),
        { type: 'text', text },
      ] }] : []),
    ] };
  }
  const turns = [];
  for (let i = 0; i < 160; i++) {
    turns.push(turn('notice-' + i, i * 2, { widgetNotification: {
      runID: 'run', itemID: 'game', title: 'Dou Dizhu', notificationID: 'notice-' + i, participantID: 'west',
      delivery: 'request-action', audience: { kind: 'selected' }, summary: compact ? '出牌' : '轮到 西席 出牌', message: compact ? '出牌' : '请根据当前局面出牌', data,
    } }));
    turns.push(turn('action-' + i, i * 2 + 1, { widgetAction: { sourceMessageID: 'notice-' + i + '-user' } },
      compact ? '好。' : '**第 ' + i + ' 手**：队友只剩 3 张，我还是不出。\n\n' + '现在局面很关键，保留大牌并观察后续出牌。'.repeat(1 + i % 4)));
  }
  const originalFetch = window.fetch;
  window.fetch = async (url, options) => {
    const target = new URL(String(url), location.href);
    if (target.pathname === '/settings') return Response.json({ settings: {} });
    if (target.pathname === '/sessions/' + sessionID + '/turns') {
      // Keep the diagnostic toJSON non-enumerable and out of transport parsing.
      const response = new Response('{}', { headers: { 'Content-Type': 'application/json' } });
      response.json = async () => ({ turns, hasMore: false });
      return response;
    }
    if (target.pathname === '/studio/items/game') {
      fixture.itemRequests++;
      return Response.json({ id: 'game', kind: 'widget', name: 'Dou Dizhu', icon: 'gamepad-2', iconColor: 'violet',
        revision: 1, headRevision: '', activeRevision: '', bindings: {}, bindingVersion: 0, deleted: false,
        createdAt: '2026-10-28T00:00:00Z', updatedAt: '2026-10-28T00:00:00Z' });
    }
    return originalFetch(url, options);
  };
  function Fixture() {
    return h('main', { className: 'pudding-chat-pane', style: { height: '100vh', display: 'flex', flexDirection: 'column' } },
      h('div', { className: 'pudding-conversation relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background',
        style: { '--pudding-composer-mask-height': '24px', '--pudding-composer-overlay-height': '100px' } },
      h(Transcript, { sessionID, token: 'fixture-token', searchSlot: 'primary', searchState: { terms: [] } })));
  }
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path: '/', component: Fixture });
  const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: ['/'] }) });
  createRoot(document.getElementById('root')).render(h(QueryClientProvider, { client }, h(TooltipProvider, null, h(RouterProvider, { router }))));
  fixture.viewport = () => document.querySelector('[data-transcript-viewport]');
  fixture.sample = () => {
    const v = fixture.viewport(), bounds = v.getBoundingClientRect();
    const rows = [...v.querySelectorAll('[role="listitem"]')].map(row => row.getBoundingClientRect());
    const top = rows[0]?.top ?? bounds.bottom, bottom = rows.at(-1)?.bottom ?? bounds.top;
    return { time: performance.now(), top: v.scrollTop, height: v.scrollHeight,
      uncoveredTop: Math.max(0, Math.min(bounds.height, top - bounds.top)),
      uncoveredBottom: Math.max(0, Math.min(bounds.height, bounds.bottom - bottom)),
      rows: rows.length, notices: v.querySelectorAll('[data-widget-notification]').length,
      first: v.querySelector('[role="listitem"] [data-transcript-turn-id]')?.dataset.transcriptTurnId };
  };
  fixture.watch = () => {
    fixture.frames = []; fixture.formats = 0; fixture.itemRequests = 0; fixture.watching = true;
    const frame = () => {
      if (!fixture.watching) return;
      // Geometry samples can miss displayed frames while renderer JavaScript is busy.
      fixture.timer = setTimeout(() => { if (fixture.watching) fixture.frames.push(fixture.sample()); }, 0);
      fixture.raf = requestAnimationFrame(frame);
    };
    fixture.raf = requestAnimationFrame(frame);
  };
  fixture.stop = () => { fixture.watching = false; cancelAnimationFrame(fixture.raf); clearTimeout(fixture.timer);
    return { frames: fixture.frames, formats: fixture.formats, itemRequests: fixture.itemRequests, final: fixture.sample() }; };
  fixture.invalidateItem = () => client.invalidateQueries({ queryKey: ['studio', 'game'] });
}

async function run() {
  const electronDirectory = path.join(repo, 'web/node_modules/electron');
  const executable = path.join(electronDirectory, 'dist', fs.readFileSync(path.join(electronDirectory, 'path.txt'), 'utf8').trim());
  assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(executable));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({ root: path.join(repo, 'web'), cacheDir: path.join(home, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false }, plugins: [{
      name: 'notification-scroll-fixture', enforce: 'pre',
      transform(_code, id) { if (baselineFiles) for (const [name, source] of baselineFiles) if (id.endsWith('/components/transcript/' + name)) return source; },
      resolveId(id) { if (id === '/__notification-scroll.js') return '\0notification-scroll-fixture'; },
      load(id) { if (id !== '\0notification-scroll-fixture') return;
        return `import React from 'react';
          import {createRoot} from 'react-dom/client';
          import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
          import {createRootRoute,createRoute,createRouter,createMemoryHistory,RouterProvider} from '@tanstack/react-router';
          import {Transcript} from '/src/components/Transcript.tsx';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {setLocale} from '/src/i18n/index.ts';
          import '/src/styles.css';
          (${rendererFixture.toString()})();`; },
      configureServer(server) { server.middlewares.use('/__fixture', async (_req, res, next) => {
        try { res.setHeader('Content-Type', 'text/html'); res.end(await server.transformIndexHtml('/__fixture', '<!doctype html><html><body><div id="root"></div><script type="module" src="/__notification-scroll.js"></script></body></html>')); }
        catch (error) { next(error); }
      }); },
    }] });
  await vite.listen();
  for (const scenario of [
    { name: 'payload', width: 1000, height: 760, outputPrefix: '' },
    { name: 'compact', width: 720, height: 1000, outputPrefix: 'compact-' },
  ]) {
    window = new BrowserWindow({ width: scenario.width, height: scenario.height, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
    await window.loadURL('http://127.0.0.1:' + vite.httpServer.address().port + '/__fixture?scenario=' + scenario.name);
    await waitFor("Boolean(document.querySelector('[data-widget-notification]'))", scenario.name + ' notifications');
    await delay(500);
    await js('window.fixture.watch()');
    const point = await js('(() => {const r=window.fixture.viewport().getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+r.height/2)}})()');
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    // Native rapid wheel input, first through unmeasured history then back down.
    for (const direction of [1, -1, 1]) {
      for (let i = 0; i < 38; i++) {
        window.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: direction * 900 });
        await delay(16);
      }
    }
    await delay(300);
    const result = await js('window.fixture.stop()');
    const gaps = result.frames.filter(frame => frame.uncoveredTop > 24 || frame.uncoveredBottom > 140);
    result.scenario = scenario.name;
    result.gapFrames = gaps.length;
    result.maxUncovered = Math.max(...result.frames.map(frame => Math.max(frame.uncoveredTop, frame.uncoveredBottom)));
    result.maxFrameMS = Math.max(...result.frames.slice(1).map((frame, i) => frame.time - result.frames[i].time));
    fs.writeFileSync(path.join(output, scenario.outputPrefix + 'result.json'), JSON.stringify(result, null, 2));
    fs.writeFileSync(path.join(output, scenario.outputPrefix + 'final.png'), (await window.webContents.capturePage()).toPNG());
    console.info('[notification-scroll]', JSON.stringify({ ...result, frames: result.frames.length, final: result.final, output }));
    assert.ok(result.frames.length > 30, scenario.name + ': collects geometry samples during rapid scrolling');
    assert.equal(result.formats, 0, scenario.name + ': collapsed notification payloads must not be serialized while scrolling');
    assert.ok(result.itemRequests <= 1, scenario.name + ': virtual remounts must reuse the shared item query');
    assert.equal(result.gapFrames, 0, scenario.name + ': mounted rows must cover the viewport during rapid wheel input: ' + JSON.stringify(gaps.slice(0, 4)));
    await js('window.fixture.invalidateItem()');
    assert.ok((await js('window.fixture.itemRequests')) > result.itemRequests, scenario.name + ': explicit invalidation still refreshes widget appearance');
    assert.deepEqual(errors, []);
    window.destroy();
    window = undefined;
  }
}
app.whenReady().then(run).then(() => finish(0)).catch(error => {
  console.error(error.stack || error);
  fs.writeFileSync(path.join(output, 'error.txt'), String(error.stack || error));
  return finish(1);
});
async function finish(code) {
  window?.destroy();
  await vite?.close();
  app.exit(code);
}
