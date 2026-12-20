// Source Electron + temporary Vite/user data; never contacts a daemon or provider.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const repo = path.resolve(__dirname, '../..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-model-advanced-'));
app.setPath('userData', path.join(output, 'user-data'));
let vite, window, exitCode = 0;
const errors = [];
const js = source => window.webContents.executeJavaScript(source, true);
const dialog = `Array.from(document.querySelectorAll('[role="dialog"]')).at(-1)`;
const trigger = `${dialog}.querySelector('[data-slot="collapsible"] button[aria-expanded]')`;
async function waitFor(source) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    assert.deepEqual(errors, []);
    if (await js(source)) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error('Timed out: ' + source);
}
async function fill(name, value) {
  await js(`{
    const input = ${dialog}.querySelector('input[name="${name}"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', {bubbles:true}));
  }`);
}
async function capture(name) {
  // Wait for Radix entrance transitions and the compositor, not just DOM updates.
  await new Promise(resolve => setTimeout(resolve, 250));
  fs.writeFileSync(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG());
}
async function save(count) {
  await waitFor(`!${dialog}.querySelector('button[type="submit"]').disabled`);
  await js(`${dialog}.querySelector('button[type="submit"]').click()`);
  await waitFor(`window.payloads.length === ${count} && document.querySelectorAll('[role="dialog"]').length === 1`);
}
async function dragModel(from, to) {
  window.webContents.focus();
  // The editor reveals a newly saved row on the next animation frame.
  await js(`new Promise(resolve => requestAnimationFrame(() => {
    document.querySelectorAll('button[class*="cursor-grab"]')[${from}].scrollIntoView({block:"center",behavior:"instant"});
    requestAnimationFrame(resolve);
  }))`);
  const handles = await js(`Array.from(document.querySelectorAll('button[class*="cursor-grab"]')).map(button => {
    const box = button.getBoundingClientRect(); return {x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2)};
  })`);
  window.webContents.sendInputEvent({type:'mouseMove', ...handles[from]});
  window.webContents.sendInputEvent({type:'mouseDown', ...handles[from], button:'left', clickCount:1});
  for (let step = 1; step <= 8; step++) {
    window.webContents.sendInputEvent({type:'mouseMove', x:handles[from].x, y:Math.round(handles[from].y + (handles[to].y - handles[from].y) * step / 8), button:'left', modifiers:['leftButtonDown']});
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  window.webContents.sendInputEvent({type:'mouseUp', ...handles[to], button:'left', clickCount:1});
}
async function openEdit() {
  await js(`document.querySelector('button[aria-label="编辑模型"]').click()`);
  await waitFor(`document.querySelectorAll('[role="dialog"]').length === 2 && !!${trigger}`);
  assert.equal(await js(`${trigger}.getAttribute('aria-expanded')`), 'false');
  assert.equal(await js(`!!${dialog}.querySelector('input[name="maxCompletionTokens"],input[name="anthropicMaxTokens"]')`), false);
}
async function run() {
  assert.equal(process.execPath, path.join(repo, 'web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron'));
  const { createServer } = await import(pathToFileURL(path.join(repo, 'web/node_modules/vite/dist/node/index.js')));
  vite = await createServer({
    root: path.join(repo, 'web'), cacheDir: path.join(output, 'vite-cache'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, watch: null, hmr: false, ws: false },
    plugins: [{
      name: 'model-advanced-fixture',
      resolveId(id) { if (id === '/__advanced.js') return '\0model-advanced-fixture'; },
      load(id) {
        if (id !== '\0model-advanced-fixture') return;
        return `
          import React from 'react'; import {createRoot} from 'react-dom/client';
          import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
          import {ProviderProfileEditorDialog} from '/src/components/ProviderProfileEditorDialog.tsx';
          import {TooltipProvider} from '/src/components/ui/tooltip.tsx';
          import {setLocale} from '/src/i18n/index.ts';
          import {applyTheme} from '/src/theme/theme.ts';
          import '/src/styles.css';
          const params = new URLSearchParams(location.search), protocol = params.get('protocol');
          setLocale('zh-CN'); applyTheme(params.get('theme'));
          // Older OpenAI-compatible profiles include the retired tool-round limit.
          const legacyLimits = protocol.startsWith('openai') ? {maxToolLoops:64} : {};
          let profile = {id:'fixture',displayName:'Fixture',protocol,baseURL:'https://example.invalid',apiKeySet:false,
            models:[{id:params.get('model'),displayName:'Test model',contextWindow:1000000,
              capabilities:{image:true,audio:true,tools:true},
              limits:{maxOutputTokens:131072,...legacyLimits}}]};
          window.payloads = [];
          window.fetch = async (url, options) => {
            if (!String(url).endsWith('/providers/fixture') || options?.method !== 'PATCH')
              throw new Error('Unexpected network request: '+url);
            const body = JSON.parse(options.body); window.payloads.push(body);
            if (window.deferModelPatch) await new Promise(resolve => { window.resolveModelPatch = resolve; });
            if (window.failNextModelPatch) { window.failNextModelPatch = false; throw new Error('fixture save failure'); }
            profile = {...profile,...body};
            return Response.json(profile);
          };
          const h=React.createElement, client=new QueryClient({defaultOptions:{queries:{retry:false}}});
          createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(TooltipProvider,null,
            h(ProviderProfileEditorDialog,{profile,profiles:[profile],open:true,token:'fixture',onOpenChange:()=>{}}))));
        `;
      },
      configureServer(server) {
        server.middlewares.use('/__advanced-fixture', async (_req, res, next) => {
          try {
            res.setHeader('Content-Type', 'text/html');
            res.end(await server.transformIndexHtml('/__advanced-fixture', '<!doctype html><html><body><div id="root"></div><script type="module" src="/__advanced.js"></script></body></html>'));
          } catch (error) { next(error); }
        });
      },
    }],
  });
  await vite.listen();
  window = new BrowserWindow({width:1000,height:850,show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.webContents.on('console-message', details => { if (details.level === 'error') errors.push(details.message); });
  for (const [index, protocol] of ['openai-compatible', 'openai-responses', 'anthropic', 'google'].entries()) {
    const field = protocol === 'anthropic' ? 'anthropicMaxTokens' : 'maxCompletionTokens';
    const theme = index % 2 ? 'dark' : 'light';
    const modelID = index % 2 ? 'mimo-v2.6-flash' : 'deepseek-flash';
    const defaultName = index % 2 ? 'MiMo V2.6 Flash' : 'DeepSeek Flash';
    const customName = index % 2 ? 'Mimo custom' : 'Deepseek custom';
    await window.loadURL('http://127.0.0.1:' + vite.httpServer.address().port + '/__advanced-fixture?protocol=' + protocol + '&theme=' + theme + '&model=' + modelID);
    await waitFor(`!!document.querySelector('button[aria-label="编辑模型"]')`);
    await openEdit();
    await fill('displayName', customName);
    await save(1);
    assert.equal(await js('window.payloads[0].models[0].displayName'), customName, 'custom capitalization must be preserved');
    assert.deepEqual(await js('window.payloads[0].models[0].limits'), {maxOutputTokens:131072});
    await openEdit();
    await capture(protocol + '-collapsed');
    // Native keyboard activation verifies the disclosure remains accessible.
    await js(`${trigger}.focus()`);
    window.webContents.sendInputEvent({type:'keyDown',keyCode:'Space'});
    window.webContents.sendInputEvent({type:'keyUp',keyCode:'Space'});
    await waitFor(`!!${dialog}.querySelector('input[name="${field}"]')`);
    assert.equal(await js(`${dialog}.querySelector('input[name="${field}"]').value`), '131072');
    assert.equal(await js(`!!${dialog}.querySelector('input[name="maxToolLoops"]')`), false);
    await capture(protocol + '-expanded');
    await fill(field, '65536');
    await js(`${trigger}.click()`);
    await waitFor(`!${dialog}.querySelector('input[name="${field}"]')`);
    await save(2);
    assert.deepEqual(await js('window.payloads[1].models[0].limits'), {maxOutputTokens:65536});
    await openEdit();
    await js(`${trigger}.click()`);
    await waitFor(`!!${dialog}.querySelector('input[name="${field}"]')`);
    assert.equal(await js(`${dialog}.querySelector('input[name="${field}"]').value`), '65536');
    // Clearing is still an explicit change; folding must not restore old values.
    await fill(field, '');
    await js(`${trigger}.click()`);
    await save(3);
    assert.equal(await js('window.payloads[2].models[0].limits'), undefined);
    await openEdit();
    await fill('displayName', '  ');
    await save(4);
    assert.equal(await js('window.payloads[3].models[0].displayName'), undefined, 'clearing a name must not save a generated default');
    await openEdit();
    assert.equal(await js(`${dialog}.querySelector('input[name="displayName"]').value`), '', 'reopening must not fill the default into the form');
    assert.equal(await js(`${dialog}.querySelector('input[name="displayName"]').placeholder`), defaultName);
    await capture(protocol + '-empty-name');
    await fill('contextWindow', '200000');
    await save(5);
    assert.equal(await js('window.payloads[4].models[0].displayName'), undefined, 'editing other fields must preserve an unset name');
    assert.equal(await js(`${dialog}.textContent.includes(${JSON.stringify(defaultName)})`), true, 'list should still display the generated brand name');
    await js(`Array.from(${dialog}.querySelectorAll('button')).find(button => button.textContent.trim() === '添加模型').click()`);
    await waitFor(`document.querySelectorAll('[role="dialog"]').length === 2 && !!${trigger}`);
    assert.equal(await js(`${trigger}.getAttribute('aria-expanded')`), 'false');
    await fill('id', 'mimo-v2.6-pro');
    await save(6);
    assert.equal(await js('window.payloads[5].models[1].id'), 'mimo-v2.6-pro');
    assert.equal(await js('window.payloads[5].models[1].limits'), undefined);
    assert.equal(await js('window.payloads[5].models[1].displayName'), undefined, 'new models may leave the display name unset');
    if (index === 0) {
      const modelLabels = 'Array.from(document.querySelectorAll("[id^=provider-model-]")).map(row => row.querySelector("span.truncate").textContent)';
      const modelRowIDs = 'Array.from(document.querySelectorAll("[id^=provider-model-]")).map(row => row.id)';
      const initialLabels = await js(modelLabels);
      const initialRowIDs = await js(modelRowIDs);
      await js('window.deferModelPatch = true');
      await dragModel(1, 0);
      await waitFor('window.payloads.length === 7');
      await waitFor('document.querySelector("button[class*=cursor-grab]").disabled');
      await new Promise(resolve => setTimeout(resolve, 250));
      assert.equal(await js('getComputedStyle(document.querySelector("button[class*=cursor-grab]")).opacity'), '1', 'saving must not flash the drag handle');
      assert.deepEqual(await js(modelLabels), initialLabels.toReversed(), 'reorder must be visible while save is pending');
      assert.deepEqual(await js(modelRowIDs), initialRowIDs.toReversed(), 'reorder must preserve row identities');
      assert.equal(await js('window.payloads[6].models[0].id'), 'mimo-v2.6-pro');
      await js('window.resolveModelPatch()');
      await waitFor('!document.querySelector("button[class*=cursor-grab]").disabled');
      assert.deepEqual(await js(modelLabels), initialLabels.toReversed(), 'saved order must not jump back');
      assert.deepEqual(await js(modelRowIDs), initialRowIDs.toReversed(), 'server response must not remount reordered rows');
      await new Promise(resolve => setTimeout(resolve, 300));
      await js('window.failNextModelPatch = true');
      await dragModel(0, 1);
      await waitFor('window.payloads.length === 8');
      assert.deepEqual(await js(modelLabels), initialLabels, 'the next reorder should also update immediately');
      await js('window.resolveModelPatch()');
      await waitFor('document.body.textContent.includes("fixture save failure")');
      assert.deepEqual(await js(modelLabels), initialLabels.toReversed(), 'failed save must restore the persisted order');
      assert.deepEqual(await js(modelRowIDs), initialRowIDs.toReversed(), 'rollback must preserve row identities');
    }
    assert.equal(await js('window.payloads[5].models[0].displayName'), undefined, 'adding another model must not restore a cleared name');
  }
  assert.deepEqual(errors, []);
  console.log('PASS all 4 protocols: advanced settings, clear name/save/reopen, custom case preserved, brand placeholders, create, keyboard, light/dark; model reorder stays stable through save and rolls back on failure. Artifacts: ' + output);
}
app.whenReady().then(run).catch(error => { console.error(error); exitCode = 1; }).finally(async () => {
  window?.destroy(); await vite?.close(); app.exit(exitCode);
});
