const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

module.exports = async ({ api, js, waitFor, click, check, screenshot, reportDir, sessionID, secondarySessionID, setContentSize, setReducedMotion, home, runFile }) => {
  const q = JSON.stringify;
  const sideGap = 16;
  const assertGeometrySettled = (samples, label) => {
    const transitionStart = samples.findIndex(row => row.phase !== 'idle');
    assert.ok(transitionStart >= 0, `${label}: captures the workspace transition`);
    const final = samples.at(-1);
    const settledSamples = samples.slice(transitionStart).filter(row => row.phase === 'idle');
    assert.ok(settledSamples.length > 0, `${label}: captures the settled layout`);
    assert.ok(settledSamples.every(row => Math.abs(row.gap - sideGap * 2) < 1 &&
      ['left', 'width', 'right'].every(key => Math.abs(row[key] - final[key]) < 1)), `${label}: gutters and reading geometry reach their target before idle and do not change again`);
  };
  const conversation = `.pudding-agent-console .pudding-conversation[data-session-id="${sessionID}"]`;
  const isCentered = () => js(`(() => {
    const host=document.querySelector(${q(conversation)}), bounds=host.getBoundingClientRect();
    const column=host.querySelector('[data-transcript-viewport] > .pudding-chat-column').getBoundingClientRect();
    return Math.abs(column.left+column.width/2-bounds.left-(bounds.width-parseFloat(getComputedStyle(host).getPropertyValue('--pudding-activity-rail-reserve')))/2)<1;
  })()`);
  const readGeometry = () => js(`(() => {
    const host=document.querySelector(${q(conversation)}), bounds=host.getBoundingClientRect();
    const column=host.querySelector('[data-transcript-viewport] > .pudding-chat-column').getBoundingClientRect();
    const input=host.querySelector('[data-conversation-composer] .pudding-chat-column').getBoundingClientRect();
    const card=host.querySelector('[data-conversation-activity-card]')?.getBoundingClientRect();
    return {hostWidth:bounds.width, width:column.width, left:column.left-bounds.left,
      right:bounds.right-column.right, inputLeft:input.left-bounds.left, inputWidth:input.width,
      cardWidth:card?.width ?? null, cardGap:card ? card.left-column.right : null,
      outerGap:card ? bounds.right-card.right : null,
      surface:!!host.querySelector('[data-activity-surface]'),
      entry:!!document.querySelector('[data-workspace-toggle][aria-expanded="false"]')};
  })()`);
  // --mock replaces the transport, but context estimation still needs the model's
  // wire protocol, just like the engine's own mock fixtures.
  await api('/providers', 'POST', {
    id: 'mock', displayName: 'Mock', protocol: 'openai-compatible',
    baseURL: 'http://127.0.0.1:11434/v1', models: [{ id: 'mock', contextWindow: 131072 }],
  });
  const waitForTurn = (session, id, label) => waitFor(async () => {
    const turn = (await api(`/sessions/${session}/turns?limit=1`)).turns.find(item => item.id === id);
    assert.ok(!turn || !['failed', 'cancelled'].includes(turn.status), `${label}: ${turn?.status}: ${turn?.error || ''}`);
    return turn?.status === 'completed';
  }, label);
  const turn = await api(`/sessions/${sessionID}/submit`, 'POST', {
    clientMessageID: 'workspace-collapse-fixture', parts: [{ type: 'text', text: '检查收起工作区时的会话和产物布局。'.repeat(120) }],
  });
  await waitForTurn(sessionID, turn.turnID, 'fixture completed');
  await waitFor(() => js(`Boolean(document.querySelector(${q(conversation)})?.querySelector('[data-transcript-turn-id]'))`), 'conversation content rendered');
  const secondaryTurn = await api(`/sessions/${secondarySessionID}/submit`, 'POST', {
    clientMessageID: 'workspace-switch-fixture', parts: [{type:'text',text:'Workspace switch destination.'}],
  });
  await waitForTurn(secondarySessionID, secondaryTurn.turnID, 'secondary fixture completed');
  const settled = () => waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.dataset.transition === 'idle' && !document.documentElement.dataset.shellResizing`), 'workspace layout settled');
  // Snowflakes animate margin-left independently of the layout under test.
  await js(`import('/src/state/seasonalDecorStore.ts').then(m => m.useSeasonalDecorStore.getState().setEnabled(false))`);
  await setReducedMotion(false);

  const {text} = await require('./ui-text.cjs')(js, {close: 'workspace.closeTab', start: 'browser.newTab'});
  const closeStartTab = `[data-workspace-start-tab][data-selected=true] button[aria-label=${q(text.close + ' ' + text.start)}]`;
  const verifyLastFocusedTab = async width => {
    await click('[data-workspace-toggle][aria-expanded="false"]');
    await settled();
    await click('[data-focus-toggle][aria-pressed="false"]');
    await waitFor(() => js(`!!document.querySelector('[data-focus-conversation]') &&
      !!document.querySelector('[data-workspace-overview][aria-hidden="false"][aria-busy="false"]')`), 'focused new tab ready');
    const firstFrame = await js(`(async () => {
      document.querySelector(${q(closeStartTab)}).click();
      await new Promise(requestAnimationFrame);
      const workspace = document.querySelector('.pudding-workspace-stage');
      return {
        width: workspace.getBoundingClientRect().width,
        phase: workspace.dataset.transition,
        conversation: document.querySelector('.pudding-conversation[data-session-id="${secondarySessionID}"]').checkVisibility(),
        focused: !!document.querySelector('[data-focus-conversation]'),
        tabs: document.querySelectorAll('[data-workspace-tab-key]').length,
      };
    })()`);
    assert.deepEqual(firstFrame, { width: 0, phase: 'idle', conversation: true, focused: false, tabs: 0 },
      `${width}px: closing the last focused tab restores chat on the first frame without a split or drawer`);
    await settled();
  };

  // Seed App badges in this disposable database so toolbar movement is visible.
  await runFile('python3', ['-c', `import sqlite3,sys
db=sqlite3.connect(sys.argv[1]);db.execute("UPDATE sessions SET loaded_plugin_ids=? WHERE id=?",('["browser","studio"]',sys.argv[2]));db.commit();db.close()`, path.join(home,'data/pudding.db'), sessionID]);
  await js(`import('/src/main.tsx').then(({router}) => router.options.context.queryClient.invalidateQueries({queryKey:['sessions']}))`);
  for (const width of [1600, 1000, 760]) {
    setContentSize(width, 920);
    await js(`import('/src/state/workspaceStore.ts').then(m => { m.setWorkspaceOpen(${q(sessionID)}, true); m.setWorkspaceOpen(${q(secondarySessionID)}, false); })`);
    await settled();
    for (const [direction, destination] of [['open-to-closed', secondarySessionID], ['closed-to-open', sessionID]]) {
      const samples = await js(`new Promise(async resolve => {
        const rows = [], start = performance.now(); let sampling = true, firstPaint;
        const painted = new Promise(resolve => { firstPaint = resolve; });
        const sample = () => {
          if (!sampling) return;
          const conversation = document.querySelector('.pudding-agent-console .pudding-conversation[data-session-id="${destination}"]');
          const column = conversation?.querySelector('[data-transcript-viewport] > .pudding-chat-column');
          if (column) {
            const header = conversation.closest('.pudding-chat-pane').querySelector('.pudding-chat-pane-header');
            const plugins = header.querySelector('.pudding-session-plugins-wide')?.parentElement;
            const rect = column.getBoundingClientRect();
            const animations = [...conversation.closest('.pudding-agent-console').getAnimations({subtree:true})]
              .filter(a => a.playState === 'running' && a.effect.getKeyframes().some(frame =>
                Object.keys(frame).some(key => ['width','paddingRight','marginLeft','marginRight'].includes(key))))
              .map(a => ({name:a.transitionProperty || a.animationName, target:a.effect.target.className}));
            rows.push({time:performance.now()-start,left:rect.left,width:rect.width,
              pluginLeft:plugins?.getBoundingClientRect().left ?? null,
              paddingRight:parseFloat(getComputedStyle(header).paddingRight),
              phase:document.querySelector('.pudding-workspace-stage').dataset.transition, animations});
            firstPaint();
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        const {router} = await import('/src/main.tsx');
        await router.navigate({to:'/', search:{session:${q(destination)}}});
        await painted;
        setTimeout(() => {sampling=false;resolve(rows);},400);
      })`);
      fs.writeFileSync(path.join(reportDir, `session-switch-${direction}-${width}.json`), JSON.stringify(samples,null,2));
      console.info('[workspace-collapse] session switch', JSON.stringify({direction,width,frames:samples.length,
        animationNames:[...new Set(samples.flatMap(row => row.animations.map(a => a.name)))],
        padding:[Math.min(...samples.map(row=>row.paddingRight)),Math.max(...samples.map(row=>row.paddingRight))]}));
      assert.ok(samples.length > 5, 'captures destination paint frames');
      assert.ok(samples.every(row=>row.phase==='idle' && row.animations.length===0), `${direction}/${width}: navigation never animates conversation or toolbar geometry`);
      for (const key of ['left','width','pluginLeft','paddingRight']) {
        const values = samples.map(row=>row[key]).filter(value=>value!==null);
        assert.ok(!values.length || Math.max(...values)-Math.min(...values)<1, `${direction}/${width}: destination ${key} is stable from its first frame`);
      }
      check(`${width}px ${direction}: conversation and App badges switch without animation`);
      if (destination === secondarySessionID) await verifyLastFocusedTab(width);
    }
    await js(`import('/src/state/workspaceStore.ts').then(m => m.setWorkspaceOpen(${q(sessionID)},false))`);
    await settled();
  }

  // Navigation must use the destination's measured artifact layout from its
  // first painted frame, including when Conversation remounts from another page.
  for (const [width, mode] of [[1360, 'toolbar'], [1680, 'wide']]) {
    setContentSize(width, 920);
    await waitFor(() => js(`document.querySelector(${q(conversation)})?.dataset.activityRail === ${q(mode)}`), 'destination artifact layout cached');
    await settled();
    for (const [source, search] of [['studio', {view:'studio'}], ['projects', {view:'projects'}], ['session', {session:secondarySessionID}], ['workspace-session', {session:secondarySessionID}]]) {
      if (source === 'workspace-session') {
        await js(`import('/src/state/workspaceStore.ts').then(m => m.setWorkspaceOpen(${q(secondarySessionID)}, true))`);
      }
      await js(`import('/src/main.tsx').then(({router}) => router.navigate({to:'/',search:${q(search)}}))`);
      if (source === 'workspace-session') {
        const sourceConversation = `.pudding-agent-console .pudding-conversation[data-session-id="${secondarySessionID}"]`;
        await waitFor(() => js(`Boolean(document.querySelector(${q(sourceConversation)})) && document.querySelector('.pudding-workspace-stage')?.getAttribute('aria-hidden') === 'false'`), 'source session workspace visible');
        await settled();
        await js(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`);
        const sourceSize = await js(`(() => {
          const host = document.querySelector(${q(sourceConversation)});
          return {width:host.clientWidth, minimumWidth:parseFloat(getComputedStyle(host).getPropertyValue('--pudding-activity-rail-min-width'))};
        })()`);
        assert.ok(sourceSize.width < sourceSize.minimumWidth, `${source}/${width}: source conversation is narrower than the activity rail breakpoint`);
      }
      const samples = await js(`new Promise(async resolve => {
        const rows = [], start = performance.now();
        let firstPaint;
        const painted = new Promise(resolve => { firstPaint = resolve; });
        let sampling = true;
        const sample = () => {
          if (!sampling) return;
          const host = document.querySelector(${q(conversation)});
          const column = host?.querySelector('[data-transcript-viewport] > .pudding-chat-column');
          // Studio retains the previous chat in a hidden layer until navigation.
          if (column && !host.closest('[hidden]')) {
            const rect = column.getBoundingClientRect();
            rows.push({time:performance.now()-start, mode:host.dataset.activityRail || null,
              centerDrift:rect.left+rect.width/2-host.getBoundingClientRect().left-(host.clientWidth-parseFloat(getComputedStyle(host).getPropertyValue('--pudding-activity-rail-reserve')))/2,
              left:rect.left, width:rect.width});
            firstPaint();
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
        const {router} = await import('/src/main.tsx');
        await router.navigate({to:'/',search:{session:${q(sessionID)}}});
        // Route completion can precede the cold renderer mount. Keep the first
        // frame, then observe a full window of paints from that frame onward.
        await painted;
        setTimeout(() => { sampling = false; resolve(rows); }, 400);
      })`);
      fs.writeFileSync(path.join(reportDir, `navigation-${source}-${width}.json`), JSON.stringify(samples, null, 2));
      console.info('[workspace-collapse] navigation', JSON.stringify({source,width,frames:samples.length,
        modes:[...new Set(samples.map(row => row.mode))], centerDrift:Math.max(...samples.map(row => Math.abs(row.centerDrift)))}));
      assert.ok(samples.length > 5, 'captures navigation paint frames');
      assert.ok(samples.every(row => row.width > 0), `${source}/${width}: destination has a reading column from its first paint`);
      assert.ok(samples.every(row => row.mode === mode && Math.abs(row.centerDrift) < 1), `${source}/${width}: destination keeps text centered from its first paint`);
      for (const key of ['left', 'width']) {
        const positions = samples.map(row => row[key]);
        assert.ok(Math.max(...positions) - Math.min(...positions) < 1, `${source}/${width}: conversation ${key} stays stable after navigation`);
      }
      check(`${source} → conversation at ${width}px: no artifact layout jump`);
      if (source === 'workspace-session') {
        await js(`import('/src/state/workspaceStore.ts').then(m => m.setWorkspaceOpen(${q(secondarySessionID)}, false))`);
      }
    }
  }

  for (const [width, mode] of [[1840, 'wide'], [1680, 'wide'], [1600, 'wide'], [1440, 'wide'], [1360, 'toolbar'], [1000, 'toolbar'], [760, 'toolbar']]) {
    setContentSize(width, 920);
    await waitFor(() => js(`innerWidth === ${width} && document.querySelector(${q(conversation)})?.dataset.activityRail === ${q(mode)}`), 'closed activity layout');
    await settled();
    const geometry = await readGeometry();
    const reserve = mode === 'wide' ? 256 : 0;
    const available = geometry.hostWidth - reserve;
    const expectedWidth = Math.min(832, available - sideGap * 2);
    assert.ok(Math.abs(geometry.width - expectedWidth) < 1, 'reading gutters use a 16px minimum and the column fits the available width');
    assert.ok(Math.abs(geometry.left - (geometry.right - reserve)) < 1, 'reading column is centered in the space beside the activity rail');
    assert.ok(Math.abs(geometry.inputLeft - geometry.left) < 1 && Math.abs(geometry.inputWidth - geometry.width) < 1, 'composer shares the reading column');
    if (mode === 'toolbar') {
      assert.equal(geometry.cardWidth, null, 'artifacts use the toolbar when the wide rail cannot fit');
      assert.equal(geometry.surface, false, 'no empty rail is mounted');
      assert.equal(geometry.entry, true, 'artifacts remain accessible from the header');
    } else {
      assert.equal(geometry.cardWidth, 240, 'wide card uses its fixed width at every window size');
      assert.ok(geometry.cardGap >= 8 && geometry.outerGap >= 8, 'card keeps clear of text and the pane edge');
    }
    if (mode === 'wide') {
      const openingSamples = await js(`new Promise(resolve => {
        const conversation = document.querySelector(${q(conversation)});
        const column = conversation.querySelector('[data-transcript-viewport] > .pudding-chat-column');
        const composerColumn = conversation.querySelector('textarea').closest('.pudding-chat-column');
        const rows = [], start = performance.now();
        const sample = () => {
          const rect = column.getBoundingClientRect(), host = conversation.getBoundingClientRect(), input = composerColumn.getBoundingClientRect();
          const style = getComputedStyle(conversation);
          const card = conversation.querySelector('[data-conversation-activity-card]');
          rows.push({time:performance.now()-start,
            phase:document.querySelector('.pudding-workspace-stage').dataset.transition,
            cardVisible:!!card && card.checkVisibility({opacityProperty:true,visibilityProperty:true}),
            hostWidth:host.width,reserve:parseFloat(style.getPropertyValue('--pudding-activity-rail-reserve')),
            gap:parseFloat(getComputedStyle(column).getPropertyValue('--pudding-chat-column-gap')),
            left:rect.left, width:rect.width, right:rect.right,
            inputLeft:input.left, inputWidth:input.width,
            centerDrift:rect.left+rect.width/2-host.left-(conversation.clientWidth-parseFloat(style.getPropertyValue('--pudding-activity-rail-reserve')))/2});
        };
        const observer = new ResizeObserver(() => queueMicrotask(sample));
        observer.observe(column);
        // Once the column reaches its maximum width, the host can still move it.
        observer.observe(conversation);
        sample();
        document.querySelector('[data-workspace-toggle][aria-expanded="false"]').click();
        setTimeout(() => { observer.disconnect(); sample(); resolve(rows); }, 450);
      })`);
      fs.writeFileSync(path.join(reportDir, `opening-${width}.json`), JSON.stringify(openingSamples, null, 2));
      console.info('[workspace-collapse] opening', JSON.stringify({width, frames:openingSamples.length,
        centerDrift:Math.max(...openingSamples.map(row => Math.abs(row.centerDrift)))}));
      assert.ok(openingSamples.length >= 4, 'captures intermediate opening layout changes');
      assert.ok(openingSamples[0].cardVisible, 'wide card is visible before opening the workspace');
      assert.ok(openingSamples.every(row => row.hostWidth >= openingSamples[0].hostWidth - 1 || !row.cardVisible),
        'the shrinking conversation never carries a visible card over the text');
      assert.ok(openingSamples.every(row => Math.abs(row.centerDrift) < 1), 'opening keeps text centered while artifacts disappear');
      assert.equal(openingSamples.at(-1).phase, 'idle', 'opening animation completes');
      assertGeometrySettled(openingSamples, `${width}: opening`);
      assert.ok(openingSamples.every(row => Math.abs(row.inputLeft - row.left) < 1 && Math.abs(row.inputWidth - row.width) < 1), 'transcript and composer stay aligned throughout opening');
      for (const key of ['left', 'width', 'right']) {
        const first = openingSamples[0][key], last = openingSamples.at(-1)[key];
        const direction = Math.sign(last - first);
        assert.ok(openingSamples.every(row => row[key] >= Math.min(first, last) - 1 && row[key] <= Math.max(first, last) + 1), `${width}: ${key} stays between its opening endpoints`);
        for (let i = 1; i < openingSamples.length; i++) {
          const delta = openingSamples[i][key] - openingSamples[i - 1][key];
          assert.ok(direction ? delta * direction >= -1 : Math.abs(delta) <= 1, `${width}: ${key} never reverses during opening (${delta})`);
        }
      }
      check(`${width}px: workspace opens with continuous artifact spacing and chat geometry`);
    } else {
      await click('[data-workspace-toggle][aria-expanded="false"]');
    }
    await waitFor(() => js(`document.querySelector('.pudding-workspace-stage')?.getAttribute('aria-hidden') === 'false'`), 'workspace opened');
    await settled();
    const bottomButton = `${conversation} .pudding-conversation-bottom-dock button`;
    if (await js(`Boolean(document.querySelector(${q(bottomButton)}))`)) await click(bottomButton);
    await waitFor(() => js(`(() => { const v = document.querySelector(${q(conversation)}).querySelector('[data-transcript-viewport]'); return v.scrollHeight > v.clientHeight + 100 && Math.abs(v.scrollHeight-v.clientHeight-v.scrollTop) < 2; })()`), 'overflowing conversation initially pinned');
    const samples = await js(`new Promise(resolve => {
      const conversation = document.querySelector(${q(conversation)});
      const column = conversation.querySelector('[data-transcript-viewport] > .pudding-chat-column');
      const composer = conversation.querySelector('textarea');
      const composerColumn = composer.closest('.pudding-chat-column');
      const viewport = conversation.querySelector('[data-transcript-viewport]');
      const agentConsole = document.querySelector('.pudding-agent-console'), stage = document.querySelector('.pudding-session-stage');
      const rows = [], start = performance.now();
      const sample = () => {
        const rect = column.getBoundingClientRect(), host = conversation.getBoundingClientRect(), input = composerColumn.getBoundingClientRect();
        const style = getComputedStyle(conversation);
        const tail = viewport.querySelector('[role="list"] > div').lastElementChild;
        rows.push({time:performance.now()-start, mode:conversation.dataset.activityRail || null,
          phase:document.querySelector('.pudding-workspace-stage').dataset.transition,
          reserve:parseFloat(style.getPropertyValue('--pudding-activity-rail-reserve')),
          gap:parseFloat(getComputedStyle(column).getPropertyValue('--pudding-chat-column-gap')),
          left:rect.left, width:rect.width, right:rect.right, hostWidth:host.width,
          inputLeft:input.left, inputWidth:input.width,
          bottomGap:viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop,
          tailGap:viewport.getBoundingClientRect().bottom-tail.getBoundingClientRect().bottom,
          centerDrift:rect.left+rect.width/2-host.left-(host.width-parseFloat(style.getPropertyValue('--pudding-activity-rail-reserve')))/2,
          hole:agentConsole.getBoundingClientRect().left-stage.getBoundingClientRect().left,
          rail:document.querySelector('.pudding-session-rail-surface')?.closest('aside:not(.pudding-sidebar-drawer)')?.getBoundingClientRect().width ?? 0,
          retained:column.isConnected && composer === conversation.querySelector('textarea')});
      };
      // Sample at the end of the resize delivery, after the transcript's own
      // observers. A timer can run at the next animation tick before its layout
      // observers, measuring a state the browser has not painted yet.
      const observer = new ResizeObserver(() => queueMicrotask(sample));
      observer.observe(column);
      // With an overlay workspace, the centered column need not resize at all.
      // Still sample every animation frame to catch movement during card changes.
      let frame;
      const paint = () => { sample(); frame = requestAnimationFrame(paint); };
      frame = requestAnimationFrame(paint);
      sample();
      document.querySelector('[data-workspace-toggle][aria-expanded="true"]').click();
      setTimeout(() => { cancelAnimationFrame(frame); observer.disconnect(); sample(); resolve(rows); }, 450);
    })`);
    fs.writeFileSync(path.join(reportDir, `collapse-${width}.json`), JSON.stringify(samples, null, 2));
    const bottomDrift = Math.max(...samples.map(row => Math.abs(row.bottomGap)));
    const tailDrift = Math.max(...samples.map(row => Math.abs(row.tailGap)));
    console.info('[workspace-collapse]', JSON.stringify({width, modes:[...new Set(samples.map(row => row.mode))], frames:samples.length, bottomDrift, tailDrift}));
    assert.ok(bottomDrift < 2 && tailDrift < 2, 'latest transcript content stays pinned in every painted frame');
    assert.ok(samples.length >= 4, 'captures intermediate layout changes');
    assert.ok(samples.every(row => row.retained), 'conversation and composer stay mounted');
    assert.ok(samples.every(row => Math.abs(row.inputLeft - row.left) < 1 && Math.abs(row.inputWidth - row.width) < 1), 'transcript and composer stay aligned throughout collapse');
    const visible = samples.filter(row => row.mode);
    assert.ok(visible.length > 0, 'artifacts return to the conversation');
    assert.ok(visible.every(row => row.mode === mode), 'activity layout uses the final width throughout closing');
    assert.equal(samples.at(-1).phase, 'idle', 'collapse animation completes');
    assertGeometrySettled(samples, `${width}: closing`);
    assert.ok(samples.every(row => Math.abs(row.centerDrift) < 1), 'returning artifacts keep text centered beside their reserved space');
    // A sidebar that returns once the workspace is gone slides in alongside it; the
    // conversation never leaves an empty gap for it to appear in at the end.
    assert.ok(samples.every(row => Math.abs(row.hole) < 1), `${width}: no empty space opens left of the conversation (${Math.max(...samples.map(row => row.hole))})`);
    if (!samples[0].rail && samples.at(-1).rail) {
      assert.ok(samples.some(row => row.rail > 1 && row.rail < samples.at(-1).rail - 1), `${width}: the returning sidebar slides in with the workspace`);
    }
    for (const key of ['left', 'width', 'right']) {
      const direction = Math.sign(samples.at(-1)[key] - samples[0][key]);
      for (let i = 1; i < samples.length; i++) {
        const delta = samples[i][key] - samples[i - 1][key];
        assert.ok(direction ? delta * direction >= -1 : Math.abs(delta) <= 1, `${width}: ${key} never reverses during collapse (${delta})`);
      }
    }
    await screenshot(`collapse-${width}`);
    check(`${width}px: stable ${mode} artifact layout and continuous chat geometry`);
  }

  setContentSize(1680, 920);
  await waitFor(() => js(`document.querySelector(${q(conversation)})?.dataset.activityRail === 'wide'`), 'wide layout restored');
  await settled();
  await click('[data-workspace-toggle][aria-expanded="false"]');
  await settled();
  await js(`(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const toggle = expanded => document.querySelector('[data-workspace-toggle][aria-expanded="' + expanded + '"]').click();
    toggle(true); await frame(); await frame();
    toggle(false); await frame(); await frame();
    toggle(true);
  })()`);
  await settled();
  assert.equal(await js(`document.querySelector(${q(conversation)}).dataset.activityRail`), 'wide');
  assert.ok(await isCentered(), 'rapid toggles preserve the conversation center');
  check('rapid close/open/close finishes with the correct artifact layout');

  await setReducedMotion(true);
  await click('[data-workspace-toggle][aria-expanded="false"]');
  await settled();
  await click('[data-workspace-toggle][aria-expanded="true"]');
  await settled();
  assert.equal(await js(`document.querySelector(${q(conversation)}).dataset.activityRail`), 'wide');
  assert.ok(await isCentered(), 'reduced motion preserves the conversation center');
  check('reduced motion settles without a delayed artifact layout change');
  await setReducedMotion(false);

  await waitFor(() => js(`document.querySelector(${q(conversation)})?.dataset.activityRail === 'wide'`), 'wide card present before removal');
  await settled();
  const withArtifacts = await readGeometry();
  await js(`import('/src/state/workspaceStore.ts').then(m => m.closeWorkspaceTabs(${q(sessionID)}, m.getWorkspaceSessionUI(${q(sessionID)}).tabOrder.filter(key => key.startsWith('studio:'))))`);
  await waitFor(() => js(`!document.querySelector(${q(conversation)})?.dataset.activityRail`), 'all artifact cards closed');
  const withoutArtifacts = await readGeometry();
  assert.equal(withoutArtifacts.cardWidth, null);
  assert.equal(withoutArtifacts.surface, false, 'removing the last artifact also removes the empty rail');
  assert.equal(withoutArtifacts.width, withArtifacts.width, 'wide reading column retains its maximum width');
  assert.ok(Math.abs(withoutArtifacts.left - withArtifacts.left - 128) < 1, 'removing the wide rail restores the full-pane center');
  assert.ok(Math.abs(withoutArtifacts.inputLeft - withoutArtifacts.left) < 1, 'composer moves together with the reading column');
  setContentSize(1000, 920);
  await waitFor(() => js('innerWidth === 1000'), 'no-artifact navigation layout');
  await settled();
  const empty = await readGeometry();
  assert.ok(Math.abs(empty.left - sideGap) < 1 && Math.abs(empty.right - sideGap) < 1, 'no artifacts keep 16px gutters without reserving extra space for navigation');
  await screenshot('conversation-no-artifacts');
  for (const paneWidth of [640, 639]) {
    const windowWidth = Math.round(1000 - empty.hostWidth + paneWidth);
    setContentSize(windowWidth, 920);
    await waitFor(() => js(`innerWidth === ${windowWidth}`), `${paneWidth}px conversation without artifacts`);
    await settled();
    const geometry = await readGeometry();
    assert.ok(Math.abs(geometry.hostWidth - paneWidth) < 1, 'fixture measures the intended conversation width');
    assert.ok(Math.abs(geometry.left - sideGap) < 1 && Math.abs(geometry.right - sideGap) < 1, 'both gutters stay at 16px across the former side-rail breakpoint');
    assert.ok(Math.abs(geometry.width - (paneWidth - sideGap * 2)) < 1 && Math.abs(geometry.inputWidth - geometry.width) < 1 && Math.abs(geometry.inputLeft - geometry.left) < 1, 'transcript and composer share the recovered width');
    await screenshot(`conversation-no-artifacts-${paneWidth}`);
  }
  setContentSize(1680, 920);
  await settled();
  await click('[data-workspace-toggle][aria-expanded="false"]');
  await settled();
  await click('[data-workspace-toggle][aria-expanded="true"]');
  await settled();
  assert.ok(await isCentered(), 'removing artifacts preserves the conversation center');
  check('without artifacts the conversation remains centered');

  // Switching sessions presents the target session's workspace state without the open/close animation.
  await click('[data-workspace-toggle][aria-expanded="false"]');
  await settled();
  const switchFrames = await js(`(async () => {
    const { router } = await import('/src/main.tsx');
    const frames = [];
    let sampling = true;
    (function sample() {
      if (!sampling) return;
      frames.push(document.querySelector('.pudding-workspace-stage')?.dataset.transition || 'none');
      requestAnimationFrame(sample);
    })();
    const show = async (session) => {
      await router.navigate({ to: '/', search: { session } });
      await new Promise((resolve) => setTimeout(resolve, 350));
    };
    await show(${q(secondarySessionID)});
    const closedOnOther = document.querySelector('.pudding-workspace-stage')?.getAttribute('aria-hidden') === 'true';
    await show(${q(sessionID)});
    const openOnReturn = document.querySelector('.pudding-workspace-stage')?.getAttribute('aria-hidden') === 'false';
    sampling = false;
    return { frames, closedOnOther, openOnReturn };
  })()`);
  assert.ok(switchFrames.closedOnOther && switchFrames.openOnReturn, `each session shows its own workspace state: ${JSON.stringify({closedOnOther:switchFrames.closedOnOther, openOnReturn:switchFrames.openOnReturn})}`);
  assert.ok(switchFrames.frames.length > 10, 'captured session switch frames');
  assert.ok(switchFrames.frames.every((phase) => phase === 'idle' || phase === 'none'), `session switch never animates the workspace: ${[...new Set(switchFrames.frames)]}`);
  check('switching sessions shows the target workspace state without the open/close animation');

  // A manual sidebar toggle switches width immediately. Keep the chat/workspace
  // divider fixed and the title clear of the navigation controls.
  for (const key of ['rail.collapse', 'rail.expand']) {
    const label = await js(`import('/src/i18n/index.ts').then(m => m.translate(${q(key)}))`);
    await waitFor(() => js(`Boolean(document.querySelector(${q(`button[aria-label="${label}"]`)}))`), `sidebar action ${label}`);
    const frames = await js(`new Promise((resolve) => {
      const rows = [];
      let sampling = true;
      (function sample() {
        if (!sampling) return;
        const divider = document.querySelector('.pudding-shell-divider')?.getBoundingClientRect();
        const sidebar = document.querySelector('[data-session-rail]')?.closest('aside')?.getBoundingClientRect();
        const toggles = document.querySelectorAll('[data-sidebar-toggle]');
        const controls = toggles[0]?.closest('.pudding-rail-toggle')?.getBoundingClientRect();
        const header = document.querySelector('.pudding-chat-pane-header.pudding-shell-toolbar');
        const icon = header?.querySelector('[role="img"]')?.getBoundingClientRect();
        rows.push({ divider: divider?.left ?? null, sidebar: sidebar?.width ?? 0, toggles: toggles.length,
          controlsRight: controls?.right, titleStart: header && header.getBoundingClientRect().left + parseFloat(getComputedStyle(header).paddingLeft),
          icon: icon?.left ?? null });
        requestAnimationFrame(sample);
      })();
      document.querySelector(${q(`button[aria-label="${label}"]`)}).click();
      setTimeout(() => { sampling = false; resolve(rows); }, 450);
    })`);
    const dividers = frames.map((row) => row.divider).filter((value) => value !== null);
    const drift = Math.max(...dividers) - Math.min(...dividers);
    console.info('[workspace-collapse] sidebar', JSON.stringify({ label, frames: frames.length, drift, widths: [...new Set(frames.map((row) => Math.round(row.sidebar)))] }));
    assert.ok(dividers.length > 5 && drift < 1, `${label}: divider stays put while toggling the sidebar (${drift})`);
    const expandedWidth = key === 'rail.collapse' ? frames[0].sidebar : frames.at(-1).sidebar;
    assert.ok(expandedWidth > 0, `${label}: expanded sidebar is visible`);
    assert.deepEqual([...new Set(frames.map(row => row.sidebar))],
      key === 'rail.collapse' ? [expandedWidth, 0] : [0, expandedWidth], `${label}: manual toggle has no intermediate widths`);
    assert.ok(frames.every(row => row.toggles === 1 && row.icon !== null && row.icon >= row.controlsRight), `${label}: one sidebar toggle and a title clear of navigation in every frame`);
    assert.ok(frames.every(row => Math.abs(row.icon - row.titleStart) < 0.5), `${label}: the title stays aligned to the header inset in every frame`);
    const direction = Math.sign(frames.at(-1).icon - frames[0].icon);
    assert.ok(direction !== 0 && frames.every((row, i) => i === 0 || (row.icon - frames[i - 1].icon) * direction >= -0.5), `${label}: the title moves one way without jumping`);
    const rest = Math.min(frames[0].icon, frames.at(-1).icon);
    assert.ok(frames.every((row) => row.icon >= rest - 0.5), `${label}: the title never slides under the sidebar toggle`);
  }
  check('manual sidebar toggles keep the chat/workspace divider fixed and the title aligned');
};
