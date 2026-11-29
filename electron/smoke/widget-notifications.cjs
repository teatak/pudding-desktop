const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { webContents } = require("electron");
const http = require("node:http");

module.exports = async ({ api, js, waitFor, check, screenshot, token, window }) => {
  const q = JSON.stringify;
  const source = `import {pudding,useWidgetState,useWidgetInteraction} from '@pudding/widget';
import {z} from 'zod';
import {useEffect,useState} from 'react';
async function contribute(_:unknown,context:any){
 if(!context.actor)throw new Error('Missing trusted actor');
 const actor=context.actor,run=pudding.interaction.read()!;
 const old=pudding.state.read(),ids=Array.isArray(old.data.ids)?old.data.ids:[];
 if(ids.includes(actor.participantID))throw new Error('Duplicate contribution');
 await pudding.state.write({expectedVersion:old.version,data:{ids:[...ids,actor.participantID]}});
 await pudding.interaction.setRequests(run.receipts.flatMap(r=>r.deliveries.filter(d=>d.active&&d.participantID!==actor.participantID).map(d=>({notificationID:r.id,participantID:d.participantID}))));
 await pudding.interaction.notify({id:'ack-'+actor.participantID,audience:{kind:'selected',participantIDs:[actor.participantID]},delivery:'inform',topic:'ack',message:'Contribution received'});
 return {participantID:actor.participantID};
}
pudding.defineInterface({name:'contribute',description:'Submit this participant contribution once',input:z.object({}).strict(),run:contribute});
pudding.defineInterface({name:'readState',description:'Read the review page state',input:z.object({}).strict(),run:()=>pudding.state.read()});
export default function App(){const state=useWidgetState(),run=useWidgetInteraction();
const [candidates,setCandidates]=useState<any>(null),[selected,setSelected]=useState<string[]>([]);
useEffect(()=>{void pudding.interaction.candidates().then(c=>{setCandidates(c);setSelected(c.connectedSessionIDs??c.preferredSessionIDs)})},[]);
return <main style={{padding:24}}><h1>Shared review</h1>
<div id="candidates">{candidates?.sessions.map((s:any)=><label key={s.id}><input type="checkbox" data-session={s.id} checked={selected.includes(s.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>{s.name}</label>)}</div>
<button id="pause" onClick={()=>void pudding.interaction.pause()}>Pause automatic participation</button>
<button id="resume" onClick={()=>void pudding.interaction.resume()}>Resume automatic participation</button>
<button id="disconnect" onClick={()=>void pudding.interaction.disconnect()}>Disconnect</button>
<button id="start" onClick={()=>void (async()=>{await pudding.interaction.connect({sessionIDs:selected});await pudding.state.write({expectedVersion:pudding.state.read().version,data:{}})})()}>Start review</button>
<button id="inform" onClick={()=>void pudding.interaction.notify({id:'welcome',audience:{kind:'all'},delivery:'inform',topic:'welcome',summary:'评审已开始',message:'Welcome to the review',data:{phase:'playing',turn:'South',history:Array.from({length:100},(_,i)=>({round:i,seat:'South'}))}})}>Inform all</button>
<button id="request" onClick={()=>void pudding.interaction.notify({id:'review',audience:{kind:'all'},delivery:'request-action',topic:'review',summary:'等待参与者提交意见',message:'Use widget_observe then contribute with your trusted participant identity'})}>Request all</button>
<button id="result" onClick={()=>void pudding.interaction.notify({id:'result',audience:{kind:'all'},delivery:'request-action',topic:'result',summary:'评审已完成',message:'Result completed. Acknowledge the outcome.'})}>Finish review</button>
<button id="human" onClick={()=>void pudding.interaction.handle(context=>contribute({},context))}>My contribution</button>
<p id="state">{JSON.stringify(state.data)}</p><p id="run">{run?.id}</p></main>}`;
  let item = await api("/studio/items", "POST", {
    kind: "widget",
    name: "Shared review",
  });
  let draft = await api(`/studio/items/${item.id}/draft`, "POST", {});
  for (const [path, content] of Object.entries({
    "widget.json": JSON.stringify({
      schemaVersion: 1,
      sdkVersion: "1",
      entry: "src/App.tsx",
      sources: {},
      operations: {},
    }),
    "src/App.tsx": source,
  }))
    draft = await api(`/studio/items/${item.id}/draft/file`, "PUT", {
      path,
      content,
      expectedDraftHash: draft.draftHash,
    });
  item = await api(`/studio/items/${item.id}/draft/commit`, "POST", {
    expectedDraftHash: draft.draftHash,
    clientRequestID: randomUUID(),
  });
  const build = await js(
    `import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`,
  );
  assert.equal(build.ok, true, q(build.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, "POST", {
    expectedRevision: item.revision,
    revisionHash: item.headRevision,
  });
  const first = await api("/sessions", "POST", {
    provider: "mock",
    model: "mock",
    title: "Review alpha",
  });
  const second = await api("/sessions", "POST", {
    provider: "mock",
    model: "mock",
    title: "Review beta",
  });
  const outsider = await api("/sessions", "POST", {
    provider: "mock",
    model: "mock",
    title: "Unrelated",
  });
  const mount = await api(
    `/sessions/${first.id}/studio/items/${item.id}/open`,
    "POST",
    {},
  );
  await js(
    `(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(first.id)},true);w.setWorkspaceActiveTab(${q(first.id)},${q("studio:" + mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(first.id)}}})})()`,
  );
  const call = (name, args = {}, sid = first.id) =>
    js(
      `import('/src/mcp/widgetInteractionTools.ts').then(m=>m.createWidgetInteractionTools(${q(token)}).find(t=>t.name===${q(name)}).handler(${q({ ...args, _pudding_session_id: sid })}))`,
    );
  const data = (r) => JSON.parse(r.content[0].text);
  let target;
  await waitFor(async () => {
    target = data(await call("widget_targets")).targets[0];
    return !!target;
  }, "review target");
  const page = webContents.fromId(
    await js(
      `document.querySelector('webview[data-session-id="${first.id}"]').getWebContentsId()`,
    ),
  );
  await waitFor(()=>page.executeJavaScript("document.querySelectorAll('#candidates input').length>=3"),"initial candidates");
  assert.deepEqual(await page.executeJavaScript("Array.from(document.querySelectorAll('#candidates input:checked')).map(e=>e.dataset.session)"),[first.id]);
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${q(first.id)},split:${q(second.id)}}}))`);
  page.reload();
  await waitFor(()=>page.executeJavaScript("document.querySelectorAll('#candidates input:checked').length===2"),"split defaults select both sessions");
  assert.deepEqual((await page.executeJavaScript("Array.from(document.querySelectorAll('#candidates input:checked')).map(e=>e.dataset.session)")).sort(),[first.id,second.id].sort());
  const splitTarget = data(await call("widget_targets",{},second.id)).targets[0];
  assert.equal(splitTarget.targetID, data(await call("widget_targets")).targets[0].targetID, "visible split shares the existing page");
  assert.equal(splitTarget.runID, undefined, "ordinary page access does not create a shared run");
  assert.equal(await page.executeJavaScript("document.querySelector('#run').textContent"), "");
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${q(first.id)}}}))`);
  await waitFor(async()=>data(await call("widget_targets",{},second.id)).targets.length===0,"leaving split revokes ordinary page access");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('#candidates input:checked').length"),2,"changing split does not overwrite selection");
  check("split shares ordinary page access without starting a run; leaving revokes access without overwriting candidate selection");
  let runID;
  const start = async (names) => {
    await waitFor(()=>page.executeJavaScript("document.querySelectorAll('#candidates input').length>=3"),"candidate list");
    await page.executeJavaScript(`Array.from(document.querySelectorAll('#candidates label')).forEach(label=>{const input=label.querySelector('input'),wanted=${q(names)}.includes(label.textContent);if(input.checked!==wanted)input.click()})`);
    await page.executeJavaScript("document.querySelector('#start').click()");
    await waitFor(async () => {
      runID = await page.executeJavaScript(
        "document.querySelector('#run').textContent",
      );
      return !!runID;
    }, "authorized run");
  };
  await start(["Review alpha", "Review beta", "我"]);
  const getRun = () =>
    js(
      `import('/src/api/client.ts').then(async m=>{const {widgetRun}=await import('/contracts/widget.ts');return m.request(${q(token)},${q("/widget-runs/" + runID)},widgetRun)})`,
    );
  target=data(await call("widget_targets")).targets[0];
  const retained=(await getRun()).participants.map(p=>p.id);
  await start(["Review alpha","Review beta","Unrelated"]);
  await waitFor(async()=>(await getRun()).participants.length===4,"three conversations connected");
  assert.equal(data(await call("widget_targets",{},outsider.id)).targets[0].targetID,target.targetID);
  await start(["Review alpha","Review beta"]);
  await waitFor(async()=>(await getRun()).participants.length===3,"third conversation disconnected");
  assert.deepEqual((await getRun()).participants.map(p=>p.id),retained,"retained identities stable");
  check("author can connect three conversations and remove one without resetting retained identities");
  assert.equal(
    data(await call("widget_targets", {}, second.id)).targets[0].targetID,
    target.targetID,
  );
  assert.deepEqual(
    data(await call("widget_targets", {}, outsider.id)).targets,
    [],
  );
  assert.equal(
    await js(
      `document.querySelectorAll('webview[data-widget-guest^="${item.id}:"]').length`,
    ),
    1,
  );
  check(
    "author-selected sessions share one guest and one target; outsider excluded",
  );
  const targetSelector = '[data-widget-interaction-pip]';
  await call('widget_observe', { targetID: target.targetID }, second.id);
  assert.equal(await js(`document.querySelectorAll('${targetSelector}').length`), 0, 'expanded host has no duplicate PiP');
  const originalGuestID = page.id;
  const beforePipState = await page.executeJavaScript("document.querySelector('#state').textContent");
  await js(`(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(first.id)},false);w.setWorkspaceOpen(${q(second.id)},false);const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{session:${q(first.id)},split:${q(second.id)}}})})()`);
  await call('widget_observe', { targetID: target.targetID }, second.id);
  await waitFor(()=>js(`!!document.querySelector('[data-session-id="${first.id}"] ${targetSelector}') && document.querySelector('[data-widget-runtime]')?.dataset.presentation==='pip'`), 'secondary tool activity previews the shared guest in the primary conversation');
  assert.equal(await js(`document.querySelectorAll('webview[data-widget-guest^="${item.id}:"]').length`), 1);
  assert.equal(await js(`document.querySelector('webview[data-widget-guest^="${item.id}:"]').getWebContentsId()`), originalGuestID);
  assert.equal((await api(`/sessions/${second.id}/studio/mounts`)).items.length, 0, 'PiP does not mount a separate widget in the participant conversation');
  const observed = data(await call('widget_observe', { targetID: target.targetID }, second.id));
  await call('widget_invoke', { targetID: target.targetID, name: 'readState', input: {}, expectedStateVersion: observed.stateVersion }, second.id);
  assert.equal(await page.executeJavaScript("document.querySelector('#state').textContent"), beforePipState);
  assert.equal((await getRun()).id, runID);
  assert.equal(data(await call('widget_targets', {}, second.id)).targets[0].targetID, target.targetID);
  assert.equal(await page.executeJavaScript('innerWidth'), 1280, 'PiP scales the live desktop viewport');
  await screenshot('widget-shared-interaction-pip');
  assert.equal(await js(`document.querySelectorAll('[data-chat-pane-role=split] ${targetSelector}').length`), 0);
  check('secondary observe and invoke preview the same guest only in the primary conversation without another mount, page, target or run');

  await call('widget_scroll', { targetID: target.targetID, deltaY: 0 }, first.id);
  await waitFor(()=>js(`!!document.querySelector('[data-session-id="${first.id}"] ${targetSelector}') && !document.querySelector('[data-session-id="${second.id}"] ${targetSelector}')`), 'one PiP remains in the primary conversation');
  const originalBounds = window.getBounds();
  window.setSize(720, 900);
  await waitFor(()=>js(`document.querySelector('[data-chat-pane-role=primary]')?.querySelector('[data-activity-rail=toolbar]') && !!document.querySelector('[data-session-id="${first.id}"] ${targetSelector}')`), 'narrow conversation retains its preview');
  const bounds = await js(`(()=>{const r=document.querySelector('${targetSelector}').getBoundingClientRect();return {width:r.width,left:r.left,right:r.right,window:innerWidth}})()`);
  assert.ok(bounds.width > 100 && bounds.width <= 256 && bounds.left >= 0 && bounds.right <= bounds.window);
  await screenshot('widget-interaction-pip-narrow');
  window.setBounds(originalBounds);
  await call('widget_observe', { targetID: target.targetID }, second.id);
  await waitFor(()=>js(`!!document.querySelector('[data-session-id="${first.id}"] ${targetSelector}')`), 'primary preview remains after secondary action');
  await js(`document.querySelector('.pudding-conversation[data-session-id="${first.id}"] [data-conversation-activity-card] button[aria-label$="Shared review"]').click()`);
  await waitFor(()=>js(`!document.querySelector('${targetSelector}') && document.querySelector('[data-widget-runtime]')?.dataset.presentation==='workspace'`), 'PiP opens its existing host');
  assert.equal(await js(`document.querySelector('webview[data-widget-guest^="${item.id}:"]').getWebContentsId()`), originalGuestID);
  assert.equal((await api(`/sessions/${second.id}/studio/mounts`)).items.length, 0);
  await js(`(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(first.id)},false);const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{session:${q(second.id)},split:${q(first.id)}}})})()`);
  await call('widget_observe', { targetID: target.targetID }, second.id);
  await waitFor(()=>js(`!!document.querySelector('[data-chat-pane-role=primary] button:has(${targetSelector})')`), 'participant without a mount gets a standalone preview in the primary pane');
  assert.equal(await js(`document.querySelectorAll('[data-chat-pane-role=split] ${targetSelector}').length`), 0);
  await js(`document.querySelector('[data-chat-pane-role=primary] button:has(${targetSelector})').click()`);
  await waitFor(()=>js(`!document.querySelector('${targetSelector}') && document.querySelector('[data-widget-runtime]')?.dataset.presentation==='workspace'`), 'standalone PiP reveals the owner in the existing split');
  assert.equal(await js(`new URL(location.href).searchParams.get('split')`), first.id);
  assert.equal(await js(`document.querySelector('webview[data-widget-guest^="${item.id}:"]').getWebContentsId()`), originalGuestID);
  assert.equal((await api(`/sessions/${second.id}/studio/mounts`)).items.length, 0);
  await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:{session:${q(first.id)}}}))`);
  check('shared PiP stays out of the secondary pane, remains usable in narrow panes, and reveals the original host without reloading');
  await page.executeJavaScript("document.querySelector('#inform').click()");
  await waitFor(
    async () => (await getRun()).receipts.length === 1,
    "broadcast receipt",
  );
  for (const s of [first, second]) {
    const turns = await api(`/sessions/${s.id}/turns`);
    assert.equal(turns.turns.length, 1);
    assert.equal(turns.turns[0].messages.length, 1);
  }
  await waitFor(
    () => js("Boolean(document.querySelector('[data-widget-notification=welcome]'))"),
    "empty conversation still receives canonical notices after switching panes",
  );
  check("inform broadcasts enter canonical history without model calls");
  const notificationLayout = await js(`(() => {
    const card = document.querySelector('[data-widget-notification=welcome]');
    const turn = card.closest('[data-transcript-turn-id]');
    return {height:card.getBoundingClientRect().height,left:card.getBoundingClientRect().left,turnLeft:turn.getBoundingClientRect().left,open:card.querySelector('details').open,detailsMounted:!!card.querySelector('[data-widget-notification-details]')};
  })()`);
  assert.equal(notificationLayout.open, false);
  assert.equal(notificationLayout.detailsMounted, false);
  assert.ok(notificationLayout.height <= 25, JSON.stringify(notificationLayout));
  assert.equal(notificationLayout.left, notificationLayout.turnLeft);
  await js("document.querySelector('[data-widget-notification=welcome] [data-widget-notification-open]').focus()");
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab',modifiers:['shift']});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab',modifiers:['shift']});
  await waitFor(() => js("document.activeElement === document.querySelector('[data-widget-notification=welcome] summary')"), "notification expansion is reachable by Tab");
  assert.equal(await js("getComputedStyle(document.activeElement).boxShadow !== 'none'"), true, "keyboard focus must be visible");
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Return'});
  window.webContents.sendInputEvent({type:'keyUp',keyCode:'Return'});
  await waitFor(() => js("Boolean(document.querySelector('[data-widget-notification=welcome] pre'))"), "notification details expand");
  const notificationDetails = await js(`(() => {
    const card = document.querySelector('[data-widget-notification=welcome]');
    const body = card.querySelector('[data-widget-notification-details]');
    return {data:JSON.parse(body.querySelector('pre').textContent),height:body.getBoundingClientRect().height,width:body.clientWidth,scrollWidth:body.scrollWidth,scrollHeight:body.scrollHeight};
  })()`);
  assert.equal(notificationDetails.data.turn, 'South');
  assert.equal(notificationDetails.data.history.length, 100);
  assert.ok(notificationDetails.height <= 257);
  assert.ok(notificationDetails.scrollHeight > notificationDetails.height);
  assert.ok(notificationDetails.scrollWidth <= notificationDetails.width + 1);
  await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  await screenshot('widget-notification-expanded');
  const notificationTheme = await js("window.puddingElectronTheme.getState()");
  await js("window.puddingElectronTheme.setTheme('dark').then(state=>window.__puddingSetThemeState(state))");
  await waitFor(() => js("document.documentElement.classList.contains('dark')"), "notification dark theme");
  await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  await screenshot('widget-notification-dark');
  await js(`window.puddingElectronTheme.setTheme(${q(notificationTheme.theme)}).then(state=>window.__puddingSetThemeState(state))`);
  await js("document.querySelector('[data-widget-notification=welcome] summary').click()");
  await waitFor(() => js("!document.querySelector('[data-widget-notification=welcome] pre')"), "notification details collapse");
  await js("document.querySelector('[data-widget-notification=welcome] [data-widget-notification-open]').click()");
  await waitFor(() => js("!document.querySelector('[data-widget-notification=welcome] [data-widget-notification-open]')?.disabled"), "notification source opens");
  assert.equal(await js("document.querySelector('[data-widget-notification=welcome] details').open"), false);
  check("notification uses a compact activity row with lazy scrollable details and an independent source action");

  const failures = [];
  const states = new Map();
  let modelCalls = 0;
  const resultReplies = new Set();
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = "";
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      const resultNotice = body.messages
        .map((m) =>
          typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        )
        .find((text) =>
          text.includes("Result completed. Acknowledge the outcome."),
        );
      if (resultNotice) {
        const participant = (resultNotice.match(
          /participantID[\\]*"\s*:\s*[\\]*"([^"\\]+)/,
        ) || [])[1];
        assert.ok(participant);
        resultReplies.add(participant);
        modelCalls++;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end(
          "data: " +
            JSON.stringify({
              choices: [
                {
                  index: 0,
                  delta: { content: "Result acknowledged" },
                  finish_reason: "stop",
                },
              ],
            }) +
            "\n\ndata: [DONE]\n\n",
        );
        return;
      }
      const notice = body.messages
        .map((m) =>
          typeof m.content === "string" ? m.content : JSON.stringify(m.content),
        )
        .find((text) => text.includes("Use widget_observe then contribute"));
      assert.ok(notice, "model was woken without action request");
      const participant = (notice.match(
        /participantID[\\]*"\s*:\s*[\\]*"([^"\\]+)/,
      ) || [])[1];
      assert.ok(participant, notice);
      let state = states.get(participant) || { phase: 0, version: 0 };
      states.set(participant, state);
      modelCalls++;
      const last = body.messages.filter((m) => m.role === "tool").at(-1);
      let op;
      if (state.phase === 0) {
        op = ["builtin_plugin_load", { plugin_id: "widget-interaction" }];
        state.phase = 1;
      } else if (state.phase === 1) {
        op = ["widget_observe", { targetID: target.targetID }];
        state.phase = 2;
      } else if (state.phase === 2) {
        const outer = JSON.parse(last.content);
        assert.notEqual(outer.ok, false, last.content);
        const observed =
          typeof outer.content === "string" ? JSON.parse(outer.content) : outer;
        state.version = observed.stateVersion;
        assert.equal(observed.actor.participantID, participant);
        op = [
          "widget_invoke",
          {
            targetID: target.targetID,
            name: "contribute",
            input: {},
            expectedStateVersion: state.version,
          },
        ];
        state.phase = 3;
      } else if (state.phase === 3) {
        if (last.content.includes("state changed")) {
          op = ["widget_observe", { targetID: target.targetID }];
          state.phase = 2;
        } else {
          const result = JSON.parse(last.content);
          assert.notEqual(result.ok, false, last.content);
          state.phase = 4;
        }
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const delta = op
        ? {
            tool_calls: [
              {
                index: 0,
                id: "review-" + modelCalls,
                type: "function",
                function: { name: op[0], arguments: JSON.stringify(op[1]) },
              },
            ],
          }
        : { content: "Contribution submitted" };
      res.end(
        "data: " +
          JSON.stringify({
            choices: [
              { index: 0, delta, finish_reason: op ? "tool_calls" : "stop" },
            ],
          }) +
          "\n\ndata: [DONE]\n\n",
      );
    } catch (error) {
      failures.push(error.stack);
      res.destroy(error);
    }
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  try {
    await api("/providers", "POST", {
      id: "widget-notify-smoke",
      displayName: "Widget notifications smoke",
      protocol: "openai-compatible",
      baseURL: "http://127.0.0.1:" + provider.address().port + "/v1",
      apiKey: "fixture",
      models: [
        {
          id: "review",
          contextWindow: 64000,
          capabilities: { tools: true, vision: true },
          limits: { maxOutputTokens: 2048 },
        },
      ],
    });
    for (const s of [first, second])
      await api(`/sessions/${s.id}`, "PATCH", {
        provider: "widget-notify-smoke",
        model: "review",
      });
    await page.executeJavaScript("document.querySelector('#request').click()");
    await js(
      `import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceActiveTab(${q(first.id)},'library'))`,
    );
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      const run = await getRun();
      return (
        run.receipts
          .find((r) => r.id === "review")
          ?.deliveries.filter((d) => d.status === "completed").length === 2
      );
    }, "two notified model participants complete");
    assert.equal(states.size, 2);
    const actorRun = await getRun();
    for (const participant of actorRun.participants.filter((p) => p.sessionID))
      assert.equal(
        actorRun.receipts.find((r) => r.id === "ack-" + participant.id).actor,
        participant.id,
      );
    const hiddenObservation = data(
      await call("widget_observe", { targetID: target.targetID }, second.id),
    );
    assert.ok(hiddenObservation.page);
    await call(
      "widget_click",
      { targetID: target.targetID, selector: "#inform" },
      second.id,
    ); // stable-ID duplicate
    assert.equal(
      (await getRun()).receipts.filter((r) => r.id === "welcome").length,
      1,
    );
    check(
      "broadcast action requests wake two real Core turns; shared hidden guest works through CDP and optional interfaces",
    );
    await js(
      `import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceActiveTab(${q(first.id)},${q("studio:" + mount.id)}))`,
    );
    await page.executeJavaScript("document.querySelector('#human').click()");
    await waitFor(
      async () =>
        (await getRun()).receipts.every((r) =>
          r.deliveries.every((d) => !d.active),
        ),
      "human independently fulfils request",
    );
    const identities = JSON.parse(await page.executeJavaScript("document.querySelector('#state').textContent")).ids;
    assert.equal(new Set(identities).size, 3);
    await screenshot("widget-notifications");
    const before = modelCalls;
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(
      modelCalls,
      before,
      "inform acknowledgements triggered extra turns",
    );
    check(
      "human and model identities reach the same author handler; per-recipient fulfilment does not erase other requests",
    );
    await page.executeJavaScript("document.querySelector('#result').click()");
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      return (
        (await getRun()).receipts
          .find((r) => r.id === "result")
          ?.deliveries.filter((d) => d.status === "completed").length === 2
      );
    }, "result broadcast starts a response in both conversations");
    assert.equal(resultReplies.size, 2);
    for (const session of [first, second]) {
      const history = await api(`/sessions/${session.id}/messages`);
      assert.equal(
        history.messages.filter(
          (m) => m.role === "assistant" && m.text === "Result acknowledged",
        ).length,
        1,
      );
    }
    await waitFor(
      () =>
        js(
          "Boolean(document.querySelector('[data-widget-notification=result]'))",
        ),
      "result notification is delivered",
    );
    assert.equal(
      await js(
        "document.querySelector('[data-widget-notification=result]').innerText.includes('评审已完成')",
      ),
      true,
    );
    assert.equal(
      await js(
        "document.querySelector('[data-widget-notification=result]').innerText.includes('通知全体')",
      ),
      true,
    );
    assert.equal(
      await js(
        "document.querySelector('[data-widget-notification=result]').innerText.includes('Acknowledge')",
      ),
      false,
    );
    assert.equal(
      await js(
        "document.querySelector('[data-widget-notification=result]').hasAttribute('data-widget-notification-status')",
      ),
      false,
      "delivered notifications do not repeat the response turn status",
    );
    const cardBounds = await js(
      "(()=>{const el=document.querySelector('[data-widget-notification=result]'), card=el.getBoundingClientRect(), parent=el.parentElement.getBoundingClientRect();return {left:card.left,parentLeft:parent.left,height:card.height,width:card.width,parentWidth:parent.width}})()",
    );
    assert.ok(
      Math.abs(cardBounds.left - cardBounds.parentLeft) < 2,
      "notification aligns with tool activity",
    );
    assert.ok(
      cardBounds.height <= 25 && cardBounds.width <= cardBounds.parentWidth + 1,
      "notification stays a single compact activity row",
    );
    assert.equal(
      await js(
        "Array.from(document.querySelectorAll('.pudding-user-message')).some(e=>e.textContent.includes('处理小组件的行动请求')||e.textContent.includes('Handle the widget action request'))",
      ),
      false,
    );
    await js(
      `import('/src/state/workspaceStore.ts').then(m=>m.setWorkspaceActiveTab(${q(first.id)},'library'))`,
    );
    await js(
      "document.querySelector('[data-widget-notification=result] [data-widget-notification-open]').click()",
    );
    await waitFor(
      () =>
        js(
          `document.querySelector('[data-workspace-tab-key=${q("studio:" + mount.id)}]')?.dataset.selected==='true'`,
        ),
      "notification source action opens its widget",
    );
    await screenshot("widget-result-notification");
    check(
      "Result broadcast starts one response per session; compact cards show localized summaries, hide host wake-up bubbles and open the widget",
    );
    await page.executeJavaScript("document.querySelector('#pause').click()");
    await waitFor(
      async () => (await getRun()).status === "paused",
      "pause run",
    );
    const pausedTarget = data(await call("widget_targets", {}, second.id)).targets[0];
    assert.equal(pausedTarget.targetID, target.targetID);
    assert.equal(pausedTarget.status, "paused");
    assert.match(pausedTarget.nextStep, /user.*continue/i);
    assert.deepEqual(data(await call("widget_targets", {}, outsider.id)).targets, []);
    const pausedClick = await call("widget_click", { targetID: target.targetID, selector: "#resume" }, second.id);
    assert.equal(pausedClick.isError, true);
    assert.equal(data(pausedClick).error.code, "widget_interaction_paused");
    assert.equal((await getRun()).status, "paused", "model cannot resume through CDP");
    await page.executeJavaScript("document.querySelector('#resume').click()");
    await waitFor(
      async () => (await getRun()).status === "running",
      "resume run",
    );
    assert.equal(
      data(await call("widget_targets", {}, second.id)).targets.length,
      1,
    );
    check(
      "paused pages remain discoverable to members, but model execution stays blocked until the user resumes",
    );
    const oldRun = runID;
    const savedState = await page.executeJavaScript("document.querySelector('#state').textContent");
    const callsBeforeReload = modelCalls;
    page.reload();
    await waitFor(async () => {
      try {
        await getRun();
        return false;
      } catch {
        return true;
      }
    }, "reload revokes run");
    await waitFor(async () => {
      const id = await js(
        "document.querySelector('[data-widget-run]')?.dataset.widgetRun",
      );
      if (!id || id === oldRun) return false;
      runID = id;
      return (await getRun()).status === "paused";
    }, "restored run paused");
    assert.equal(await js(`document.querySelectorAll('${targetSelector}').length`), 0, 'reload clears the expired preview');
    assert.equal(await js(`import('/src/studio/previewRuntime.ts').then(m=>Object.values(m.getWidgetPreviews()).some(p=>p.kind==='interaction' && p.targetID===${q(target.targetID)}))`), false);
    assert.equal(
      (await getRun()).receipts.length,
      0,
      "old requests were not replayed",
    );
    let restoredTarget;
    await waitFor(async () => {
      restoredTarget = data(await call("widget_targets", {}, second.id)).targets[0];
      return restoredTarget?.targetID !== target.targetID && restoredTarget?.reason === "restored";
    }, "restored page is discoverable while paused");
    assert.equal(restoredTarget.status, "paused");
    assert.equal(restoredTarget.runID, runID);
    assert.match(restoredTarget.message, /saved page state.*restored/i);
    assert.equal(await page.executeJavaScript("document.querySelector('#state').textContent"), savedState);
    assert.deepEqual(data(await call("widget_targets", {}, outsider.id)).targets, []);
    await assert.rejects(call("widget_observe", { targetID: target.targetID }, second.id), /expired.*saved page state/);
    const pausedRead = await call("widget_invoke", { targetID: restoredTarget.targetID, name: "contribute", input: {}, expectedStateVersion: 0 }, second.id);
    assert.equal(pausedRead.isError, true);
    assert.equal(data(pausedRead).error.executed, false);
    assert.equal(data(pausedRead).error.reason, "restored");
    assert.equal(modelCalls, callsBeforeReload, "discovery does not replay old notifications or wake the model");
    await page.executeJavaScript("document.querySelector('#resume').click()");
    await waitFor(async () => (await getRun()).status === "running", "explicitly resume restored page");
    assert.equal(data(await call("widget_targets", {}, second.id)).targets[0].status, "running");
    assert.ok(data(await call("widget_observe", { targetID: restoredTarget.targetID }, second.id)).page);
    await assert.rejects(call("widget_observe", { targetID: restoredTarget.targetID, _pudding_widget_request: { runID: oldRun, notificationID: "result" } }, second.id), /another widget run/);
    assert.equal(
      (await api(`/sessions/${second.id}/turns`)).turns.filter((t) =>
        t.messages.some((m) => m.text.includes(oldRun)),
      ).length >= 2,
      true,
    );
    check(
      "reload preserves state and exposes the restored target; old targets and requests remain revoked after user continuation",
    );
    await page.executeJavaScript("document.querySelector('#disconnect').click()");
    await waitFor(async () => {
      target = data(await call("widget_targets")).targets[0];
      return !!target && !target.runID;
    }, "stopped restored run");
    await start(["我", "我", "我"]);
    assert.equal(
      (await getRun()).participants.length,
      1,
      "a local-only page has one human identity",
    );
    await page.executeJavaScript("document.querySelector('#human').click()");
    await waitFor(
      async () =>
        JSON.parse(
          await page.executeJavaScript(
            "document.querySelector('#state').textContent",
          ),
        ).ids?.length === 1,
      "new run page state",
    );
    await page.executeJavaScript("document.querySelector('#disconnect').click()");
    await waitFor(async () => {
      try {
        await getRun();
        return false;
      } catch {
        return true;
      }
    }, "disconnect revokes run");
    await waitFor(async () => {
      try {
        return await page.executeJavaScript(
          "JSON.parse(document.querySelector('#state').textContent).ids?.length===1&&!document.querySelector('#run')?.textContent",
        );
      } catch {
        return false;
      }
    }, "disconnect retains committed page state");
    check(
      "disconnect retains page state and revokes the run",
    );
    page.reload();
    await waitFor(async () => {
      const targets = data(await call("widget_targets")).targets;
      return targets.length === 1 && !targets[0].runID;
    }, "disconnected page does not reconnect on reload");
    check("default candidates do not silently connect a page after disconnect or reload");
  } finally {
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
  }
};
