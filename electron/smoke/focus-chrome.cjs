const assert = require('node:assert/strict');

module.exports = async ({ js, click, waitFor, check, window, sessionID, nativeInput, screenPoint }) => {
  const q = JSON.stringify;
  const nativeClick = async (selector, control = selector) => {
    const center = await js(`(() => {
      const button = document.querySelector(${q(selector)});
      const r = button.getBoundingClientRect();
      window.__nativeChromeEvents = [];
      // Hover can move the toggle into the drawer before mouse-down. Check
      // the actual control hit by both events, even when the node changes.
      for (const type of ['pointerdown', 'click']) {
        document.addEventListener(type, event => {
          window.__nativeChromeEvents.push([type, !!event.target.closest(${q(control)})]);
        }, {once:true, capture:true});
      }
      return {x:r.x+r.width/2,y:r.y+r.height/2};
    })()`);
    const zoom = window.webContents.getZoomFactor();
    window.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(center.x * zoom), y: Math.round(center.y * zoom) });
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const point = screenPoint(center);
    await nativeInput('click', point.x, point.y);
    await waitFor(() => js('window.__nativeChromeEvents.some(([type]) => type === "click")'), `native click reaches ${selector}`);
    assert.deepEqual(await js('window.__nativeChromeEvents'), [['pointerdown', true], ['click', true]], `native pointer reaches ${selector}`);
  };
  const settled = () => waitFor(() => js(`!document.querySelector('[data-sidebar-animating]') && document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle'`), 'chrome settled');
  const geometry = `(() => {
    const title = document.querySelector('[data-chat-pane-role="primary"] .pudding-chat-pane-header > div');
    const rail = document.querySelector('.pudding-session-stage');
    return {x:title.getBoundingClientRect().x, rail:parseFloat(getComputedStyle(rail).getPropertyValue('--shell-sidebar-width'))};
  })()`;
  // Sample every rendered frame: a final-position assertion misses the old
  // title's rightward jump at the start of a sidebar collapse.
  for (const open of [false, true]) {
    await js(`import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceOpen(${q(sessionID)},${open}))`);
    await settled();
    for (const collapse of [true, false]) {
      await js(`window.__chromeFrames=[]; (function frame(){window.__chromeFrames.push(${geometry}); window.__chromeFrame=requestAnimationFrame(frame)})()`);
      await click('[data-sidebar-toggle]');
      await settled();
      const frames = await js(`cancelAnimationFrame(window.__chromeFrame); window.__chromeFrames`);
      const wrongWay = Math.max(0, ...frames.slice(1).map((frame,i) => (frame.x-frames[i].x)*(collapse?1:-1)));
      assert.ok(wrongWay < 1, `title must move monotonically (workspace=${open}, collapse=${collapse}): ${JSON.stringify(frames)}`);
      assert.equal(frames.at(-1).rail === 0, collapse);
    }
  }
  check('sidebar collapse/expand title moves monotonically with workspace open and closed');

  const [collapse, expand] = await js(`import('/src/i18n/index.ts').then(({translate}) => [translate('rail.collapse'), translate('rail.expand')])`);
  for (const width of [1600, 760]) {
    window.setContentSize(width, 1000);
    await click('button[aria-label="专注"]');
    await settled();
    for (const [label, next] of [[collapse, expand], [expand, collapse]]) {
      await nativeClick(`[data-sidebar-toggle][aria-label=${q(label)}]`, '[data-sidebar-toggle]');
      await settled();
      await waitFor(() => js(`document.querySelector('[data-sidebar-toggle]')?.getAttribute('aria-label') === ${q(next)}`), 'focus sidebar toggled');
    }
    // Give history two real app routes, then exercise its toolbar buttons while
    // focus is active and after returning to it.
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:prev=>({...prev,view:'studio'})}))`);
    await nativeClick('[data-app-history="back"]');
    await waitFor(() => js(`Boolean(document.querySelector('[data-focus-conversation]'))`), 'back restores focus');
    await nativeClick('[data-app-history="forward"]');
    await waitFor(() => js(`!document.querySelector('[data-focus-conversation]')`), 'forward restores Studio');
    await nativeClick('[data-app-history="back"]');
    await waitFor(() => js(`Boolean(document.querySelector('[data-focus-conversation]'))`), 'return to focus');
    await click('button[aria-label="退出专注"]');
    await settled();
    check(`${width}px focus sidebar and back/forward toolbar controls remain clickable`);
  }
  window.setContentSize(1600, 1000);
  await js(`delete window.__chromeFrames; delete window.__chromeFrame`);
};
