const assert = require("node:assert/strict");

module.exports = async ({ api, js, waitFor, click, type, check, screenshot, window, navigate, selectParagraph }) => {
  const closesInPlace = async (action) => {
    await waitFor(() => js("document.querySelector('[data-ai-session-picker]').getAnimations().every(a=>a.playState==='finished')"), "picker opening animation finished");
    await js(`(()=>{
      const picker=document.querySelector('[data-ai-session-picker]');
      window.__pickerClosingFrames=[];
      window.__pickerCloseFinished=false;
      const sample=()=>{
        if(!picker.isConnected){window.__pickerCloseFinished=true;return;}
        window.__pickerClosingFrames.push({
          state:picker.dataset.state,
          layout:{
            height:picker.offsetHeight,
            side:picker.dataset.side,
            placement:picker.parentElement.style.transform,
            search:picker.querySelector('[cmdk-input]').value,
            footer:!!picker.querySelector('[data-ai-request-new-session]'),
            items:[...picker.querySelectorAll('[cmdk-item]')].map(e=>e.textContent),
          },
        });
        requestAnimationFrame(sample);
      };
      sample();
    })()`);
    await action();
    await waitFor(() => js("window.__pickerCloseFinished"), "picker exit animation finished");
    const frames = await js("window.__pickerClosingFrames");
    assert.ok(frames.some(frame => frame.state === "closed"), "observed real closing animation");
    for (const frame of frames) assert.deepEqual(frame.layout, frames[0].layout, "picker keeps its size, placement and contents through the closing animation");
  };
  const picked = (title) => waitFor(
    () => js(`document.querySelector('[data-ai-request-session]')?.textContent.includes(${JSON.stringify(title)})`),
    "chosen conversation displayed",
  );
  const chooseModel = async () => {
    await closesInPlace(() => click('[data-ai-select-model="p4-smoke:p4"]'));
    await waitFor(() => js("!document.querySelector('[data-ai-session-picker]')"), "new conversation model chosen locally");
  };
  const reload = async () => {
    await new Promise((resolve) => {
      window.webContents.once("did-finish-load", resolve);
      window.webContents.reload();
    });
  };

  const doc = await api("/studio/items", "POST", {
    kind: "page", name: "Remembered destination", body: "First selection.\n\nSecond selection.\n",
  });
  const root = `[data-page="${doc.id}"]`;
  const initialSessionIDs = (await api("/sessions")).sessions.map((session) => session.id);
  // Keep real per-ID reads and creation; inject one creation failure and one lost submit response.
  await js(`(()=>{const original=window.fetch;let failCreate=true,failSubmit=true;window.__aiCreateCount=0;window.__aiSubmitAttempts=[];window.__restoreTargetFetch=()=>{window.fetch=original;};window.fetch=async(...args)=>{const url=new URL(String(args[0]),location.href);const method=args[1]?.method||'GET';if(url.pathname==='/sessions' && method==='GET')return new Response(JSON.stringify({sessions:[]}),{headers:{'Content-Type':'application/json'}});if(url.pathname==='/sessions' && method==='POST'){window.__aiCreateCount++;if(failCreate){failCreate=false;throw new Error('Simulated creation failure');}}if(url.pathname.endsWith('/submit') && method==='POST'){window.__aiSubmitAttempts.push({url:url.pathname,body:JSON.parse(args[1].body)});const response=await original(...args);if(failSubmit){failSubmit=false;throw new Error('Simulated lost submit response');}return response;}return original(...args);};})()`);
  await navigate({ view: "studio", item: doc.id });
  await selectParagraph(root, "First selection.");
  assert.equal(await js("document.querySelectorAll('[data-studio-conversation-references] [data-studio-reference]').length"), 1);
  assert.equal(await js("!!document.querySelector('[data-studio-conversation] details')"), false);
  await type("[data-ai-instruction]", "Edit the first selection.");
  const location = await js("location.href");
  await click("[data-ai-request-session]");
  await waitFor(() => js("document.querySelector('[data-ai-session-picker]')?.textContent.includes('暂无可用对话')"), "empty conversation list");
  await click("[data-ai-request-new-session]");
  await waitFor(() => js("!!document.querySelector('[data-ai-select-model=\"p4-smoke:p4\"]') && document.querySelector('[data-ai-session-picker]').getAnimations({subtree:true}).every(a=>a.playState==='finished')"), "model picker settled");
  assert.equal(await js(`document.querySelector('[data-ai-select-model="p4-smoke:p4"] .truncate').textContent`), "P4 Writer");
  assert.equal(await js("(()=>{const e=document.querySelector('[data-ai-session-picker] [cmdk-list]'),n=e.querySelectorAll('[cmdk-item]').length;return e.clientHeight===n*48+(n-1)*4&&getComputedStyle(e).maskImage==='none';})()"), true, "short model lists shrink to their rows without a scroll mask");
  await screenshot("ai-request-choose-model");
  await chooseModel();
  await picked("新对话 · P4 Writer");
  assert.equal(await js("window.__aiCreateCount"), 0);
  assert.deepEqual((await api("/sessions")).sessions.map((session) => session.id), initialSessionIDs);
  await click("[data-studio-conversation-toggle]");
  await selectParagraph(root, "First selection.");
  await picked("新对话 · P4 Writer");
  assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "Edit the first selection.");
  assert.equal(await js("window.__aiCreateCount"), 0);
  await screenshot("ai-request-pending-conversation");
  check("formatted model selection stays local, shows New conversation and survives dismiss/reopen without creating a session");
  await click("[data-ai-request-submit]");
  await waitFor(() => js("document.querySelector('[data-studio-conversation] [role=alert]')?.textContent.includes('Simulated creation failure')"), "creation failure on send visible");
  await picked("新对话 · P4 Writer");
  assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "Edit the first selection.");
  assert.equal((await api("/sessions")).sessions.length, initialSessionIDs.length);
  await click("[data-ai-request-submit]");
  await waitFor(() => js("document.querySelector('[data-studio-conversation] [role=alert]')?.textContent.includes('Simulated lost submit response')"), "lost submit response preserves new destination");
  await picked(doc.name);
  const created = (await api("/sessions")).sessions.find((item) => item.title === doc.name);
  assert.ok(created);
  assert.equal(await js("window.__aiCreateCount"), 2);
  assert.equal((await api("/sessions")).sessions.length, initialSessionIDs.length + 1);
  assert.equal(await js("location.href"), location);
  await click("[data-studio-conversation-toggle]");
  await selectParagraph(root, "First selection.");
  await picked(doc.name);
  await click("[data-ai-request-submit]");
  await waitFor(() => js("!document.querySelector('[data-ai-instruction]')?.value"), "request retried to same new conversation");
  assert.equal(await js("window.__aiCreateCount"), 2);
  const attempts = await js("window.__aiSubmitAttempts");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  await js("window.__restoreTargetFetch()");
  await waitFor(async () => !(await api(`/sessions/${created.id}`)).running, "new conversation completes");
  assert.equal((await api(`/sessions/${created.id}/messages`)).messages.filter((m) => m.role === "user" && m.text.includes("Edit the first selection.")).length, 1);
  await selectParagraph(root, "Second selection.");
  await picked(doc.name);
  assert.equal(await js("document.querySelector('[data-ai-instruction]').value"), "");
  await click("[data-studio-conversation-toggle]");
  await reload();
  await selectParagraph(root, "First selection.");
  await picked(doc.name);
  check("send creates and binds once; creation failure preserves input; lost-submit retry reuses the session and message ID; reload retains the destination");

  await click("[data-ai-request-session]");
  await waitFor(() => js(`document.querySelector('[data-ai-session-title="Studio collaborator"] p')?.textContent.trim()==='P4 smoke · P4 Writer'`), "session subtitles use configured provider and formatted model names");
  await screenshot("ai-request-session-labels");
  await click("[data-ai-request-new-session]");
  await chooseModel();
  await picked("新对话 · P4 Writer");
  await click("[data-ai-request-session]");
  await type("[data-ai-session-search]", "Studio collaborator");
  await click('[data-ai-session-title="Studio collaborator"]');
  assert.equal((await api("/sessions")).sessions.length, initialSessionIDs.length + 1);
  await waitFor(() => js("!document.querySelector('[data-ai-session-picker]')"), "destination switched");
  await click("[data-studio-conversation-toggle]");
  await reload();
  await selectParagraph(root, "Second selection.");
  await picked("Studio collaborator");
  await click("[data-studio-conversation-toggle]");
  const other = await api("/studio/items", "POST", { kind: "page", name: "Unrelated destination", body: "Separate document." });
  await navigate({ view: "studio", item: other.id });
  await selectParagraph(`[data-page="${other.id}"]`, "Separate document.");
  assert.equal(await js("document.querySelector('[data-ai-request-session]').textContent.trim()"), "选择目标对话");
  await click("[data-studio-conversation-toggle]");
  await navigate({ view: "studio", item: doc.id });
  await selectParagraph(root, "First selection.");
  await picked("Studio collaborator");
  await click("[data-studio-conversation-toggle]");
  const mount = await api(`/sessions/${created.id}/studio/items/${doc.id}/open`, "POST", {});
  await navigate({ session: created.id });
  assert.equal(await js("!!document.querySelector('[data-studio-request-status]')"), false);
  await js(`import('/src/state/workspaceStore.ts').then(w=>{w.setWorkspaceOpen(${JSON.stringify(created.id)},true);w.setWorkspaceActiveTab(${JSON.stringify(created.id)},${JSON.stringify("studio:" + mount.id)});})`);
  await waitFor(() => js(`import('/src/main.tsx').then(({router})=>router.options.context.queryClient.isFetching()===0)`), "mounted workspace queries settled");
  await js("new Promise(resolve=>setTimeout(resolve,250))");
  await selectParagraph(root, "First selection.", "[data-project-selection-action]");
  assert.equal(await js("!!document.querySelector('[data-ai-instruction]')?.value"), false);
  assert.ok((await js(`import('/src/state/sessionDraftStore.ts').then(m=>m.useSessionDraftStore.getState().ensure(${JSON.stringify(created.id)}).studioReferences)`)).some((r) => r.selectedText === "First selection."));
  await navigate({ view: "studio", item: doc.id });
  await selectParagraph(root, "First selection.");
  await picked("Studio collaborator");
  await click("[data-studio-conversation-toggle]");
  check("saved Studio destinations survive reload; workspace references use the current conversation without changing that preference");

  for (let i = 1; i <= 6; i++) {
    await api("/sessions", "POST", { title: `Picker session ${i}`, provider: "p4-smoke", model: "p4" });
  }
  await navigate({ view: "studio", item: doc.id });
  await selectParagraph(root, "First selection.");
  await click("[data-ai-request-session]");
  await type("[data-ai-session-search]", "Picker session");
  const metrics = () => js("(()=>{const e=document.querySelector('[data-ai-session-picker] [cmdk-list]'),r=e.getBoundingClientRect(),items=[...e.querySelectorAll('[cmdk-item]')].map(i=>i.getBoundingClientRect()).filter(i=>i.height);return {height:e.clientHeight,scrollTop:e.scrollTop,scrollHeight:e.scrollHeight,mask:getComputedStyle(e).maskImage,visible:items.map(i=>Math.max(0,Math.min(i.bottom,r.bottom)-Math.max(i.top,r.top))).filter(Boolean),footerGap:document.querySelector('[data-ai-request-new-session]').parentElement.getBoundingClientRect().top-r.bottom};})()");
  await waitFor(async () => (await metrics()).scrollHeight === 6 * 48 + 5 * 4, "six matching conversations rendered");
  const initial = await metrics();
  assert.equal(initial.height, 3.5 * 48 + 3 * 4, "picker shows three and a half rows including item gaps");
  assert.deepEqual(initial.visible, [48, 48, 48, 24]);
  assert.equal(initial.scrollTop, 0);
  assert.notEqual(initial.mask, "none", "more conversations have a bottom fade");
  assert.equal(initial.footerGap, 0, "no spare gap above the new-conversation footer");
  await screenshot("ai-request-picker-bottom-mask");
  const scroll = async (deltaY) => {
    const position = await js("(()=>{const r=document.querySelector('[data-ai-session-picker] [cmdk-list]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
    const zoom = window.webContents.getZoomFactor();
    window.webContents.sendInputEvent({ type: "mouseWheel", x: Math.round(position.x * zoom), y: Math.round(position.y * zoom), deltaX: 0, deltaY });
  };
  await scroll(-48);
  await waitFor(async () => { const m = await metrics(); return m.scrollTop === 48 && m.scrollTop + m.height < m.scrollHeight && m.mask !== initial.mask; }, "middle of list fades both scrollable edges");
  const middle = await metrics();
  await screenshot("ai-request-picker-both-masks");
  await scroll(-1000);
  await waitFor(async () => { const m = await metrics(); return m.scrollTop + m.height === m.scrollHeight && m.mask !== middle.mask; }, "bottom of list removes its bottom fade");
  assert.notEqual((await metrics()).mask, "none", "earlier conversations retain a top fade");
  await screenshot("ai-request-picker-top-mask");
  await type("[data-ai-session-search]", "Picker session 6");
  await waitFor(async () => { const m = await metrics(); return m.height === 48 && m.mask === "none"; }, "one search result has no fixed empty height or mask");
  await screenshot("ai-request-picker-one-result");
  await type("[data-ai-session-search]", "Picker session");
  await waitFor(async () => { const m = await metrics(); return m.height === 180 && m.mask === initial.mask; }, "clearing the narrow search restores the bottom fade");
  await closesInPlace(() => click('[data-ai-session-title="Picker session 6"]'));
  await picked("Picker session 6");
  await waitFor(() => js("!document.querySelector('[data-ai-session-picker]')"), "conversation picker closed after selection");
  await click("[data-ai-request-session]");
  await closesInPlace(() => click("[data-ai-request-session]"));
  await click("[data-ai-request-session]");
  await type("[data-ai-session-search]", "Picker session 6");
  await closesInPlace(async () => {
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  });
  assert.equal(await js("document.activeElement===document.querySelector('[data-ai-instruction]')"), true, "closing the picker returns focus to the instruction");
  await click("[data-studio-conversation-toggle]");
  check("conversation picker shows 3.5 rows, follows native scrolling with edge masks and shrinks when search narrows the list");
  check("conversation and model pickers keep their layout and search results during exit after selection, trigger toggle and Escape");
};
