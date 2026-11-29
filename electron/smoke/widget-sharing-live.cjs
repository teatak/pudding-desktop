const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
// Opt-in real DeepSeek Flash checks in a disposable home. No user songs are edited.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { webContents } = require('electron');
module.exports = async ({ api, js, waitFor, click, check, screenshot, token, reportDir, window }) => {
  const evaluate = js;
  js = async source => {
    const result = await evaluate(`(async()=>{try{return {value:await (${source})}}catch(e){return {failure:String(e.stack||e)}}})()`);
    if (result.failure) throw new Error(result.failure);
    return result.value;
  };
  const q = JSON.stringify, hash = s => createHash('sha256').update(s).digest('hex');
  const root = hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "pocket-studio");
  const { icon, ...manifest } = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const files = {};
  function walk(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) walk(file); else files[path.relative(path.join(root, 'source'), file).split(path.sep).join('/')] = fs.readFileSync(file, 'utf8');
  } }
  walk(path.join(root, 'source'));
  const raw = q({ kind: 'pudding.widget.source-package', schemaVersion: 2, ...manifest, source: { files }, fileHashes: Object.fromEntries(Object.entries(files).map(([key, text]) => [key, hash(text)])) });
  let item = await api('/studio/items/install', 'POST', { packageJSON: raw, packageHash: hash(raw), registryURL: 'https://teatak.github.io/pudding-hub/widgets/registry.json', packageID: manifest.id, version: manifest.version, mode: 'install', clientRequestID: randomUUID(), locale: 'zh-CN' });
  const built = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok, true, q(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, 'POST', { expectedRevision: item.revision, revisionHash: item.headRevision });
  const sessions = [];
  for (const name of ['A', 'B', 'C']) sessions.push(await api('/sessions', 'POST', { title: `共享音乐工坊 ${name}`, provider: process.env.PUDDING_MUSIC_PROFILE, model: 'deepseek-flash' }));
  const [a, b, c] = sessions;
  const mount = await api(`/sessions/${a.id}/studio/items/${item.id}/open`, 'POST', {});
  const navigate = search => js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:${q(search)}})})()`);
  await js(`import('/src/state/workspaceStore.ts').then(w=>{w.setWorkspaceOpen(${q(a.id)},true);w.setWorkspaceActiveTab(${q(a.id)},${q('studio:'+mount.id)})})`);
  await navigate({ session: a.id });
  const selector = `webview[data-widget-ready="true"][data-session-id="${a.id}"][data-widget-guest^="${item.id}:"]`;
  let page;
  await waitFor(async () => { const id = await js(`document.querySelector(${q(selector)})?.getWebContentsId()`); if (id) page = webContents.fromId(id); return page && await page.executeJavaScript("!!document.querySelector('.ps-btn-play')"); }, 'music ready');
  page.setAudioMuted(true);
  const origin = await page.executeJavaScript('performance.timeOrigin'), pageID = page.id;
  const call = (session, name, input = {}) => js(`import('/src/mcp/widgetInteractionTools.ts').then(m=>m.createWidgetInteractionTools(${q(token)}).find(t=>t.name===${q(name)}).handler(${q({ ...input, _pudding_session_id: session.id })}))`);
  const data = result => { assert.notEqual(result.isError, true, q(result)); return JSON.parse(result.content[0].text); };
  const targets = async session => data(await call(session, 'widget_targets')).targets.filter(t => t.itemID === item.id);
  const initial = (await targets(a))[0];
  assert.ok(initial);
  assert.deepEqual(await targets(b), []);
  const messages = [];
  async function turn(session, task, resource = item, expectedTool = 'widget_invoke') {
    const role = session.id === a.id ? 'primary' : 'split';
    const pane = `[data-chat-pane-role="${role}"]`;
    await waitFor(() => js(`!!document.querySelector(${q(pane + ` [data-ui-context="${resource.id}"]`)})`), 'composer references the displayed content');
    const instructions = resource.kind === 'widget'
      ? '只使用 widget_targets/widget_observe/widget_invoke，先发现当前目标、按需读取接口。'
      : '使用对应的 Page 或 Sheet 原生读写工具，工具尚未加载时先加载。使用附带当前界面给出的内容 ID。';
    const text = '这是分屏共享验收。' + instructions + '不要打开、创建或复制内容，不读源码，不用文件或存储工具，不询问确认。' + task;
    const previous = new Set((await api(`/sessions/${session.id}/turns?limit=10`)).turns.map(t => t.id));
    await js(`(()=>{const e=document.querySelector(${q(pane + ' [data-composer-text-input]')});e.focus();e.select();})()`);
    await window.webContents.insertText(text);
    await waitFor(() => js(`!document.querySelector(${q(pane + ' button[type=submit]')})?.disabled`), 'send enabled');
    await click(pane + ' button[type=submit]');
    let turnID;
    await waitFor(async () => {
      turnID = (await api(`/sessions/${session.id}/turns?limit=10`)).turns.find(t => !previous.has(t.id))?.id;
      return !!turnID;
    }, 'composer submission accepted');
    await waitFor(async () => {
      const current = await api(`/sessions/${session.id}/turns/${turnID}`);
      assert.ok(!['failed', 'cancelled'].includes(current.status), q(current));
      return current.status === 'completed';
    }, 'DeepSeek Flash real turn', 240000);
    const history = await api(`/sessions/${session.id}/messages`);
    const current = history.messages.filter(m => m.turnID === turnID);
    messages.push({ sessionID: session.id, itemID: resource.id, model: 'deepseek-flash', messages: current });
    fs.writeFileSync(path.join(reportDir, 'widget-sharing-live-sessions.json'), q(messages), { mode: 0o600 });
    const parts = current.flatMap(m => m.parts || []);
    const attached = current.filter(m => m.role === 'user').flatMap(m => m.parts || []).find(p => p.type === 'ui_context');
    assert.equal(attached?.id, resource.id, 'actual composer sends canonical content ID');
    assert.equal(attached.kind, resource.kind);
    assert.ok(parts.some(p => p.type === 'tool_use' && p.name === expectedTool), `actual model calls ${expectedTool}`);
    assert.equal(parts.filter(p => p.type === 'tool_result' && p.ok === false).length, 0, 'real model tools have no errors');
    console.info('[split-sharing-live] PASS ' + resource.kind + ' ' + role + ' actual composer + ' + expectedTool);
  }
  await turn(a, '调用 getSong 读取概要即可，不做修改，最后简短报告。');
  await page.executeJavaScript("document.querySelector('.ps-btn-play').click()", true);
  await waitFor(() => page.executeJavaScript("document.querySelector('.ps-console').dataset.playing==='true'"), 'playback started');
  await navigate({ session: a.id, split: b.id });
  await waitFor(async () => (await targets(b))[0]?.targetID === initial.targetID, 'new split finds the existing page');
  assert.deepEqual((await api(`/sessions/${b.id}/studio/mounts`)).items, [], 'no duplicate mount for B');
  const samples = [], sampleErrors = [];
  const timer = setInterval(() => page.executeJavaScript("({origin:performance.timeOrigin,playing:document.querySelector('.ps-console').dataset.playing,step:document.querySelector('.ps-console').dataset.playStep})").then(v => samples.push(v), e => sampleErrors.push(String(e))), 150);
  try {
    for (const role of ['split', 'primary', 'split', 'primary']) {
      await js(`(()=>{const element=document.querySelector('[data-chat-pane-role="${role}"] [contenteditable="true"], [data-chat-pane-role="${role}"] textarea');if(!element)throw new Error('composer not found');element.focus();element.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));})()`);
      assert.equal((await targets(b))[0].targetID, initial.targetID);
    }
    await turn(b, '读取音乐工坊 getSong 概要，用 setBpm 把速度设为 127，再 getPlaybackStatus 核对仍在播放。不要调用 play 或 pause。最后简短报告。');
  } finally { clearInterval(timer); }
  assert.deepEqual(sampleErrors, []);
  assert.ok(samples.length > 1 && samples.every(s => s.origin === origin && s.playing === 'true'));
  assert.ok(new Set(samples.map(s => s.step)).size > 1, 'playhead continues advancing');
  assert.equal((await api(`/studio/items/${item.id}/data`)).data.song.bpm, 127);
  assert.equal(await js(`document.querySelector(${q(selector)}).getWebContentsId()`), pageID);
  assert.deepEqual(await targets(c), []);
  check('A and newly split B use the same guest and target; real DeepSeek edit succeeds while focus changes preserve playback');
  await navigate({ session: a.id, split: c.id });
  await waitFor(async () => (await targets(c))[0]?.targetID === initial.targetID && !(await targets(b)).length, 'replacing split revokes B and grants C');
  await assert.rejects(call(b, 'widget_observe', { targetID: initial.targetID }), /unavailable/);
  await navigate({ session: a.id, split: b.id });
  await waitFor(async () => (await targets(b))[0]?.targetID === initial.targetID, 'returning split uses the same target');
  await screenshot('widget-split-sharing');
  assert.equal((await api(`/sessions/${c.id}/messages`)).messages.length, 0, 'sharing never starts a model');
  await click('button[aria-label="刷新小组件"]');
  await waitFor(async () => { const target = (await targets(b))[0]; return target && target.targetID !== initial.targetID; }, 'split access survives target replacement');
  await js(`import('/src/studio/widgetPageClient.ts').then(m=>m.closeWidgetPages(${q(token)},${q(item.id)},${q(a.id)}))`);
  assert.deepEqual(await targets(b), []);
  check('replacing the split revokes access, returning restores it, refresh retains access and explicit page close revokes it');
  // Native content has one canonical item and editor. Neither split focus nor
  // an attached UI reference may mount a copy in the secondary conversation.
  const content = id => api(`/studio/items/${id}/content`);
  async function openNative(resource, selector) {
    const mounted = await api(`/sessions/${a.id}/studio/items/${resource.id}/open`, 'POST', {});
    await js(`import('/src/state/workspaceStore.ts').then(w=>{w.setWorkspaceOpen(${q(a.id)},true);w.setWorkspaceActiveTab(${q(a.id)},${q('studio:' + mounted.id)})})`);
    await navigate({ session: a.id, split: b.id });
    await click(`[data-workspace-tab-key="studio:${mounted.id}"] .pudding-workspace-tab-select`);
    await waitFor(() => js(`!!document.querySelector(${q(selector)}) && [...document.querySelectorAll(${q(`[data-ui-context="${resource.id}"]`)})].filter(e=>e.getBoundingClientRect().height>0).length===2`), 'both composers reference native content');
    await js(`window.__sharedEditor=document.querySelector(${q(selector)})`);
    for (const role of ['split', 'primary', 'split']) {
      await click(`[data-chat-pane-role="${role}"] [data-composer-text-input]`);
      assert.equal(await js(`window.__sharedEditor===document.querySelector(${q(selector)})`), true, 'focus preserves the editor');
    }
    assert.deepEqual((await api(`/sessions/${b.id}/studio/mounts`)).items, [], 'secondary has no separate content mount');
  }
  const note = await api('/studio/items', 'POST', { kind: 'page', name: '分屏共享 Page', body: '# 分屏协作验证\n\n主会话：待更新\n\n副会话：待更新\n' });
  const editor = `[data-page="${note.id}"] .ProseMirror`;
  await openNative(note, editor);
  await turn(a, '读取当前 Page，然后把“主会话：待更新”改为“主会话：A 已完成”，其他内容保留。', note, 'builtin_page_edit');
  await turn(b, '读取同一 Page，核对主会话已经是“A 已完成”，再把“副会话：待更新”改为“副会话：B 已完成”，保留主会话内容。', note, 'builtin_page_edit');
  const noteBody = (await content(note.id)).body;
  assert.ok(noteBody.includes('A 已完成') && noteBody.includes('B 已完成'));
  await waitFor(() => js(`document.querySelector(${q(editor)}).textContent.includes('B 已完成')`), 'same Page editor renders secondary edit');
  assert.equal(await js(`window.__sharedEditor===document.querySelector(${q(editor)})`), true);
  await screenshot('page-split-sharing');
  check('both actual composers attach the same Page ID; DeepSeek Flash edits one Page and the existing editor updates');

  const sheet = await api('/studio/items', 'POST', { kind: 'sheet', name: '分屏共享表格', body: {
    columns: [{ id: 'name', name: '会话', type: 'text' }, { id: 'result', name: '结果', type: 'text' }],
    rows: [{ id: 'a', cells: { name: 'A', result: '待更新' } }, { id: 'b', cells: { name: 'B', result: '待更新' } }],
  } });
  const grid = `[data-native-sheet="${sheet.id}"]`;
  await openNative(sheet, grid);
  await turn(a, '读取当前表格，把会话 A 这一行的结果改为“A 已完成”，保留 B 行。', sheet, 'builtin_sheet_edit');
  await turn(b, '读取同一表格，核对 A 行结果，然后把会话 B 这一行的结果改为“B 已完成”，保留 A 行。', sheet, 'builtin_sheet_edit');
  const rows = (await content(sheet.id)).body.rows;
  assert.equal(rows.find(r => r.id === 'a').cells.result, 'A 已完成');
  assert.equal(rows.find(r => r.id === 'b').cells.result, 'B 已完成');
  await waitFor(() => js(`[...document.querySelectorAll(${q(grid + ' [data-cell-input]')})].some(e=>e.value==='B 已完成')`), 'same Sheet editor renders secondary edit');
  assert.equal(await js(`window.__sharedEditor===document.querySelector(${q(grid)})`), true);
  assert.deepEqual((await api(`/sessions/${b.id}/studio/mounts`)).items, []);
  await screenshot('sheet-split-sharing');
  check('both actual composers attach the same Sheet ID; DeepSeek Flash edits separate rows in one shared table');

  await navigate({ session: a.id, split: c.id });
  await waitFor(() => js(`import('/src/state/uiContextStore.ts').then(m=>m.getVisibleUIContext(${q(c.id)})?.id===${q(sheet.id)} && !m.getVisibleUIContext(${q(b.id)}))`), 'context follows only visible split');
  assert.equal((await api(`/sessions/${c.id}/messages`)).messages.length, 0);
  await js(`import('/src/state/workspaceStore.ts').then(w=>w.setWorkspaceOpen(${q(a.id)},false))`);
  await waitFor(() => js(`import('/src/state/uiContextStore.ts').then(m=>!m.getVisibleUIContext(${q(a.id)}) && !m.getVisibleUIContext(${q(c.id)}))`), 'hidden workspace is not attached to either composer');
  check('replacing split revokes context and hiding workspace removes both references without waking a model');
  fs.writeFileSync(path.join(reportDir, 'widget-sharing-metrics.json'), q({ sameGuest: pageID, originalTarget: initial.targetID, playbackSamples: samples.length, playingThroughout: true, realModel: 'deepseek-flash', toolErrors: 0 }));
};
