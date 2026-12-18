const assert = require('node:assert/strict');

// Run the same interaction contract against both entry points.
module.exports = async ({ js, click, waitFor, check, screenshot, window, root, name }) => {
  const q = JSON.stringify;
  const rect = selector => js(`document.querySelector(${q(selector)}).getBoundingClientRect().toJSON()`);
  const mode = () => js(`document.querySelector(${q(root)}).dataset.mode`);
  const ready = async expected => {
    await waitFor(async () => await mode() === expected, `${name} ${expected}`);
    await js(`Promise.all(document.querySelector(${q(root)}).getAnimations().map(animation=>animation.finished))`);
    if (expected === 'compact') await waitFor(() => js(`!Array.from(document.querySelector(${q(root)}).querySelectorAll('[data-studio-conversation-history]')).some(el=>!el.hidden)`), 'compact history finished');
  };
  const action = type => type === "history" ? `${root} [data-studio-history-toggle]` : `${root} [data-studio-conversation-action="${type}"]`;
  const readyHeader = async () => {
    await js(`(()=>{const p=document.querySelector(${q(root)});if(p.querySelector('header').dataset.visible==='false'){const el=p.querySelector('textarea');el.focus({preventScroll:true});el.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));}})()`);
    await waitFor(() => js(`document.querySelector(${q(root)}).querySelector('header').dataset.visible === 'true'`), 'floating header visible');
    await js(`Promise.all(document.querySelector(${q(root)}).getAnimations({subtree:true}).map(a=>a.finished))`);
  };
  const clickAction = async type => {
    if (type === 'history') await readyHeader();
    await click(action(type));
  };
  const drag = async (selector, dx, dy) => {
    const r = await rect(selector), zoom = window.webContents.getZoomFactor();
    const x = Math.round((r.x+r.width/2)*zoom), y = Math.round((r.y+r.height/2)*zoom);
    window.webContents.sendInputEvent({type:'mouseMove',x,y});
    window.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
    for (let i=1;i<=5;i++) {
      window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(x+dx*zoom*i/5),y:Math.round(y+dy*zoom*i/5),button:'left',modifiers:['leftButtonDown']});
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    window.webContents.sendInputEvent({type:'mouseUp',x:Math.round(x+dx*zoom),y:Math.round(y+dy*zoom),button:'left',clickCount:1});
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  };
  await click(`${root} textarea`);
  if (await mode() === 'full') await clickAction('history');
  await ready('compact');
  await js(`window.__frameInput=document.querySelector(${q(root)}).querySelector('textarea'); window.__frameDraft=window.__frameInput.value`);
  const compact = await rect(root);
  const input = await rect(`${root} textarea`);
  assert.ok(compact.height < 180, `${name}: compact height follows input, no empty transcript area: ${compact.height}`);
  assert.ok(input.bottom <= compact.bottom && input.top >= compact.top, 'input fits compact frame');
  assert.ok(await js(`(()=>{const p=document.querySelector(${q(root)}).getBoundingClientRect();return Array.from(document.querySelector(${q(root)}).querySelectorAll('[data-composer-toolbar-actions] button')).every(el=>el.getBoundingClientRect().bottom<=p.bottom)})()`),'input controls are not clipped');
  assert.equal(await js(`document.querySelectorAll(${q(`${root} [data-studio-current-content], ${root} [data-studio-conversation-action="layout"]`)}).length`),0);
  assert.equal(await js(`getComputedStyle(document.querySelector(${q(`${root} [data-composer-toolbar]`)})).display`), 'contents');
  assert.deepEqual(await js(`(() => {const s=getComputedStyle(document.querySelector(${q(`${root} [data-conversation-composer] form`)}));return [s.paddingTop,s.paddingBottom]})()`), ['5px','5px'], '0.7.0 input vertical padding');
  await screenshot(`${name}-shared-compact`);
  await clickAction('history'); await ready('full');
  const full = await rect(root);
  assert.ok(full.height >= 260 && full.height > compact.height);
  assert.equal(await js(`document.querySelectorAll(${q(`${root} [data-studio-resize]`)}).length`),8);
  await click(action('dock')); await ready('docked');
  const docked = await rect(root);
  assert.ok(docked.width < 50 && docked.height < 60, 'docked frame is a narrow edge button');
  await drag(`${root} [data-studio-conversation-toggle]`, -50, -60);
  assert.equal(await mode(),'docked','dock drag does not click-expand');
  const movedDock = await rect(root);
  assert.ok(Math.abs(movedDock.x-docked.x)<2 && movedDock.y<docked.y-25);
  await click(`${root} [data-studio-conversation-toggle]`); await ready('full');
  await js(`window.__frameBottoms=[];(function record(){const s=document.querySelector(${q(root)}); const p=s.getBoundingClientRect();const c=s.querySelector('[data-conversation-composer]').getBoundingClientRect();window.__frameBottoms.push({panel:p.bottom,input:c.bottom});window.__frameRecording=requestAnimationFrame(record)})()`);
  await clickAction('history'); await ready('compact');
  const bottoms=await js('cancelAnimationFrame(window.__frameRecording);window.__frameBottoms');
  assert.ok(Math.max(...bottoms.map(v=>Math.abs(v.panel-bottoms[0].panel)))<2, 'history collapse keeps the frame bottom anchored');
  assert.ok(bottoms.every(v=>Math.abs(v.panel-v.input)<3), `input stays at bottom during collapse: ${JSON.stringify(bottoms)}`);
  await js('delete window.__frameBottoms;delete window.__frameRecording');
  // Compact chrome intentionally hides when focus leaves the input.
  await click(`${root} textarea`);
  await readyHeader();
  const before = await rect(root);
  await drag(`${root} [data-studio-drag-handle]`, -50, -40);
  const moved = await rect(root);
  assert.ok(Math.abs(moved.x-before.x+50)<3 && Math.abs(moved.y-before.y+40)<3,`floating drag tracks pointer: ${JSON.stringify({before,moved})}`);
  await drag(`${root} [data-studio-resize="w"]`, -60, 0);
  assert.ok(Math.abs((await rect(root)).width-before.width-60)<3,'compact horizontal resize');
  await clickAction('history'); await ready('full');
  const large = await rect(root);
  await drag(`${root} [data-studio-resize="nw"]`, -40, -30);
  const resized = await rect(root);
  assert.ok(Math.abs(resized.width-large.width-40)<3 && Math.abs(resized.height-large.height-30)<3,'full corner resize');
  await screenshot(`${name}-shared-full`);
  // Restore dimensions to avoid changing the enclosing scenario's assumptions.
  await drag(`${root} [data-studio-resize="nw"]`, 40, 30);
  await clickAction('history'); await ready('compact');
  await drag(`${root} [data-studio-resize="w"]`, 60, 0);
  assert.equal(await js(`window.__frameInput.isConnected && window.__frameInput===document.querySelector(${q(root)}).querySelector('textarea') && window.__frameInput.value===window.__frameDraft`),true,'modes retain input instance and draft');
  await js('delete window.__frameInput; delete window.__frameDraft');
  check(`${name}: shared compact/full/docked, drag, resize, remembered expansion and stable draft`);
};
