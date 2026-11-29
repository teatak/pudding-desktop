const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { WidgetMCPServer } = require("../widget-mcp-server.cjs");

const fixtureChildren = new Map();
async function stopChild(child) {
  if(child.exitCode!==null || child.signalCode!==null) return;
  const exited=once(child,"exit");child.kill();await exited;
}

async function fixture(t, handler) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-participant-identity-"));
  await fs.writeFile(path.join(home, "heartbeat.cjs"), `const interval=global.setInterval;global.setInterval=(fn,ms,...args)=>interval(fn,ms===20000?50:ms,...args);`);
  const actors = [], requests = [];
  const server = new WidgetMCPServer({home, dispatch: async (request, signal) => {
    actors.push(request.externalID);
    requests.push(request);
    if (handler) return handler(request, signal);
    return request.method === "tools/list" ? {tools:[
      {name:"widget_targets",inputSchema:{type:"object",properties:{}}},
      {name:"widget_observe",inputSchema:{type:"object",properties:{targetID:{type:"string"}},required:["targetID"]}},
      {name:"widget_invoke",inputSchema:{type:"object",properties:{}}},
      {name:"widget_wait",inputSchema:{type:"object",properties:{}}},
    ]} : {content:[{type:"text",text:JSON.stringify({actor:request.externalID})}]};
  }});
  await server.start();
  const children = new Set();fixtureChildren.set(home, children);
  t.after(async () => {
    // Stop keepalive readers before the server replaces its identity records on Windows.
    for(const child of children) await stopChild(child);
    fixtureChildren.delete(home);
    await server.stop();await fs.rm(home,{recursive:true,force:true});
  });
  return {home,server,actors,requests};
}
function adapter(t, home, {identity, clientName="Gemini Desktop", thread, displayName, fastHeartbeat=false} = {}) {
  const env = {...process.env};
  delete env.CODEX_THREAD_ID;
  delete env.PUDDING_WIDGET_MCP_FILE;
  delete env.PUDDING_WIDGET_MCP_IDENTITY;
  if (thread) env.CODEX_THREAD_ID=thread;
  const args = [...(fastHeartbeat ? ["--require", path.join(home,"heartbeat.cjs")] : []), path.join(home,"mcp/widget-mcp-client.cjs")];
  if (identity) args.push("--identity",identity);
  if (displayName) args.push("--name",displayName);
  const child=spawn(process.execPath,args,{env,stdio:["pipe","pipe","pipe"]});
  const pending=new Map();
  let sequence=0, errors="";
  child.stderr.on("data",data=>{errors+=data;});
  readline.createInterface({input:child.stdout}).on("line",line=>{
    const result=JSON.parse(line), item=pending.get(result.id);
    if (item) {clearTimeout(item.timer);pending.delete(result.id);item.resolve(result);}
  });
  child.on("exit",()=>{
    for (const item of pending.values()) {clearTimeout(item.timer);item.reject(new Error("Adapter exited: "+errors));}
    pending.clear();
  });
  fixtureChildren.get(home).add(child);
  t.after(()=>stopChild(child));
  const send=(method,params)=>new Promise((resolve,reject)=>{
    const id=++sequence;
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error("MCP reply timeout: "+method+" "+errors));},5000);
    pending.set(id,{resolve,reject,timer});
    child.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");
  });
  return {
    child,send,errors:()=>errors,lastID:()=>sequence,
    notify:(method,params)=>child.stdin.write(JSON.stringify({jsonrpc:"2.0",method,params})+"\n"),
    initialize:()=>send("initialize",{protocolVersion:"2025-06-18",clientInfo:{name:clientName,version:"test"},capabilities:{}}),
    call:(name,args={})=>send("tools/call",{name,arguments:args}),
    close:async()=>{const exited=once(child,"exit");child.stdin.end();await exited;},
  };
}
function data(reply) {
  assert.equal(reply.error,undefined,JSON.stringify(reply.error));
  assert.notEqual(reply.result.isError,true,JSON.stringify(reply.result));
  return JSON.parse(reply.result.content[0].text);
}
async function record(home, participantID) {
  const file=path.join(home,"mcp/widget-identities",`${participantID}.json`);
  return {file,value:JSON.parse(await fs.readFile(file,"utf8")),stat:await fs.stat(file)};
}
function failure(reply, pattern) {
  assert.ok(reply.error || reply.result?.isError,JSON.stringify(reply));
  assert.match(reply.error?.message || reply.result.content[0].text,pattern);
}
const participant = (server,id) => [...server.clients.values()].find(client=>client.externalID===id);

test("two conversations share one STDIO configuration without sharing players, profiles or actors",async t=>{
  const {home,server,requests}=await fixture(t);
  const a=adapter(t,home);
  const initialized=await a.initialize();
  assert.match(initialized.result.instructions,/participantID/);
  assert.doesNotMatch(initialized.result.instructions,/resumeToken/);
  assert.deepEqual(server.listClients(),[]);
  const [first,second]=await Promise.all([a.call("widget_join"),a.call("widget_join")]).then(replies=>replies.map(data));
  assert.notEqual(first.participantID,second.participantID);
  assert.equal(server.listClients().length,2);
  for(const [player,model,provider] of [[first,"Gemini Example","google"],[second,"GPT Example","openai"]]){
    const participantID=player.participantID;
    assert.equal(player.resumeToken,undefined);
    data(await a.call("widget_set_profile",{participantID,model,provider}));
    assert.equal(data(await a.call("widget_observe",{participantID,targetID:"board"})).actor,participantID);
    assert.equal(data(await a.call("widget_invoke",{participantID,name:"placeStone"})).actor,participantID);
    assert.equal(data(await a.call("widget_join",{participantID})).participantID,participantID);
    const saved=await record(home,participantID);
    assert.match(saved.value.resumeToken,/^[a-f0-9]{64}$/);
    assert.equal(saved.value.participantID,participantID);
    assert.ok(!JSON.stringify(player).includes(saved.value.resumeToken));
    if(process.platform!=="win32"){
      assert.equal(saved.stat.mode&0o777,0o600);
      assert.equal((await fs.stat(path.dirname(saved.file))).mode&0o777,0o700);
    }
  }
  const profiles=new Map(server.listClients().map(client=>[client.id,client.profile.model]));
  assert.equal(profiles.get(first.participantID),"Gemini Example");
  assert.equal(profiles.get(second.participantID),"GPT Example");
  for(const request of requests) assert.equal(request.params.arguments?.participantID,undefined,"routing IDs never leak into widget business inputs");
  const tools=(await a.send("tools/list",{})).result.tools;
  const join=tools.find(tool=>tool.name==="widget_join");
  assert.deepEqual(Object.keys(join.inputSchema.properties),["model","provider","participantID"]);
  for(const tool of tools.filter(tool=>["widget_wait","widget_set_profile","widget_disconnect"].includes(tool.name)))
    assert.ok(tool.inputSchema.required.includes("participantID"));
  assert.ok(!tools.find(tool=>tool.name==="widget_observe").inputSchema.required.includes("participantID"));
  assert.equal(a.errors(),"");
});

test("same app, configuration and thread hints never silently merge players or claim an old one",async t=>{
  const {home,server}=await fixture(t);
  const options={identity:"old-shared-slot",clientName:"codex-mcp-client",thread:"same-thread",displayName:"Shared"};
  const a=adapter(t,home,options),b=adapter(t,home,options);
  await Promise.all([a.initialize(),b.initialize()]);
  const [first,second]=await Promise.all([a.call("widget_join"),b.call("widget_join")]).then(replies=>replies.map(data));
  assert.notEqual(first.participantID,second.participantID);
  assert.ok(server.listClients().every(client=>client.connected));
  const third=adapter(t,home,options);await third.initialize();
  assert.equal(server.listClients().length,2,"initialization does not claim any saved player");
  assert.equal(data(await third.call("widget_join",{participantID:first.participantID})).participantID,first.participantID);
  assert.equal(server.listClients().length,2);
  assert.equal(data(await b.call("widget_observe",{participantID:second.participantID})).actor,second.participantID,"restoring A leaves B usable");
  assert.match(a.errors(),/no longer used/);
});

test("join carries the profile through STDIO and recovery without another profile call or new player",async t=>{
  const {home,server,requests}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  failure(await a.call("widget_join",{model:"Incomplete"}),/both model/);
  assert.equal(server.listClients().length,0);
  const first=data(await a.call("widget_join",{model:"GPT Example",provider:"OpenAI"}));
  assert.deepEqual(first.profile,{model:"GPT Example",provider:"openai"});
  assert.equal(first.resumeToken,undefined);
  assert.equal(server.listClients()[0].profile.model,"GPT Example");
  assert.equal(requests.length,0,"joining never calls readiness or another widget interface");
  await a.close();
  const b=adapter(t,home);await b.initialize();
  const restored=data(await b.call("widget_join",{participantID:first.participantID,model:"GPT Updated",provider:"openai"}));
  assert.equal(restored.participantID,first.participantID);
  assert.equal(restored.profile.model,"GPT Updated");
  assert.equal(restored.resumeToken,undefined);
  assert.equal(server.listClients().length,1);
  assert.equal(data(await b.call("widget_join",{participantID:first.participantID})).profile.model,"GPT Updated");
  await b.call("widget_set_profile",{participantID:first.participantID,model:"GPT Later",provider:"openai"});
  assert.equal(data(await b.call("widget_join",{participantID:first.participantID})).profile.model,"GPT Later");
});

test("EOF recovery restores only explicit IDs, with profiles and the original activity actors",async t=>{
  const {home,server}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const first=data(await a.call("widget_join")),second=data(await a.call("widget_join"));
  await a.call("widget_set_profile",{participantID:first.participantID,model:"Gemini Example",provider:"google"});
  await a.close();
  assert.ok(server.listClients().every(client=>!client.connected));
  const b=adapter(t,home);await b.initialize();
  assert.ok(server.listClients().every(client=>!client.connected),"no implicit recovery based on app name");
  const restored=await Promise.all(Array.from({length:3},()=>b.call("widget_observe",{participantID:first.participantID}))).then(replies=>replies.map(data));
  assert.ok(restored.every(reply=>reply.actor===first.participantID));
  assert.equal(server.listClients().find(client=>client.id===second.participantID).connected,false);
  assert.equal(server.listClients()[0].profile.model,"Gemini Example");
  assert.equal(data(await b.call("widget_wait",{participantID:second.participantID})).actor,second.participantID);
  assert.equal(server.listClients().length,2);
  assert.equal(server.resumeTokens.size,2);
  assert.equal(server.clients.size,3,"one discovery channel and one channel per restored player");
});

test("ordinary widgets stay usable without joining; participation calls require a public ID, never a model token",async t=>{
  const {home,server}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  for(const name of ["widget_targets","widget_observe","widget_invoke"]) data(await a.call(name));
  for(const name of ["widget_wait","widget_set_profile","widget_disconnect"]) failure(await a.call(name),/participantID is required/);
  assert.deepEqual(server.listClients(),[]);
  const first=data(await a.call("widget_join"));
  const saved=await record(home,first.participantID);
  failure(await a.call("widget_join",{resumeToken:saved.value.resumeToken}),/credentials are managed by the bridge/);
  for(const participantID of ["../../widget-mcp",null,42,"external-invalid"])
    failure(await a.call("widget_wait",{participantID}),/participantID returned by widget_join/);
  assert.equal(server.listClients().length,1);
});

test("cancellation and leaving one player do not cancel the other conversation's pending wait",async t=>{
  const pending=new Map();
  const {home,server}=await fixture(t,(request,signal)=>new Promise((resolve,reject)=>{
    pending.set(request.externalID,resolve);
    signal.addEventListener("abort",()=>{pending.delete(request.externalID);reject(signal.reason);},{once:true});
  }));
  const a=adapter(t,home);await a.initialize();
  const first=data(await a.call("widget_join")),second=data(await a.call("widget_join"));
  const waitingA=a.call("widget_wait",{participantID:first.participantID}),cancelID=a.lastID();
  const waitingB=a.call("widget_wait",{participantID:second.participantID});
  for(let count=0;pending.size<2 && count<100;count++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(pending.size,2);
  a.notify("notifications/cancelled",{requestId:cancelID});
  failure(await waitingA,/cancelled/);
  assert.ok(pending.has(second.participantID));
  data(await a.call("widget_disconnect",{participantID:first.participantID}));
  assert.deepEqual(server.listClients().map(client=>client.id),[second.participantID]);
  assert.ok(pending.has(second.participantID));
  pending.get(second.participantID)({content:[{type:"text",text:JSON.stringify({actor:second.participantID})}]});
  assert.equal(data(await waitingB).actor,second.participantID);
  const left=await record(home,first.participantID);assert.equal(left.value.removed,true);
});

test("manual removal and explicit leave revoke only their player; old IDs never silently rejoin",async t=>{
  const {home,server}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const survivor=data(await a.call("widget_join"));
  for(const mode of ["remove","leave"]){
    const first=data(await a.call("widget_join"));
    if(mode==="remove") server.removeClient(first.participantID);
    else data(await a.call("widget_disconnect",{participantID:first.participantID}));
    for(const name of ["widget_join","widget_wait","widget_set_profile","widget_observe","widget_invoke","widget_disconnect"])
      failure(await a.call(name,{participantID:first.participantID}),/left, was removed/);
    assert.equal(data(await a.call("widget_observe",{participantID:survivor.participantID})).actor,survivor.participantID);
    const next=data(await a.call("widget_join"));
    assert.notEqual(next.participantID,first.participantID);
    data(await a.call("widget_disconnect",{participantID:next.participantID}));
  }
  assert.deepEqual(server.listClients().map(client=>client.id),[survivor.participantID]);
});

test("crashed shared adapters recover A independently and never replay an uncertain widget action",async t=>{
  const {home,server,requests}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const first=data(await a.call("widget_join")),second=data(await a.call("widget_join"));
  data(await a.call("widget_invoke",{participantID:first.participantID,name:"placeStone"}));
  const calls=requests.length;
  const exited=once(a.child,"exit");a.child.kill("SIGKILL");await exited;
  const b=adapter(t,home);await b.initialize();
  await b.call("widget_join",{participantID:first.participantID});
  assert.equal(requests.length,calls,"recovery never replays a business operation");
  assert.equal(server.listClients().length,2);
  assert.equal(participant(server,second.participantID).sessionID!==participant(server,first.participantID).sessionID,true);
  await b.call("widget_join",{participantID:second.participantID});
  assert.equal(requests.length,calls);
});

test("expired participant channels recover on the next call without auto-retrying a mutating call",async t=>{
  const {home,server,requests}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const first=data(await a.call("widget_join")),second=data(await a.call("widget_join"));
  server.disconnect(participant(server,first.participantID).sessionID);
  failure(await a.call("widget_invoke",{participantID:first.participantID,name:"placeStone"}),/HTTP 404/);
  assert.equal(requests.length,0);
  assert.equal(data(await a.call("widget_observe",{participantID:first.participantID})).actor,first.participantID);
  assert.equal(data(await a.call("widget_wait",{participantID:second.participantID})).actor,second.participantID);
  assert.equal(server.listClients().length,2);
});

test("a running adapter recovers idle participant channels without replaying tools or replacing identities",async t=>{
  const {home,server,requests}=await fixture(t);
  const a=adapter(t,home,{fastHeartbeat:true});await a.initialize();
  const first=data(await a.call("widget_join")),second=data(await a.call("widget_join"));
  const waitFor=async check=>{
    const deadline=Date.now()+3000;
    while(!check()) {
      assert.ok(Date.now()<deadline,"heartbeat recovery timed out: "+a.errors());
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  };
  server.disconnect(participant(server,first.participantID).sessionID);
  await waitFor(()=>server.listClients().find(client=>client.id===first.participantID)?.connected);
  assert.equal(server.listClients().length,2);
  assert.equal(requests.length,0,"background recovery does not invoke tools or awaken players");
  assert.equal(data(await a.call("widget_observe",{participantID:first.participantID})).actor,first.participantID);
  assert.equal(data(await a.call("widget_wait",{participantID:second.participantID})).actor,second.participantID);
  const calls=requests.length;
  await server.removeClient(first.participantID);
  await waitFor(()=>server.listClients().length===1);
  await new Promise(resolve=>setTimeout(resolve,150));
  assert.equal(server.listClients().length,1,"explicit removal is never undone by keepalive");
  assert.equal(requests.length,calls);
});

test("Pudding restart revokes old IDs while ordinary discovery and explicit fresh joining remain available",async t=>{
  const {home,server}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const first=data(await a.call("widget_join"));
  const saved=await record(home,first.participantID);await a.close();
  await server.stop();await fs.writeFile(saved.file,JSON.stringify(saved.value));await server.start();
  const b=adapter(t,home);await b.initialize();
  failure(await b.call("widget_join",{participantID:first.participantID}),/previous Pudding instance/);
  assert.equal(server.listClients().length,0);
  data(await b.call("widget_targets"));
  assert.notEqual(data(await b.call("widget_join")).participantID,first.participantID);
});

test("missing, corrupted or mismatched recovery records never create a replacement or claim another player",async t=>{
  const {home,server}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const first=data(await a.call("widget_join")),other=data(await a.call("widget_join"));
  const saved=await record(home,first.participantID),others=await record(home,other.participantID);
  await a.close();const b=adapter(t,home);await b.initialize();
  const otherOwner=server.resumeTokens.get(others.value.resumeToken);
  for(const value of [undefined,"broken json",JSON.stringify(others.value),JSON.stringify({...saved.value,resumeToken:others.value.resumeToken}),JSON.stringify({...saved.value,resumeToken:"invalid"}),JSON.stringify({...saved.value,resumeToken:"0".repeat(64)})]){
    if(value===undefined) await fs.rm(saved.file);else await fs.writeFile(saved.file,value);
    failure(await b.call("widget_join",{participantID:first.participantID}),/recovery record|left, was removed|recovery failed/);
    assert.equal(server.listClients().length,2);
    assert.equal(server.resumeTokens.get(others.value.resumeToken),otherOwner,"a mismatched record cannot replace another player's channel");
  }
  await fs.writeFile(saved.file,JSON.stringify(saved.value));
  assert.equal(data(await b.call("widget_join",{participantID:first.participantID})).participantID,first.participantID);
  assert.equal(server.listClients().length,2);
});

test("identity persistence failure leaves no player, and a later explicit join can succeed",async t=>{
  const {home,server}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const disk=require("node:fs"),write=disk.writeFileSync;
  const failing=t.mock.method(disk,"writeFileSync",(file,...args)=>{
    if(String(file).includes("widget-identities")) throw Object.assign(new Error("simulated full disk"),{code:"ENOSPC"});
    return write(file,...args);
  });
  failure(await a.call("widget_join"),/Could not save widget Agent identity/);
  assert.equal(server.listClients().length,0);assert.equal(server.resumeTokens.size,0);
  failing.mock.restore();
  data(await a.call("widget_join"));assert.equal(server.listClients().length,1);
});

test("cancellation received while resolving a player prevents dispatch of its business action",async t=>{
  const {home,requests}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const first=data(await a.call("widget_join"));await a.close();
  const b=adapter(t,home);await b.initialize();
  const pending=b.call("widget_invoke",{participantID:first.participantID,name:"placeStone"});
  b.notify("notifications/cancelled",{requestId:b.lastID()});
  failure(await pending,/cancelled/);
  assert.equal(requests.length,0);
  assert.equal(data(await b.call("widget_observe",{participantID:first.participantID})).actor,first.participantID);
});

test("a full fifteen-player configuration has room to recover after its shared process crashes",async t=>{
  const {home,server}=await fixture(t);
  const a=adapter(t,home);await a.initialize();
  const players=[];
  for(let i=0;i<15;i++) players.push(data(await a.call("widget_join")).participantID);
  const exited=once(a.child,"exit");a.child.kill("SIGKILL");await exited;
  const b=adapter(t,home);await b.initialize();
  for(const participantID of players) assert.equal(data(await b.call("widget_join",{participantID})).participantID,participantID);
  assert.equal(server.listClients().length,15);
  assert.equal(server.resumeTokens.size,15);
});
