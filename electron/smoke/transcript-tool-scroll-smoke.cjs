// Run with the source Electron executable (Linux: web/node_modules/electron/dist/electron).
// Isolated real Transcript + canonical REST fixtures. No daemon or production data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-disclosure-smoke-'));
const output = process.env.PUDDING_SMOKE_OUTPUT || path.join(home, 'results');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(home, 'user-data'));
app.on('window-all-closed', () => {});
const baseline = process.env.PUDDING_SMOKE_BASELINE_REF;
const baselineSource = baseline && execFileSync('git', ['show', baseline + ':web/src/components/transcript/TranscriptList.tsx'], { cwd: repo, encoding: 'utf8' });
let vite, window;
const errors = [], results = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const js = code => window.webContents.executeJavaScript(code, true);
async function waitFor(code, label) {
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    assert.deepEqual(errors, []);
    if (await js(code)) return;
    await delay(20);
  }
  throw new Error('Timed out: ' + label + ' ' + JSON.stringify(await js('window.fixture?.sample()')));
}

// Serialized into Vite so imports, rendering, query parsing and disclosure state
// all use production code. The fixture exposes DOM observations only, not refs.
function rendererFixture() {
  setLocale('zh-CN');
  const h = React.createElement;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let activeID, turns, select;
  let seq = 0;
  function turn(id, index, parts) {
    const createdAt = new Date(Date.UTC(2026, 8, 23, 0, index)).toISOString();
    const text = '请执行工具并检查结果。';
    return { id, sessionID: activeID, clientMessageID: id, status: 'completed', createdAt, updatedAt: createdAt, messages: [
      { id: id + '-user', turnID: id, sessionID: activeID, role: 'user', clientMessageID: id, kind: 'text', createdAt, turnIndex: 0, text, parts: [{ type: 'text', text }] },
      { id: id + '-answer', turnID: id, sessionID: activeID, role: 'assistant', kind: 'text', createdAt, turnIndex: 1, text: '', parts },
    ] };
  }
  function load(id) {
    activeID = id;
    turns = [];
    if (!id.startsWith('short')) for (let i = 0; i < 4; i++) turns.push(turn('history-' + i, i, [{ type: 'text', text: '之前的对话内容。'.repeat(110) }]));
    const parts = [{ type: 'text', text: '正在检查。' }];
    const count = id.includes('group') ? (id.startsWith('short') ? 14 : 10) : 1;
    const lines = id.includes('nested') ? 80 : id.startsWith('short') ? 35 : 7;
    if (id === 'short-media') {
      const image = name => ({ id: name, name: name + '.png', attachmentKey: activeID + '/' + name + '.png', mime: 'image/png', size: 68, url: '/__image.png?name=' + name });
      for (const [i, name] of ['builtin_browser_screenshot', 'builtin_browser_click', 'builtin_browser_screenshot'].entries()) {
        const attachments = name === 'builtin_browser_screenshot' ? [image('screenshot-' + i)] : [];
        parts.push({ type: 'tool_use', id: 'media-' + i, name, args: {} },
          { type: 'tool_result', id: 'media-' + i, name, ok: true, content: '{}', attachments },
          ...attachments.map(attachment => ({ type: 'attachment', ...attachment })));
      }
      parts.push({ type: 'text', text: '以下是交付的照片。' },
        { type: 'tool_use', id: 'photo', name: 'builtin_camera_capture', args: {} },
        { type: 'tool_result', id: 'photo', name: 'builtin_camera_capture', ok: true, content: '{}', attachments: [image('photo')] });
    } else for (let i = 0; i < count; i++) parts.push(
      { type: 'tool_use', id: 'call-' + i, name: 'builtin_command_run', args: { command: 'printf result-' + i } },
      { type: 'tool_result', id: 'call-' + i, name: 'builtin_command_run', ok: true, content: JSON.stringify({ command: 'printf result-' + i, exitCode: 0, durationMs: 100, stdout: Array.from({ length: lines }, (_, j) => '输出 ' + j + ': 检查结果正常。').join('\n') }) },
    );
    parts.push({ type: 'text', text: '处理完成。' });
    turns.push(turn('tool-turn', turns.length, parts));
    select(id);
  }
  window.fetch = async url => {
    const target = new URL(String(url), location.href);
    if (target.pathname === '/settings') return Response.json({ settings: {} });
    if (target.pathname === '/sessions/' + activeID + '/turns') return Response.json({ turns, hasMore: false });
    if (target.pathname === '/sessions/' + activeID + '/turn-outline') return Response.json({ turns: turns.map(turn => ({
      id: turn.id, createdAt: turn.createdAt, prompt: turn.messages[0].text, answer: turn.messages[1].text,
    })) });
    throw new Error('Unexpected fixture request: ' + target.pathname);
  };
  function Fixture() {
    const [id, setID] = React.useState('');
    select = setID;
    return h('main', { style: { height: '100vh', display: 'flex', flexDirection: 'column', '--pudding-composer-mask-height': '24px', '--pudding-composer-overlay-height': '100px' } },
      id ? h(Transcript, { key: id, sessionID: id, sessionRunning: id === 'long-stream', token: 'fixture-token', searchSlot: 'primary', searchState: { terms: [] } }) : null);
  }
  const root = createRootRoute();
  const route = createRoute({ getParentRoute: () => root, path: '/', component: Fixture });
  const router = createRouter({ routeTree: root.addChildren([route]), history: createMemoryHistory({ initialEntries: ['/'] }) });
  createRoot(document.getElementById('root')).render(h(QueryClientProvider, { client }, h(TooltipProvider, null, h(RouterProvider, { router }))));
  const fixture = window.fixture = {
    load,
    ready: () => Boolean(select),
    viewport: () => document.querySelector('[data-transcript-viewport]'),
    outer: () => document.querySelector('[data-transcript-turn-id="tool-turn"] details'),
    stream: () => useOverlayStore.getState().applyEvent({
      kind: 'turn.delta', sessionID: activeID, turnID: 'streaming-turn', seq: ++seq,
      part: 'text', delta: '\n\n' + '正在生成的回复应当延续当前阅读位置。'.repeat(5),
    }),
    append: async () => {
      turns.push(turn('appended-turn', turns.length, [{ type: 'text', text: '新到达的消息不应打断正在阅读的位置。\n\n'.repeat(80) }]));
      await refreshLatestTurns(client, 'fixture-token', activeID);
    },
    sample: () => {
      const v = fixture.viewport(), row = fixture.outer(), top = v.getBoundingClientRect().top;
      const list = v.querySelector('[role="list"]'), grid = list?.firstElementChild;
      const tail = list?.querySelector('[role="presentation"][data-index]');
      const tailBottom = tail?.getBoundingClientRect().bottom;
      const anchor = Array.from(v.querySelectorAll('[data-transcript-turn-id]')).find(el => el.getBoundingClientRect().bottom > top + 1);
      const selected = fixture.anchorID && v.querySelector('[data-transcript-turn-id="' + fixture.anchorID + '"]');
      return { time: performance.now(), top: v.scrollTop, height: v.scrollHeight, client: v.clientHeight,
        gap: Math.max(0, v.scrollHeight - v.clientHeight - v.scrollTop),
        tailGap: tail ? v.getBoundingClientRect().bottom - tailBottom : null,
        tailSizerGap: tail ? list.getBoundingClientRect().bottom - tailBottom : null,
        gridSizerGap: grid ? list.getBoundingClientRect().bottom - grid.getBoundingClientRect().bottom : null,
        jump: Boolean(document.querySelector('[data-transcript-jump-latest]')),
        open: row?.open, summaryTop: row?.querySelector('summary').getBoundingClientRect().top - top,
        anchorID: anchor?.dataset.transcriptTurnId, anchorTop: selected ? selected.getBoundingClientRect().top - top : null };
    },
    watch: () => {
      fixture.anchorID = fixture.sample().anchorID;
      fixture.frames = [];
      fixture.watching = true;
      const frame = () => {
        if (!fixture.watching) return;
        fixture.timer = setTimeout(() => { if (fixture.watching) fixture.frames.push({ kind: 'post-frame', ...fixture.sample() }); }, 0);
        fixture.raf = requestAnimationFrame(frame);
      };
      fixture.raf = requestAnimationFrame(frame);
    },
    stop: () => {
      fixture.watching = false;
      cancelAnimationFrame(fixture.raf);
      clearTimeout(fixture.timer);
      return fixture.frames;
    },
  };
  document.addEventListener('click', event => {
    if (!fixture.watching || !event.target.closest('summary')) return;
    // The second callback runs before ResizeObserver's deferred next-frame
    // scroll, if one exists; it observes geometry from the intervening paint.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (fixture.watching) fixture.frames.push({ kind: 'before-next-frame', ...fixture.sample() });
    }));
  }, true);
}

async function load(id) {
  await js('window.fixture.load(' + JSON.stringify(id) + ')');
  await waitFor('Boolean(window.fixture.outer())', id + ' mounted');
  await delay(400);
  const state = await js('window.fixture.sample()');
  assert.ok(state.gap < 2 && !state.jump, id + ': initially follows latest');
  return state;
}
async function point(expression) {
  return js(`(() => { const el=${expression}, r=el.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
    if(!el.contains(document.elementFromPoint(x,y))) throw Error('Native target is outside the viewport or obscured');
    return {x:Math.round(x),y:Math.round(y)}; })()`);
}
async function wheel(deltaY, expression = 'window.fixture.viewport()') {
  const p = expression === 'window.fixture.viewport()'
    ? await js('(() => { const r=window.fixture.viewport().getBoundingClientRect(); return {x:Math.round(r.left+5),y:Math.round(r.top+r.height/2)}; })()')
    : await point(expression);
  window.webContents.sendInputEvent({ type: 'mouseMove', ...p });
  window.webContents.sendInputEvent({ type: 'mouseWheel', ...p, deltaX: 0, deltaY });
  await delay(250);
}
async function toggle(name, settle = 350, details = 'window.fixture.outer()') {
  await js('window.fixture.watch()');
  const before = await js('window.fixture.sample()');
  const wasOpen = await js(details + '.open');
  const p = await point(details + '.querySelector("summary")');
  window.webContents.sendInputEvent({ type: 'mouseMove', ...p });
  window.webContents.sendInputEvent({ type: 'mouseDown', ...p, button: 'left', clickCount: 1 });
  window.webContents.sendInputEvent({ type: 'mouseUp', ...p, button: 'left', clickCount: 1 });
  await waitFor(details + '.open === ' + !wasOpen, name + ' changed');
  if (settle) await delay(settle);
  const after = await js('window.fixture.sample()'), frames = await js('window.fixture.stop()');
  const result = { name, before, after, frames };
  results.push(result);
  fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(result, null, 2));
  if (settle >= 300) assert.ok(frames.length >= 5, name + ': observed the disclosure transition');
  return result;
}
function follows(result) {
  assert.ok(result.after.gap < 2 && !result.after.jump, result.name + ': ends at latest');
  assert.ok(result.frames.every(frame => frame.gap < 2 && !frame.jump), result.name + ': must follow in every observed paint: ' + JSON.stringify(result.frames.filter(frame => frame.gap >= 2 || frame.jump).slice(0, 4)));
  // scrollHeight can itself be stale: a too-tall virtual sizer can report a
  // zero gap while the real rows end above it. Require a mounted tail and
  // compare actual DOM bottoms, including after rapid disclosure changes.
  const realBottomMatches = frame => Number.isFinite(frame.tailSizerGap) && Math.abs(frame.tailSizerGap) < 2 &&
    Number.isFinite(frame.gridSizerGap) && Math.abs(frame.gridSizerGap) < 2 && Number.isFinite(frame.tailGap) &&
    (frame.height <= frame.client || Math.abs(frame.tailGap) < 2);
  assert.ok([result.after, ...result.frames].every(realBottomMatches), result.name + ': virtual sizer and actual content must share the bottom: ' + JSON.stringify([result.after, ...result.frames].filter(frame => !realBottomMatches(frame)).slice(0, 4)));
}

async function run() {
  const electronDirectory = path.join(repo, 'web/node_modules/electron');
  const executable = path.join(electronDirectory, 'dist', fs.readFileSync(path.join(electronDirectory, 'path.txt'), 'utf8').trim());
  assert.equal(fs.realpathSync(process.execPath), fs.realpathSync(executable));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({ root: path.join(repo, 'web'), cacheDir: path.join(home, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false }, plugins: [{
      name: 'disclosure-fixture', enforce: 'pre',
      transform(_code, id) { if (baselineSource && id.endsWith('/components/transcript/TranscriptList.tsx')) return baselineSource; },
      resolveId(id) { if (id === '/__disclosure.js') return '\0disclosure-fixture'; },
      load(id) {
        if (id !== '\0disclosure-fixture') return;
        return `import React from 'react';
          import {createRoot} from 'react-dom/client';
          import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
          import {createRootRoute,createRoute,createRouter,createMemoryHistory,RouterProvider} from '@tanstack/react-router';
          import {Transcript} from '/src/components/Transcript.tsx';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {refreshLatestTurns} from '/src/components/transcript/useTranscriptTurns.ts';
          import {useOverlayStore} from '/src/state/overlayStore.ts';
          import {setLocale} from '/src/i18n/index.ts';
          import '/src/styles.css';
          (${rendererFixture.toString()})();`;
      },
      configureServer(server) {
        server.middlewares.use('/__image.png', (_req, res) => {
          res.setHeader('Content-Type', 'image/png');
          res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64'));
        });
        server.middlewares.use('/__fixture', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await server.transformIndexHtml('/__fixture', '<!doctype html><html><head><title>Transcript disclosure regression</title></head><body><div id="root"></div><script type="module" src="/__disclosure.js"></script></body></html>'));
          } catch (error) { next(error); }
        });
      },
    }] });
  await vite.listen();
  window = new BrowserWindow({ width: 1000, height: 650, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  const url = 'http://127.0.0.1:' + vite.httpServer.address().port + '/__fixture';
  await window.loadURL(url);
  assert.equal(window.webContents.getURL(), url);
  await waitFor('Boolean(window.fixture?.ready())', 'fixture ready');

  await load('long-stream');
  for (const distance of [1, 8]) {
    const pinned = await js('fixture.sample()');
    await wheel(distance);
    const edge = await js('fixture.sample()');
    assert.equal(pinned.top - edge.top, distance, 'native upward movement in pixels');
    assert.equal(edge.jump, false, distance + 'px is still following');
    await js('fixture.stream()');
    await waitFor(`fixture.sample().height > ${edge.height} && fixture.sample().gap < 2 && !fixture.sample().jump`, 'output still follows after ' + distance + 'px');
    await delay(300);
  }

  // Control the two steps in the renderer so the stream grows inside one gesture.
  const gesture = await js(`(async () => {
    const v = fixture.viewport();
    const up = px => {
      v.dispatchEvent(new WheelEvent('wheel', {deltaY: -px, bubbles: true}));
      v.scrollTop -= px;
    };
    const start = fixture.sample();
    up(4);
    fixture.stream();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const during = fixture.sample();
    up(5);
    return {start, during};
  })()`);
  assert.ok(gesture.during.height > gesture.start.height, 'reply grew between upward steps');
  assert.equal(gesture.start.top - gesture.during.top, 4, 'stream does not pull the reader down mid-gesture');
  assert.equal(gesture.during.jump, false, 'stream growth does not count as upward movement');
  await waitFor('fixture.sample().jump', 'cumulative 9px upward scroll releases following');
  await js('fixture.stream()');
  await delay(400);
  const reading = await js('fixture.sample()');
  assert.ok(reading.height > gesture.during.height && reading.jump, 'later output stays detached');
  assert.equal(gesture.start.top - reading.top, 9, 'later output preserves the reading position');
  await js('document.querySelector("[data-transcript-jump-latest]").click()');
  await waitFor('fixture.sample().gap < 2 && !fixture.sample().jump', 'jump returns to latest');
  await js('fixture.stream()');
  await waitFor(`fixture.sample().height > ${reading.height} && fixture.sample().gap < 2 && !fixture.sample().jump`, 'jump restores following during streaming');
  console.info('[stream] slight scroll, exact threshold and scrolling during output passed');

  for (const type of ['single', 'group']) {
    const initial = await load('short-' + type + '-wheel');
    assert.equal(initial.height, initial.client, 'fresh short fixture fits');
    await wheel(120);
    assert.equal((await js('window.fixture.sample()')).top, 0, 'upward wheel cannot move a fitting transcript');
    follows(await toggle(type + '-fresh-expand'));
    // Scroll genuinely upward to detach before collapse. The header is then
    // visible for the next native click; no programmatic scrollIntoView.
    const expanded = await js('window.fixture.sample()');
    assert.ok(expanded.top > 0, 'expanded fixture overflows');
    await wheel(2000);
    await waitFor('window.fixture.sample().top === 0 && window.fixture.sample().jump', 'genuine reading scroll');
    const collapsed = await toggle(type + '-detached-collapse');
    assert.equal(collapsed.after.height, collapsed.after.client, 'collapsed fixture fits again');
    assert.equal(collapsed.after.top, 0);
    assert.equal(collapsed.after.jump, false, 'fitting content must hide jump-to-latest even while detached');
    await js('window.fixture.append()');
    await delay(400);
    const appended = await js('window.fixture.sample()');
    assert.ok(appended.height > appended.client && appended.top < 2 && appended.jump, 'append after detached collapse preserves reading intent');
    console.info('[disclosure]', type + ': short wheel, genuine detachment, fitting collapse and detached append passed');

    await load('long-' + type);
    for (let i = 0; i < 2; i++) {
      follows(await toggle(type + '-following-expand-' + i));
      follows(await toggle(type + '-following-collapse-' + i));
    }
    // Close as soon as the native opening click has committed. Pending row
    // ResizeObserver deliveries must not restore a stale expanded height.
    const rapid = await toggle(type + '-rapid-expand', 0);
    follows(rapid);
    const restored = await toggle(type + '-rapid-collapse');
    follows(restored);
    assert.equal(restored.after.height, rapid.before.height, 'rapid toggle restores the original list geometry');
    await wheel(100);
    const reading = await js('window.fixture.sample()');
    assert.ok(reading.jump && reading.gap > 20, 'reading fixture is genuinely detached');
    const result = await toggle(type + '-reading-expand');
    assert.ok(result.frames.every(frame => Math.abs(frame.top - result.before.top) < 2 && Math.abs(frame.anchorTop - result.before.anchorTop) < 2 && frame.jump), 'reading expansion keeps the anchor and does not resume following');
    console.info('[disclosure]', type + ': repeated following toggles and reading anchor passed');
  }

  await load('long-single-nested');
  follows(await toggle('nested-expand'));
  await js(`window.fixture.inner = Array.from(window.fixture.outer().querySelectorAll('*')).find(el => el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY))`);
  assert.ok(await js('Boolean(window.fixture.inner)'), 'terminal contains a real nested scroll area');
  const outerBefore = await js('window.fixture.sample()');
  await wheel(-200, 'window.fixture.inner');
  const innerBefore = await js('window.fixture.inner.scrollTop');
  assert.ok(innerBefore > 0, 'native wheel moved the inner terminal');
  await wheel(80, 'window.fixture.inner');
  assert.ok(await js('window.fixture.inner.scrollTop < ' + innerBefore), 'native upward wheel moved the inner terminal');
  const outerAfter = await js('window.fixture.sample()');
  assert.equal(outerAfter.top, outerBefore.top, 'inner wheel did not move the transcript');
  await js('window.fixture.append()');
  await delay(400);
  const afterAppend = await js('window.fixture.sample()');
  assert.ok(afterAppend.gap < 2 && !afterAppend.jump, 'inner upward wheel must not detach outer following');

  await load('short-media');
  await waitFor('Array.from(window.fixture.viewport().querySelectorAll("img")).some(img => img.alt === "photo.png" && img.naturalWidth > 0)', 'delivered photo loads outside tools');
  const images = () => js('Array.from(window.fixture.viewport().querySelectorAll("img")).map(img => ({name:img.alt, inside:!!img.closest("details"), loaded:img.naturalWidth>0}))');
  assert.deepEqual(await images(), [{ name: 'photo.png', inside: false, loaded: true }], 'closed process hides screenshots and preserves the delivered photo');
  follows(await toggle('media-group-expand'));
  assert.deepEqual(await images(), [{ name: 'photo.png', inside: false, loaded: true }], 'group expansion keeps individual screenshot details collapsed');
  // Image decoding can finish before the inner disclosure's height transition.
  // Check its frames as well as the subsequent collapse of the whole group.
  follows(await toggle('media-screenshot-expand', 350, 'window.fixture.outer().querySelector("details")'));
  await waitFor('window.fixture.outer().querySelector("img")?.naturalWidth > 0', 'expanded screenshot loads');
  assert.deepEqual(await images(), [
    { name: 'screenshot-0.png', inside: true, loaded: true }, { name: 'photo.png', inside: false, loaded: true },
  ], 'original screenshot appears once inside its tool');
  follows(await toggle('media-group-collapse'));
  assert.deepEqual(await images(), [{ name: 'photo.png', inside: false, loaded: true }]);
  console.info('[disclosure] process screenshots fold together, expand on demand and preserve delivered photos');
  assert.deepEqual(errors, []);
  console.info('PASS transcript disclosure geometry, following and reading. Artifacts: ' + output);
}
app.whenReady().then(run).then(() => finish(0), error => { console.error(error); return finish(1); });
async function finish(code) {
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: code === 0, baseline: baseline || null, errors, scenarios: results.map(({ name, before, after, frames }) => ({ name, before, after, frameCount: frames.length })) }, null, 2));
  if (window && !window.isDestroyed()) {
    fs.writeFileSync(path.join(output, 'final.png'), (await window.webContents.capturePage()).toPNG());
    window.destroy();
  }
  await vite?.close();
  app.exit(code);
}
