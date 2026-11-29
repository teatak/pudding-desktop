const assert = require('node:assert/strict');

// Exercise the entry routes with the same live conversation and native browser.
module.exports = async ({ api, js, waitFor, click, input, check, screenshot, navigate, context, guest, guestID, page, sessionID }) => {
  const q = JSON.stringify;
  const composer = '[data-studio-conversation] [data-composer-text-input]';
  const editor = `[data-page="${page.id}"] .ProseMirror`;
  const layout = () => js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().layout)`);
  const references = () => js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${q(sessionID)}).studioReferences)`);
  const entries = [
    ['[data-studio-create]', '[data-studio-new-content]'],
    ['[data-studio-library-open]', '[data-studio-library]'],
    ['[data-widget-catalog]', '[data-widget-library]'],
  ];
  await input(composer, 'Continue while the Studio library is open ' + 'stream '.repeat(100));
  await click('[data-studio-conversation] button[type="submit"]:not(:disabled)');
  await waitFor(async () => (await api(`/sessions/${sessionID}`)).running, 'task starts before hiding chat');
  await input(composer, 'Keep this unsent Studio draft');
  await js(`window.__entryComposer=document.querySelector(${q(composer)});window.__entryEditor=document.querySelector(${q(editor)});`);
  await click('[data-studio-library-open]');
  await waitFor(async () => (await context()) === undefined, 'library clears current-window context');
  assert.equal(await js(`import('/src/state/studioConversationStore.ts').then(m=>Object.values(m.useStudioConversationStore.getState().sessions).includes(${q(sessionID)}))`), true);
  // The hidden transcript virtualizes its rows; verify the live stream state,
  // then the rendered response after restoring the same conversation.
  await waitFor(() => js(`import('/src/state/overlayStore.ts').then(m=>Object.values(m.useOverlayStore.getState().assistants).some(a=>a.sessionID===${q(sessionID)} && a.text.includes('stream stream stream')))`), 'hidden conversation receives streaming task output');
  await waitFor(async () => !(await api(`/sessions/${sessionID}`)).running, 'task completes while library stays visible');
  await waitFor(() => js(`import('/src/state/overlayStore.ts').then(m=>!m.useOverlayStore.getState().runningTurns[${q(sessionID)}])`), 'completion reaches retained conversation state');
  await navigate({ view: 'studio', item: page.id });
  await waitFor(() => js(`document.querySelector(${q(composer)}).checkVisibility()`), 'conversation restored');
  await waitFor(() => js(`document.querySelector('[data-studio-conversation] .pudding-conversation').textContent.includes('stream stream stream')`), 'completed reply visible on return');
  check('hiding Studio chat keeps the same task subscription, streaming output and completion');

  await js(`document.querySelector(${q(editor)}).closest('.pudding-editor-viewport').scrollTop=0`);
  await click(`${editor} h1`);
  await js(`(()=>{const p=document.querySelector(${q(editor)}).querySelector('p');const r=document.createRange();r.selectNodeContents(p);const s=window.getSelection();s.removeAllRanges();s.addRange(r);document.dispatchEvent(new Event('selectionchange'));})()`);
  await waitFor(() => js(`!!document.querySelector('[data-studio-toolbar] [data-project-selection-action]:not(:disabled)')`), 'selection action');
  await click('[data-studio-toolbar] [data-project-selection-action]');
  await waitFor(async () => (await references()).length > 0, 'explicit quote transferred into draft');
  const quotes = await references();

  for (const mode of ['inline', 'floating', 'docked']) {
    await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:${q(mode === 'inline' ? 'inline' : 'floating')},mode:${q(mode === 'docked' ? 'docked' : 'full')},expanded:'full'}))`);
    for (const [entry, ready] of entries) {
      const before = await layout();
      const beforeContext = await context();
      await click(entry);
      await waitFor(() => js(`!!document.querySelector(${q(ready)})`), 'Studio entry rendered');
      await waitFor(async () => (await context()) === undefined, 'hidden content has no current context');
      const state = await js(`(()=>{const studio=document.querySelector('[data-studio]'), content=studio.querySelector('[data-studio-content-panel]').getBoundingClientRect(),group=studio.querySelector('[data-studio-inline]').getBoundingClientRect();return {
        visibleControls:[...studio.querySelectorAll('[data-focus-toggle],[data-studio-workspace-toggle],[data-studio-split-handle],[data-studio-workspace-resize],[data-studio-chat-toolbar]'),...document.querySelectorAll('[data-studio-conversation-shell]')].filter(e=>e.checkVisibility()).map(e=>({element:e.outerHTML.slice(0,450),rect:e.getBoundingClientRect().toJSON()})),
        width:content.width,fullWidth:group.width,
        sameInput:document.querySelector(${q(composer)})===window.__entryComposer,draft:document.querySelector(${q(composer)}).value,
        sameEditor:document.querySelector(${q(editor)})===window.__entryEditor,
      }})()`);
      assert.equal(state.visibleControls.length, 0, JSON.stringify({ mode, entry, state }));
      assert.ok(Math.abs(state.width - state.fullWidth) < 1, 'entry fills chat and content columns');
      assert.equal(state.sameInput && state.sameEditor, true);
      assert.equal(state.draft, 'Keep this unsent Studio draft');
      assert.deepEqual(await references(), quotes);
      assert.equal(guest().id, guestID);
      assert.equal(await guest().executeJavaScript('document.querySelector("#draft").value'), 'Preserve native input');
      assert.notEqual(await js(`import('/src/state/workspaceStore.ts').then(m=>m.getWorkspaceSessionUI(${q(sessionID)}).presentation)`), 'hidden');
      await screenshot(`studio-entry-${mode}-${entries.findIndex(e=>e[0]===entry)}`);
      await navigate({ view: 'studio', item: page.id });
      await waitFor(() => js(`document.querySelector('[data-studio-conversation-shell]').checkVisibility() && document.querySelector(${q(editor)}).checkVisibility()`), 'detail restores chat and content');
      await waitFor(async () => (await context())?.id === beforeContext.id, 'restore the actually selected context for this session');
      assert.deepEqual(await layout(), before, 'entry routes never overwrite layout preference');
    }
  }
  check('all three Studio entry pages hide chat, dock button and workspace controls in inline/floating/docked modes; drafts, quotes, layouts and native browser survive');
  await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({presentation:'inline',mode:'full',expanded:'full'}))`);
  const other = await api('/studio/items', 'POST', {kind:'page', name:'Different entry content', body:'# A different document'});
  await click('[data-studio-library-open]');
  await navigate({view:'studio',item:other.id});
  await waitFor(async () => (await context())?.id === other.id, 'opening different content does not restore an old document/browser context');
  assert.equal(guest().id, guestID);
  await navigate({view:'studio',item:page.id});
  await waitFor(async () => (await context())?.id === page.id, 'original document context restored');
  check('opening another document from an entry page selects the new content without replacing the retained browser');
  await input(composer, '');
  await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().setStudioReferences(${q(sessionID)},()=>[]))`);
};
