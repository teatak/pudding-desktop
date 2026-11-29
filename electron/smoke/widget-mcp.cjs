const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
// Two scripted MCP clients drive real Gomoku through HTTP → main IPC → renderer → Core → guest.
// This verifies transport and game integration, not model playing strength.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { webContents } = require("electron");
module.exports = async ({
  api,
  js,
  waitFor,
  check,
  screenshot,
  window,
  token,
  home,
  reportDir,
  ordinaryWidgets = true,
}) => {
  const evaluate = js;
  js = async (source) => {
    const result = await evaluate(
      `(async()=>{try{return {value:await (${source})}}catch(error){return {failure:String(error.stack||error)}}})()`,
    );
    if (result.failure) throw new Error(result.failure);
    return result.value;
  };
  const descriptor = JSON.parse(fs.readFileSync(path.join(home, "mcp", "widget-mcp.json"), "utf8"));
  const connections = [];
  const registrations = [];
  let requestID = 0;
  async function rpc(sessionID, method, params = {}) {
    const response = await fetch(descriptor.url, {
      method: "POST", headers: {"content-type":"application/json", accept:"application/json, text/event-stream", authorization:`Bearer ${descriptor.token}`,
        ...(sessionID ? {"mcp-session-id":sessionID,"mcp-protocol-version":"2025-06-18"}: {})},
      body: JSON.stringify({jsonrpc:"2.0",id:++requestID,method,params}),
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(!body.error, JSON.stringify(body));
    return {result:body.result, sessionID:response.headers.get("mcp-session-id")};
  }
  for (const name of ["Codex A"]) connections.push((await rpc(null,"initialize",{protocolVersion:"2025-06-18",clientInfo:{name,version:"smoke"},capabilities:{}})).sessionID);
  const rawCall = async (side, name, args = {}) => (await rpc(connections[side], "tools/call", {name,arguments:args})).result;
  const call = async (side, name, args = {}) => {
    const result = await rawCall(side, name, args);
    assert.ok(!result.isError, JSON.stringify(result));
    return result._meta?.pudding?.canonical ?? JSON.parse(result.content[0].text);
  };
  await waitFor(async () => !(await rawCall(0,"widget_targets")).isError, "MCP renderer registered");
  assert.deepEqual((await call(0,"widget_targets")).targets, []);
  const tools = (await rpc(connections[0],"tools/list")).result.tools;
  assert.ok(tools.some(tool=>tool.name === "widget_join"));
  assert.deepEqual(await js("window.puddingElectronDesktop.widgetMCP.clients()"),[]);
  assert.equal((await rawCall(0,"widget_wait",{timeoutSeconds:0})).isError,true);
  if (ordinaryWidgets) await require("./widget-mcp-ordinary.cjs")({api,js,waitFor,check,screenshot,token,call,rawCall});
  registrations[0] = await call(0,"widget_join",{model:"GPT 6 Astra",provider:"openai"});
  assert.equal(registrations[0].profile.model,"GPT 6 Astra");
  assert.equal((await js("window.puddingElectronDesktop.widgetMCP.clients()"))[0].profile.model,"GPT 6 Astra");
  assert.equal(registrations[0].joined,true);
  assert.equal(registrations[0].connectionActive,true);
  const waiting = await call(0,"widget_wait",{timeoutSeconds:0});
  assert.equal(waiting.waitingFor,"assignment");
  assert.match(waiting.nextStep,/player picker/);
  assert.deepEqual((await call(0,"widget_targets")).targets,[]);
  check("MCP initialization and discovery stay out of the picker; explicit joining does not grant widget access");
  const q = JSON.stringify,
    hash = (s) => createHash("sha256").update(s).digest("hex");
  const root = hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "gomoku");
  const manifest = JSON.parse(
      fs.readFileSync(path.join(root, "manifest.json"), "utf8"),
    ),
    files = {};
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) walk(file);
      else
        files[path.relative(path.join(root, "source"), file)] = fs.readFileSync(
          file,
          "utf8",
        );
    }
  }
  walk(path.join(root, "source"));
  // Fixture-owned guidance exercises the generic field without changing Gomoku's package or rules.
  const widgetInstructions = "此测试小组件由双方确认准备后开始。只操作自己的角色，活动结束时保留结果。";
  files["src/App.tsx"] += `\npudding.setInstructions(${q(widgetInstructions)});\n`;
  // Read-only inspection; all game actions below come from UI or actual model tools.
  files["src/App.tsx"] +=
    "\nObject.assign(window,{__liveState:()=>pudding.state.read(),__liveRun:()=>pudding.interaction.read()});\n";
  const pkg = {
    kind: "pudding.widget.source-package",
    schemaVersion: 2,
    ...manifest,
    icon: undefined,
    source: { files },
    fileHashes: Object.fromEntries(
      Object.entries(files).map(([k, v]) => [k, hash(v)]),
    ),
  };
  const raw = q(pkg);
  let item = await api("/studio/items/install", "POST", {
    packageJSON: raw,
    packageHash: hash(raw),
    registryURL: "https://teatak.github.io/pudding-hub/widgets/registry.json",
    packageID: pkg.id,
    version: pkg.version,
    mode: "install",
    clientRequestID: randomUUID(),
    locale: "zh-CN",
  });
  console.info("[widget-mcp] installed source");
  const built = await js(
    `import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`,
  );
  assert.equal(built.ok, true, q(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, "POST", {
    expectedRevision: item.revision,
    revisionHash: item.headRevision,
  });
  console.info("[widget-mcp] compiled and activated");
  const session = await api("/sessions", "POST", {title:"MCP board host",provider:"mock",model:"mock-model"});
  const mount = await api(`/sessions/${session.id}/studio/items/${item.id}/open`,"POST",{});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(session.id)},true);w.setWorkspaceActiveTab(${q(session.id)},${q("studio:"+mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate(${q({to:"/",search:{session:session.id}})});})()`);
  let page;
  await waitFor(async () => {
    const id = await js(`document.querySelector('webview[data-widget-guest^="${item.id}:"][data-widget-ready="true"]')?.getWebContentsId()`);
    if (id) page = webContents.fromId(id);
    return page && await page.executeJavaScript("!!document.querySelector('#start:not(:disabled)')");
  }, "Gomoku guest ready", 30000);
  const click = selector => page.executeJavaScript(`document.querySelector(${q(selector)}).click()`);
  const state = () => page.executeJavaScript("window.__liveState()");
  for (const name of ["Codex B", "Spectator"]) connections.push((await rpc(null,"initialize",{protocolVersion:"2025-06-18",clientInfo:{name,version:"smoke"},capabilities:{}})).sessionID);
  await click("#start");
  await waitFor(() => page.executeJavaScript("!!document.querySelector('dialog[open]')"),"player picker");
  assert.equal(await page.executeJavaScript("[...document.querySelectorAll('.gd-picker-row')].some(e=>/Codex B|Spectator/.test(e.textContent))"),false);
  registrations[1] = await call(1,"widget_join",{model:"Test Rival",provider:"google"});
  await waitFor(() => page.executeJavaScript("[...document.querySelectorAll('.gd-picker-row')].some(e=>e.textContent.includes('Codex B'))"),"late explicit join updates open picker");
  await call(1,"widget_join");
  assert.equal((await js("window.puddingElectronDesktop.widgetMCP.clients()")).length,2);
  assert.equal(await page.executeJavaScript("[...document.querySelectorAll('.gd-picker-row')].filter(e=>e.textContent.includes('Codex B')).length"),1);
  assert.equal(await page.executeJavaScript("[...document.querySelectorAll('.gd-picker-row')].some(e=>e.textContent.includes('Spectator'))"),false);
  check("only explicitly joined agents appear live in the picker, with no duplicate on repeated join");
  assert.equal(await page.executeJavaScript("document.querySelectorAll('[data-session]:checked').length"),2,"joined agents fill both candidates without manual checkbox selection");
  await screenshot("widget-mcp-auto-candidates");
  // Before seating, discovering the page must not let an agent assign others.
  const unseated = (await call(2,"widget_targets")).targets.find(t=>t.itemID===item.id);
  await rawCall(2,"widget_click",{targetID:unseated.targetID,selector:".gd-picker-actions .is-primary"});
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#start:not(:disabled)')"),"automated candidate assignment rejected");
  assert.equal(await page.executeJavaScript("window.__liveRun()"),null);
  check("runless MCP page actions cannot assign game participants on behalf of the user");
  await click("#start");
  let targets;
  await waitFor(async () => { targets = (await call(0,"widget_wait",{timeoutSeconds:0})).targets ?? []; return targets.length === 1 && targets[0].notifications?.some(n=>n.active); }, "external participants assigned with invitation");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#pause:not(:disabled)')"),"game invitation published");
  const targetID = targets[0].targetID;
  assert.equal((await call(2,"widget_targets")).targets[0].status, "participation_required");
  assert.equal((await rawCall(2,"widget_observe",{targetID})).isError,true);
  assert.equal((await rawCall(0,"widget_observe",{targetID,_pudding_session_id:session.id})).isError,true);
  const observe = side => call(side,"widget_observe",{targetID,include:["interfaces"]});
  const invoke = async (side,name,input = {}) => {
    const version = (await observe(side)).stateVersion;
    return call(side,"widget_invoke",{targetID,name,input,expectedStateVersion:version});
  };
  const assignments = [targets[0], (await call(1,"widget_wait",{timeoutSeconds:0})).targets[0]];
  const self = assignments.map(t=>t.observation);
  assert.ok(assignments.every(t=>Number.isInteger(t.afterSeq) && t.notifications.some(n=>n.active)));
  assert.ok(self.every(o=>o.interfaces.some(i=>i.name==="ready")));
  assert.equal(self[0].instructions,widgetInstructions);
  assert.equal(self[1].instructions,widgetInstructions);
  check("assignment returns widget rules, interfaces, trusted actor and private invitation without a separate observation");
  assert.notEqual(self[0].actor.participantID,self[1].actor.participantID);
  check("two selected clients receive distinct trusted actors; third client and spoofed identity are rejected");
  const firstReady = await call(0,"widget_invoke",{targetID,name:"ready",input:{},expectedStateVersion:self[0].stateVersion});
  assert.equal(firstReady.result.self.ready,true);
  assert.equal("board" in firstReady.result,false);
  assert.equal("history" in firstReady.result,false);
  const readyVersion = firstReady.stateVersion;
  await call(0,"widget_invoke",{targetID,name:"ready",input:{},expectedStateVersion:readyVersion});
  assert.equal((await state()).version,readyVersion,"repeated readiness does not write again");
  const secondReady = await call(1,"widget_invoke",{targetID,name:"ready",input:{},expectedStateVersion:firstReady.stateVersion});
  check("join sets the model and assignment goes straight to explicit ready without set_profile, observe or readBoard");
  assert.equal(secondReady.result.phase,"countdown");
  await waitFor(async () => (await state()).data.lobby.phase === "playing","countdown complete",10000);
  const seats = (await state()).data.lobby.seats;
  const black = self.findIndex(s => s.actor.participantID === seats.Black), white = 1-black;
  assert.ok(black >= 0);
  const beforeRecovery = await state();
  await fetch(descriptor.url,{method:"DELETE",headers:{authorization:`Bearer ${descriptor.token}`,"mcp-session-id":connections[0]}});
  connections[0] = (await rpc(null,"initialize",{protocolVersion:"2025-06-18",clientInfo:{name:"Codex A",version:"smoke"},capabilities:{}})).sessionID;
  assert.equal((await rawCall(0,"widget_wait",{timeoutSeconds:0})).isError,true);
  assert.deepEqual(await call(0,"widget_join",{resumeToken:registrations[0].resumeToken}),registrations[0]);
  assert.equal((await js("window.puddingElectronDesktop.widgetMCP.clients()")).length,2);
  assert.equal((await observe(0)).actor.participantID,self[0].actor.participantID);
  assert.equal((await call(0,"widget_targets")).targets[0].targetID,targetID);
  assert.deepEqual(await state(),beforeRecovery);
  check("transport recovery reuses the original picker entry and selected widget seat without changing the board");
  const stale = (await observe(black)).stateVersion;
  await invoke(black,"placeStone",{row:1,column:"A"});
  const outOfTurn = await rawCall(black,"widget_invoke",{targetID,name:"placeStone",input:{row:1,column:"B"},expectedStateVersion:(await observe(black)).stateVersion});
  assert.equal(outOfTurn.isError,true);
  const conflict = await rawCall(white,"widget_invoke",{targetID,name:"placeStone",input:{row:15,column:"A"},expectedStateVersion:stale});
  assert.equal(conflict.isError,true);
  assert.equal((await state()).data.position.history.length,1);
  const notice = await call(white,"widget_wait",{targetID,afterSeq:0,timeoutSeconds:1});
  assert.ok(notice.notifications.some(n=>n.active));
  const versionBefore = (await state()).version;
  await click("#pause");
  await waitFor(() => page.executeJavaScript("!!document.querySelector('#resume:not(:disabled)')"),"pause acknowledged");
  assert.equal((await call(black,"widget_wait",{targetID,afterSeq:0,timeoutSeconds:0})).status,"paused");
  assert.equal((await rawCall(black,"widget_observe",{targetID})).isError,true);
  await click("#resume");
  await waitFor(async () => {
    const result = await rawCall(black,"widget_observe",{targetID,include:["interfaces"]});
    return !result.isError && JSON.parse(result.content[0].text).stateVersion > versionBefore;
  },"resume retained board");
  check("existing rules reject wrong turns and stale versions; pause blocks external activity");
  for (let i=0;i<4;i++) {
    await invoke(white,"placeStone",{row:15,column:"ACEG"[i]});
    await invoke(black,"placeStone",{row:1,column:"BCDE"[i]});
  }
  const board = (await invoke(black,"readBoard",{includeHistory:true})).result;
  assert.equal(board.winner,"Black");
  assert.equal(board.history.length,9);
  for (const enabled of [false,true]) {
    await api("/settings","PUT",{tool_output_text_enabled:String(enabled)});
    for (const [name,args] of [
      ["widget_invoke",{targetID,name:"readBoard",input:{},expectedStateVersion:(await observe(black)).stateVersion}],
      ["widget_wait",{targetID,afterSeq:0,timeoutSeconds:0}],
    ]) {
      const result = await rawCall(black,name,args);
      assert.ok(!result.isError);
      assert.equal(result.structuredContent,undefined);
      assert.equal(result.content.length,1);
      const canonical = result._meta.pudding.canonical;
      const text = name === "widget_invoke" ? canonical.result.board.text : canonical.notifications[0].data.board.text;
      assert.equal(text.split("\n").length,16);
      assert.equal(result.content[0].text.includes(text),enabled);
      if (enabled) assert.match(result.content[0].text,/\$text_ref/);
      else assert.deepEqual(JSON.parse(result.content[0].text),canonical);
    }
  }
  check("ready returns status only; MCP readBoard and notifications expose one body with canonical metadata in both display modes");
  const saved = await state();
  await call(0,"widget_set_profile",{model:"GPT Smoke",provider:"openai"});
  await call(1,"widget_set_profile",{model:"Gemini Smoke",provider:"google"});
  await waitFor(() => page.executeJavaScript("document.body.textContent.includes('GPT Smoke (MCP)') && document.body.textContent.includes('Gemini Smoke (MCP)')"),"live self-reported models");
  assert.deepEqual(await state(),saved,"profile updates must not change the board or state version");
  assert.equal(await page.executeJavaScript("[...document.querySelectorAll('.gd-avatar img')].every(img=>img.complete && img.naturalWidth > 0)"),true,"external participant avatars load");
  await screenshot("widget-mcp-two-clients-finished");
  assert.equal(await page.executeJavaScript(`(()=>{
    const badge=document.querySelector('.gd-win-badge');
    const card=badge?.closest('.gd-player');
    if(!badge||!card) return false;
    const b=badge.getBoundingClientRect(),c=card.getBoundingClientRect();
    return b.width>=100&&b.width<160&&b.height>=40&&b.right<=c.right+20&&b.top>=c.top-30&&b.bottom<c.top+65&&!!badge.querySelector('svg');
  })()`),true,"large trophy stamp stays anchored to the player's top-right corner");
  const captureWinner = async name => {
    await waitFor(()=>page.executeJavaScript("getComputedStyle(document.querySelector('.gd-win-badge')).opacity==='1'"),"winner badge painted");
    await page.executeJavaScript("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    const rect=await page.executeJavaScript(`(()=>{const r=document.querySelector('.gd-win-badge').closest('.gd-player').getBoundingClientRect();return {x:Math.floor(r.x)-2,y:Math.floor(r.y)-30,width:Math.ceil(r.width)+22,height:Math.ceil(r.height)+34}})()`);
    fs.writeFileSync(path.join(reportDir,name+'.png'),(await page.capturePage(rect)).toPNG());
  };
  await captureWinner("winner-card-light");
  const lightBackground=await page.executeJavaScript("getComputedStyle(document.querySelector('.gd-product')).backgroundColor");
  await page.executeJavaScript("document.querySelector('.gd-product').style.colorScheme='dark'");
  assert.notEqual(await page.executeJavaScript("getComputedStyle(document.querySelector('.gd-product')).backgroundColor"),lightBackground);
  await captureWinner("winner-card-dark");
  await screenshot("widget-mcp-winner-dark");
  await page.executeJavaScript("document.querySelector('.gd-product').style.colorScheme=''");
  check("two independent MCP clients complete a nine-move Gomoku match through unchanged game interfaces");
  await click("#change-players");
  await waitFor(() => page.executeJavaScript("!!document.querySelector('dialog[open]')"),"live connection picker");
  const response = await fetch(descriptor.url,{method:"DELETE",headers:{authorization:`Bearer ${descriptor.token}`,"mcp-session-id":connections[black]}});
  assert.equal(response.status,204);
  const clients = await js("window.puddingElectronDesktop.widgetMCP.clients()");
  assert.equal(clients.length,2);
  const offline = clients.find(client=>!client.connected);
  assert.ok(offline);
  assert.equal((await call(white,"widget_targets")).targets.length,1);
  check("transport closure marks only its own connection offline and preserves the list entry");
  await waitFor(() => page.executeJavaScript(`document.querySelector('[data-session="${offline.id}"]').closest('.gd-picker-row').textContent.includes('离线') && !!document.querySelector('.gd-picker-actions .is-primary:disabled')`),"live offline status prevents invitation");
  assert.equal(await page.executeJavaScript("[...document.querySelectorAll('.gd-picker-row .gd-avatar')].every(el=>{const r=el.getBoundingClientRect();return r.width>0 && r.width<=48 && r.height>0 && r.height<=48})"),true,"picker avatars remain compact beside removal buttons");
  await screenshot("widget-mcp-offline-picker");
  await page.executeJavaScript(`document.querySelector('[data-session="${offline.id}"]').closest('.gd-picker-row').querySelector('button').click()`);
  await waitFor(() => page.executeJavaScript(`!document.querySelector('[data-session="${offline.id}"]')`),"manual connection removal");
  assert.equal((await js("window.puddingElectronDesktop.widgetMCP.clients()")).length,1);
  assert.deepEqual(await state(),saved,"removing a connection must retain the completed game");
  for (const id of await page.executeJavaScript("[...document.querySelectorAll('[data-session]:checked')].map(e=>e.dataset.session)")) await click(`[data-session="${id}"]`);
  if (!await page.executeJavaScript("!!document.querySelector('[data-session=\"@me\"]')")) await click('.gd-picker-card > button[aria-expanded]');
  await click('[data-session="@me"]');
  const survivingName = ["Codex A", "Codex B"][white];
  const survivingID = await page.executeJavaScript(`[...document.querySelectorAll('.gd-picker-row')].find(e=>e.textContent.includes(${q(survivingName)})).querySelector('input').dataset.session`);
  await click(`[data-session="${survivingID}"]`);
  await click(".gd-picker-actions .is-primary");
  await waitFor(() => page.executeJavaScript("!!document.querySelector('#ready:not(:disabled)')"),"human readiness");
  await click("#ready");
  await waitFor(async () => (await state()).data.lobby.ready.length === 1,"human readiness committed");
  await invoke(white,"ready");
  await waitFor(async () => (await state()).data.lobby.phase === "playing","human game countdown",10000);
  const humanBoard = (await invoke(white,"readBoard")).result;
  if (humanBoard.yourTurn) {
    await invoke(white,"placeStone",{row:8,column:"H"});
    await click('[data-row="9"][data-column="H"]');
  } else {
    await click('[data-row="8"][data-column="H"]');
    await waitFor(async () => (await state()).data.position.history.length === 1,"human opening committed");
    await invoke(white,"placeStone",{row:9,column:"H"});
  }
  await waitFor(async () => (await state()).data.position.history.length === 2,"human and MCP moves committed");
  const farewell="这局你赢了，下局再战！";
  const resignation=await invoke(white,"resign",{comment:farewell});
  assert.equal(resignation.result.moveCount,2);
  assert.equal(resignation.result.resignation.comment,farewell);
  assert.equal((await invoke(white,"readBoard")).result.phase,"finished");
  await waitFor(()=>page.executeJavaScript(`document.querySelector('.gd-board-comment')?.textContent.includes(${q(farewell)})`),"resignation bullet comment appears");
  const completedNotices=await call(white,"widget_wait",{targetID,afterSeq:0,timeoutSeconds:0});
  assert.equal(completedNotices.notifications.findLast(n=>n.topic==='result').data.resignation.comment,farewell);
  await click("#replay-start");
  await page.executeJavaScript(`(()=>{const input=document.querySelector('.gd-replay-controls input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'1');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await waitFor(()=>page.executeJavaScript(`!document.querySelector('.gd-board-comment')?.textContent.includes(${q(farewell)})`),"resignation is absent from earlier replay positions");
  await click("#replay-exit");
  await waitFor(()=>page.executeJavaScript(`document.querySelector('.gd-board-comment')?.textContent.includes(${q(farewell)})`),"resignation returns at the final position");
  await waitFor(()=>page.executeJavaScript("getComputedStyle(document.querySelector('.gd-board-comment')).opacity==='1' && getComputedStyle(document.querySelector('.gd-win-badge')).opacity==='1'"),"result elements finish painting");
  await screenshot("widget-mcp-human-and-client");
  await click("#start");
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#ready:not(:disabled)')"),"rematch readiness");
  await click("#ready");
  await waitFor(async()=>(await state()).data.lobby.ready.length===1,"human rematch readiness committed");
  await invoke(white,"ready");
  await waitFor(async()=>(await state()).data.lobby.phase==='playing',"rematch countdown",10000);
  await invoke(white,"resign");
  await waitFor(()=>page.executeJavaScript("document.querySelector('.gd-board-comment')?.textContent.includes('这局我认输，你赢了。')"),"empty resignation uses localized default comment");
  assert.equal((await state()).data.position.history.length,0);
  page.reload();
  await waitFor(()=>page.executeJavaScript("document.querySelector('.gd-board-comment')?.textContent.includes('这局我认输，你赢了。')"),"resignation comment survives reload");
  check("custom/default resignation comments survive result notifications, replay and reload without adding stones");
  check("fresh player picker includes late connections; human UI and external MCP share readiness, moves and result");
  const finished = await state();
  await waitFor(()=>page.executeJavaScript("!!document.querySelector('#change-players:not(:disabled)')"),"candidate controls ready after reload");
  await click("#change-players");
  await waitFor(() => page.executeJavaScript("!!document.querySelector('dialog[open]')"),"picker before explicit departure");
  assert.equal((await call(white,"widget_disconnect")).disconnected,true);
  await waitFor(async () => (await js("window.puddingElectronDesktop.widgetMCP.clients()")).length === 0,"agent explicitly leaves");
  await waitFor(() => page.executeJavaScript(`[...document.querySelectorAll('[data-session]:checked')].length===1 && !document.querySelector('[data-session="${survivingID}"]')`),"departed selection cleared without blocking replacement");
  assert.deepEqual(await state(),finished);
  assert.equal((await call(2,"widget_targets")).targets[0].status,"participation_required","other connection can discover but cannot act");
  check("explicit agent departure removes only its own entry and retains the board");
  assert.equal((await rawCall(white,"widget_join",{resumeToken:registrations[white].resumeToken})).isError,true);
  await call(white,"widget_set_profile",{model:"Gemini Again",provider:"google"});
  const rejoined = await call(white,"widget_join");
  assert.notEqual(rejoined.participantID,registrations[white].participantID);
  assert.equal((await call(white,"widget_targets")).targets[0].status,"participation_required");
  assert.equal((await rawCall(white,"widget_observe",{targetID})).isError,true);
  assert.deepEqual(await state(),finished);
  await call(white,"widget_disconnect");
  check("the same MCP transport can leave and rejoin with fresh selection required and the old recovery token revoked");
};
