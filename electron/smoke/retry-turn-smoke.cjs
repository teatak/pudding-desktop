// Current source Electron + isolated Vite/API fixtures. No live daemon or data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-retry-turn-'));
app.setPath('userData', path.join(output, 'user-data'));
const sessionID = 'retry-fixture';
const timestamp = new Date().toISOString();
const retryError = 'openai: status 429: {"error":"Provider temporarily rate-limited upstream. Please retry shortly.","code":429}\nAdditional diagnostic details must remain available when the visible row is truncated.';
const user = { id: 'user', sessionID, turnID: 'root', clientMessageID: 'input', role: 'user', kind: 'text', text: '检查构建结果', parts: [{ type: 'text', text: '检查构建结果' }], turnIndex: 0, createdAt: timestamp };
const turns = [{ id: 'root', sessionID, clientMessageID: 'input', status: 'failed', error: '503 Service Unavailable', messages: [user], createdAt: timestamp, updatedAt: timestamp }];
const clients = new Set();
const requests = [];
const errors = [];
let server, window, acknowledgeFirstRetry, seq = 2, acknowledgements = 0;
const evaluate = source => window.webContents.executeJavaScript(source, true);
const retrySelector = '[aria-label="重试本轮"]';
const historySelector = '[data-retry-disclosure] > details > summary';
function emit(event) {
  for (const client of clients) client.write(`event: ${event.kind}\ndata: ${JSON.stringify({ sessionID, ...event })}\n\n`);
}
function terminal(status) {
  const turn = turns.at(-1);
  turn.status = status;
  turn.updatedAt = new Date().toISOString();
  if (status === 'failed') turn.error = retryError;
  if (status === 'completed') turn.messages = [{ id: 'answer', sessionID, turnID: turn.id, role: 'assistant', kind: 'text', text: '构建已完成。', parts: [{ type: 'text', text: '构建已完成。' }], turnIndex: 1, createdAt: turn.updatedAt }];
  emit({ kind: 'turn.' + status, seq: ++seq, turnID: turn.id, error: turn.error, assistantMessageID: status === 'completed' ? 'answer' : undefined });
}
function json(res, body, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); }
async function api(req, res) {
  const url = new URL(req.url, 'http://fixture.invalid');
  assert.ok(url.pathname.startsWith('/sessions/' + sessionID), 'every request is session-scoped');
  if (url.pathname.endsWith('/events')) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(': connected\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
  }
  assert.equal(req.headers.authorization, 'Bearer fixture-token');
  if (url.pathname.endsWith('/retry')) {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    assert.deepEqual(Object.keys(body), ['clientMessageID']);
    assert.ok(body.clientMessageID);
    const parentID = url.pathname.split('/').at(-2);
    requests.push({ parentID, ...body });
    const duplicate = turns.find(turn => turn.clientMessageID === body.clientMessageID);
    if (duplicate) return json(res, { duplicate: true, turnID: duplicate.id });
    assert.equal(parentID, turns.at(-1).id);
    const turn = { id: 'attempt-' + turns.length, sessionID, retryOfTurnID: parentID, clientMessageID: body.clientMessageID, status: 'running', messages: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    turns.push(turn);
    emit({ kind: 'turn.started', seq: ++seq, turnID: turn.id, retryOfTurnID: parentID, clientMessageID: turn.clientMessageID });
    const acknowledge = () => { acknowledgements++; json(res, { turnID: turn.id }, 202); };
    // The test controls the first failure/ACK so layout can be measured before both.
    if (turns.length === 2) acknowledgeFirstRetry = acknowledge;
    else setTimeout(acknowledge, 350);
    return;
  }
  if (url.pathname.endsWith('/turns')) return json(res, { turns, hasMore: false });
  if (url.pathname.includes('/turns/')) return json(res, turns.find(turn => turn.id === url.pathname.split('/').at(-1)));
  if (url.pathname.endsWith('/approvals')) return json(res, { approvals: [] });
  if (url.pathname.endsWith('/queued-inputs')) return json(res, { queuedInputs: [] });
  throw new Error('Unexpected API ' + url.pathname);
}
async function run() {
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  server = await createServer({ root: path.join(repo, 'web'), cacheDir: path.join(output, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, ws: false },
    plugins: [{ name: 'retry-fixture',
      resolveId(id) { if (id === '/__retry.js') return '\0retry-fixture'; },
      load(id) {
        if (id !== '\0retry-fixture') return;
        return `
          import React from 'react'; import { createRoot } from 'react-dom/client';
          import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
          import { queryKeys } from '/src/api/queryKeys.ts';
          import { useSessionEvents } from '/src/hooks/useSessionEvents.ts';
          import { useTranscriptTurns } from '/src/components/transcript/useTranscriptTurns.ts';
          import { useTranscriptViewModel } from '/src/components/transcript/useTranscriptViewModel.ts';
          import { TranscriptTurn } from '/src/components/transcript/TranscriptTurn.tsx';
          import { TurnParts } from '/src/components/transcript/TurnParts.tsx';
          import { TooltipProvider } from '/src/components/ui/tooltip.tsx';
          import { useOverlayStore } from '/src/state/overlayStore.ts';
          import { setLocale } from '/src/i18n/index.ts'; import { applyTheme } from '/src/theme/theme.ts';
          import '/src/styles.css';
          setLocale('zh-CN'); window.setTheme = applyTheme;
          // Exercise copy without touching the user's system clipboard.
          Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copiedError = text; } } });
          const h = React.createElement, sessionID = ${JSON.stringify(sessionID)}, token = 'fixture-token';
          const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
          queryClient.setQueryData(queryKeys.sessions(), { sessions: [{ id: sessionID, running: false }] });
          window.metrics = () => { const state = useOverlayStore.getState(); return { running: state.runningTurns[sessionID], phase: state.turnPhases[sessionID]?.phase, sidebarRunning: queryClient.getQueryData(queryKeys.sessions()).sessions[0].running }; };
          function Fixture() {
            const [revealTurnID, setRevealTurnID] = React.useState(); window.revealAttempt = setRevealTurnID;
            useSessionEvents(sessionID, token);
            const { turns, messages } = useTranscriptTurns(token, sessionID);
            const state = useOverlayStore();
            React.useEffect(() => { state.reconcileTurns(sessionID, turns, turns.some(turn => turn.status === 'running')); state.reconcileMessages(sessionID, messages); }, [turns, messages]);
            const { turnVMs } = useTranscriptViewModel({ turns, sessionID, sessionRunning: !!state.runningTurns[sessionID], pendingUsers: state.pendingUsers[sessionID] || [], assistantOverlays: Object.values(state.assistants), turnPhase: state.turnPhases[sessionID] });
            return h('main', { style: { padding: 40, maxWidth: 900, margin: 'auto' } },
              ...turnVMs.map(turn => h(TranscriptTurn, { key: turn.key, turn, sessionID, token, revealTurnID, onAssistantRevealComplete: state.markAssistantRevealed })),
              h('div', { 'data-tool-reference': '', style: { position: 'absolute', left: -1000, width: 400 } },
                h(TurnParts, { disclosureRootKey: 'tool-reference', parts: [{ type: 'tool_use', id: 'command', name: 'builtin_command_run', phase: 'ok', args: { command: 'pwd' }, resultContent: '{}' }] })));
          }
          createRoot(document.getElementById('root')).render(h(QueryClientProvider, { client: queryClient }, h(TooltipProvider, null, h(Fixture))));
        `;
      },
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => {
          if (req.url.startsWith('/sessions/')) { api(req, res).catch(error => { errors.push(String(error)); json(res, { error: String(error) }, 500); }); return; }
          next();
        });
        vite.middlewares.use('/__retry-fixture', async (_req, res, next) => {
          try { res.setHeader('Content-Type', 'text/html'); res.end(await vite.transformIndexHtml('/__retry-fixture', '<!doctype html><html><body><div id="root"></div><script type="module" src="/__retry.js"></script></body></html>')); }
          catch (error) { next(error); }
        });
      },
    }],
  });
  await server.listen();
  window = new BrowserWindow({ width: 1100, height: 750, show: true, webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  const url = 'http://127.0.0.1:' + server.httpServer.address().port + '/__retry-fixture';
  await window.loadURL(url);
  await waitFor(`!!document.querySelector('${retrySelector}')`);
  assert.equal(await evaluate(`!!document.querySelector('${retrySelector} .lucide-play')`), true, 'retry uses the requested Play icon');
  await assertActionRow();
  assert.equal(await evaluate(`!!document.querySelector('[role="alert"]')`), false, 'initial error is collapsed');
  await assertErrorRows(1, '[data-current-turn-error]');
  await click('[data-turn-error-row] summary');
  await waitFor(`document.querySelector('[data-turn-error-row] pre')?.textContent === '503 Service Unavailable'`);
  await click('[data-turn-error-row] summary');
  await waitFor(`!document.querySelector('[data-turn-error-row] pre')`);
  await evaluate(`window.originalRow = document.querySelector('[data-transcript-turn-id="root"]'); window.originalUser = document.querySelector('.pudding-user-message')`);
  await screenshot('initial');
  await click(retrySelector);
  await waitFor(`window.metrics().running === 'attempt-1' && !!document.querySelector('[data-transcript-turn-id="root"] [data-turn-phase="awaiting_model"]')`);
  const waitingWide = await turnLayout();
  window.setContentSize(420, 750); await evaluate(`window.setTheme('dark')`);
  const waitingNarrow = await turnLayout();
  await screenshot('waiting-narrow-dark');
  terminal('failed');
  await waitFor(`document.body.textContent.includes('已重试 1 次') && !!document.querySelector('${retrySelector}')`);
  acknowledgeFirstRetry();
  await waitFor(`!document.querySelector('${retrySelector}').disabled`);
  assert.deepEqual(await turnLayout(), waitingNarrow, 'latest error replaces the waiting row without a height change in a narrow window');
  window.setContentSize(1100, 750); await evaluate(`window.setTheme('light')`);
  assert.deepEqual(await turnLayout(), waitingWide, 'latest error replaces the waiting row without a height change in a wide window');
  assert.equal(acknowledgements, 1);
  assert.equal(await evaluate(`window.metrics().running`), undefined, 'late HTTP response must not revive a failed turn');
  assert.equal(await evaluate(`window.metrics().sidebarRunning`), false);
  assert.equal(await evaluate(`document.querySelector('[data-transcript-turn-id="root"]') === window.originalRow`), true);
  assert.equal(await evaluate(`document.querySelector('.pudding-user-message') === window.originalUser`), true);
  assert.equal(await evaluate(`document.querySelectorAll('.pudding-user-message').length`), 1);
  assert.equal(await evaluate(`!!document.querySelector('[data-retry-history]')`), false, 'history is collapsed by default');
  assert.equal(await evaluate(`!!document.querySelector('[data-current-turn-error]') && !document.querySelector('[data-current-turn-error]').closest('[data-retry-history]')`), true, 'latest failure stays outside the history disclosure');
  await assertErrorRows(1, '[data-current-turn-error]');
  await assertActionRow();
  await assertDisclosureStyles();
  await screenshot('failed-again');
  window.setContentSize(420, 750); await evaluate(`window.setTheme('dark')`);
  await assertActionRow();
  await screenshot('failed-again-narrow-dark');
  await click(historySelector);
  await waitFor(`document.querySelectorAll('[data-retry-history] [data-turn-error-row]').length === 1`);
  await assertErrorRows(1);
  await assertErrorRows(1, '[data-current-turn-error]');
  await assertDisclosureStyles();
  await screenshot('error-rows-narrow-dark');
  await click('[data-current-turn-error] summary');
  await waitFor(`document.querySelector('[data-current-turn-error] pre')?.textContent === ${JSON.stringify(retryError)}`);
  await click('[data-current-turn-error] button');
  await waitFor(`window.copiedError === ${JSON.stringify(retryError)}`);
  await screenshot('errors-expanded-narrow-dark');
  await click(historySelector);
  await waitFor(`!document.querySelector('[data-retry-history]')`);
  assert.equal(await evaluate(`document.querySelector('[data-current-turn-error] pre')?.textContent`), retryError, 'closing history does not hide the latest error');
  await click('[data-current-turn-error] summary');
  await waitFor(`!document.querySelector('[data-current-turn-error] pre')`);
  window.setContentSize(1100, 750); await evaluate(`window.setTheme('light')`);
  // A same-frame double click cannot create another attempt with another key.
  await evaluate(`const button = document.querySelector('${retrySelector}'); button.click(); button.click();`);
  await waitFor(`window.metrics().running === 'attempt-2'`);
  assert.equal(new Set(requests.filter(r => r.parentID === 'attempt-1').map(r => r.clientMessageID)).size, 1);
  assert.equal(turns.length, 3);
  assert.equal(requests.length, 2, 'a double click sends only one request');
  emit({ kind: 'turn.failed', seq: 2, turnID: 'root', error: 'late 503' });
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  assert.equal(await evaluate('window.metrics().running'), 'attempt-2', 'old SSE cannot clear the retry');
  assert.equal(await evaluate('window.metrics().sidebarRunning'), true, 'old SSE cannot clear sidebar activity');
  terminal('completed');
  await waitFor(`document.body.textContent.includes('构建已完成。') && !window.metrics().running`);
  await waitFor(`document.body.textContent.includes('已重试 2 次')`);
  assert.equal(await evaluate(`document.querySelectorAll('${retrySelector}').length`), 0);
  await screenshot('completed');
  await window.loadURL(url);
  await waitFor(`document.body.textContent.includes('已重试 2 次') && document.body.textContent.includes('构建已完成。')`);
  assert.equal(await evaluate(`document.querySelectorAll('.pudding-user-message').length`), 1, 'reload restores one original input');
  await evaluate(`window.revealAttempt('attempt-1')`);
  await waitFor(`!!document.querySelector('[data-retry-history] [data-transcript-turn-id="attempt-1"]')`);
  await evaluate(`window.revealAttempt(undefined); document.querySelector('${historySelector}').click()`);
  await waitFor(`!document.querySelector('[data-retry-history]')`);
  app.focus({ steal: true }); window.focus(); window.webContents.focus();
  await evaluate(`document.querySelector('${historySelector}').focus()`);
  await waitFor(`document.hasFocus() && document.activeElement?.matches('${historySelector}')`);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await waitFor(`!!document.querySelector('[data-retry-history]')`);
  await assertErrorRows(2);
  await assertDisclosureStyles();
  window.setContentSize(520, 750); await evaluate(`window.setTheme('dark')`);
  await screenshot('history-narrow-dark');
  assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false);
  assert.deepEqual(errors, []);
  console.log('PASS separate duration/actions, latest error outside history, equal waiting/failed heights at wide/narrow widths, individual error disclosure/copy, retry click, late ACK/SSE, repeated clicks, original row, keyboard, reload, dark/light');
}
async function turnLayout() {
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  return evaluate(`(() => {
    const turn = document.querySelector('.pudding-transcript-turn');
    const output = turn.querySelector('[data-transcript-ai-anchor]').getBoundingClientRect();
    return { turnHeight: turn.getBoundingClientRect().height, outputHeight: output.height, outputTop: output.top };
  })()`);
}
async function assertActionRow() {
  const layout = await evaluate(`(() => {
    const row = document.querySelector('[data-turn-actions]');
    const bounds = element => element.getBoundingClientRect().toJSON();
    return { row: bounds(row), duration: bounds(document.querySelector('[data-turn-header]')),
      output: bounds(document.querySelector('[data-transcript-ai-anchor]')), hasHistory: !!document.querySelector('[data-retry-disclosure]'),
      buttons: Array.from(row.querySelectorAll('summary, button')).map(bounds), overflow: document.documentElement.scrollWidth > innerWidth };
  })()`);
  assert.equal(layout.buttons.length, 2, 'one details button and one retry action');
  assert.equal(layout.row.height, 24, 'actions occupy a single fixed-height line');
  assert.equal(layout.row.top - layout.duration.bottom, 6, 'the turn grid separates the duration and action rows by 6px');
  if (layout.hasHistory) assert.equal(layout.output.top - layout.row.bottom, 6, 'the same grid gap separates history and assistant output');
  assert.ok(layout.buttons.every(button => Math.abs(button.top - layout.row.top) < 1 && button.right <= layout.row.right + 1));
  assert.equal(layout.overflow, false);
}
async function assertDisclosureStyles() {
  window.webContents.sendInputEvent({ type: 'mouseMove', x: 10, y: 10 });
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const styles = await evaluate(`(() => {
    const appearance = summary => {
      const style = getComputedStyle(summary);
      const icon = summary.firstElementChild;
      const glyph = icon.querySelector('svg').getBoundingClientRect();
      const arrow = summary.querySelector('.lucide-chevron-right, .lucide-chevron-down').getBoundingClientRect();
      return { className: summary.className, fontSize: style.fontSize, lineHeight: style.lineHeight,
        color: style.color, background: style.backgroundColor, radius: style.borderRadius,
        iconSlot: icon.getBoundingClientRect().width, glyphWidth: glyph.width, glyphHeight: glyph.height,
        arrowWidth: arrow.width, arrowHeight: arrow.height,
        textOffset: summary.children[1].getBoundingClientRect().left - summary.getBoundingClientRect().left };
    };
    return { tool: appearance(document.querySelector('[data-tool-reference] > details > summary')),
      retries: Array.from(document.querySelectorAll('${historySelector}, [data-turn-error-row] summary')).map(appearance) };
  })()`);
  assert.ok(styles.retries.length >= 2);
  for (const retry of styles.retries) assert.deepEqual(retry, styles.tool, 'retry and each error share the tool disclosure styling');
}
async function assertErrorRows(count, selector = '[data-retry-history]') {
  const details = await evaluate(`(() => {
    const panel = document.querySelector(${JSON.stringify(selector)});
    return { rows: Array.from(panel.querySelectorAll('[data-turn-error-row]')).map(row => {
      const rect = row.getBoundingClientRect();
      const summary = row.querySelector('summary');
      return { height: rect.height, top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, disclosures: row.querySelectorAll('details').length,
        raw: row.querySelector('pre') !== null, summary: summary?.textContent,
        icon: summary?.firstElementChild?.querySelector('.lucide-circle-alert') !== null };
    }), nested: panel.querySelectorAll('[data-turn-header], [data-retry-disclosure]').length,
    left: panel.closest('.pudding-transcript-turn').getBoundingClientRect().left,
    width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth };
  })()`);
  assert.equal(details.rows.length, count);
  assert.equal(details.nested, 0, 'no repeated turn headings or intermediate details buttons');
  assert.ok(details.rows.every(row => row.height === 24 && row.right <= details.width && row.disclosures === 1 && !row.raw && row.icon), 'each error is one collapsed line starting with its icon');
  assert.ok(details.rows.every(row => row.summary.startsWith('请求失败')), 'no numbering or raw error in the summary');
  assert.ok(details.rows.every(row => row.left === details.left), 'historical and current errors align with the turn without indentation');
  assert.ok(details.rows.every((row, index) => index === 0 || row.top === details.rows[index - 1].bottom), 'error rows have the same compact spacing as tool rows');
  assert.equal(details.overflow, false);
}
async function click(selector) {
  const box = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x: Math.round(r.x+r.width/2), y: Math.round(r.y+r.height/2)}; })()`);
  window.webContents.sendInputEvent({ type: 'mouseDown', ...box, button: 'left', clickCount: 1 });
  window.webContents.sendInputEvent({ type: 'mouseUp', ...box, button: 'left', clickCount: 1 });
}
async function screenshot(name) { fs.writeFileSync(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG()); }
async function waitFor(predicate) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) { assert.deepEqual(errors, []); if (await evaluate(predicate)) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  await screenshot('timeout');
  console.log(JSON.stringify({ requests, turns, metrics: await evaluate('window.metrics()'), text: await evaluate('document.body.innerText') }));
  throw new Error('Timed out: ' + predicate);
}
const timeout = setTimeout(() => { console.error('Retry smoke timed out'); app.exit(1); }, 60000);
app.whenReady().then(run).then(() => finish(0), error => { console.error(error); return finish(1); });
async function finish(code) { clearTimeout(timeout); console.log('REPORT ' + output); for (const client of clients) client.end(); await server?.close(); app.exit(code); }
