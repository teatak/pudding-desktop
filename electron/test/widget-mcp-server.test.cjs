const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const readline = require("node:readline");
const http = require("node:http");
const { WidgetMCPServer } = require("../widget-mcp-server.cjs");

async function fixture(t, dispatch, onClientsChanged, sessionCommand, launcherAppIdentity) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-widget-mcp-"));
  const server = new WidgetMCPServer({ home, dispatch, onClientsChanged, sessionCommand, launcherAppIdentity });
  await server.start();
  t.after(async () => { await server.stop(); await fs.rm(home, {recursive:true,force:true}); });
  const mcpHome = path.join(home,"mcp");
  const descriptor = JSON.parse(await fs.readFile(path.join(mcpHome,"widget-mcp.json"),"utf8"));
  const post = (body, session, extra = {}) => fetch(descriptor.url, {method:"POST", headers:{"content-type":"application/json",authorization:`Bearer ${descriptor.token}`, ...(session ? {"mcp-session-id":session,"mcp-protocol-version":"2025-06-18"}:{}), ...extra}, body:JSON.stringify(body)});
  const initialize = async name => {
    const response = await post({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18",clientInfo:{name,version:"test"},capabilities:{}}});
    assert.equal(response.status,200);
    return response.headers.get("mcp-session-id");
  };
  const join = async (session, args = {}) => {
    const reply = await (await post({jsonrpc:"2.0",id:"join",method:"tools/call",params:{name:"widget_join",arguments:args}},session)).json();
    assert.equal(reply.result.isError,undefined);
    return JSON.parse(reply.result.content[0].text);
  };
  return {server,home,mcpHome,descriptor,post,initialize,join};
}

test("bridge files live in their own directory and replace the old root layout", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(),"pudding-widget-mcp-layout-"));
  const server = new WidgetMCPServer({home,dispatch:async()=>({tools:[]}), sessionCommand: async () => ({})});
  t.after(async()=>{await server.stop();await fs.rm(home,{recursive:true,force:true});});
  for (const name of ["widget-mcp-client.cjs","widget-mcp.json"]) await fs.writeFile(path.join(home,name),"old");
  await fs.writeFile(path.join(home,"keep.txt"),"user data");
  const legacy = path.join(home, "mcp", "session-bindings");
  const handle = "agent_" + "a".repeat(48);
  await fs.mkdir(legacy, {recursive: true});
  await fs.writeFile(path.join(legacy, handle + ".json"), JSON.stringify({credential: "prior-session"}), { mode: 0o600 });
  await server.start();
  await assert.rejects(fs.stat(path.join(legacy, handle + ".json")), {code:"ENOENT"});
  const { createSessionRouter } = require("../session-mcp.cjs");
  const router = createSessionRouter(home, async (_action, _body, credential) => {
    assert.equal(credential, "prior-session");
    return { session: "Existing conversation" };
  });
  const status = await router.call({id: 1, params: {name: "pudding_session_status", arguments: {bindingID: handle}}});
  const {instructions, ...current} = JSON.parse(status.result.content[0].text);
  assert.deepEqual(current, { session: "Existing conversation" });
  assert.match(instructions["pudding:session-links"].content, /session:\/\/SESSION_ID/);
  for (const name of ["widget-mcp-client.cjs","widget-mcp.json"]) {
    await assert.rejects(fs.stat(path.join(home,name)),{code:"ENOENT"});
    assert.ok((await fs.stat(path.join(home,"mcp",name))).isFile());
  }
  assert.equal(await fs.readFile(path.join(home,"keep.txt"),"utf8"),"user data");
  await server.stop();
  await assert.rejects(fs.stat(path.join(home,"mcp","widget-mcp.json")),{code:"ENOENT"});
});

test("only explicit join publishes a player; discovery and profiles stay private and joins are idempotent", async t => {
  let changes = 0;
  const {server,post,initialize,join} = await fixture(t, async request => request.method === "tools/list" ? {tools:[]} : {content:[{type:"text",text:'{"targets":[]}'}]}, () => changes++);
  const a = await initialize("Codex"), b = await initialize("Codex");
  const call = (name, args = {}, session = a) => post({jsonrpc:"2.0",id:2,method:"tools/call",params:{name,arguments:args}},session).then(r=>r.json());
  await post({jsonrpc:"2.0",id:3,method:"tools/list"},a);
  await post({jsonrpc:"2.0",id:4,method:"ping"},a);
  await call("widget_targets");
  await call("widget_set_profile",{model:"GPT Example",provider:"openai"});
  const waiting = await call("widget_wait");
  assert.equal(waiting.result.isError,true);
  assert.match(waiting.result.content[0].text,/widget_join/);
  assert.deepEqual(server.listClients(),[]);
  assert.equal(changes,0);
  for (const args of [{externalID:server.clients.get(b).externalID},{targetID:"board"},[]]) {
    assert.equal((await call("widget_join",args)).result.isError,true);
  }
  assert.deepEqual(server.listClients(),[]);
  const joined = await join(a);
  assert.equal(joined.joined,true);
  assert.equal(server.listClients().length,1);
  assert.deepEqual(server.listClients()[0].profile,{model:"GPT Example",provider:"openai"});
  assert.equal(server.listClients()[0].name,joined.name);
  const before = server.listClients();
  assert.deepEqual(await join(a),joined);
  assert.deepEqual(server.listClients(),before);
  assert.equal(changes,1);
  await join(b);
  assert.equal(server.listClients().length,2);
  assert.notEqual(server.listClients()[0].id,server.listClients()[1].id);
  assert.equal(changes,2);
});

test("joining applies a validated profile before publishing the candidate and preserves identity on updates", async t => {
  const published = [];
  const {server,post,initialize,join} = await fixture(t, async () => { throw new Error("Join must not invoke the widget or ready it"); }, () => published.push(server.listClients()));
  const a = await initialize("Codex"), b = await initialize("Other");
  for (const args of [{model:"GPT"},{provider:"openai"},{model:" ",provider:"openai"},{model:"GPT\nExample",provider:"openai"},{model:"GPT",provider:"x".repeat(61)}]) {
    const reply = await (await post({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"widget_join",arguments:args}},a)).json();
    assert.equal(reply.result.isError,true);
    assert.deepEqual(server.listClients(),[]);
  }
  const first = await join(a,{model:" GPT Example ",provider:" OpenAI "});
  assert.deepEqual(first.profile,{model:"GPT Example",provider:"openai"});
  assert.deepEqual(published[0][0].profile,first.profile,"candidate is never published without its supplied model");
  assert.equal(published.length,1);
  assert.deepEqual(await join(a,{model:"GPT Example",provider:"openai"}),first);
  assert.equal(published.length,1,"identical join is idempotent");
  const second = await join(b,{model:"Other",provider:"google"});
  const updated = await join(a,{model:"GPT Updated",provider:"openai"});
  assert.equal(updated.participantID,first.participantID);
  assert.equal(updated.resumeToken,first.resumeToken);
  assert.equal(server.listClients().find(c=>c.id===second.participantID).profile.model,"Other");
  assert.equal((await join(a)).profile.model,"GPT Updated","omitting the profile preserves it");
});

test("unjoined connections leave no offline entries and can explicitly disconnect or shut down", async t => {
  let changes = 0;
  const {server,post,initialize} = await fixture(t, async () => ({tools:[]}), () => changes++);
  const a = await initialize("Discovery"), b = await initialize("Probe"), c = await initialize("Idle");
  server.clients.get(a).lastSeen = Date.now() - 91_000;
  server.expireClients(Date.now());
  const left = await (await post({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"widget_disconnect",arguments:{}}},b)).json();
  assert.equal(JSON.parse(left.result.content[0].text).disconnected,true);
  assert.equal(server.clients.size,2);
  assert.ok(server.clients.has(b), "leaving participation does not close its MCP transport");
  assert.ok(server.clients.has(c));
  assert.deepEqual(server.listClients(),[]);
  await server.stop();
  assert.equal(server.clients.size,0);
  assert.equal(changes,0);
});

test("MCP transport authenticates, isolates connections and cancels only the matching request", async t => {
  const actors = [];
  const {server,mcpHome,post,initialize,join} = await fixture(t, async (request,signal) => {
    actors.push(request.externalID);
    if (request.params.name === "wait") await new Promise((resolve,reject) => signal.addEventListener("abort", () => reject(signal.reason), {once:true}));
    return {content:[{type:"text",text:request.externalID}]};
  });
  if (process.platform !== "win32") assert.equal((await fs.stat(path.join(mcpHome,"widget-mcp.json"))).mode & 0o777, 0o600);
  const a = await initialize("Codex"), b = await initialize("Codex");
  await join(a); await join(b);
  assert.notEqual(a,b);
  assert.notEqual(server.listClients()[0].id,server.listClients()[1].id);
  assert.notEqual(server.listClients()[0].name,server.listClients()[1].name);
  const call = {jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"widget_targets",arguments:{}}};
  assert.equal((await post(call,a,{authorization:"Bearer invalid"})).status,401);
  assert.equal((await post(call,a,{origin:"https://evil.example"})).status,403);
  assert.equal((await post(call,a,{"mcp-protocol-version":"invalid"})).status,400);
  assert.equal((await post(call,"unknown")).status,404);
  assert.equal((await post(call)).status,400);
  await post(call,a); await post(call,b);
  assert.equal(new Set(actors).size,2);
  const waiting = post({...call,id:3,params:{name:"wait"}},a);
  await new Promise(resolve => setTimeout(resolve,30));
  await post({jsonrpc:"2.0",method:"notifications/cancelled",params:{requestId:3}},b);
  assert.equal(server.clients.get(a).pending.size,1);
  await post({jsonrpc:"2.0",method:"notifications/cancelled",params:{requestId:3}},a);
  assert.equal((await (await waiting).json()).result.isError,true);
  assert.equal(server.clients.get(a).pending.size,0);
  server.removeClient(server.clients.get(a).externalID);
  assert.equal((await post(call,a)).status,200);
  assert.notEqual(server.clients.get(a).externalID,actors[0],"removed transport cannot act through the old participant ID");
  assert.equal((await post(call,b)).status,200);
});

test("installed STDIO adapter carries tool calls and closes its own session on EOF", async t => {
  const {server,mcpHome} = await fixture(t, async request => ({ tools: [{name:"widget_targets", description:request.externalID, inputSchema:{type:"object"}}] }));
  const child = spawn(process.execPath,[path.join(mcpHome,"widget-mcp-client.cjs"),"--name","Codex Black"],{stdio:["pipe","pipe","pipe"]});
  t.after(() => child.kill());
  let errors = "";
  child.stderr.on("data", chunk => {errors += chunk;});
  const replies = new Map(), pending = new Map();
  readline.createInterface({input:child.stdout}).on("line", line => {
    const reply = JSON.parse(line);
    if (pending.has(reply.id)) pending.get(reply.id)(reply); else replies.set(reply.id,reply);
  });
  const send = message => new Promise(resolve => {pending.set(message.id,resolve);child.stdin.write(JSON.stringify(message)+"\n");});
  const notInitialized = await send({jsonrpc:"2.0",id:0,method:"tools/list"});
  assert.match(notInitialized.error.message,/Initialize MCP first/);
  assert.doesNotMatch(notInitialized.error.message,/ensure Pudding is open/);
  const initialized = await send({jsonrpc:"2.0",id:1,method:"initialize",params:{protocolVersion:"2025-06-18",clientInfo:{name:"codex",version:"test"},capabilities:{}}});
  assert.equal(initialized.result.serverInfo.name,"pudding-widgets");
  assert.deepEqual(server.listClients(),[]);
  assert.match(initialized.result.instructions,/widget_join/);
  child.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
  const listed = await send({jsonrpc:"2.0",id:2,method:"tools/list",params:{}});
  assert.equal(listed.result.tools[0].name,"widget_targets");
  assert.deepEqual(server.listClients(),[]);
  const joined = await send({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"widget_join",arguments:{}}});
  assert.equal(JSON.parse(joined.result.content[0].text).joined,true);
  assert.match(server.listClients()[0].name,/Codex Black/);
  assert.match(initialized.result.instructions,/participantID/);
  assert.doesNotMatch(initialized.result.instructions,/resumeToken/);
  const first = JSON.parse(joined.result.content[0].text);
  assert.equal(first.resumeToken,undefined,"managed adapter keeps recovery credentials out of model output");
  const firstToken = [...server.resumeTokens.keys()][0];
  const session = [...server.clients.keys()][0];
  const left = await send({jsonrpc:"2.0",id:4,method:"tools/call",params:{name:"widget_disconnect",arguments:{participantID:first.participantID}}});
  assert.equal(JSON.parse(left.result.content[0].text).connectionActive,true);
  assert.deepEqual(server.listClients(),[]);
  assert.ok(server.clients.has(session));
  const rejoined = await send({jsonrpc:"2.0",id:5,method:"tools/call",params:{name:"widget_join",arguments:{}}});
  const second = JSON.parse(rejoined.result.content[0].text);
  const profiled = await send({jsonrpc:"2.0",id:6,method:"tools/call",params:{name:"widget_set_profile",arguments:{participantID:second.participantID,model:"Gemini",provider:"google"}}});
  assert.equal(profiled.result.isError,undefined);
  assert.notEqual(second.participantID,first.participantID);
  assert.equal(second.resumeToken,undefined);
  assert.notEqual([...server.resumeTokens.keys()][0],firstToken);
  assert.equal([...server.clients.keys()][0],session);
  assert.equal(server.listClients()[0].profile.model,"Gemini");
  const exited = new Promise(resolve => child.once("exit",resolve));
  child.stdin.end();
  await exited;
  assert.equal(server.listClients().length,1);
  assert.equal(server.listClients()[0].connected,false);
  assert.equal(errors,"");
});

test("self-reported profiles update only their authenticated connection", async t => {
  let changes = 0;
  const {server,post,initialize,join} = await fixture(t, async () => ({tools:[]}), () => changes++);
  const a = await initialize("Codex"), b = await initialize("Antigravity");
  await join(a); await join(b);
  const before = server.listClients();
  const listed = await (await post({jsonrpc:"2.0",id:2,method:"tools/list"},a)).json();
  assert.deepEqual(listed.result.tools.map(tool=>tool.name),["widget_join","widget_set_profile","widget_disconnect"]);
  const call = (args, session = a) => post({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"widget_set_profile",arguments:args}},session).then(r=>r.json());
  assert.equal((await call({model:"GPT Example",provider:"OpenAI"})).result.isError,undefined);
  assert.deepEqual(server.listClients()[0],{...before[0],profile:{model:"GPT Example",provider:"openai"}});
  assert.deepEqual(server.listClients()[1],before[1]);
  for (const input of [{model:"",provider:"openai"},{model:"X",provider:" "},{model:"X".repeat(101),provider:"openai"},{model:"X\nY",provider:"openai"},{model:"X",provider:"openai",externalID:before[1].id},{model:"X",provider:"openai",icon:"https://example.com/icon.svg"}]) {
    assert.equal((await call(input)).result.isError,true);
  }
  assert.equal(changes,3);
  await call({model:"Gemini Example",provider:"google"},b);
  await call({model:"GPT Updated",provider:"openai"});
  assert.equal(server.listClients()[0].id,before[0].id);
  assert.equal(server.listClients()[0].profile.model,"GPT Updated");
  assert.equal(server.listClients()[1].profile.model,"Gemini Example");
});

test("unexpected disconnects stay offline until manually removed; explicit leave removes only the caller", async t => {
  let changes = 0;
  const {server,post,initialize,join} = await fixture(t, async () => ({tools:[]}), () => changes++);
  const a = await initialize("Codex"), b = await initialize("Gemini");
  await join(a); await join(b);
  const aID = server.clients.get(a).externalID;
  server.clients.get(a).lastSeen = Date.now() - 91_000;
  server.expireClients(Date.now());
  assert.equal(server.listClients().length,2);
  assert.equal(server.listClients()[0].connected,false);
  assert.equal(server.listClients()[1].connected,true);
  assert.equal((await post({jsonrpc:"2.0",id:2,method:"ping"},a)).status,404);
  server.removeClient(aID);
  assert.equal(server.listClients().length,1);
  const invalid = await (await post({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"widget_disconnect",arguments:{externalID:aID}}},b)).json();
  assert.equal(invalid.result.isError,true);
  const left = await (await post({jsonrpc:"2.0",id:4,method:"tools/call",params:{name:"widget_disconnect",arguments:{}}},b)).json();
  assert.equal(JSON.parse(left.result.content[0].text).disconnected,true);
  assert.equal(server.listClients().length,0);
  assert.equal(server.clients.size,1);
  assert.equal((await post({jsonrpc:"2.0",id:5,method:"ping"},b)).status,200);
  assert.equal(changes,5);
});

test("recovery preserves the player and its authorization, fences the old transport and keeps same-name agents separate", async t => {
  let pendingStarted;
  const started = new Promise(resolve => {pendingStarted = resolve;});
  const {server,post,initialize,join} = await fixture(t, async (request,signal) => {
    if (request.params.name === "widget_wait") {
      pendingStarted();
      await new Promise((resolve,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
    }
    return {content:[{type:"text",text:request.externalID}]};
  });
  const a = await initialize("Gemini"), independent = await initialize("Gemini");
  const first = await join(a), other = await join(independent);
  await post({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"widget_set_profile",arguments:{model:"Gemini Example",provider:"google"}}},a);
  const profiled = {...first,profile:{model:"Gemini Example",provider:"google"},selfReported:true};
  const waiting = post({jsonrpc:"2.0",id:3,method:"tools/call",params:{name:"widget_wait"}},a);
  await started;
  const replacement = await initialize("Gemini");
  assert.equal(server.listClients().length,2);
  assert.deepEqual(await join(replacement,{resumeToken:first.resumeToken}),profiled);
  assert.equal((await (await waiting).json()).result.isError,true);
  assert.equal((await post({jsonrpc:"2.0",id:4,method:"ping"},a)).status,404,"superseded transport loses access");
  assert.equal(server.clients.size,2);
  assert.deepEqual(server.listClients().map(c=>c.id),[first.participantID,other.participantID]);
  assert.equal(server.listClients()[0].profile.model,"Gemini Example");
  assert.ok(server.listClients().every(c=>c.connected));
  assert.ok(!JSON.stringify(server.listClients()).includes(first.resumeToken));
  const observed = await (await post({jsonrpc:"2.0",id:5,method:"tools/call",params:{name:"widget_observe"}},replacement)).json();
  assert.equal(observed.result.content[0].text,first.participantID,"restored calls use the original widget actor");
  assert.deepEqual(await join(replacement,{resumeToken:first.resumeToken}),profiled);
  const invalidMerge = await (await post({jsonrpc:"2.0",id:6,method:"tools/call",params:{name:"widget_join",arguments:{resumeToken:first.resumeToken}}},independent)).json();
  assert.equal(invalidMerge.result.isError,true);
  assert.equal(server.clients.get(independent).externalID,other.participantID);

  await fetch(server.url,{method:"DELETE",headers:{authorization:`Bearer ${server.token}`,"mcp-session-id":replacement}});
  assert.equal(server.listClients()[0].connected,false);
  const afterEOF = await initialize("Gemini");
  assert.deepEqual(await join(afterEOF,{resumeToken:first.resumeToken}),profiled);
  assert.equal(server.listClients().length,2);
  assert.ok(server.listClients()[0].connected);
});

test("leave and manual removal revoke recovery, cancel pending work and permit a fresh join on the same transport", async t => {
  let pendingStarted;
  let started;
  const {server,post,initialize,join} = await fixture(t, async (request,signal) => {
    if (request.params.name === "widget_wait") {
      pendingStarted();
      await new Promise((resolve,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
    }
    return {content:[{type:"text",text:request.externalID}]};
  });
  const session = await initialize("Gemini");
  const call = (name,args={},id=2) => post({jsonrpc:"2.0",id,method:"tools/call",params:{name,arguments:args}},session).then(r=>r.json());
  for (const mode of ["leave","remove"]) {
    const first = await join(session);
    started = new Promise(resolve=>{pendingStarted=resolve;});
    const waiting = call("widget_wait",{},3);
    await started;
    if (mode === "leave") {
      const left = JSON.parse((await call("widget_disconnect")).result.content[0].text);
      assert.equal(left.connectionActive,true);
      assert.equal(left.joined,false);
    } else server.removeClient(first.participantID);
    assert.equal((await waiting).result.isError,true);
    assert.deepEqual(server.listClients(),[]);
    assert.equal(server.resumeTokens.size,0);
    assert.equal((await post({jsonrpc:"2.0",id:4,method:"ping"},session)).status,200);
    assert.equal((await call("widget_join",{resumeToken:first.resumeToken})).result.isError,true);
    assert.deepEqual(server.listClients(),[],"a revoked token must never silently create a new player");
    assert.equal((await call("widget_wait")).result.isError,true);
    const observed = await call("widget_targets");
    assert.notEqual(observed.result.content[0].text,first.participantID);
    const second = await join(session);
    assert.notEqual(second.participantID,first.participantID);
    assert.notEqual(second.resumeToken,first.resumeToken);
    await call("widget_disconnect");
  }
  for (const resumeToken of [null,42,"", "a".repeat(63),"g".repeat(64),"0".repeat(64)]) {
    assert.equal((await call("widget_join",{resumeToken})).result.isError,true);
    assert.deepEqual(server.listClients(),[]);
  }
});

test("repeated normal waits and joins retain exactly one player and one recovery credential", async t => {
  const {server,post,initialize,join} = await fixture(t,async()=>({content:[{type:"text",text:JSON.stringify({status:"waiting",timedOut:true,connectionActive:true})}]}));
  const session = await initialize("Gemini");
  const first = await join(session);
  for (let id=2;id<6;id++) {
    const waiting = await (await post({jsonrpc:"2.0",id,method:"tools/call",params:{name:"widget_wait"}},session)).json();
    assert.equal(waiting.result.isError,undefined);
    assert.equal(JSON.parse(waiting.result.content[0].text).status,"waiting");
    assert.deepEqual(await join(session),first);
  }
  assert.equal(server.clients.size,1);
  assert.equal(server.listClients().length,1);
  assert.equal(server.resumeTokens.size,1);
});

test("requests still uploading when removed or superseded cannot act as a new or recovered player", async t => {
  let dispatched = 0;
  const {server,descriptor,initialize,join} = await fixture(t,async()=>{dispatched++;return {content:[]};});
  for (const mode of ["remove","recover"]) {
    const session = await initialize("Gemini");
    const player = await join(session);
    const received = new Promise(resolve=>server.server.once("request",resolve));
    let finish;
    const completed = new Promise(resolve=>{finish=resolve;});
    const request = http.request(descriptor.url,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${descriptor.token}`,"mcp-session-id":session}},response=>{
      response.resume();
      response.on("end",()=>finish(response.statusCode));
    });
    t.after(()=>request.destroy());
    request.write('{"jsonrpc":"2.0","id":1,"method":"tools/call",');
    await received;
    if (mode === "remove") server.removeClient(player.participantID);
    else await join(await initialize("Gemini"),{resumeToken:player.resumeToken});
    request.end('"params":{"name":"widget_invoke","arguments":{}}}');
    assert.equal(await completed,mode === "remove" ? 409 : 404);
    assert.equal(dispatched,0);
    server.removeClient(player.participantID);
  }
});

test("MCP transport preserves readable text and canonical presentation metadata", async t => {
  const { modelOutputMCPResult } = await import("../../web/src/lib/modelOutput.ts");
  const board = "A B\r\n. .\n\\n stays literal\n";
  const canonical = { result: { board: { text: board } }, stateVersion: 9 };
  const spec = { version: 1, textFields: [{ path: "/result/board/text", title: "Board", overflow: "whole" }] };
  let calls = 0;
  const { post, initialize } = await fixture(t, async () => { calls++; return modelOutputMCPResult(canonical, spec, true); });
  const session = await initialize("Text presentation test client");
  const response = await post({jsonrpc:"2.0",id:2,method:"tools/call",params:{name:"widget_invoke",arguments:{targetID:"fixture",name:"readBoard",input:{}}}}, session);
  const reply = (await response.json()).result;
  assert.equal(reply.isError, undefined);
  assert.ok(reply.content[0].text.includes(board));
  assert.equal(reply.structuredContent, undefined);
  assert.equal(reply.content.length, 1);
  assert.deepEqual(reply._meta.pudding, {canonical, modelOutput: spec});
  assert.equal(calls, 1);
});

test("native stdio shares standalone widgets and route-scoped session tools", async t => {
  const clientInfo = {
    name: "example-client", version: "1",
    icons: [{ src: "https://example.com/icon.png", mimeType: "image/png" }],
  };
  const actions = [];
  let instruction = "original";
  const invoke = async (action, input, credential) => {
    actions.push(action);
    if (action === "connect") {
      assert.deepEqual(input, { invite: "once", name: clientInfo.name, title: "Example App", iconPNGBase64: "system-png" });
      return { bindingID: "agent_0123456789abcdef", credential: "private" };
    }
    assert.equal(credential, "private");
    if (action === "tools") return { session: "Notes", tools: ["read"] };
    if (action === "begin") return { turnID: "turn_1" };
    if (action === "call") {
      assert.deepEqual(input, { turnID: "turn_1", tool: "read", arguments: {} });
      return { content: [{ type: "text", text: "value" }], instructions: { example: instruction } };
    }
    assert.equal(action, "end");
    assert.equal(input.turnID, "turn_1");
    return { status: "completed" };
  };
  let windowOpen = false;
  const widget = async request => {
    if (!windowOpen) throw new Error("Open Pudding's main window first");
    return request.method === "tools/list"
      ? { tools: [{ name: "widget_targets", inputSchema: { type: "object", properties: {} } }] }
      : { content: [{ type: "text", text: '{"targets":[]}' }] };
  };
  const launcherPIDs = [];
  const { descriptor, server, mcpHome } = await fixture(t, widget, undefined, invoke, async pid => {
    launcherPIDs.push(pid);
    return { name: "Example App", iconPNGBase64: "system-png" };
  });
  const socket = await new Promise((resolve, reject) => {
    http.get(new URL("/mcp/stdio", descriptor.url), { headers: {
      connection: "Upgrade", upgrade: "pudding-stdio", authorization: "Bearer " + descriptor.token,
      "x-pudding-launcher-pid": "1234",
    } }).on("upgrade", (_, stream) => resolve(stream)).on("response", res => reject(new Error(String(res.statusCode)))).on("error", reject);
  });
  const lines = readline.createInterface({ input: socket })[Symbol.asyncIterator]();
  t.after(() => socket.destroy());
  let id = 0;
  async function rpc(method, params) {
    socket.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\n");
    const reply = JSON.parse((await lines.next()).value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  }
  const call = (name, args) => rpc("tools/call", { name, arguments: args });
  const initialized = await rpc("initialize", { protocolVersion: "2025-11-25", clientInfo, capabilities: {} });
  assert.equal(initialized.protocolVersion, "2025-11-25");
  assert.equal(initialized.capabilities.tools.listChanged, true);
  assert.match(initialized.instructions, /\[title\]\(session:\/\/SESSION_ID\)/);
  assert.match(initialized.instructions, /does not send a message or start a task/);
  const initialTools = (await rpc("tools/list", {})).tools;
  const initialNames = initialTools.map(tool => tool.name);
  assert.ok(initialNames.includes("pudding_connect") && !initialNames.includes("widget_targets"));
  const byName = Object.fromEntries(initialTools.map(tool => [tool.name, tool.annotations]));
  assert.equal(byName.pudding_session_tools?.readOnlyHint, true);
  assert.equal(byName.pudding_session_tools?.destructiveHint, false);
  assert.equal(byName.pudding_session_status?.readOnlyHint, true);
  assert.equal(byName.pudding_session_status?.destructiveHint, false);
  assert.equal(byName.pudding_connect?.destructiveHint, false);
  assert.equal(byName.pudding_turn_begin?.destructiveHint, false);
  assert.equal(byName.pudding_turn_end?.destructiveHint, false);
  assert.equal(byName.pudding_session_call?.readOnlyHint, false);
  assert.equal(byName.pudding_session_call?.destructiveHint, false);
  windowOpen = true;
  server.widgetToolsChanged();
  assert.deepEqual(JSON.parse((await lines.next()).value), {jsonrpc: "2.0", method: "notifications/tools/list_changed"});
  const names = (await rpc("tools/list", {})).tools.map(tool => tool.name);
  assert.ok(names.includes("widget_targets") && names.includes("pudding_connect"));
  assert.ok(names.includes("pudding_session_tools") && names.includes("pudding_session_call"));
  assert.ok(!names.includes("discover_tools") && !names.includes("run_tool"));
  await call("widget_targets", {});
  // Notifications have no reply channel and may not redeem an invite.
  socket.write(JSON.stringify({jsonrpc:"2.0", method:"tools/call", params:{name:"pudding_connect", arguments:{invite:"once"}}}) + "\n");
  const badInvite = await call("pudding_connect", { inviteCode: "private-test-value" });
  assert.equal(badInvite.isError, true);
  const detail = badInvite.content[0].text;
  assert.match(detail, /Unknown field "inviteCode"/);
  assert.match(detail, /Missing required field "invite"/);
  assert.ok(!detail.includes("private-test-value"));
  const retry = JSON.parse(detail.split("\n").at(-1));
  assert.equal(retry.name, "pudding_connect");
  assert.deepEqual(Object.keys(retry.arguments), ["invite"]);
  assert.deepEqual(actions, []);
  retry.arguments.invite = "once";
  const connected = await rpc("tools/call", retry);
  assert.deepEqual(launcherPIDs, [1234]);
  const { bindingID, session } = JSON.parse(connected.content[0].text);
  await assert.rejects(fs.stat(path.join(mcpHome, "session-bindings", bindingID + ".json")), { code: "ENOENT" });
  assert.equal(session, "Notes");
  assert.doesNotMatch(connected.content[0].text, /private|0123456789abcdef/);
  const turn = await call("pudding_turn_begin", { bindingID, task: "Read notes" });
  const { turnID } = JSON.parse(turn.content[0].text);
  const input = { bindingID, turnID, tool: "read", arguments: {} };
  for (const name of ["pudding_call", "pudding_missing"]) {
    assert.ok(!names.includes(name));
    const reply = await call(name, input);
    assert.equal(reply.isError, true);
    assert.equal(reply.content[0].text, `Unknown MCP tool "${name}"`);
  }
  for (const [name, args, expected] of [
    ["pudding_turn_begin", { bindingId: bindingID, prompt: "Read notes" }, /Missing required field "task"/],
    ["pudding_session_call", { ...input, arguments: [] }, /Field "arguments" must be of type object/],
    ["pudding_turn_end", { bindingID, turnID, status: "done" }, /Field "status" must be one of completed, failed, cancelled/],
    ["pudding_session_status", null, /arguments must be a JSON object/],
    ["pudding_session_tools", {bindingID, refresh: "true"}, /Field "refresh" must be of type boolean/],
  ]) {
    const failure = await call(name, args);
    assert.equal(failure.isError, true);
    const message = failure.content[0].text;
    assert.match(message, expected);
    assert.ok(!message.includes(bindingID));
    assert.equal(JSON.parse(message.split("\n").at(-1)).name, name);
  }
  assert.equal((await call("pudding_session_call", input)).content.length, 2);
  assert.equal((await call("pudding_session_call", input)).content.length, 1);
  instruction = "updated";
  assert.match((await call("pudding_session_call", input)).content[1].text, /updated/);
  assert.equal((await call("pudding_session_call", { ...input, bindingID: "agent_0123456789abcdef" })).isError, true);
  await call("pudding_turn_end", { bindingID, turnID });
  await call("widget_targets", {});
  assert.deepEqual(actions, ["connect", "tools", "begin", "call", "call", "call", "end"]);
  assert.deepEqual(server.listClients(), []);
});

test("session discovery, reads and repeated turns share instruction versions per binding", async t => {
  const { createSessionRouter } = require("../session-mcp.cjs");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-mcp-guides-"));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  let rules = "Project rules";
  const browser = {reference: {kind: "plugin_skill", pluginID: "browser", skillID: "browser"}, content: "Browser guide", instructionStatus: "current"};
  const notes = {reference: {kind: "skill", skillID: "notes"}, content: "Notes guide", instructionStatus: "current"};
  const inventory = {session: "Review", mode: "code", tools: ["builtin_browser_open"]};
  const pluginKey = "plugin_skill:browser";
  const skillKey = "skill:notes";
  const invoke = async (action, input) => {
    if (action === "connect") return {credential: "private"};
    if (action === "tools") {
      if (input.namesOnly) return inventory;
      if (input.query) return {matches: [{name: input.query}], instructions: {[pluginKey]: browser}};
      return {...inventory, instructions: {[pluginKey]: browser, [skillKey]: notes}, projectInstructions: rules};
    }
    if (action === "begin") return {turnID: "turn", projectInstructions: rules};
    if (action === "end") return {status: "completed"};
    assert.equal(action, "call");
    if (input.tool === "builtin_plugin_load" || input.tool === "builtin_skill_read") {
      const guide = input.tool === "builtin_plugin_load" ? browser : notes;
      return {content: [{type: "text", text: JSON.stringify({...guide, ok: true, alreadyLoaded: true})}]};
    }
    return {content: [{type: "text", text: "business result"}], projectInstructions: rules,
      instructions: {[pluginKey]: browser, [skillKey]: notes}};
  };
  const router = createSessionRouter(home, invoke);
  let id = 0;
  const run = async (name, args) => {
    const {result} = await router.call({id: ++id, params: {name, arguments: args}}, {name: "Test"});
    assert.ok(!result.isError, result.content[0]?.text);
    return name === "pudding_session_call" ? result.content : JSON.parse(result.content[0].text);
  };
  const connection = await run("pudding_connect", {invite: "first"});
  const {bindingID} = connection;
  assert.deepEqual(connection, {...inventory, bindingID, nextStep: connection.nextStep});
  const lookup = {bindingID, query: "builtin_browser_open"};
  const firstDiscovery = await run("pudding_session_tools", lookup);
  const linkGuide = firstDiscovery.instructions["pudding:session-links"];
  assert.match(linkGuide.content, /\[title\]\(session:\/\/SESSION_ID\)/);
  assert.match(linkGuide.content, /does not send a message or start a task/);
  const linkInstructions = {"pudding:session-links": linkGuide};
  assert.deepEqual(firstDiscovery.instructions, {[pluginKey]: browser, ...linkInstructions});
  assert.equal((await run("pudding_session_tools", lookup)).instructions, undefined);
  const begin = {bindingID, task: "Read notes"};
  const {turnID, projectInstructions} = await run("pudding_turn_begin", begin);
  assert.equal(projectInstructions, rules);
  const execute = (tool, args) => run("pudding_session_call", {bindingID, turnID, tool, ...(args ? {arguments: args} : {})});
  const load = JSON.parse((await execute("builtin_plugin_load"))[0].text);
  assert.ok(load.alreadyLoaded && load.instructionsUnchanged);
  assert.match(load.nextStep, /refresh=true/);
  assert.equal(load.content, undefined);
  assert.equal(JSON.parse((await execute("builtin_plugin_load", {plugin_id: "browser", skill_id: "browser"}))[0].text).content, browser.content);
  assert.equal(JSON.parse((await execute("builtin_skill_read"))[0].text).content, notes.content);
  const reread = await execute("builtin_skill_read");
  assert.equal(reread.length, 1);
  assert.equal(JSON.parse(reread[0].text).content, notes.content);
  assert.deepEqual(await execute("builtin_browser_open"), [{type: "text", text: "business result"}]);
  browser.content = "Revised browser guide";
  assert.equal(JSON.parse((await execute("builtin_plugin_load"))[0].text).content, browser.content);
  assert.equal((await execute("builtin_browser_open")).length, 1);
  rules = "Rules after directory approval";
  assert.deepEqual(JSON.parse((await execute("builtin_request_capability"))[1].text), {projectInstructions: rules});
  await run("pudding_turn_end", {bindingID, turnID});
  assert.equal((await run("pudding_turn_begin", begin)).projectInstructions, undefined);
  assert.deepEqual((await run("pudding_session_tools", {...lookup, refresh: true})).instructions, {[pluginKey]: browser, ...linkInstructions});
  notes.content = "Revised notes";
  const restored = await run("pudding_session_tools", {bindingID, refresh: true});
  assert.deepEqual(restored.instructions, {[pluginKey]: browser, [skillKey]: notes, ...linkInstructions});
  assert.equal(restored.projectInstructions, rules);
  assert.equal((await execute("builtin_browser_open")).length, 1);
  const second = await run("pudding_connect", {invite: "second"});
  assert.deepEqual((await run("pudding_session_tools", {bindingID: second.bindingID})).instructions, restored.instructions);
  // A saved binding can resume with an ordinary tool call, without initializing
  // or connecting again. It still receives the current navigation-only rule.
  const resumed = createSessionRouter(home, invoke);
  const resumedCall = () => resumed.call({id: ++id, params: {name: "pudding_session_call", arguments: {
    bindingID, turnID, tool: "builtin_browser_open",
  }}}, {name: "Test"});
  const resumedResult = (await resumedCall()).result;
  assert.deepEqual(resumedResult.content[0], {type: "text", text: "business result"});
  const currentLinks = resumedResult.content.slice(1).map(block => JSON.parse(block.text))
    .find(block => block.source === "pudding:session-links");
  assert.deepEqual(currentLinks.instructions, linkGuide);
  assert.equal((await resumedCall()).result.content.length, 1);
});

test("session call merges instructions and projectInstructions into JSON object results as a single text block", async t => {
  const { createSessionRouter } = require("../session-mcp.cjs");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-mcp-merge-"));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const guide = {name: "Browser", content: "Use observe first"};
  const rules = "Keep changes scoped";
  const invoke = async (action) => {
    if (action === "connect") return {credential: "private"};
    if (action === "call") {
      return {
        content: [
          {type: "text", text: JSON.stringify({ok: true, url: "https://example.test"})},
          {type: "image", mimeType: "image/png", data: "AAAA"},
        ],
        instructions: {"plugin_skill:browser": guide},
        projectInstructions: rules,
      };
    }
    return {ok: true};
  };
  const router = createSessionRouter(home, invoke);
  const connected = await router.call({id: 1, params: {name: "pudding_connect", arguments: {invite: "inv"}}}, {name: "Test"});
  const {bindingID} = JSON.parse(connected.result.content[0].text);
  const called = await router.call({
    id: 2,
    params: {name: "pudding_session_call", arguments: {bindingID, turnID: "turn", tool: "builtin_browser_observe"}},
  }, {name: "Test"});
  const textBlocks = called.result.content.filter(block => block.type === "text");
  assert.equal(textBlocks.length, 1, "JSON tool results must remain a single text block");
  assert.equal(called.result.content.filter(block => block.type === "image").length, 1);
  const parsed = JSON.parse(textBlocks.map(block => block.text).join("\n"));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.url, "https://example.test");
  assert.equal(parsed.projectInstructions, rules);
  assert.deepEqual(parsed.instructions["plugin_skill:browser"], guide);
  assert.ok(parsed.instructions["pudding:session-links"]);
});

test("browser calls omit inline tab icons and preserve page data and screenshot blocks", async t => {
  const { createSessionRouter } = require("../session-mcp.cjs");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-mcp-tabs-"));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const icon = "data:image/png;base64," + "AAAA".repeat(512);
  const inline = {id: "first", title: "Docs", faviconURL: icon};
  const link = {id: "second", faviconURL: "https://example.test/favicon.ico"};
  const visible = {id: inline.id, title: inline.title};
  const pageData = {faviconURL: icon};
  const image = {type: "image", mimeType: "image/png", data: "test-image"};
  let content;
  const router = createSessionRouter(home, async action => {
    if (action === "connect") return {credential: "private"};
    if (action === "tools") return {tools: []};
    return {content};
  });
  let id = 0;
  const call = async (name, args) => (await router.call({id: ++id, params: {name, arguments: args}}, {name: "Test"})).result;
  const connection = await call("pudding_connect", {invite: "once"});
  const {bindingID} = JSON.parse(connection.content[0].text);
  for (const [tool, result, expected] of [
    ["builtin_browser_status", {tabs: [inline, link]}, {tabs: [visible, link]}],
    ["builtin_browser_screenshot", {tab: inline, observationID: "shot"}, {tab: visible, observationID: "shot"}],
    ["builtin_browser_observe", {observation: {tab: inline, text: icon}}, {observation: {tab: visible, text: icon}}],
    ["builtin_browser_click", {action: {tab: inline, result: pageData}}, {action: {tab: visible, result: pageData}}],
  ]) {
    content = [{type: "text", text: JSON.stringify(result)}];
    if (tool === "builtin_browser_screenshot") content.push(image);
    const reply = await call("pudding_session_call", {bindingID, turnID: "turn", tool});
    assert.ok(!reply.isError);
    const parsed = JSON.parse(reply.content[0].text);
    if (tool === "builtin_browser_status") {
      assert.equal(reply.content.length, 1);
      const { instructions: guidance, ...payload } = parsed;
      assert.deepEqual(payload, expected);
      assert.match(guidance["pudding:session-links"].content, /session:\/\/SESSION_ID/);
    } else {
      assert.deepEqual(parsed, expected);
      assert.deepEqual(reply.content.slice(1), tool === "builtin_browser_screenshot" ? [image] : []);
    }
  }
});

test("an invitation cannot leave a bound agent when Desktop cannot save its credential", async t => {
  const { createSessionRouter } = require("../session-mcp.cjs");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-binding-save-"));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const folder = path.join(home, "data", "mcp-session-bindings");
  const writeFile = fs.writeFile.bind(fs);
  let failOnCreate = true;
  t.mock.method(fs, "writeFile", async (filename, ...args) => {
    if (path.dirname(filename) === folder && (failOnCreate || args[1].flag === "w")) throw Object.assign(new Error("Disk full"), {code: "ENOSPC"});
    return writeFile(filename, ...args);
  });
  const actions = [];
  const router = createSessionRouter(home, async (action, _input, credential) => {
    actions.push(action);
    if (action === "connect") {
      assert.match(credential, /^[0-9a-f]{64}$/);
      const [file] = await fs.readdir(folder);
      assert.equal(JSON.parse(await fs.readFile(path.join(folder, file), "utf8")).credential, credential);
      return { credential: "test-credential" };
    }
    assert.equal(credential, "test-credential");
    return { ok: true };
  });
  const reply = await router.call({id: 1, params: {name: "pudding_connect", arguments: {invite: "once"}}}, {name: "test-client"});
  assert.equal(reply.result.isError, true);
  assert.match(reply.result.content[0].text, /invitation was not used/i);
  assert.deepEqual(actions, []);
  assert.deepEqual(await fs.readdir(folder), []);
  // A previous daemon chooses its own credential, requiring a second write.
  failOnCreate = false;
  const legacy = await router.call({id: 2, params: {name: "pudding_connect", arguments: {invite: "once"}}}, {name: "test-client"});
  assert.equal(legacy.result.isError, true);
  assert.match(legacy.result.content[0].text, /disconnected/i);
  assert.deepEqual(actions, ["connect", "disconnect"]);
  assert.deepEqual(await fs.readdir(folder), []);
});

test("external stable conversationIDs bind without leaking filenames, preserve bindings on failed rebind and survive compaction", async t => {
  const { createHash } = require("node:crypto");
  const { createSessionRouter } = require("../session-mcp.cjs");
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-mcp-stable-id-"));
  t.after(() => fs.rm(home, {recursive: true, force: true}));
  const folder = path.join(home, "data", "mcp-session-bindings");
  const pluginKey = "plugin_skill:browser";
  const guide = {reference: {kind: "plugin_skill", pluginID: "browser", skillID: "browser"}, content: "Browser guide", instructionStatus: "current"};
  const credentials = new Map([["invite-uuid-1", "cred-uuid-1"], ["invite-uuid-2", "cred-uuid-2"], ["invite-uuid-3", "cred-uuid-3"], ["invite-gemini", "cred-gemini"]]);
  const seenCredentials = [];
  const disconnectedCredentials = [];
  const router = createSessionRouter(home, async (action, input, credential) => {
    if (action === "connect") {
      if (input.invite === "invite-fail") throw new Error("Invitation expired");
      return {credential: credentials.get(input.invite) ?? credential};
    }
    if (action === "disconnect") {
      disconnectedCredentials.push(credential);
      if (credential === "cred-uuid-2") throw new Error("This binding is no longer available");
      return {ok: true};
    }
    seenCredentials.push({action, credential});
    if (action === "tools") return {session: "Stable", mode: "chat", tools: ["builtin_browser_open"], matches: [{name: "builtin_browser_open"}], instructions: {[pluginKey]: guide}};
    if (action === "begin") return {turnID: "turn-stable"};
    if (action === "call") return {content: [{type: "text", text: JSON.stringify({ok: true})}], instructions: {[pluginKey]: guide}};
    return {status: "completed"};
  });
  assert.match(router.instructions, /conversationID/);
  assert.match(router.instructions, /refresh: true/);
  assert.match(router.instructions, /pudding_session_status/);

  let id = 0;
  const call = (name, args) => router.call({id: ++id, params: {name, arguments: args}}, {name: "Host"});
  const run = async (name, args) => {
    const {result} = await call(name, args);
    assert.ok(!result.isError, result.content[0]?.text);
    return JSON.parse(result.content[0].text);
  };

  for (const invalidID of ["default", "my-conversation-id", "0000000000000000", "agent_" + "a".repeat(48), "ext_" + "a".repeat(64), "../secret-12345678"]) {
    const reply = await call("pudding_connect", {invite: "invite-uuid-1", conversationID: invalidID});
    assert.equal(reply.result.isError, true, invalidID);
    assert.ok(!reply.result.content[0].text.includes(invalidID), "must not echo invalid conversationID");
    assert.match(reply.result.content[0].text, /Field "conversationID"/);
  }
  const badBinding = await call("pudding_session_status", {bindingID: "../secret-12345678"});
  assert.equal(badBinding.result.isError, true);
  assert.ok(!badBinding.result.content[0].text.includes("../secret-12345678"));

  const antigravityID = "29beac6e-60bc-46ca-9350-209222ec903f";
  const geminiID = "c_9f8a7b6c5d4e3f2a1b0c9d8e";
  const expectedFile = val => "ext_" + createHash("sha256").update(val).digest("hex") + ".json";

  const first = await run("pudding_connect", {invite: "invite-uuid-1", conversationID: antigravityID});
  assert.equal(first.bindingID, antigravityID);
  const second = await run("pudding_connect", {invite: "invite-gemini", conversationID: geminiID});
  assert.equal(second.bindingID, geminiID);
  assert.deepEqual((await fs.readdir(folder)).sort(), [expectedFile(antigravityID), expectedFile(geminiID)].sort());

  const initialTools = await run("pudding_session_tools", {bindingID: antigravityID, query: "builtin_browser_open"});
  const linkGuide = initialTools.instructions["pudding:session-links"];
  assert.match(linkGuide.content, /session:\/\/SESSION_ID/);
  const expectedGuides = {[pluginKey]: guide, "pudding:session-links": linkGuide};
  assert.deepEqual(initialTools.instructions, expectedGuides);
  const {turnID} = await run("pudding_turn_begin", {bindingID: antigravityID, task: "Use browser"});
  const callReply = await call("pudding_session_call", {bindingID: antigravityID, turnID, tool: "builtin_browser_open"});
  assert.equal(callReply.result.content.length, 1);

  const failedRebind = await call("pudding_connect", {invite: "invite-fail", conversationID: antigravityID});
  assert.equal(failedRebind.result.isError, true);
  assert.deepEqual(disconnectedCredentials, []);
  assert.equal((await run("pudding_session_tools", {bindingID: antigravityID, query: "builtin_browser_open"})).instructions, undefined);
  assert.equal(seenCredentials.at(-1).credential, "cred-uuid-1");

  const rebound = await run("pudding_connect", {invite: "invite-uuid-2", conversationID: antigravityID});
  assert.equal(rebound.bindingID, antigravityID);
  assert.deepEqual(disconnectedCredentials, ["cred-uuid-1"]);
  assert.deepEqual((await fs.readdir(folder)).sort(), [expectedFile(antigravityID), expectedFile(geminiID)].sort());
  const reboundTools = await run("pudding_session_tools", {bindingID: antigravityID, query: "builtin_browser_open"});
  assert.deepEqual(reboundTools.instructions, expectedGuides);
  assert.equal(seenCredentials.at(-1).credential, "cred-uuid-2");

  const sameSessionRebind = await run("pudding_connect", {invite: "invite-uuid-3", conversationID: antigravityID});
  assert.equal(sameSessionRebind.bindingID, antigravityID);
  assert.deepEqual(disconnectedCredentials, ["cred-uuid-1", "cred-uuid-2"]);
  assert.equal((await run("pudding_session_tools", {bindingID: antigravityID, query: "builtin_browser_open"})).session, "Stable");
  assert.equal(seenCredentials.at(-1).credential, "cred-uuid-3");

  const geminiTools = await run("pudding_session_tools", {bindingID: geminiID, query: "builtin_browser_open"});
  assert.deepEqual(geminiTools.instructions, expectedGuides);
  assert.equal(seenCredentials.at(-1).credential, "cred-gemini");
});
