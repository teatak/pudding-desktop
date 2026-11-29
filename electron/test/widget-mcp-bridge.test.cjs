const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { WidgetMCPServer } = require("../widget-mcp-server.cjs");
const { createWidgetMCPBridge } = require("../widget-mcp-bridge.cjs");

test("MCP IPC survives in-page navigation, binds replies to its renderer and cancels on reload", async t => {
  let server;
  t.mock.method(WidgetMCPServer.prototype,"start",function () { server=this; });
  t.mock.method(WidgetMCPServer.prototype,"stop",async function () {});
  const handlers = new Map();
  const ipcMain = {handle:(name,handler) => handlers.set(name,handler)};
  const owner = new EventEmitter();
  owner.mainFrame = {};
  owner.isDestroyed = () => false;
  const sent = [];
  owner.send = (channel,payload) => sent.push({channel,payload});
  const event = {sender:owner,senderFrame:owner.mainFrame};
  const call = (name,...args) => handlers.get(`pudding:widget-mcp:${name}`)(event,...args);
  const bridge = createWidgetMCPBridge({ipcMain,home:"/unused",assertTrustedSender:()=>{}});
  await bridge.start();
  const changes = t.mock.method(server, "widgetToolsChanged", () => {});
  t.after(()=>bridge.stop());
  call("subscribe");
  assert.equal(changes.mock.callCount(), 1);
  owner.emit("did-start-navigation",{},"http://localhost/?session=x",true,true);
  assert.equal(changes.mock.callCount(), 1);
  const controller = new AbortController();
  const request = server.dispatch({externalID:"external-a",method:"tools/list",params:{}},controller.signal);
  const id = sent[0].payload.id;
  handlers.get("pudding:widget-mcp:respond")({sender:{mainFrame:event.senderFrame},senderFrame:event.senderFrame},{id,result:"forged"});
  call("respond",{id,result:{tools:[]}});
  assert.deepEqual(await request,{tools:[]});
  const cancelled = server.dispatch({externalID:"external-a",method:"tools/call",params:{}},controller.signal);
  controller.abort(new Error("cancelled"));
  await assert.rejects(cancelled,/cancelled/);
  assert.equal(sent.at(-1).channel,"pudding:widget-mcp:cancel");
  const inFlight = server.dispatch({externalID:"external-b",method:"tools/list",params:{}},new AbortController().signal);
  owner.emit("did-start-navigation",{},"http://localhost/",false,true);
  assert.equal(changes.mock.callCount(), 2);
  await assert.rejects(inFlight,/renderer disconnected/);
  await assert.rejects(server.dispatch({},new AbortController().signal),/main window/);
  call("subscribe");
  assert.throws(()=>handlers.get("pudding:widget-mcp:clients")({sender:owner,senderFrame:{}}),/Main frame/);
  owner.emit("destroyed");
  assert.equal(changes.mock.callCount(), 4);
  await assert.rejects(server.dispatch({},new AbortController().signal),/main window/);
});

test("MCP status reports live stdio connections, change notifications and persisted bindings", async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-mcp-bridge-status-"));
  const handlers = new Map();
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler) };
  const owner = new EventEmitter();
  owner.mainFrame = {};
  owner.isDestroyed = () => false;
  const trustedEvent = { sender: owner, senderFrame: owner.mainFrame };
  let statusEvents = 0;
  let notifyStatus;
  const nextStatus = () => new Promise(resolve => { notifyStatus = resolve; });
  const bridge = createWidgetMCPBridge({
    ipcMain, home, sessionCommand: async () => ({}), assertTrustedSender: () => {},
    onStatusChanged: () => { statusEvents++; notifyStatus?.(); notifyStatus = undefined; },
  });
  await bridge.start();
  t.after(async () => {
    await bridge.stop();
    await fs.rm(home, { recursive: true, force: true });
  });

  const readStatus = () => handlers.get("pudding:mcp:status")(trustedEvent);
  await assert.rejects(() => handlers.get("pudding:mcp:status")({ sender: owner, senderFrame: {} }), /Main frame/);
  assert.deepEqual(await readStatus(), { connectedCount: 0, hasBound: false });

  const bindingDir = path.join(home, "data", "mcp-session-bindings");
  await fs.mkdir(bindingDir, { recursive: true });
  await fs.writeFile(path.join(bindingDir, "notes.json"), "{}");
  assert.deepEqual(await readStatus(), { connectedCount: 0, hasBound: false });

  const descriptor = JSON.parse(await fs.readFile(path.join(home, "mcp", "widget-mcp.json"), "utf8"));
  const socket = await new Promise((resolve, reject) => {
    http.get(new URL("/mcp/stdio", descriptor.url), {
      headers: { connection: "Upgrade", upgrade: "pudding-stdio", authorization: "Bearer " + descriptor.token },
    }).on("upgrade", (_, stream) => resolve(stream)).on("response", res => reject(new Error(String(res.statusCode)))).on("error", reject);
  });
  t.after(() => socket.destroy());
  assert.equal(statusEvents, 1);
  assert.deepEqual(await readStatus(), { connectedCount: 1, hasBound: false });

  const extBinding = path.join(bindingDir, `ext_${"b".repeat(64)}.json`);
  await fs.writeFile(extBinding, JSON.stringify({ credential: "secret" }));
  assert.deepEqual(await readStatus(), { connectedCount: 1, hasBound: true });
  await fs.rm(extBinding);
  assert.deepEqual(await readStatus(), { connectedCount: 1, hasBound: false });

  await fs.writeFile(path.join(bindingDir, `agent_${"a".repeat(48)}.json`), JSON.stringify({ credential: "secret" }));
  assert.deepEqual(await readStatus(), { connectedCount: 1, hasBound: true });

  const disconnectEvent = nextStatus();
  socket.destroy();
  await disconnectEvent;
  assert.equal(statusEvents, 2);
  assert.deepEqual(await readStatus(), { connectedCount: 0, hasBound: true });
});
