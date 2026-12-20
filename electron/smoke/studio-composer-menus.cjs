const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, check, screenshot, window, token }) => {
  window.webContents.focus();
  await waitFor(() => js('document.hasFocus()'), 'smoke renderer focused');
  const q = JSON.stringify;
  const session = await api('/sessions', 'POST', { title: 'Menu clicks', provider: 'mock', model: 'mock' });
  const note = await api('/studio/items', 'POST', { kind: 'page', name: 'Menu note', sourceSessionID: session.id, body: 'Menu fixture.\n' });
  const sheet = await api('/studio/items', 'POST', { kind: 'sheet', name: 'Menu sheet', sourceSessionID: session.id, body: { columns: [{ id: 'a', name: 'A', type: 'text' }], rows: [] } });
  let widget = await api('/studio/items', 'POST', { kind: 'widget', name: 'Menu widget', sourceSessionID: session.id });
  let draft = await api(`/studio/items/${widget.id}/draft`, 'POST', {});
  const files = {
    'widget.json': JSON.stringify({ schemaVersion: 1, sdkVersion: '1', entry: 'src/App.tsx', sources: {}, operations: {} }),
    'src/App.tsx': 'export default function App(){return <main style={{padding:32}}>Composer menu fixture</main>}',
  };
  for (const [path, content] of Object.entries(files)) draft = await api(`/studio/items/${widget.id}/draft/file`, 'PUT', { path, content, expectedDraftHash: draft.draftHash });
  widget = await api(`/studio/items/${widget.id}/draft/commit`, 'POST', { expectedDraftHash: draft.draftHash, clientRequestID: require('node:crypto').randomUUID() });
  const build = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(widget.id)},${q(widget.headRevision)}))`);
  assert.equal(build.ok, true);
  widget = await api(`/studio/items/${widget.id}/activate`, 'POST', { expectedRevision: widget.revision, revisionHash: widget.headRevision });

  const shell = '[data-studio-conversation-viewport]:not([hidden]) [data-studio-conversation-shell]';
  const input = `${shell} [data-composer-text-input]`;
  const menu = '[data-composer-suggestions][data-state="open"]';
  const options = `${menu} [role="option"]`;
  const settle = () => js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const type = async value => {
    await js(`(()=>{const e=document.querySelector('${input}');e.focus();e.select()})()`);
    await window.webContents.insertText(value);
    await waitFor(() => js(`document.querySelector('${input}').value===${q(value)}`), 'composer input updated');
    await waitFor(() => js(`!!document.querySelector('${options}')&&getComputedStyle(document.querySelector('${menu}')).opacity==='1'`), 'suggestions visible');
  };
  const mouse = async (x, y) => {
    const zoom = window.webContents.getZoomFactor(), point = { x: Math.round(x * zoom), y: Math.round(y * zoom) };
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    await new Promise(resolve => setTimeout(resolve, 40));
    window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    await settle();
  };
  const mark = async label => js(`(()=>{const all=[...document.querySelectorAll('${options}')];const e=${label ? `all.find(e=>e.textContent.includes(${q(label)}))` : 'all[0]'};if(!e)throw Error('Missing suggestion');e.dataset.menuClickFixture='true';e.scrollIntoView({block:'nearest'});return all.indexOf(e)})()`);
  const mouseOption = async () => {
    const point = await js(`(()=>{const e=document.querySelector('${menu} [data-menu-click-fixture="true"]'),r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await mouse(point.x, point.y);
  };
  const key = async keyCode => {
    await js(`document.querySelector('${input}').focus()`);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await settle();
  };
  // Cancel only the fixture's hidden file chooser, while observing the real
  // menu -> Composer action -> file-input click chain without opening OS UI.
  await js(`(()=>{window.__menuAttachmentClicks=0;document.addEventListener('click',e=>{if(e.target.matches?.('input[type=file]')&&e.target.closest('${shell}')){window.__menuAttachmentClicks++;e.preventDefault();window.dispatchEvent(new Event('focus'))}},true)})()`);
  await js(`(async()=>{
    (await import('/src/state/aiRequestTargetStore.ts')).useAIRequestTargetStore.getState().select('studio:workspace',${q(session.id)});
    (await import('/src/state/studioConversationStore.ts')).useStudioConversationStore.getState().update({presentation:'floating',mode:'compact',expanded:'compact'});
  })()`);
  for (const item of [widget, note, sheet]) {
    await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(item.id)}}})})()`);
    await waitFor(() => js(`!!document.querySelector('${input}')`), 'floating composer mounted');
    if (item.kind === 'widget') await waitFor(() => js('!!document.querySelector(\'webview[data-widget-ready="true"]\')'), 'widget ready');
    if (item.kind === 'page') await waitFor(() => js('!!document.querySelector(\'.pudding-crepe-content[contenteditable="true"]\')'), 'note editor ready');
    for (const mode of ['compact', 'full']) {
      await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:${q(mode)},expanded:${q(mode)}}))`);
      await waitFor(() => js(`document.querySelector('${shell}').dataset.mode===${q(mode)}`), 'floating mode');
      await new Promise(resolve => setTimeout(resolve, 280));
      for (let repeat = 0; repeat < 2; repeat++) {
        await type('@'); await mark('内容库'); await mouseOption();
        await waitFor(() => js(`document.querySelector('${input}').value.includes('@plugin/artifact(')`), 'mouse selects mention');
        await type('/ren'); await mark(); await mouseOption();
        await waitFor(() => js(`document.querySelector('${input}').value==='/rename '`), 'mouse selects slash command');
      }
      check(`${item.kind} ${mode}: repeated real mouse clicks select @ references and / commands`);
      // Keep the previous mouse position from highlighting a row as the menu opens.
      window.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
      await settle();
      await type('@'); const index = await mark('内容库');
      const selected = await js(`(()=>{const all=[...document.querySelectorAll('${options}')];return all.findIndex(e=>e.getAttribute('aria-selected')==='true')})()`);
      for (let i = 0; i < Math.abs(index - selected); i++) await key(index > selected ? 'Down' : 'Up');
      await key('Enter');
      await waitFor(() => js(`document.querySelector('${input}').value.includes('@plugin/artifact(')`), 'keyboard selects mention');
      await type('/ren'); await key('Enter');
      await waitFor(() => js(`document.querySelector('${input}').value==='/rename '`), 'keyboard selects slash command');
      check(`${item.kind} ${mode}: Enter selects the same @ and / options`);
      await type('@'); await key('Escape');
      await waitFor(() => js(`!document.querySelector('${options}')`), 'Escape dismisses suggestions');
      await type('/ren'); await mouse(600, 300);
      await waitFor(() => js(`!document.querySelector('${options}')`), 'outside click dismisses suggestions');
      assert.equal(await js(`document.querySelector('${input}').value`), '/ren');
      check(`${item.kind} ${mode}: Escape and outside clicks dismiss without changing the draft`);
      if (item.kind === 'widget') {
        const before = await js('window.__menuAttachmentClicks');
        await type('@'); await mark('添加附件'); await mouseOption();
        await waitFor(() => js(`window.__menuAttachmentClicks===${before + 1}`), 'mouse invokes attachment action once');
        assert.equal(await js(`document.querySelector('${input}').value`), '');
        await screenshot(`widget-${mode}-selected`);
        check(`widget ${mode}: attachment action runs once and clears the @ trigger`);
      }
    }
  }
  await js(`document.querySelector('${input}').focus();document.querySelector('${input}').select()`);
  await window.webContents.insertText('');
  assert.equal((await api(`/sessions/${session.id}/messages`)).messages.length, 0, 'menu choices never submit a message');
};
