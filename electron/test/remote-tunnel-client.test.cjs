const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setImmediate: tick } = require("node:timers/promises");
const { RemoteTunnelClient } = require("../remote-tunnel-client.cjs");
const { MAX_CHUNK, MAX_STREAMS, PROTOCOL } = require("../remote-access-policy.cjs");

class FakeWebSocket {
  constructor() { this.readyState = 1; this.bufferedAmount = 0; this.listeners = new Map(); this.frames = []; this.closed = []; }
  addEventListener(type, listener) { this.listeners.set(type, [...(this.listeners.get(type) || []), listener]); }
  emit(type, event = {}) { for (const listener of this.listeners.get(type) || []) listener(event); }
  message(frame) { this.emit("message", { data: JSON.stringify(frame) }); }
  send(data) { assert.equal(this.readyState, 1); this.frames.push(JSON.parse(data)); }
  close(code = 1000, reason = "") {
    // Match the native client API instead of accepting server-only codes.
    if (code !== 1000 && !(code >= 3000 && code <= 4999)) throw new DOMException("invalid code", "InvalidAccessError");
    if (this.readyState >= 2) return;
    this.closed.push({ code, reason }); this.readyState = 3; this.emit("close", { code });
  }
}
function connect(t, handle) {
  const requests = new Map();
  const client = new RemoteTunnelClient({ url: "https://relay.test", desktopID: "desktop", token: "connection-credential",
    WebSocketImpl: FakeWebSocket, handle: (req, res) => { requests.set(req.url, { req, res }); return handle?.(req, res); } });
  client.start();
  const socket = client.socket;
  socket.emit("open");
  assert.equal(socket.frames[0].type, "hello");
  socket.message({ type: "hello", protocol: PROTOCOL, desktopID: "desktop" });
  assert.equal(client.ready, true);
  t.after(() => client.stop());
  return { client, socket, requests };
}
function request(socket, id, path = `/${id}`) { socket.message({ type: "request", id, method: "POST", path, headers: {} }); }
const data = (id, value = "late") => ({ type: "request_data", id, data: Buffer.from(value).toString("base64") });
const lateFrames = [data("retired"), { type: "request_end", id: "retired" }, { type: "ack", id: "retired", direction: "response" }];

for (const connecting of [false, true]) test(`handshake timeout closes legally and reconnects (${connecting ? "connecting" : "open"})`, t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  class PendingWebSocket extends FakeWebSocket { constructor() { super(); this.readyState = connecting ? 0 : 1; } }
  const states = [];
  const client = new RemoteTunnelClient({ url: "https://relay.test", desktopID: "desktop", token: "credential", WebSocketImpl: PendingWebSocket, onState: state => states.push(state) });
  t.after(() => client.stop());
  client.start(); const first = client.socket;
  assert.doesNotThrow(() => t.mock.timers.tick(5000));
  assert.deepEqual(first.closed, [{ code: 4000, reason: "handshake timeout" }]);
  assert.equal(states.at(-1).error, "remote_relay_disconnected");
  t.mock.timers.tick(500);
  assert.notEqual(client.socket, first);
  client.socket.readyState = 1; client.socket.emit("open");
  client.socket.message({ type: "hello", protocol: PROTOCOL, desktopID: "desktop" });
  t.mock.timers.tick(5000);
  assert.equal(client.ready, true);
  assert.equal(client.socket.closed.length, 0, "successful hello cancels the handshake timeout");
});

test("invalid hello closes without an exception or retry loop", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const client = new RemoteTunnelClient({ url: "https://relay.test", desktopID: "desktop", token: "credential", WebSocketImpl: FakeWebSocket });
  t.after(() => client.stop());
  client.start(); const socket = client.socket;
  assert.doesNotThrow(() => socket.message({ type: "hello", protocol: PROTOCOL + 1, desktopID: "desktop" }));
  assert.equal(socket.closed[0].code, 4008);
  t.mock.timers.tick(30000);
  assert.equal(client.socket, socket);
  assert.equal(client.ready, false);
});

test("relay authentication rejection still stops retries, while stop clears a pending handshake", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { client, socket } = connect(t);
  socket.readyState = 3; socket.emit("close", { code: 1008 });
  t.mock.timers.tick(30000);
  assert.equal(client.socket, socket, "a received 1008 is still an authentication rejection");
  client.stop();
  client.start(); const pending = client.socket;
  client.stop(); t.mock.timers.tick(30000);
  assert.deepEqual(pending.closed, [{ code: 1000, reason: "" }]);
  assert.equal(client.socket, null);
});

for (const failure of ["timeout", "invalid hello"]) test(`native WebSocket: ${failure} closes with a supported client code`, { timeout: 10000 }, async t => {
  const { WebSocketServer } = require("../../web/node_modules/ws");
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  let client;
  t.after(async () => {
    client?.stop();
    for (const peer of server.clients) peer.terminate();
    await new Promise(resolve => server.close(resolve));
  });
  await new Promise(resolve => server.once("listening", resolve));
  const closed = new Promise(resolve => server.on("connection", peer => {
    peer.once("close", code => resolve(code));
    if (failure === "invalid hello") peer.send(JSON.stringify({ type: "hello", protocol: PROTOCOL + 1, desktopID: "desktop" }));
  }));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  client = new RemoteTunnelClient({ url: `http://127.0.0.1:${server.address().port}`, desktopID: "desktop", token: "fixture", handle: () => {} });
  client.start();
  if (failure === "timeout") {
    await new Promise((resolve, reject) => {
      client.socket.addEventListener("open", resolve, { once: true });
      client.socket.addEventListener("error", reject, { once: true });
    });
    assert.throws(() => client.socket.close(1008), { name: "InvalidAccessError" });
    assert.doesNotThrow(() => t.mock.timers.tick(5000));
  }
  assert.equal(await closed, failure === "timeout" ? 4000 : 4008);
  // Let the native client's close listener run after the peer receives the frame.
  await tick();
  assert.equal(client.ready, false);
  assert.equal(Boolean(client.retry), failure === "timeout");
});

for (const mode of ["cancel", "early response"]) for (const late of lateFrames) {
  test(`${mode}: late ${late.type} preserves the tunnel and another active stream`, async t => {
    const { client, socket, requests } = connect(t, (_req, res) => { if (_req.url === "/retired" && mode === "early response") res.end("early"); });
    request(socket, "unrelated");
    request(socket, "retired");
    if (mode === "cancel") socket.message({ type: "cancel", id: "retired" });
    else socket.message({ type: "ack", id: "retired", direction: "response" });
    await tick();
    assert.equal(client.streams.has("retired"), false);
    socket.message(late);
    assert.equal(socket.closed.length, 0);
    assert.equal(client.ready, true);
    assert.equal(client.streams.has("unrelated"), true);
    assert.equal(requests.get("/unrelated").req.destroyed, false);
    assert.equal(client.acks.size, 0);
  });
}

test("cancel retires state before a response ACK or request data can race the close event", async t => {
  const { client, socket, requests } = connect(t, (req, res) => { if (req.url === "/retired") res.write("pending response"); });
  request(socket, "retired");
  assert.equal(client.acks.size, 1);
  socket.message({ type: "cancel", id: "retired" });
  socket.message({ type: "ack", id: "retired", direction: "response" });
  socket.message(data("retired"));
  socket.message({ type: "request_end", id: "retired" });
  assert.equal(socket.closed.length, 0);
  assert.equal(client.streams.size, 0);
  assert.equal(client.acks.size, 0);
  assert.equal(requests.get("/retired").req.destroyed, true);
  await tick();
});

test("active request data retains stop-and-wait flow control and MAX_CHUNK buffering", async t => {
  const { client, socket, requests } = connect(t);
  request(socket, "upload");
  const req = requests.get("/upload").req;
  socket.message(data("upload", Buffer.alloc(MAX_CHUNK)));
  assert.equal(client.streams.get("upload").receiving, true);
  assert.equal(req.readableLength, MAX_CHUNK);
  assert.equal(socket.frames.filter(frame => frame.type === "ack").length, 0);
  req.resume();
  await tick();
  assert.equal(client.streams.get("upload").receiving, false);
  assert.deepEqual(socket.frames.at(-1), { type: "ack", id: "upload", direction: "request" });
  socket.message({ type: "request_end", id: "upload" });
  assert.equal(socket.closed.length, 0);
});

for (const malformed of [
  { type: "ack", id: "missing", direction: "request" },
  { type: "request_data", id: "missing", data: "not-base64!" },
  data("missing", Buffer.alloc(MAX_CHUNK + 1)),
  { type: "unknown", id: "missing" },
]) test(`retired-stream handling still rejects malformed ${malformed.type} frames`, t => {
  const { socket } = connect(t);
  socket.message(malformed);
  assert.equal(socket.closed[0]?.code, 4008);
});

test("active streams retain ordering and ACK validation", t => {
  const { socket } = connect(t);
  request(socket, "active");
  socket.message({ type: "ack", id: "active", direction: "response" });
  assert.equal(socket.closed[0]?.code, 4008);
});

test("retired IDs allocate no history; active stream capacity remains bounded", async t => {
  const { client, socket } = connect(t);
  for (let index = 0; index < 200; index++) {
    const id = `retired_${index}`;
    request(socket, id);
    socket.message({ type: "cancel", id });
    socket.message({ type: "request_end", id });
    await tick();
  }
  assert.equal(socket.closed.length, 0);
  assert.equal(client.streams.size, 0);
  assert.equal(client.acks.size, 0);
  for (let index = 0; index < MAX_STREAMS; index++) request(socket, `active_${index}`);
  assert.equal(client.streams.size, MAX_STREAMS);
  request(socket, "over_capacity");
  assert.equal(socket.closed[0]?.code, 4008);
});

for (const ordering of ["data before prior ACK", "end before prior ACK", "data after end"]) {
  test(`active request rejects ${ordering}`, t => {
    const { socket, requests } = connect(t);
    request(socket, "active");
    if (ordering === "data after end") {
      socket.message({ type: "request_end", id: "active" });
      socket.message(data("active"));
    } else {
      socket.message(data("active", Buffer.alloc(MAX_CHUNK)));
      assert.equal(requests.get("/active").req.readableLength, MAX_CHUNK);
      socket.message(ordering === "end before prior ACK" ? { type: "request_end", id: "active" } : data("active"));
    }
    assert.equal(socket.closed[0]?.code, 4008);
  });
}

test("response chunks advance only on ACK and retain the wire chunk bound", async t => {
  const { client, socket } = connect(t, (_req, res) => res.end(Buffer.alloc(MAX_CHUNK * 2 + 1)));
  request(socket, "download");
  const chunks = () => socket.frames.filter(frame => frame.type === "response_data");
  assert.equal(chunks().length, 1);
  assert.equal(client.acks.size, 1);
  for (let index = 0; index < 3; index++) {
    assert.ok(Buffer.from(chunks()[index].data, "base64").length <= MAX_CHUNK);
    socket.message({ type: "ack", id: "download", direction: "response" });
    await tick();
    assert.equal(chunks().length, Math.min(index + 2, 3));
  }
  assert.equal(socket.frames.at(-1).type, "response_end");
  assert.equal(client.acks.size, 0);
  assert.equal(client.streams.size, 0);
  assert.equal(socket.closed.length, 0);
});
