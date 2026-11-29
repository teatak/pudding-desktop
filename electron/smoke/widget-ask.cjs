const assert = require("node:assert/strict");
const { webContents } = require("electron");

module.exports = async ({ api, js, waitFor, click, check, screenshot, window, token, sessionID }) => {
  await api('/providers', 'POST', {
    id: 'widget-ask', displayName: 'Widget Ask', protocol: 'openai-compatible',
    baseURL: 'http://127.0.0.1:1', models: [{ id: 'mock' }],
  });
  await api(`/sessions/${sessionID}`, 'PATCH', { provider: 'widget-ask', model: 'mock' });
  let item = await api('/studio/items', 'POST', { kind: 'widget', name: 'Widget Ask fixture', sourceSessionID: sessionID });
  let draft = await api(`/studio/items/${item.id}/draft`, 'POST', {});
  const files = {
    'widget.json': JSON.stringify({ schemaVersion: 1, sdkVersion: '1', entry: 'src/App.tsx', sources: {}, operations: {} }),
    'src/App.tsx': 'export default function App(){return <main style={{padding:32}}><h1>Widget Ask fixture</h1><p>Message about issue-1</p><p>Second Widget quotation</p><button onClick={()=>document.body.dataset.clicked="true"}>Native interaction</button></main>}',
  };
  for (const [path, content] of Object.entries(files)) draft = await api(`/studio/items/${item.id}/draft/file`, 'PUT', { path, content, expectedDraftHash: draft.draftHash });
  item = await api(`/studio/items/${item.id}/draft/commit`, 'POST', { expectedDraftHash: draft.draftHash, clientRequestID: require('node:crypto').randomUUID() });
  const build = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${JSON.stringify(token)},${JSON.stringify(item.id)},${JSON.stringify(item.headRevision)}))`);
  assert.equal(build.ok, true, 'source fixture builds');
  item = await api(`/studio/items/${item.id}/activate`, 'POST', { expectedRevision: item.revision, revisionHash: item.headRevision });
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}})})()`);
  await waitFor(() => js(`!!document.querySelector('webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:"]')`), 'source Widget guest ready');
  const root = `[data-studio-conversation-host="${item.id}"]`;
  const native = webContents.fromId(await js(`document.querySelector('webview[data-session-id="library"][data-widget-guest^="${item.id}:"]').getWebContentsId()`));
  const exec = (code) => native.executeJavaScript(code);
  const location = await js("location.href");
  const beforeSessions = (await api("/sessions")).sessions.length;
  const selectText = async (guest = native, text = "Message about issue-1") => {
    const exec = (code) => guest.executeJavaScript(code);
    await exec(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const point = await exec(`(()=>{const p=[...document.querySelectorAll('p')].find(p=>p.textContent===${JSON.stringify(text)});const range=document.createRange();range.selectNodeContents(p);const r=range.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
    const zoom = guest.getZoomFactor();
    const start = { x: Math.round((point.x + 1) * zoom), y: Math.round((point.y + point.height / 2) * zoom) };
    const end = { x: Math.round((point.x + point.width + 2) * zoom), y: start.y };
    // Dismiss the previous native selection first; dragging selected text starts
    // Chromium's text drag-and-drop instead of creating a new selection.
    guest.sendInputEvent({ type: "mouseDown", x: 8, y: 8, button: "left", clickCount: 1 });
    guest.sendInputEvent({ type: "mouseUp", x: 8, y: 8, button: "left", clickCount: 1 });
    guest.sendInputEvent({ type: "mouseDown", ...start, button: "left", clickCount: 1 });
    guest.sendInputEvent({ type: "mouseMove", ...end, button: "left" });
    guest.sendInputEvent({ type: "mouseUp", ...end, button: "left", clickCount: 1 });
    await waitFor(() => js(`!!document.querySelector('[data-widget-selection-ask]')`), "trusted Widget text selection exposes its contextual action");
    return exec("getSelection().toString()");
  };
  const dismiss = async () => {
    await click("[data-studio-conversation-toggle]");
    await waitFor(() => js(`!document.querySelector('[data-studio-conversation]')`), "Widget request closes");
  };
  for (const [locale, label] of [["en", "Expand conversation"], ["zh-TW", "展開對話"], ["zh-CN", "展开对话"]]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${JSON.stringify(locale)}))`);
    await waitFor(() => js(`document.querySelector('${root} [data-studio-conversation-toggle]')?.getAttribute('aria-label')===${JSON.stringify(label)}`), "localized Widget Ask action");
    await click(`${root} [data-studio-conversation-toggle]`);
    await waitFor(() => js(`document.activeElement?.matches('[data-ai-instruction]')`), "Widget request receives keyboard focus");
    assert.equal(await js(`document.querySelector('[data-studio-conversation-toggle]').getAttribute('aria-expanded')`), "true");
    assert.equal(await js(`(()=>{const shell=document.querySelector('[data-studio-conversation-shell]');return shell.contains(document.querySelector('[data-studio-conversation]')) && shell.contains(document.querySelector('[data-studio-conversation-toggle]'));})()`), true);
    await dismiss();
  }
  assert.equal((await api("/sessions")).sessions.length, beforeSessions, "opening Ask does not create a session");
  check("Widget mini handle uses all three locales and opens without creating a conversation");

  await exec(`(()=>{const range=document.createRange();range.selectNodeContents(document.querySelector('main'));getSelection().removeAllRanges();getSelection().addRange(range);document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,button:0}));})()`);
  assert.equal(await js(`!!document.querySelector('[data-widget-selection-ask]')`), false, "Widget scripts cannot expose the action with a synthetic gesture");
  await exec("getSelection().removeAllRanges()");
  const selected = await selectText();
  assert.match(selected, /Message about issue-1/);
  await click("[data-widget-selection-ask]");
  await waitFor(() => js(`document.activeElement?.matches('[data-ai-instruction]')`), "selection request receives focus");
  await window.webContents.insertText("Explain this Widget quotation");
  await dismiss();
  await selectText();
  await click("[data-widget-selection-ask]");
  assert.equal(await js("document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]').length"), 1, "duplicate widget quote expands the mini without duplicating cards");
  assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "Explain this Widget quotation");
  const secondQuote = await selectText(native, "Second Widget quotation");
  await click("[data-widget-selection-ask]");
  assert.equal(await js("document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]').length"), 2);
  const originalBounds = window.getBounds();
  window.setSize(900, originalBounds.height);
  await waitFor(() => js(`(()=>{const shell=document.querySelector('[data-studio-conversation-shell]').getBoundingClientRect(),guest=document.querySelector('webview[data-session-id="library"][data-widget-guest^="${item.id}:"]').getBoundingClientRect();return shell.left>=guest.left&&Math.abs(guest.right-shell.right-16)<1&&shell.bottom<=guest.bottom;})()`), "Widget mini follows its resized content viewport");
  await screenshot("widget-mini-multiple-references");
  window.setBounds(originalBounds);
  await click("[data-ai-request-session]");
  const sessionTitle = (await api(`/sessions/${sessionID}`)).title;
  await waitFor(() => js(`!!document.querySelector('[data-ai-session-title=${JSON.stringify(sessionTitle)}]')`), "explicit target session appears");
  await click(`[data-ai-session-title=${JSON.stringify(sessionTitle)}]`);
  await click("[data-ai-request-submit]");
  let message;
  await waitFor(async () => {
    message = (await api(`/sessions/${sessionID}/messages`)).messages.find(m => m.role === "user" && m.text.includes("Explain this Widget quotation"));
    return !!message;
  }, "Widget quotation is canonical");
  const parsed = await js(`import('/src/lib/studioReferences.ts').then(m=>m.readStudioReferenceMessage(${JSON.stringify(message.text)}))`);
  assert.equal(parsed.references.length, 2);
  assert.equal(parsed.references[1].selectedText, secondQuote);
  assert.deepEqual({ ...parsed.references[0], id: undefined }, {
    id: undefined, kind: "widget", itemID: item.id, name: item.name, revision: item.activeRevision, selectedText: selected,
  });
  assert.equal(await js("location.href"), location, "sending remains in Studio");
  await waitFor(() => js(`!!document.querySelector('[data-studio-request-status]')`), "Widget request status visible");
  await screenshot("widget-ask-submitted");
  check("native Widget text selection submits the exact quotation and displayed revision to the chosen conversation");
  await waitFor(async () => !(await api(`/sessions/${sessionID}`)).running, "Widget request finishes");

  native.setZoomFactor(1.25);
  await selectText();
  const bounds = await js(`(()=>{const a=document.querySelector('[data-widget-selection-ask]').getBoundingClientRect();const b=document.querySelector('webview[data-session-id="library"][data-widget-guest^="${item.id}:"]').getBoundingClientRect();return {inside:a.left>=b.left&&a.right<=b.right&&a.top>=b.top&&a.bottom<=b.bottom}})()`);
  assert.equal(bounds.inside, true, "selection action remains inside zoomed Widget");
  await click("[data-widget-selection-ask]");
  await click("[data-studio-conversation-references] [data-studio-reference] button");
  await dismiss();
  native.setZoomFactor(1);
  await click(`${root} [data-studio-conversation-toggle]`);
  await waitFor(() => js(`document.activeElement?.matches('[data-ai-instruction]')`), "whole Widget request ready");
  await window.webContents.insertText("Explain this whole Widget");
  await click("[data-ai-request-submit]");
  await waitFor(async () => {
    message = (await api(`/sessions/${sessionID}/messages`)).messages.find(m => m.role === "user" && m.text.includes("Explain this whole Widget"));
    return !!message;
  }, "whole Widget request is canonical");
  const whole = await js(`import('/src/lib/studioReferences.ts').then(m=>m.readStudioReferenceMessage(${JSON.stringify(message.text)}))`);
  assert.equal(whole.references[0].itemID, item.id);
  assert.equal(whole.references[0].selectedText, undefined, "whole Widget request does not reuse a previous quotation");
  await waitFor(async () => !(await api(`/sessions/${sessionID}`)).running, "whole Widget request finishes");
  check("zoomed Widget selection stays visible and the empty mini sends a whole Widget reference");

  await selectText();
  await click("[data-widget-selection-ask]");
  await waitFor(() => js(`document.activeElement?.matches('[data-ai-instruction]')`), "Widget draft ready");
  await window.webContents.insertText("Keep this request across navigation");
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'tasks'}}))`);
  await waitFor(() => js(`!document.querySelector('[data-studio-conversation]')`), 'hidden Widget hides its request');
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{view:'studio',item:${JSON.stringify(item.id)}}}))`);
  await waitFor(() => js(`!!document.querySelector('[data-ai-instruction]')`), 'Widget request returns with its tab');
  assert.equal(await js(`document.querySelector('[data-ai-instruction]').value`), 'Keep this request across navigation', 'navigation must preserve the open request draft');
  check('Widget request drafts survive hiding and reopening their tab');

  const originalRevision = item.activeRevision;
  draft = await api(`/studio/items/${item.id}/draft`, 'POST', {});
  draft = await api(`/studio/items/${item.id}/draft/file`, 'PUT', {
    path: 'src/App.tsx', content: files['src/App.tsx'].replace('Message about issue-1', 'Updated quotation'), expectedDraftHash: draft.draftHash,
  });
  item = await api(`/studio/items/${item.id}/draft/commit`, 'POST', { expectedDraftHash: draft.draftHash, clientRequestID: require('node:crypto').randomUUID() });
  assert.equal((await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${JSON.stringify(token)},${JSON.stringify(item.id)},${JSON.stringify(item.headRevision)}))`)).ok, true);
  item = await api(`/studio/items/${item.id}/activate`, 'POST', { expectedRevision: item.revision, revisionHash: item.headRevision });
  await js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries({queryKey:['studio']}))`);
  await waitFor(() => js(`Array.from(document.querySelectorAll('[data-studio-detail-tab="${item.id}"] button')).some(e=>e.textContent==='重新加载')`), 'existing page offers the newly activated version');
  await click(`[data-studio-detail-tab="${item.id}"] [data-widget-reload-update]`);
  await waitFor(() => js(`!!document.querySelector('webview[data-widget-ready="true"][data-session-id="library"][data-widget-guest^="${item.id}:${item.activeRevision}:"]')`), 'updated Widget guest ready');
  assert.equal(await js(`document.querySelector('[data-ai-instruction]')?.value`), 'Keep this request across navigation', 'version updates must preserve the open request');
  await click('[data-ai-request-submit]');
  await waitFor(async () => {
    message = (await api(`/sessions/${sessionID}/messages`)).messages.find(m => m.role === 'user' && m.text.includes('Keep this request across navigation'));
    return !!message;
  }, 'request survives a Widget version update');
  const pinned = await js(`import('/src/lib/studioReferences.ts').then(m=>m.readStudioReferenceMessage(${JSON.stringify(message.text)}))`);
  assert.equal(pinned.references[0].revision, originalRevision, 'a request keeps its original displayed version');
  await waitFor(async () => !(await api(`/sessions/${sessionID}`)).running, 'pinned request completes');
  check('Widget version updates retain the request and do not relabel its original reference');

  // A conversation mount uses its own draft, not the widget author's session
  // or the independent Studio request's remembered target.
  const owner = await api('/sessions', 'POST', { provider: 'mock', model: 'mock', title: 'Widget reference conversation' });
  const mount = await api(`/sessions/${owner.id}/studio/items/${item.id}/open`, 'POST', {});
  const draftText = '    Keep this conversation draft  \n';
  await js(`(async()=>{const {useSessionDraftStore}=await import('/src/state/sessionDraftStore.ts');useSessionDraftStore.getState().setText(${JSON.stringify(owner.id)},${JSON.stringify(draftText)});const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${JSON.stringify(owner.id)},true);w.setWorkspaceActiveTab(${JSON.stringify(owner.id)},${JSON.stringify('studio:'+mount.id)});const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${JSON.stringify(owner.id)}}})})()`);
  const guestSelector = `webview[data-widget-ready="true"][data-session-id="${owner.id}"][data-widget-guest^="${item.id}:${item.activeRevision}:"]`;
  await waitFor(() => js(`!!document.querySelector(${JSON.stringify(guestSelector)})`), 'conversation Widget guest ready');
  const conversationPage = webContents.fromId(await js(`document.querySelector(${JSON.stringify(guestSelector)}).getWebContentsId()`));
  assert.equal(await js(`Array.from(document.querySelectorAll('[data-studio-conversation-toggle]')).some(e=>e.getClientRects().length>0)`), false, 'workspace uses its existing composer without another mini handle');
  const readDraft = (id) => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(id)}))`);
  const authorDraft = await readDraft(sessionID);
  let reference;
  for (const [locale, label] of [["en", "Add to conversation"], ["zh-TW", "加入對話"], ["zh-CN", "添加到对话"]]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${JSON.stringify(locale)}))`);
    const quote = await selectText(conversationPage, 'Updated quotation');
    assert.equal(await js(`document.querySelector('[data-widget-selection-ask]').textContent`), label);
    await click('[data-widget-selection-ask]');
    assert.equal(await js(`!!document.querySelector('[data-studio-conversation]')`), false, 'adding a reference never opens a request composer');
    const current = await readDraft(owner.id);
    assert.equal(current.text, draftText);
    assert.equal(current.studioReferences.length, 1, 'repeated selections deduplicate');
    reference = current.studioReferences[0];
    assert.deepEqual({ ...reference, id: undefined }, { id: undefined, kind: 'widget', itemID: item.id, name: item.name, revision: item.activeRevision, selectedText: quote });
  }
  assert.deepEqual(await readDraft(sessionID), authorDraft, 'author conversation stays untouched');
  assert.equal((await api(`/sessions/${owner.id}/messages`)).messages.length, 0, 'adding a reference does not submit a message');
  const card = `[data-session-id="${owner.id}"] [data-studio-reference="${reference.id}"]`;
  await waitFor(() => js(`!!document.querySelector(${JSON.stringify(card)})`), 'Widget reference card visible in the conversation composer');
  await screenshot('widget-conversation-reference');
  check('Conversation Widgets add localized, deduplicated quotation cards to their own draft without submitting');
  await click(`${card} button`);
  assert.equal((await readDraft(owner.id)).studioReferences.length, 0);
  assert.equal((await readDraft(owner.id)).text, draftText);
  check('Widget reference cards can be removed while preserving the conversation draft');
};
