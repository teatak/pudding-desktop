const assert = require('node:assert/strict');

module.exports = async ({ api, js, waitFor, check, screenshot, window }) => {
  const { app } = require('electron');
  window.show(); app.focus({ steal: true }); window.focus();
  await waitFor(() => window.isFocused(), 'smoke window focused');
  const q = JSON.stringify;
  const sessions = [];
  for (let i = 0; i < 8; i++) sessions.push(await api('/sessions', 'POST', {
    title: `Picker conversation ${i}`, provider: 'mock', model: 'mock',
  }));
  const note = await api('/studio/items', 'POST', {
    kind: 'page', name: 'Session picker fixture', sourceSessionID: sessions[0].id, body: 'Picker fixture.\n',
  });
  await js(`(async()=>{const {router}=await import('/src/main.tsx');await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{view:'studio',item:${q(note.id)}}})})()`);
  const shell = '[data-studio-conversation-viewport]:not([hidden]) [data-studio-conversation-shell]';
  const picker = '[data-ai-session-picker][data-state="open"]';
  const search = `${picker} [data-ai-session-search]`;
  const rows = `${picker} [data-ai-session-title]`;
  const selected = `${rows}[aria-selected="true"]`;
  const frames = () => js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const key = async keyCode => {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await frames();
  };
  const mouse = async selector => {
    // Filtering changes the popover's height and position after rows update.
    // Click its settled, hit-tested location rather than a previous layout.
    let point;
    await waitFor(async () => {
      const next = await js(`(()=>{const e=document.querySelector(${q(selector)}),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return{x,y,hit:e.contains(document.elementFromPoint(x,y))}})()`);
      const ready = next.hit && point && Math.abs(next.x-point.x)<.5 && Math.abs(next.y-point.y)<.5;
      point = next;
      return ready;
    }, 'mouse target settled');
    const zoom = window.webContents.getZoomFactor();
    const pos = { x: Math.round(point.x * zoom), y: Math.round(point.y * zoom) };
    window.webContents.sendInputEvent({ type: 'mouseMove', ...pos });
    window.webContents.sendInputEvent({ type: 'mouseDown', ...pos, button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', ...pos, button: 'left', clickCount: 1 });
    await frames();
  };
  const openPicker = async () => {
    await mouse(`${shell} [data-ai-request-session]`);
    await waitFor(() => js(`!!document.querySelector('${rows}')&&getComputedStyle(document.querySelector('${picker}')).opacity==='1'`), 'session picker visible');
    // Hover must not supply the highlight being checked by keyboard tests.
    window.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 200 });
    await frames();
    assert.equal(await js(`document.activeElement===document.querySelector('${search}')`), true, 'opening focuses search without manually refocusing');
  };
  const activeID = () => js(`document.querySelector('${selected}')?.getAttribute('data-value')`);
  const itemIDs = () => js(`[...document.querySelectorAll('${rows}')].map(e=>e.getAttribute('data-value'))`);
  const visibleActive = () => js(`(()=>{const e=document.querySelector('${selected}'),list=e.closest('[cmdk-list]'),r=e.getBoundingClientRect(),v=list.getBoundingClientRect();return r.top>=v.top-1&&r.bottom<=v.bottom+1})()`);
  const highlighted = () => js(`(()=>{const e=document.querySelector('${selected}'),other=[...document.querySelectorAll('${rows}')].find(row=>row!==e);return !!other&&getComputedStyle(e).backgroundColor!==getComputedStyle(other).backgroundColor&&getComputedStyle(e).backgroundColor!=='rgba(0, 0, 0, 0)'})()`);
  const closePicker = async () => {
    await key('Escape');
    await waitFor(() => js(`!document.querySelector('[data-ai-session-picker]')`), 'picker dismissed');
  };
  // Workspace binding is explicit and independent of the opened document.
  await waitFor(() => js(`!!document.querySelector('${shell} [data-studio-conversation-toggle]')`), 'unbound workspace conversation');
  await mouse(`${shell} [data-studio-conversation-toggle]`);
  await openPicker();
  await window.webContents.insertText('Picker conversation 0');
  await waitFor(() => js(`document.querySelectorAll('${rows}').length===1`), 'initial target filtered into view');
  await mouse(`${rows}[data-value="${sessions[0].id}"]`);
  await waitFor(() => js(`!!document.querySelector('${shell} [data-composer-text-input]') && !document.querySelector('${picker}')`), 'floating composer ready');
  for (const mode of ['compact', 'full']) {
    await js(`import('/src/state/studioConversationStore.ts').then(m=>m.useStudioConversationStore.getState().update({mode:${q(mode)},expanded:${q(mode)}}))`);
    await js(`document.querySelector('${shell} [data-composer-text-input]').focus()`);
    await waitFor(() => js(`document.querySelector('${shell} [data-studio-conversation-drag]').dataset.visible==='true'&&document.querySelector('${shell}').getAnimations({subtree:true}).every(a=>a.playState==='finished')`), 'floating header visible');
    await openPicker();
    const current = await js(`document.querySelector('${shell} [data-studio-conversation]').dataset.sessionId`);
    assert.equal(await activeID(), current, 'initial highlight follows the current conversation');
    const ids = await itemIDs();
    const initialIndex = ids.indexOf(current);
    await key(initialIndex === ids.length - 1 ? 'Up' : 'Down');
    assert.equal(await activeID(), ids[initialIndex === ids.length - 1 ? initialIndex - 1 : initialIndex + 1]);
    assert.equal(await highlighted(), true, 'keyboard active row has visible contrast in dark mode');
    await key(initialIndex === ids.length - 1 ? 'Down' : 'Up');
    assert.equal(await activeID(), current);
    await key('Home');
    for (let i = 1; i < ids.length; i++) await key('Down');
    assert.equal(await activeID(), ids.at(-1));
    assert.equal(await visibleActive(), true, 'arrow navigation scrolls the active row into view');
    await key('Down');
    assert.equal(await activeID(), ids.at(-1), 'Down clamps at the last result');
    await key('Home');
    await key('Up');
    assert.equal(await activeID(), ids[0], 'Up clamps at the first result');
    await key('End');
    const chosen = await js(`document.querySelector('${selected}').dataset.aiSessionTitle`);
    await key('Enter');
    await waitFor(() => js(`!document.querySelector('[data-ai-session-picker]')&&document.querySelector('${shell} [data-ai-request-session]').textContent.includes(${q(chosen)})`), 'Enter switches conversations');
    await waitFor(() => js(`document.activeElement===document.querySelector('${shell} [data-composer-text-input]')`), 'selection restores composer focus');
    check(`${mode}: Up/Down visibly navigate, clamp and scroll; Enter selects and restores focus`);

    await openPicker();
    await window.webContents.insertText('Picker conversation 3');
    await waitFor(() => js(`document.querySelectorAll('${rows}').length===1`), 'search filters sessions');
    assert.equal(await activeID(), sessions[3].id);
    await key('Down'); await key('Up');
    assert.equal(await activeID(), sessions[3].id);
    await key('Enter');
    await waitFor(() => js(`!document.querySelector('[data-ai-session-picker]')&&document.querySelector('${shell} [data-studio-conversation]').dataset.sessionId===${q(sessions[3].id)}`), 'Enter chooses filtered session');
    await waitFor(() => js(`document.activeElement===document.querySelector('${shell} [data-composer-text-input]')`), 'filtered selection restores composer focus');
    await openPicker();
    await window.webContents.insertText('no matching conversation xyz');
    await waitFor(() => js(`document.querySelectorAll('${rows}').length===0`), 'empty search');
    await key('Down'); await key('Up'); await key('Enter');
    assert.equal(await js(`!!document.querySelector('${picker}')`), true, 'empty Enter does not switch or create a conversation');
    await closePicker();
    assert.equal(await js(`document.querySelector('${shell} [data-studio-conversation]').dataset.sessionId`), sessions[3].id, 'Escape preserves the target');
    check(`${mode}: filtered navigation, empty results and Escape preserve selection semantics`);
  }
  await openPicker();
  await key('Down');
  await screenshot('session-picker-keyboard');
  await closePicker();
  await require('./studio-session-lifecycle.cjs')({api,js,waitFor,check,screenshot,window,shell,click:mouse,openPicker,resourceKey:'studio:workspace'});
  await require('./studio-new-session.cjs')({api,js,waitFor,check,screenshot,window,shell,click:mouse,openPicker});
  for (const session of sessions) assert.equal((await api(`/sessions/${session.id}/messages`)).messages.length, 0, 'picker never submits a message');
};
