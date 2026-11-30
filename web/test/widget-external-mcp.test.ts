import test from "node:test";
import assert from "node:assert/strict";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { handleExternalWidgetMCP } = await server.ssrLoadModule("/src/mcp/externalWidgetMCP.ts");
const { registerWidgetTarget } = await server.ssrLoadModule("/src/studio/interactionRuntime.ts");
test.after(() => server.close());
const member = { id: "a", externalID: "external-a", name: "Codex A" };
const other = { id: "b", externalID: "external-b", name: "Codex B" };
const call = (name: string, args: unknown, externalID = "external-a", signal = new AbortController().signal) =>
  handleExternalWidgetMCP("token", { id: "1", externalID, method: "tools/call", params: { name, arguments: args } }, signal);
const parsed = (result: {content: {text: string}[]}) => JSON.parse(result.content[0].text);

test("unknown external tool names report the received name", async () => {
  await assert.rejects(call("widget_missing", {}), { message: 'Unknown MCP tool "widget_missing"' });
});

test("runtime diagnostics do not reveal errors from a run whose target was revoked", async t => {
  const { registerWidgetInspector } = await server.ssrLoadModule("/src/studio/runtime.ts");
  t.after(registerWidgetInspector("game:hash:1", async () => ({}), () => true, () => false, "owner", {
    state: () => ({ targetID: "revoked", runID: "private-run", interactive: true, error: "private game details" }),
    reload: () => {},
  }));
  assert.deepEqual(parsed(await call("widget_targets", {})), { targets: [] });
});

test("widget instructions are discovered per authorized target only after selection", async t => {
  const runs = ["review", "vote"].map(id => ({
    id, itemID:id, title:id, targetID:id, revisionHash:"a".repeat(64), bindingVersion:1,
    status:"running", participants:[] as typeof member[], receipts:[],
  }));
  const descriptions = ["Review your assigned items.", "Vote once for a proposal."];
  for (const [index, run] of runs.entries()) {
    t.after(registerWidgetTarget({targetID:run.id,runID:run.id,sessionID:"owner",itemID:run.id,revisionHash:run.revisionHash,bindingVersion:1,title:run.title},
      () => true, async () => ({stateVersion:1,instructions:descriptions[index],interfaces:[]})));
  }
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const run = runs.find(run => url.includes(`/widget-runs/${run.id}`));
    assert.ok(run);
    if (url.endsWith("authorize-external")) {
      const body = JSON.parse(String(init?.body || "{}"));
      const actor = run.participants.find(p => p.externalID === body.externalID);
      assert.ok(actor);
      return new Response(JSON.stringify(actor));
    }
    return new Response(JSON.stringify(run));
  }) as typeof fetch;
  assert.deepEqual(parsed(await call("widget_targets",{})).targets.map((t: {status:string}) => t.status),["participation_required", "participation_required"]);
  await assert.rejects(call("widget_observe",{targetID:"review"}),/not available/);
  const unassigned = parsed(await call("widget_wait", {timeoutSeconds: 0}));
  assert.equal(unassigned.connectionActive, true);
  assert.equal(unassigned.waitingFor, "assignment");
  assert.match(unassigned.nextStep, /player picker/);
  assert.match(unassigned.nextStep, /do not rejoin/);
  runs[0].participants.push(member);
  assert.deepEqual(parsed(await call("widget_wait", {timeoutSeconds: 0})).targets.map((target: {targetID: string}) => target.targetID), ["review"]);
  assert.deepEqual(parsed(await call("widget_targets",{})).targets.map((target: {status:string}) => target.status),["running", "participation_required"]);
  assert.equal(parsed(await call("widget_observe",{targetID:"review",include:["interfaces"]})).instructions,descriptions[0]);
  await assert.rejects(call("widget_observe",{targetID:"vote"}),/not available/);
  runs[1].participants.push(member);
  assert.equal(parsed(await call("widget_observe",{targetID:"vote"})).instructions,descriptions[1]);
  assert.equal(parsed(await call("widget_observe",{targetID:"review"})).instructions,descriptions[0]);
});

test("assignment provides authorized rules, interfaces, actor and private state for a separate ready call", async t => {
  const invitation = (seq: number, recipient: string, assignedColor: string) => ({ id:`invite-${seq}`, seq, stateVersion:7,
    audience:{kind:"selected",participantIDs:[recipient]}, delivery:"request-action", topic:"invitation", message:"Confirm readiness",
    data:{phase:"lobby",assignedColor}, deliveries:[{participantID:recipient,status:"queued",active:true,attempt:0}] });
  const current = {id:"setup",itemID:"setup",title:"Game",targetID:"setup",revisionHash:"a".repeat(64),bindingVersion:1,
    status:"running",participants:[member,other],receipts:[invitation(1,"a","White"),invitation(2,"b","Black")]};
  const operations: string[] = [];
  t.after(registerWidgetTarget({targetID:current.targetID,runID:current.id,sessionID:"owner",itemID:current.itemID,title:current.title,revisionHash:current.revisionHash,bindingVersion:current.bindingVersion},()=>true,async (operation: {action:string;name?:string;expectedStateVersion?:number},_session: string,actor: unknown) => {
    operations.push(operation.action);
    if(operation.action==="observe") return {stateVersion:7,instructions:"Read these rules before confirming readiness.",actor,
      page:{text:"Waiting for readiness"},interfaces:[{name:"ready",inputSchema:{type:"object",properties:{ready:{type:"boolean"}}}}]};
    assert.equal(operation.name,"ready");
    assert.equal(operation.expectedStateVersion,7);
    return {stateVersion:8,result:{ready:true}};
  }));
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=(async (url: string) => new Response(JSON.stringify(url.endsWith("authorize-external")?member:current))) as typeof fetch;
  const assigned=parsed(await call("widget_wait",{timeoutSeconds:0}));
  const [target]=assigned.targets;
  assert.equal(target.observation.instructions,"Read these rules before confirming readiness.");
  assert.equal(target.observation.interfaces[0].name,"ready");
  assert.equal(target.observation.actor.participantID,"a");
  assert.equal(target.observation.page.text,"Waiting for readiness");
  assert.equal(target.notifications[0].data.assignedColor,"White");
  assert.equal(target.notifications.length,1);
  assert.equal(target.afterSeq,2);
  assert.ok(!JSON.stringify(assigned).includes('"Black"'));
  assert.deepEqual(operations,["observe"],"assignment reads context without confirming readiness");
  await call("widget_invoke",{targetID:target.targetID,name:"ready",input:{ready:true},expectedStateVersion:target.observation.stateVersion});
  assert.deepEqual(operations,["observe","invoke"],"no separate observe or readBoard is needed");
  const waiting=parsed(await call("widget_wait",{targetID:target.targetID,afterSeq:target.afterSeq,timeoutSeconds:0}));
  assert.equal(waiting.status,"waiting");
  current.status="paused";
  const paused=parsed(await call("widget_wait",{timeoutSeconds:0})).targets[0];
  assert.equal(paused.status,"paused");
  assert.equal(paused.observation,undefined);
  assert.equal(paused.notifications,undefined);
  assert.deepEqual(operations,["observe","invoke"]);
  current.status="stopped";
  assert.equal(parsed(await call("widget_wait",{timeoutSeconds:0})).waitingFor,"assignment");
});

test("assignment rechecks membership after observing and does not return revoked private context", async t => {
  const current={id:"revoked",itemID:"revoked",title:"Private game",targetID:"revoked",revisionHash:"a".repeat(64),bindingVersion:1,status:"running",participants:[member],receipts:[]};
  t.after(registerWidgetTarget({targetID:current.targetID,runID:current.id,sessionID:"owner",itemID:current.itemID,title:current.title,revisionHash:current.revisionHash,bindingVersion:current.bindingVersion},()=>true,async()=>{
    current.participants=[];
    return {stateVersion:1,instructions:"Private rules",interfaces:[]};
  }));
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original;});
  globalThis.fetch=(async(url:string)=>new Response(JSON.stringify(url.endsWith("authorize-external")?member:current))) as typeof fetch;
  await assert.rejects(call("widget_wait",{timeoutSeconds:0}),/not available/);
});

test("external bridge isolates two actors, rejects spoofing, preserves state version and scopes notices", async t => {
  const run = { id: "run", itemID: "widget", title: "Board", targetID: "board", revisionHash: "a".repeat(64), bindingVersion: 1, status: "running", participants: [member, other], receipts: [] as unknown[] };
  const operations: unknown[] = [];
  const target = { targetID: "board", runID: "run", sessionID: "owner", itemID: "widget", revisionHash: "a".repeat(64), bindingVersion: 1, title: "Board" };
  t.after(registerWidgetTarget(target, () => true, async (operation: unknown, _session: string, actor: unknown) => { operations.push({operation, actor}); return { stateVersion: 7 }; }));
  t.after(registerWidgetTarget({ ...target, runID: undefined, targetID: "private" }, () => false, () => { throw new Error("Hidden target accessed"); }));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    assert.ok(!url.includes("/sessions/"), "external actor must never access internal sessions");
    const body = JSON.parse(String(init?.body || "{}"));
    if (url.endsWith("authorize-external")) {
      const actor = run.participants.find(p => p.externalID === body.externalID);
      assert.ok(actor);
      return new Response(JSON.stringify(actor));
    }
    return new Response(JSON.stringify(run));
  }) as typeof fetch;
  const tools = await handleExternalWidgetMCP("token", { externalID: "external-a", method: "tools/list", params: {} }, new AbortController().signal);
  assert.equal(tools.tools.find((tool: {name: string}) => tool.name === "widget_wait").inputSchema.properties.timeoutSeconds.default,10);
  assert.ok(tools.tools.every((tool: {name: string}) => !tool.name.includes("source")));
  assert.equal(parsed(await call("widget_targets", {})).targets.length, 1);
  const [unassigned] = parsed(await call("widget_targets", {}, "external-outsider")).targets;
  assert.equal(unassigned.status, "participation_required");
  assert.equal(unassigned.sessionID, undefined);
  assert.equal(unassigned.participants, undefined);
  await assert.rejects(call("widget_observe", { targetID: "board" }, "external-outsider"), /not available/);
  await assert.rejects(call("widget_observe", { targetID: "private" }), /unavailable|Join/);
  await assert.rejects(call("widget_observe", { targetID: "board", _pudding_session_id: "owner" }), /identity/);
  await assert.rejects(call("widget_invoke", { targetID: "board", name: "ready", input: {}, expectedStateVersion: 6, actor: "b" }), /Unrecognized/);
  for (const id of ["external-a", "external-b"]) await call("widget_invoke", { targetID: "board", name: "ready", input: {}, expectedStateVersion: 6 }, id);
  assert.deepEqual(operations, ["a", "b"].map(participantID => ({ operation: {action:"invoke", name:"ready", input:{}, expectedStateVersion:6}, actor:{participantID, runID:"run", notificationID: undefined} })));
  const receipt = (seq: number, recipient: string, active: boolean) => ({ id: `n${seq}`, seq, stateVersion: seq, audience: {kind:"selected", participantIDs:[recipient]}, delivery: "request-action", topic: "turn", message: recipient + " private", deliveries: [{participantID:recipient,status:"queued",active,attempt:0}] });
  run.receipts = [receipt(1, "a", false), receipt(2, "b", true), receipt(3, "a", true)];
  const result = parsed(await call("widget_wait", { targetID: "board", timeoutSeconds: 0 }));
  assert.equal(result.afterSeq, 3);
  assert.deepEqual(result.notifications.map((n: {id: string}) => n.id), ["n3"]);
  assert.ok(!JSON.stringify(result).includes("b private"));
  const idle = await call("widget_wait", {targetID:"board", afterSeq:3, timeoutSeconds:0});
  assert.equal(idle.isError,undefined);
  assert.deepEqual({...parsed(idle),nextStep:undefined}, {status:"waiting",timedOut:true,connectionActive:true,waitingFor:"notification",targetID:"board",afterSeq:3,nextStep:undefined});
  assert.match(parsed(idle).nextStep,/do not rejoin/);
  run.status = "paused";
  assert.equal(parsed(await call("widget_wait", {targetID:"board"})).status, "paused");
  assert.equal((await call("widget_observe", { targetID: "board" })).isError, true);
  run.status = "running";
  const controller = new AbortController();
  const waiting = call("widget_wait", {targetID:"board", afterSeq:3}, "external-a", controller.signal);
  setTimeout(() => controller.abort(new Error("disconnected")), 20);
  await assert.rejects(waiting, /disconnected/);
  run.participants = [other];
  await assert.rejects(call("widget_wait", {targetID:"board", timeoutSeconds:0}), /not available/);
});

test("ordinary widgets are discoverable and callable without joining; internal scope and page validity remain enforced", async t => {
  const target = {targetID:"gmail", sessionID:"library", itemID:"mail", revisionHash:"hash", bindingVersion:1, title:"Gmail Board"};
  let visible = true, deleted = false, bindingVersion = 1, executed = 0;
  t.after(registerWidgetTarget(target, () => visible, async (operation: {action:string}, session: string, actor: unknown) => {
    assert.equal(session,"external-a");
    assert.equal(actor,undefined,"ordinary calls never impersonate a game participant");
    executed++;
    return operation.action === "observe" ? {stateVersion:4,instructions:"Read and organize local cards.",interfaces:[]} : {stateVersion:5};
  }));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const urls: string[] = [];
  globalThis.fetch = (async (url: string) => {
    urls.push(url);
    assert.ok(!url.includes("/sessions/") && !url.includes("/widget-runs/"));
    return new Response(JSON.stringify(url.endsWith("/authorize") ? {authorized:true} : {
      id:"mail",kind:"widget",name:"Gmail Board",icon:"",iconColor:"",revision:1,bindingVersion,createdAt:"",updatedAt:"",bindings:{},activeRevision:"hash",headRevision:"hash",deleted,
    }));
  }) as typeof fetch;
  const { listWidgetTargets, runWidgetInteraction } = await server.ssrLoadModule("/src/studio/interactionRuntime.ts");
  assert.deepEqual(listWidgetTargets("unrelated-internal-session"),[]);
  await assert.rejects(runWidgetInteraction("unrelated-internal-session","gmail",{action:"observe"},async()=>{}),/unavailable/);
  const [discovered] = parsed(await call("widget_targets",{})).targets;
  assert.equal(discovered.targetID,"gmail");
  assert.equal(discovered.sessionID,undefined);
  assert.equal(discovered.runID,undefined);
  assert.equal(parsed(await call("widget_observe",{targetID:"gmail"})).instructions,"Read and organize local cards.");
  await call("widget_invoke",{targetID:"gmail",name:"getBoard",input:{},expectedStateVersion:4});
  assert.equal(executed,2);
  assert.ok(urls.some(url => url.endsWith("/pages/authorize")));
  bindingVersion = 2;
  await assert.rejects(call("widget_observe",{targetID:"gmail"}),/bindings changed/);
  bindingVersion = 1;
  deleted = true;
  assert.deepEqual(parsed(await call("widget_targets",{})).targets,[]);
  await assert.rejects(call("widget_invoke",{targetID:"gmail",name:"getBoard",input:{},expectedStateVersion:5}),/bindings changed/);
  deleted = false;
  visible = false;
  assert.deepEqual(parsed(await call("widget_targets",{})).targets,[]);
  await assert.rejects(call("widget_observe",{targetID:"gmail"}),/unavailable/);
  assert.equal(executed,2,"stale, deleted and hidden widgets never execute");
});

test("six activity participants receive only their own events, independent of game seat counts", async t => {
  const participants = Array.from({length:6},(_,i)=>({id:`p${i}`,externalID:`external-${i}`,name:`Player ${i}`}));
  const run = {id:"six",itemID:"social",title:"Social game",targetID:"six",revisionHash:"a".repeat(64),bindingVersion:1,status:"running",participants,
    receipts:participants.map((p,i)=>({id:`role${i}`,seq:i+1,stateVersion:1,audience:{kind:"selected",participantIDs:[p.id]},delivery:"request-action",topic:"role",message:`Private role ${i}`,deliveries:[{participantID:p.id,status:"queued",active:true,attempt:0}]}))};
  t.after(registerWidgetTarget({...run,runID:run.id,sessionID:"library"},()=>true,async()=>({stateVersion:1})));
  const original = globalThis.fetch;
  t.after(()=>{ globalThis.fetch = original; });
  globalThis.fetch = (async()=>new Response(JSON.stringify(run))) as typeof fetch;
  for (let i=0;i<6;i++) {
    const event = parsed(await call("widget_wait",{targetID:"six",timeoutSeconds:0},`external-${i}`));
    assert.equal(event.afterSeq,6);
    assert.deepEqual(event.notifications.map((n:{message:string})=>n.message),[`Private role ${i}`]);
    assert.ok(!JSON.stringify(event).includes('participantIDs'));
  }
  await assert.rejects(call("widget_wait",{targetID:"six",timeoutSeconds:0},"external-outsider"),/not available/);
});

test("text presentation defaults on and covers external invoke and multi-notice wait while preserving canonical results", async t => {
  const text = "A B C\n. X .\n. . O\n";
  const nextText = "A B C\n. X X\n. . O\n";
  const run = { id: "text-run", itemID: "widget", title: "Board", targetID: "text-board", revisionHash: "a".repeat(64), bindingVersion: 1, status: "running", participants: [member], receipts: [
    { id: "n1", seq: 1, stateVersion: 3, audience: { kind: "all" }, delivery: "request-action", topic: "move", message: "Your move", data: { board: { text } }, modelOutput: { version: 1, textFields: [{ path: "/data/board/text", overflow: "whole" }] }, deliveries: [{ participantID: member.id, status: "queued", attempt: 1, active: true }] },
    { id: "n2", seq: 2, stateVersion: 4, audience: { kind: "all" }, delivery: "inform", topic: "move", message: "Board updated", data: { board: { text: nextText } }, modelOutput: { version: 1, textFields: [{ path: "/data/board/text", overflow: "whole" }] }, deliveries: [{ participantID: member.id, status: "informed", attempt: 1, active: false }] },
  ] };
  let executions = 0, enabled: boolean | undefined, settingsUnavailable = false;
  let declarationPath = "/result/board/text";
  t.after(registerWidgetTarget({ targetID: run.targetID, runID: run.id, sessionID: "owner", itemID: run.itemID, revisionHash: run.revisionHash, bindingVersion: 1, title: run.title }, () => true, async (operation: {action:string}) => {
    if (operation.action === "observe") return {stateVersion:3,instructions:"Read the invitation.",interfaces:[]};
    executions++;
    return { result: { board: { text } }, stateVersion: 3, modelOutput: { version: 1, textFields: [{ path: declarationPath, overflow: "whole" }] } };
  }));
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = (async (url: string) => {
    if (url.endsWith("/settings")) return settingsUnavailable
      ? Response.json({ error: "unavailable" }, { status: 503 })
      : new Response(JSON.stringify({ settings: enabled === undefined ? {} : { tool_output_text_enabled: String(enabled) } }));
    if (url.endsWith("authorize-external")) return new Response(JSON.stringify(member));
    return new Response(JSON.stringify(run));
  }) as typeof fetch;
  for (const flag of [undefined, false, true]) {
    enabled = flag;
    const expanded = flag !== false;
    const invoked = await call("widget_invoke", { targetID: run.targetID, name: "readBoard", input: {}, expectedStateVersion: 3 });
    assert.equal(invoked.structuredContent, undefined);
    assert.equal(invoked.content[0].text.includes(text), expanded);
    assert.equal(invoked._meta.pudding.canonical.result.board.text, text);
    if (expanded) {
      const projection = JSON.parse(invoked.content[0].text.split("\n\n")[0]);
      assert.deepEqual(projection.result.board.text, { $text_ref: "t1" });
      assert.equal(projection.stateVersion, 3);
      assert.ok(invoked.content[0].text.includes(`--- text t1 | "/result/board/text" ---\n${text}\n--- end text t1 ---`));
    }
    const notice = await call("widget_wait", { targetID: run.targetID, afterSeq: 0, timeoutSeconds: 0 });
    assert.equal(notice.structuredContent, undefined);
    assert.equal(notice._meta.pudding.canonical.notifications[0].data.board.text, text);
    assert.equal(notice.content[0].text.includes(text), expanded);
    if (expanded) assert.match(notice.content[0].text, /\/notifications\/0\/data\/board\/text/);
    const assignment = await call("widget_wait", {timeoutSeconds:0});
    assert.equal(assignment._meta.pudding.canonical.targets[0].notifications[0].data.board.text, text);
    assert.equal(assignment._meta.pudding.canonical.targets[0].notifications[0].modelOutput, undefined);
    assert.equal(assignment.content[0].text.includes(text), expanded);
    if (expanded) assert.match(assignment.content[0].text, /\/targets\/0\/notifications\/0\/data\/board\/text/);
    for (const [output, prefix, aggregate] of [[notice, "/notifications", false], [assignment, "/targets/0/notifications", true]] as const) {
      const canonical = output._meta.pudding.canonical;
      const notices = aggregate ? canonical.targets[0].notifications : canonical.notifications;
      assert.deepEqual(notices.map((item: { data: { board: { text: string } } }) => item.data.board.text), [text, nextText]);
      if (expanded) {
        const projection = JSON.parse(output.content[0].text.split("\n\n")[0]);
        const projected = aggregate ? projection.targets[0].notifications : projection.notifications;
        assert.deepEqual(projected.map((item: { data: { board: { text: unknown } } }) => item.data.board.text), [{ $text_ref: "t1" }, { $text_ref: "t2" }]);
        [text, nextText].forEach((body, index) => {
          assert.ok(output.content[0].text.includes(`--- text t${index + 1} | "${prefix}/${index}/data/board/text" ---\n${body}\n--- end text t${index + 1} ---`));
        });
      } else {
        assert.deepEqual(JSON.parse(output.content[0].text), canonical);
      }
    }
  }
  assert.equal(executions, 3, "presentation must not replay an action");
  settingsUnavailable = true;
  const fallback = await call("widget_invoke", { targetID: run.targetID, name: "readBoard", input: {}, expectedStateVersion: 3 });
  assert.notEqual(fallback.isError, true);
  assert.deepEqual(JSON.parse(fallback.content[0].text), fallback._meta.pudding.canonical);
  assert.match(fallback._meta.pudding.diagnostic, /Settings unavailable/);
  assert.equal(executions, 4);
  settingsUnavailable = false;
  declarationPath = "/result/missing";
  const invalid = await call("widget_invoke", { targetID: run.targetID, name: "readBoard", input: {}, expectedStateVersion: 3 });
  assert.notEqual(invalid.isError, true);
  assert.ok(invalid.content[0].text.startsWith(JSON.stringify(invalid._meta.pudding.canonical)));
  assert.match(invalid.content[0].text, /Presentation unavailable/);
  assert.equal(executions, 5, "formatting failures must not replay an action or mark it failed");
});
