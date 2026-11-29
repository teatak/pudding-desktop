const assert = require('node:assert/strict');
const fs = require('node:fs');

// Absolute viewport coordinates matter: subtracting the panel bottom from the
// input bottom would conceal movement of the entire window.
module.exports = async ({ js, window, check, root, name, reportDir }) => {
  const q = JSON.stringify;
  const delay = ms => js(`new Promise(resolve=>setTimeout(resolve,${ms}))`);
  const rect = selector => js(`document.querySelector(${q(selector)}).getBoundingClientRect().toJSON()`);
  // Keep the explicitly selected focus state while sampling transitions in a
  // background window. Native hit-testing is covered by the separate plus test;
  // the baseline also exercises the header with renderer mouse input.
  const toggle = () => js(`document.querySelector(${q(`${root} [data-studio-history-toggle]`)}).click()`);
  const focus = async value => {
    // Background source-Electron fixtures explicitly control focus-within.
    await js(`(()=>{const el=document.querySelector(${q(root)}).querySelector('textarea');
      ${value ? 'el.focus({preventScroll:true})' : 'document.activeElement.blur()'};
      el.dispatchEvent(new FocusEvent(${q(value ? 'focusin' : 'focusout')},{bubbles:true}));})()`);
    await delay(350);
  };
  const drag = async (selector, dx, dy) => {
    const r = await rect(selector), zoom = window.webContents.getZoomFactor();
    const x = Math.round((r.x+r.width/2)*zoom), y = Math.round((r.y+r.height/2)*zoom);
    window.webContents.sendInputEvent({type:'mouseMove',x,y});
    window.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
    for(let i=1;i<=5;i++) {
      window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(x+dx*zoom*i/5),y:Math.round(y+dy*zoom*i/5),button:'left'});
      await delay(25);
    }
    window.webContents.sendInputEvent({type:'mouseUp',x:Math.round(x+dx*zoom),y:Math.round(y+dy*zoom),button:'left',clickCount:1});
    await delay(350);
  };
  const traces = {};
  const sample = async (label, action, direction = 0) => {
    await js(`window.__motion=[];window.__motionInput=document.querySelector(${q(root)}).querySelector('textarea');
      (function record(){const p=document.querySelector(${q(root)}),input=p.querySelector('textarea');
        window.__motion.push({t:performance.now(),mode:p.dataset.mode,focused:p.dataset.focused,
          panel:p.getBoundingClientRect().toJSON(),input:input.getBoundingClientRect().toJSON(),
          header:p.querySelector('header').getBoundingClientRect().height});
        window.__motionFrame=requestAnimationFrame(record)})()`);
    await action();
    await delay(400);
    const frames = await js('cancelAnimationFrame(window.__motionFrame);window.__motion');
    traces[label] = frames;
    fs.writeFileSync(`${reportDir}/${name}-motion.json`,JSON.stringify(traces,null,2));
    for(const [element,edge] of [['panel','bottom'],['panel','right'],['input','bottom'],['input','top']]) {
      const values=frames.map(f=>f[element][edge]);
      assert.ok(Math.max(...values)-Math.min(...values)<0.5,`${name} ${label}: ${element}.${edge} moves ${Math.max(...values)-Math.min(...values)}px`);
    }
    if(direction) assert.ok(frames.slice(1).every((f,i)=>(f.panel.height-frames[i].panel.height)*direction>=-0.5),`${name} ${label}: height must be monotonic`);
    assert.equal(await js(`window.__motionInput===document.querySelector(${q(root)}).querySelector('textarea')`),true,'input remains mounted');
  };
  // Match the wider, single-row composer in the report, after a user resize and
  // move. The baseline scenario separately covers the narrow two-row composer.
  await focus(true);
  const before = await rect(root);
  await drag(`${root} [data-studio-resize="nw"]`, before.width-400, before.height-460);
  await drag(`${root} [data-studio-drag-handle]`, -40, -54);
  const moved = await rect(root);
  assert.ok(Math.abs(moved.width-400)<1 && Math.abs(moved.height-460)<1,'resized window is 400x460');
  assert.ok(Math.abs(before.bottom-moved.bottom-54)<1,'window moved up 54px');
  await focus(false);
  await sample('unfocused-collapse',toggle,-1);
  await sample('reveal-header',()=>focus(true),1);
  await sample('expand',toggle,1);
  await sample('focused-collapse',toggle,-1);
  await sample('expand-again',toggle,1);
  await sample('rapid-reversal',async()=>{
    await toggle(); await delay(60); await toggle(); await delay(60); await toggle();
  });
  await sample('hide-header',()=>focus(false),-1);
  await js('delete window.__motion;delete window.__motionFrame;delete window.__motionInput');
  check(`${name}: absolute panel/input coordinates stable through blur, collapse, expand and rapid reversal`);
};
