const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const test = require("node:test");
const { RemoteAccessGateway, cookieName } = require("../remote-access-gateway.cjs");

const DESKTOP = "desktop_a";
const TOKEN = "opaque-device-secret";
const ORIGIN = "http://192.168.1.10:18443";
const RELAY = "https://phone.example.com";
const DEVICE = { id: "device_a", name: "Phone", mode: "lan", origin: ORIGIN, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() };
function json(res, status, value) { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(value)); }
async function waitFor(predicate) {
  const end = Date.now() + 3000;
  while (!predicate()) { if (Date.now() > end) throw new Error("condition did not become true"); await new Promise((resolve) => setTimeout(resolve, 5)); }
}
function request(base, pathname, { method = "GET", body, cookie, origin, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + pathname, { method, headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}), ...(origin === undefined ? {} : { Origin: origin }), ...(body === undefined ? {} : { "Content-Type": "application/json" }) } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString(), json: () => JSON.parse(Buffer.concat(chunks).toString()) }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
  });
}
function startStream(base, pathname, cookie) {
  return new Promise((resolve, reject) => {
    const req = http.get(base + pathname, { headers: { Cookie: cookie } }, (res) => {
      res.on("error", () => {});
      resolve({ req, res, status: res.statusCode });
    });
    req.on("error", reject);
  });
}
async function fixture(t, { watching = true, lineEnding = "\n", mode = "lan" } = {}) {
  const scopeOrigin = mode === "lan" ? ORIGIN : RELAY;
  const device = { ...DEVICE, mode, origin: scopeOrigin };
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-remote-http-"));
  const staticDir = path.join(directory, "web");
  await fs.mkdir(staticDir);
  await fs.writeFile(path.join(staticDir, "index.html"), '<!doctype html><head><base href="__PUDDING_REMOTE_BASE__"><title>Phone client</title></head><script src="phone.js"></script>');
  await fs.writeFile(path.join(staticDir, "phone.js"), "window.publicAsset = true;");
  await fs.writeFile(path.join(directory, "private.json"), '{"secret":"not served"}');
  // A built asset symlink must not expand the gateway's filesystem scope.
  if (process.platform !== "win32") await fs.symlink(path.join(directory, "private.json"), path.join(staticDir, "escape.json"));
  const f = { calls: [], authCalls: [], watchers: new Set(), valid: true, claimed: false, onAuthorize: null, streams: new Set(),
    pageEdit: { operationID: "edit_1", itemID: "page_1", state: "active", from: 0, to: 12, contentHash: "a".repeat(64),
      author: { kind: "session", sessionID: "s1", turnID: "t1" }, createdAt: Date.now(), updatedAt: Date.now(), expiresAt: Date.now() + 60000, sequence: 1 },
  };
  const core = http.createServer(async (req, res) => {
    try {
      assert.equal(req.headers.authorization, "Bearer daemon-startup-token");
      if (req.url === "/remote/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`event: remote.ready${lineEnding}data: {}${lineEnding}${lineEnding}`);
        f.watchers.add(res);
        res.once("close", () => f.watchers.delete(res));
        return;
      }
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString();
      const body = text ? JSON.parse(text) : undefined;
      f.calls.push({ path: req.url, method: req.method, headers: req.headers, body });
      if (req.url === "/remote/pairings/request") {
        if (body.code !== "ABCDEFGH" || body.mode !== mode || body.origin !== scopeOrigin || f.claimed) return json(res, 401, { error: "remote_unauthorized" });
        f.claimed = true;
        return json(res, 200, { token: TOKEN, device });
      }
      if (req.url === "/remote/authorize") {
        f.authCalls.push(body);
        if (!f.valid || body.token !== TOKEN || body.mode !== mode || body.origin !== scopeOrigin) return json(res, 401, {});
        const authorization = { desktopID: DESKTOP, device, ...(mode === "relay" && { canSetApprovalMode: true }) };
        if (f.onAuthorize) await f.onAuthorize();
        return json(res, 200, authorization);
      }
      if (req.url === "/remote/devices/device_a" && req.method === "DELETE") {
        f.valid = false;
        for (const watcher of f.watchers) watcher.write(`event: remote.changed${lineEnding}data: {"deviceID":"${DEVICE.id}"}${lineEnding}${lineEnding}`);
        res.writeHead(204); return res.end();
      }
      if (req.url === "/plugins") return json(res, 200, { plugins: [{ kind: "mcp", id: "private", name: "Private app", source: "installed", enabled: true, requiredMode: "chat", canUninstall: true, endpoints: { main: { env: { SECRET: "fixture-private-env" } } }, tools: [{ name: "safe_tool", description: "Safe tool", password: "fixture-private-tool" }] }] });
      if (req.url === "/plugin-connections") return json(res, 200, { connections: [{ id: "c1", pluginID: "private", tokenSet: true, token: "fixture-private-token", fields: { password: "fixture-password" } }] });
      if (req.url === "/sessions/s1" && req.method === "PATCH") return json(res, 200, { id: "s1", ...body });
      if (req.url === "/studio/items" && req.method === "POST") return json(res, 200, { id: "doc1", ...body });
      if (req.url === "/studio/items/page_1/edit-operations") {
        if (req.method === "GET") return json(res, 200, { contentHash: f.pageEdit.contentHash, operations: [f.pageEdit] });
        if (req.method === "POST") {
          assert.equal(body.action, "cancel");
          assert.equal(body.operationID, f.pageEdit.operationID);
          f.pageEdit = { ...f.pageEdit, state: "cancelled", sequence: f.pageEdit.sequence + 1 };
          return json(res, 200, f.pageEdit);
        }
      }
      if (req.url === "/remote/models") return json(res, 200, {
        models: [{ provider: "configured", model: "model-a" }],
        agents: [{ id: "local_agent:acp_fixture", displayName: "Custom ACP" }],
      });
      if (req.url === "/remote/codex/account") return json(res, 200, { active: "saved", accounts: [{ id: "saved" }] });
      if (req.url === "/remote/codex/account/select" && req.method === "POST") return json(res, 200, {});
      if (req.url === "/remote/quota/acp?provider=local_agent%3Aqoder-cn") {
        return json(res, 200, { credits: [{ kind: "plan", remaining: 12 }] });
      }
      if (["/remote/models/antigravity", "/remote/models/codex", "/remote/models/acp?provider=local_agent%3Aacp_fixture&model=fixture"].includes(req.url)) {
        return json(res, 200, { models: [{ id: "fixture", displayName: "Fixture", reasoningOptions: [], defaultReasoning: "" }] });
      }
      if (req.url === "/remote/quota/antigravity" || req.url === "/remote/quota/antigravity?refresh=1") {
        return json(res, 200, { groups: [{ name: "Gemini", windows: [{ window: "5h", remainingFraction: 0.75 }] }] });
      }
      if (req.url === "/assistant" || req.url === "/assistant/open") return json(res, 200, {
        assistant: { name: "Puddy", sessionID: "assistant1", appearance: { version: 1 }, userName: "owner", appearanceHistory: [] },
        memories: [{ content: "private preference" }],
      });
      if (req.url === "/sessions/s1/attachments/file_id/active.html") {
        res.writeHead(200, { "Content-Type": "text/html", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "X-Content-Type-Options": "nosniff", "Set-Cookie": "untrusted_upstream_cookie=forbidden" });
        return res.end("<!doctype html><script>window.untrustedAttachmentExecuted=true</script>");
      }
      if (req.url.startsWith("/sessions/s1/events")) {
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: turn.delta\ndata: {\"text\":\"live\"}\n\n");
        f.streams.add(res); res.once("close", () => f.streams.delete(res));
        return;
      }
      if (req.url === "/sessions" && req.method === "GET") return json(res, 200, { sessions: [] });
      if (req.url === "/sessions" && req.method === "POST") return json(res, 201, { id: "s1", ...body });
      if (req.url.startsWith("/sessions/s1/submit")) return json(res, 202, { clientMessageID: body.clientMessageID });
      return json(res, 404, { error: "test_route_missing" });
    } catch (failure) { if (!res.headersSent) json(res, 500, { error: failure.message }); else res.destroy(); }
  });
  core.listen(0, "127.0.0.1"); await once(core, "listening");
  const gateway = new RemoteAccessGateway({ apiBase: `http://127.0.0.1:${core.address().port}`, getToken: async () => "daemon-startup-token", staticDir, desktopID: DESKTOP });
  const server = http.createServer((req, res) => gateway.handle(req, res, { mode, origin: scopeOrigin }));
  const relayServer = http.createServer((req, res) => gateway.handle(req, res, { mode: "relay", origin: RELAY }));
  server.listen(0, "127.0.0.1"); relayServer.listen(0, "127.0.0.1"); await Promise.all([once(server, "listening"), once(relayServer, "listening")]);
  t.after(async () => {
    await gateway.stop();
    for (const instance of [server, relayServer, core]) { instance.closeAllConnections(); await new Promise((resolve) => instance.close(resolve)); }
    await fs.rm(directory, { recursive: true, force: true });
  });
  if (watching) { gateway.startWatch(); await waitFor(() => gateway.watchReady); }
  return Object.assign(f, {
    gateway, base: `http://127.0.0.1:${server.address().port}`, relayBase: `http://127.0.0.1:${relayServer.address().port}`,
    cookie: `${cookieName(DESKTOP, mode)}=d:${TOKEN}`,
    remotePath: (route) => `/d/${DESKTOP}${route}`,
    revoke: () => { f.valid = false; for (const watcher of f.watchers) watcher.write(`event: remote.changed${lineEnding}data: {"deviceID":"${DEVICE.id}"}${lineEnding}${lineEnding}`); },
  });
}

test("HTTP authorization code connects once using a host cookie without exposing the device token in JSON", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const created = await request(f.base, f.remotePath("/remote/pairings/request"), { method: "POST", origin: ORIGIN, body: { code: "ABCDEFGH", deviceName: "Phone", mode: "relay", origin: "https://evil.example" } });
  assert.equal(created.status, 200);
  assert.deepEqual(created.json(), { device: DEVICE });
  assert.equal(created.text.includes(TOKEN), false);
  assert.equal(created.json().token, undefined);
  const pairingCookie = created.headers["set-cookie"][0];
  assert.equal(pairingCookie.split("=", 1)[0], cookieName(DESKTOP, "lan"));
  assert.match(pairingCookie, /Path=\/d\/desktop_a\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/);
  assert.doesNotMatch(pairingCookie, /(?:^|;)\s*Secure(?:;|$)/);
  const cookie = pairingCookie.split(";", 1)[0];
  const deviceCookie = cookie;
  const me = await request(f.base, f.remotePath("/remote/me"), { cookie: deviceCookie });
  assert.equal(me.status, 200);
  assert.equal(me.json().desktopID, DESKTOP);
  const repeat = await request(f.base, f.remotePath("/remote/pairings/request"), { method: "POST", origin: ORIGIN, cookie, body: { code: "ABCDEFGH", deviceName: "Replay" } });
  assert.equal(repeat.status, 401);
  for (const suffix of ["poll", "approve", "deny"]) {
    const old = await request(f.base, f.remotePath(`/remote/pairings/pair_a/${suffix}`), { method: "POST", origin: ORIGIN, cookie, body: {} });
    assert.equal(old.status, 403);
  }
  assert.equal(f.calls.some(call => /\/(poll|approve|deny)$/.test(call.path)), false);
  const logout = await request(f.base, f.remotePath("/remote/logout"), { method: "POST", origin: ORIGIN, cookie: deviceCookie, body: {} });
  assert.equal(logout.status, 200);
  assert.match(logout.headers["set-cookie"][0], /Max-Age=0/);
  assert.equal(f.calls.some((call) => call.path === "/remote/devices/device_a" && call.method === "DELETE"), true);
  assert.equal((await request(f.base, f.remotePath("/remote/me"), { cookie: deviceCookie })).status, 401);
});

test("HTTPS relay keeps Secure on connected and cleared cookies", async (t) => {
  const f = await fixture(t, { mode: "relay" });
  const created = await request(f.base, f.remotePath("/remote/pairings/request"), { method: "POST", origin: RELAY, body: { code: "ABCDEFGH", deviceName: "Relay phone" } });
  const cookie = created.headers["set-cookie"][0];
  assert.equal(cookie.split("=", 1)[0], cookieName(DESKTOP, "relay"));
  assert.match(cookie, /HttpOnly; Secure; SameSite=Strict$/);
  const logout = await request(f.base, f.remotePath("/remote/logout"), { method: "POST", origin: RELAY, body: {}, cookie: cookie.split(";", 1)[0] });
  assert.equal(logout.status, 200);
  assert.match(logout.headers["set-cookie"][0], /Max-Age=0; HttpOnly; Secure; SameSite=Strict$/);
});

test("HTTP writes reject missing/wrong Origin, Fetch Metadata and wrong-mode cookies before business dispatch", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  for (const options of [{}, { origin: "https://evil.example" }, { origin: ORIGIN, headers: { "Sec-Fetch-Site": "cross-site" } }]) {
    const before = f.calls.length;
    const result = await request(f.base, f.remotePath("/api/sessions/s1/submit"), { method: "POST", body: {}, cookie: f.cookie, ...options });
    assert.equal(result.status, 403); assert.equal(f.calls.length, before);
  }
  const noCookie = await request(f.base, f.remotePath("/api/sessions")); assert.equal(noCookie.status, 401);
  const wrongMode = await request(f.relayBase, f.remotePath("/api/sessions"), { cookie: f.cookie });
  assert.equal(wrongMode.status, 401);
  assert.equal(f.authCalls.length, 0);
  const relabeled = await request(f.relayBase, f.remotePath("/api/sessions"), { cookie: `${cookieName(DESKTOP, "relay")}=d:${TOKEN}` });
  assert.equal(relabeled.status, 401);
  assert.deepEqual(f.authCalls.at(-1), { token: TOKEN, mode: "relay", origin: RELAY });
  const accepted = await request(f.base, f.remotePath("/api/sessions/s1/submit"), { method: "POST", cookie: f.cookie, origin: ORIGIN, body: { clientMessageID: "client-1", text: "Hello" }, headers: { Authorization: "Bearer untrusted", "X-Pudding-Runtime-ID": "untrusted-plugin", "X-Private-Header": "must not forward", "X-Pudding-Request-Source": "desktop" } });
  assert.equal(accepted.status, 202);
  const upstream = f.calls.find((call) => call.path === "/sessions/s1/submit");
  assert.deepEqual(upstream.body, { clientMessageID: "client-1", text: "Hello" });
  assert.equal(upstream.headers.authorization, "Bearer daemon-startup-token");
  assert.equal(upstream.headers["x-pudding-request-source"], "remote");
  for (const field of ["cookie", "origin", "x-pudding-runtime-id", "x-private-header"]) assert.equal(upstream.headers[field], undefined);
});

test("HTTP public gateway rejects private/control/encoded paths and serves only contained public assets", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  for (const route of ["/api/providers", "/api/settings", "/api/desktop/about", "/api/plugins/p1/mcp-config", "/api/studio/items/w1/draft", "/api/projects/p1/files", "/remote/access", "/api/remote/authorize", "/api/sessions/s1/desktop/screenshot", "/api/sessions/s1/audio/bindings"]) {
    const before = f.calls.filter((call) => call.path !== "/remote/authorize").length;
    const result = await request(f.base, f.remotePath(route), { cookie: f.cookie });
    assert.equal(result.status, 403, route);
    assert.equal(f.calls.filter((call) => call.path !== "/remote/authorize").length, before, route);
  }
  for (const route of ["/api/../settings", "/api/%2e%2e/settings", "/api/sessions%2fs1", "/api/sessions?token=secret", "/d/other/api/sessions"]) {
    const result = await request(f.base, route.startsWith("/d/") ? route : f.remotePath(route), { cookie: f.cookie });
    assert.ok([400, 404].includes(result.status), route);
  }
  const index = await request(f.base, f.remotePath("/")); assert.equal(index.status, 200); assert.match(index.text, /Phone client/);
  assert.match(index.headers["content-security-policy"], /connect-src 'self'/);
  const asset = await request(f.base, f.remotePath("/phone.js")); assert.equal(asset.status, 200);
  if (process.platform !== "win32") assert.equal((await request(f.base, f.remotePath("/escape.json"))).status, 404);
  assert.equal((await request(f.base, f.remotePath("/private.json"))).status, 404);
});

test("HTTP static gateway reports missing remote assets directory instead of leaking ENOENT", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  f.gateway.staticDir = path.join(f.gateway.staticDir, "missing");
  const response = await request(f.base, f.remotePath("/pair"));
  assert.equal(response.status, 503);
  assert.deepEqual(response.json(), { error: "remote_web_assets_missing" });
});

test("HTTP business dispatch fails closed while authorization watch is unavailable", { timeout: 5000 }, async (t) => {
  const f = await fixture(t, { watching: false });
  const result = await request(f.base, f.remotePath("/api/sessions"), { cookie: f.cookie });
  assert.equal(result.status, 503);
  assert.equal(f.calls.some((call) => call.path === "/sessions"), false);
});

test("paired browsers can open the fixed assistant and see only its chat profile", async t => {
  const f = await fixture(t);
  for (const [method, route] of [["GET", "/assistant"], ["POST", "/assistant/open"]]) {
    const result = await request(f.base, f.remotePath("/api" + route), { method, cookie: f.cookie, origin: ORIGIN });
    assert.equal(result.status, 200);
    assert.deepEqual(result.json(), { assistant: { name: "Puddy", sessionID: "assistant1", appearance: { version: 1 } } });
  }
  for (const [method, route] of [["PUT", "/assistant"], ["DELETE", "/assistant"], ["POST", "/assistant/appearance-favorites"]]) {
    assert.equal((await request(f.base, f.remotePath("/api" + route), { method, cookie: f.cookie, origin: ORIGIN })).status, 403);
  }
  const blocked = await request(f.base, f.remotePath("/api/assistant/open"), {
    method: "POST", cookie: f.cookie, origin: ORIGIN, body: { provider: "local_agent:antigravity", model: "agy" },
  });
  assert.equal(blocked.status, 403);
  assert.equal(f.calls.filter(call => call.path === "/assistant/open").length, 1);
});

test("HTTP revocation and authorization-stream loss close established phone SSE immediately", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const stream = await startStream(f.base, f.remotePath("/api/sessions/s1/events"), f.cookie);
  assert.equal(stream.status, 200);
  await waitFor(() => f.gateway.active.has(DEVICE.id));
  const closed = new Promise((resolve) => stream.res.once("close", resolve)); f.revoke(); await closed;
  await waitFor(() => !f.gateway.active.has(DEVICE.id));
  assert.equal((await request(f.base, f.remotePath("/api/sessions"), { cookie: f.cookie })).status, 401);
  f.valid = true;
  const next = await startStream(f.base, f.remotePath("/api/sessions/s1/events"), f.cookie);
  const lost = new Promise((resolve) => next.res.once("close", resolve));
  for (const watcher of f.watchers) watcher.destroy();
  await lost;
  assert.equal(f.gateway.watchReady, false);
});

test("HTTP revoke between authorization snapshot and stream registration cannot open a stale authorized stream", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  let revokedObserved = false;
  const original = f.gateway.closeDevice.bind(f.gateway);
  f.gateway.closeDevice = (id) => { if (id === DEVICE.id) revokedObserved = true; return original(id); };
  f.onAuthorize = async () => { f.onAuthorize = null; f.revoke(); await waitFor(() => revokedObserved); };
  const result = await startStream(f.base, f.remotePath("/api/sessions/s1/events"), f.cookie).catch(() => ({ status: 0 }));
  if (result.req) result.req.destroy();
  assert.notEqual(result.status, 200, "revoked authorization snapshot must be rejected before opening the business SSE");
  assert.equal(f.calls.some((call) => call.path === "/sessions/s1/events"), false);
});


test("HTTP authorization snapshot predating watch disconnect/reconnect cannot dispatch business after readiness returns", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  f.onAuthorize = async () => {
    f.onAuthorize = null;
    for (const watcher of f.watchers) watcher.destroy();
    await waitFor(() => !f.gateway.watchReady);
    await waitFor(() => f.gateway.watchReady);
  };
  const result = await request(f.base, f.remotePath("/api/sessions"), { cookie: f.cookie });
  assert.notEqual(result.status, 200, "readiness after reconnect cannot validate an older authorization response");
  assert.equal(f.calls.some((call) => call.path === "/sessions"), false);
});

test("HTTP oversized pairing JSON fails before forwarding to core", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const result = await request(f.base, f.remotePath("/remote/pairings/request"), { method: "POST", origin: ORIGIN, body: { code: "ABCDEFGH", deviceName: "Phone", padding: "x".repeat(8192) } });
  assert.equal(result.status, 413);
  assert.equal(f.calls.some((call) => call.path === "/remote/pairings/request"), false);
});


test("HTTP logout revokes the canonical credential and closes other streams using that device", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const stream = await startStream(f.base, f.remotePath("/api/sessions/s1/events"), f.cookie);
  const closed = new Promise((resolve) => stream.res.once("close", resolve));
  const logout = await request(f.base, f.remotePath("/remote/logout"), { method: "POST", origin: ORIGIN, cookie: f.cookie, body: {} });
  assert.equal(logout.status, 200);
  await closed;
  assert.equal(f.gateway.active.has(DEVICE.id), false);
  assert.equal((await request(f.base, f.remotePath("/api/sessions"), { cookie: f.cookie })).status, 401);
});

test("HTTP authorization watch accepts CRLF frames and closes revoked SSE", { timeout: 5000 }, async (t) => {
  const f = await fixture(t, { lineEnding: "\r\n" });
  const stream = await startStream(f.base, f.remotePath("/api/sessions/s1/events"), f.cookie);
  assert.equal(stream.status, 200);
  const closed = new Promise((resolve) => stream.res.once("close", resolve));
  f.revoke(); await closed;
  assert.equal(f.gateway.active.has(DEVICE.id), false);
});

test("HTTP phone root, pairing and session deep links resolve assets under the desktop prefix", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  for (const route of ["/", "/index.html", "/pair", "/s/s1"]) {
    const entry = await request(f.base, f.remotePath(route));
    assert.equal(entry.status, 200);
    assert.equal(entry.text.includes("__PUDDING_REMOTE_BASE__"), false);
    const base = /<base href="([^"]+)"/.exec(entry.text)?.[1];
    assert.equal(base, `/d/${DESKTOP}/`);
    assert.match(entry.headers["content-security-policy"], /base-uri 'self'/);
    const assetURL = new URL("phone.js", new URL(base, f.base));
    assert.equal((await request(f.base, assetURL.pathname)).status, 200);
  }
});

test("HTTP pairing-only control events preserve an existing authenticated device stream", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const stream = await startStream(f.base, f.remotePath("/api/sessions/s1/events"), f.cookie);
  const generation = f.gateway.authGeneration;
  for (const watcher of f.watchers) {
    watcher.write('event: remote.changed\ndata: {"pairingID":"pair_other_phone"}\n\n');
    // An unrelated device invalidation is an ordered processing barrier: the
    // watch must have consumed the earlier pairing frame before this one.
    watcher.write('event: remote.changed\ndata: {"deviceID":"unrelated_device"}\n\n');
  }
  await waitFor(() => f.gateway.authGeneration > generation);
  assert.equal(f.gateway.authGeneration, generation + 1);
  assert.equal(stream.res.destroyed, false);
  assert.equal(f.gateway.active.has(DEVICE.id), true);
  stream.req.destroy();
});

test("gateway stop cancels a live authorization response reader when abort does not end its body", { timeout: 5000 }, async (t) => {
  let controller;
  let cancelCount = 0;
  const body = new ReadableStream({
    start(value) { controller = value; value.enqueue(Buffer.from('event: remote.ready\ndata: {}\n\n')); },
    cancel() { cancelCount++; },
  });
  const gateway = new RemoteAccessGateway({ apiBase: "http://127.0.0.1:9669", getToken: () => "isolated-test-token", desktopID: DESKTOP,
    fetchImpl: async () => new Response(body, { headers: { "Content-Type": "text/event-stream" } }) });
  t.after(async () => { if (cancelCount === 0) controller.close(); await gateway.stop(); });
  gateway.startWatch();
  await waitFor(() => gateway.watchReady);
  await gateway.stop();
  assert.equal(cancelCount, 1);
  assert.equal(gateway.watchReady, false);
});

test("HTTP attachment proxy preserves core HTML isolation headers without forwarding upstream cookies", { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const response = await request(f.base, f.remotePath("/api/sessions/s1/attachments/file_id/active.html"), { cookie: f.cookie });
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-type"], "text/html");
  assert.equal(response.headers["content-security-policy"], "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["set-cookie"], undefined);
  assert.match(response.text, /untrustedAttachmentExecuted/);
});


test("LAN changes models through scoped PATCH but cannot change permissions", async t => {
 const f = await fixture(t);
 const ok = await request(f.base, f.remotePath("/api/sessions/s1"), {method:"PATCH",cookie:f.cookie,origin:ORIGIN,body:{provider:"configured",model:"model-a",reasoningEffort:"high"}});
 assert.equal(ok.status,200);
 assert.equal(ok.json().model,"model-a");
 const denied = await request(f.base, f.remotePath("/api/sessions/s1"), {method:"PATCH",cookie:f.cookie,origin:ORIGIN,body:{provider:"configured",model:"model-a",approvalMode:"unrestricted"}});
 assert.equal(denied.status,400);
 assert.equal(f.calls.filter(c=>c.path==="/sessions/s1").length,1);
 for (const executionModel of [{provider:"configured",model:"edit",reasoningEffort:"low"}, {disabled:true}, {provider:"configured",model:"edit",reasoningEffort:"low",disabled:true}]) {
   const response = await request(f.base,f.remotePath("/api/sessions/s1"), {method:"PATCH",cookie:f.cookie,origin:ORIGIN,body:{executionModel}});
   assert.equal(response.status,200);
   assert.deepEqual(response.json().executionModel,executionModel);
 }
 const pair = {provider:"local_agent:antigravity",model:"flash",reasoningEffort:"high",executionModel:{provider:"local_agent:codex",model:"edit",reasoningEffort:"low"}};
 const update = body => request(f.base,f.remotePath("/api/sessions/s1"), {method:"PATCH",cookie:f.cookie,origin:ORIGIN,body});
 for (const provider of ["configured", "local_agent:antigravity", "local_agent:codex"]) {
   for (const executor of ["configured", "local_agent:antigravity", "local_agent:codex"]) {
     const body = {...pair,provider,executionModel:{...pair.executionModel,provider:executor}};
     const response = await update(body);
     assert.equal(response.status,200);
     assert.deepEqual(response.json().executionModel,body.executionModel);
   }
 }
 const scoped = {...pair,provider:"local_agent:codex",codexAccountID:"personal",executionModel:{...pair.executionModel,codexAccountID:"work"}};
 const saved = await update(scoped);
 assert.equal(saved.status,200);
 assert.equal(saved.json().codexAccountID,"personal");
 assert.deepEqual(saved.json().executionModel,scoped.executionModel);
 assert.equal((await update({...pair,codexAccountID:"work"})).status,400);
 assert.equal((await update({...scoped,executionModel:{...scoped.executionModel,provider:"configured"}})).status,400);
 assert.equal((await update({provider:"configured",executionModel:pair.executionModel})).status,400);
 assert.equal((await update({...pair,executionModel:{...pair.executionModel,accountID:"other"}})).status,400);
 for (const executionModel of [{inherit:true}, {disabled:true,approvalMode:"full"}, {provider:"configured",model:"edit",apiKey:"invalid"}, {provider:"local_agent:codex",model:"edit"}]) {
   const response = await request(f.base,f.remotePath("/api/sessions/s1"), {method:"PATCH",cookie:f.cookie,origin:ORIGIN,body:{executionModel}});
   assert.equal(response.status,400);
 }
});
for (const mode of ["lan", "relay"]) {
  test(`${mode}: only authenticated Relay sessions can select an approval mode`, async t => {
    const f = await fixture(t, { mode });
    const origin = mode === "relay" ? RELAY : ORIGIN;
    for (const method of ["POST", "PATCH"]) {
      const path = method === "POST" ? "/sessions" : "/sessions/s1";
      const model = { provider: "configured", model: "model-a" };
      const write = (body, cookie) => request(f.base, f.remotePath("/api" + path), {
        method, body, cookie, origin, headers: { "X-Pudding-Request-Source": "relay" },
      });
      const updates = () => f.calls.filter(call => call.path === path && call.method === method);
      assert.equal((await write({ ...model, approvalMode: "full" })).status, 401);
      for (const approvalMode of ["ask", "auto", "full"]) {
        const body = method === "POST" || approvalMode === "auto" ? { ...model, approvalMode } : { approvalMode };
        const response = await write(body, f.cookie);
        if (mode === "lan") {
          assert.equal(response.status, 400);
          continue;
        }
        assert.equal(response.status, method === "POST" ? 201 : 200);
        assert.deepEqual(response.json(), { id: "s1", ...body });
        assert.equal(updates().at(-1).headers["x-pudding-request-source"], "relay");
      }
      for (const extra of [{ approvalMode: "unrestricted" }, { approvalMode: null }, { approvalMode: "full", approvalModel: { enabled: true } }]) {
        assert.equal((await write({ ...model, ...extra }, f.cookie)).status, 400);
      }
      if (method === "PATCH") {
        assert.equal((await write({ approvalMode: "full", directoryGrants: ["/"] }, f.cookie)).status, 400);
      }
      assert.equal(updates().length, mode === "relay" ? 3 : 0);
    }
  });
}
test("application views expose summaries without credentials, env or tool configuration", async t => {
 const f=await fixture(t);
 for(const path of ["/api/plugins","/api/plugin-connections"]) {
  const response=await request(f.base,f.remotePath(path),{cookie:f.cookie});
  assert.equal(response.status,200);
  assert.equal(response.text.includes("fixture-private"),false);
  assert.equal(response.text.includes("fixture-password"),false);
 }
});
for (const mode of ["lan", "relay"]) {
  test(`${mode} Page edit operations expose status and cancellation through the authenticated gateway`, async t => {
    const f = await fixture(t, { mode });
    const origin = mode === "lan" ? ORIGIN : RELAY;
    const route = "/studio/items/page_1/edit-operations";
    const remotePath = f.remotePath(`/api${route}`);
    const calls = () => f.calls.filter(call => call.path === route);
    const cancel = { action: "cancel", operationID: "edit_1", clientRequestID: "cancel_1" };

    assert.equal((await request(f.base, remotePath)).status, 401);
    assert.equal(calls().length, 0, "unauthenticated reads must not reach Core");
    const status = await request(f.base, remotePath, { cookie: f.cookie });
    assert.equal(status.status, 200);
    assert.deepEqual(status.json(), { contentHash: f.pageEdit.contentHash, operations: [f.pageEdit] });
    assert.equal(status.json().operations[0].state, "active");

    const missingOrigin = await request(f.base, remotePath, { method: "POST", cookie: f.cookie, body: cancel });
    assert.equal(missingOrigin.status, 403);
    assert.equal(calls().length, 1, "writes still require the paired origin");
    const cancelled = await request(f.base, remotePath, { method: "POST", cookie: f.cookie, origin, body: cancel });
    assert.equal(cancelled.status, 200);
    assert.deepEqual(cancelled.json(), f.pageEdit);
    assert.equal(cancelled.json().state, "cancelled");
    assert.deepEqual(calls().map(call => ({ method: call.method, body: call.body })), [
      { method: "GET", body: undefined }, { method: "POST", body: cancel },
    ]);
    const refreshed = await request(f.base, remotePath, { cookie: f.cookie });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.json().operations[0].state, "cancelled");

    for (const [method, path] of [["PUT", route], ["PATCH", route], ["DELETE", route], ["GET", `${route}/edit_1`], ["POST", `${route}/cancel`]]) {
      const before = f.calls.filter(call => call.path !== "/remote/authorize").length;
      const response = await request(f.base, f.remotePath(`/api${path}`), { method, cookie: f.cookie, origin });
      assert.equal(response.status, 403, `${method} ${path}`);
      assert.deepEqual(response.json(), { error: "remote_route_not_allowed" });
      assert.equal(f.calls.filter(call => call.path !== "/remote/authorize").length, before, "other methods and nested routes must not reach Core");
    }
  });

  test(`${mode} Studio creation admits pages and legacy notes without exposing unsupported item kinds`, async t => {
    const f = await fixture(t, { mode });
    const origin = mode === "lan" ? ORIGIN : RELAY;
    for (const kind of ["page", "note", "sheet", "table"]) {
      const body = { kind, name: "Browser item", body: "Imported content" };
      const response = await request(f.base, f.remotePath("/api/studio/items"), { method: "POST", cookie: f.cookie, origin, body });
      assert.equal(response.status, 200, kind);
      assert.deepEqual(response.json(), { id: "doc1", ...body });
      assert.deepEqual(f.calls.at(-1).body, body);
    }
    for (const kind of ["widget", "document", "unsupported"]) {
      const before = f.calls.filter(call => call.path === "/studio/items").length;
      const response = await request(f.base, f.remotePath("/api/studio/items"), { method: "POST", cookie: f.cookie, origin, body: { kind, name: "Browser item" } });
      assert.equal(response.status, 403, kind);
      assert.deepEqual(response.json(), { error: "remote_native_widget_required" });
      assert.equal(f.calls.filter(call => call.path === "/studio/items").length, before);
    }
  });
}


for (const mode of ["lan", "relay"]) {
  test(`${mode}: paired browsers can select desktop Agent models with their existing device cookie`, async (t) => {
    const f = await fixture(t, { mode });
    const origin = mode === "lan" ? ORIGIN : RELAY;
    const signedIn = { cookie: f.cookie, origin };
    const modelIndex = f.remotePath("/remote/models");
    const sessions = f.remotePath("/api/sessions");
    assert.equal((await request(f.base, modelIndex)).status, 401);
    const index = (await request(f.base, modelIndex, signedIn)).json();
    assert.deepEqual(index.models, [{ provider: "configured", model: "model-a" }]);
    assert.deepEqual(index.agents, [{ id: "local_agent:acp_fixture", displayName: "Custom ACP" }]);
    assert.equal((await request(f.base, sessions, signedIn)).status, 200);
    assert.equal(f.calls.at(-1).headers["x-pudding-request-source"], "remote");
    for (const agent of ["antigravity", "codex", "acp_fixture"]) {
      const endpoint = agent === "acp_fixture" ? "acp?provider=local_agent%3Aacp_fixture&model=fixture" : agent;
      const catalog = f.remotePath(`/api/remote/models/${endpoint}`);
      assert.equal((await request(f.base, catalog)).status, 401);
      const models = await request(f.base, catalog, signedIn);
      assert.equal(models.status, 200);
      assert.equal(models.json().models[0].id, "fixture");
      assert.equal(f.calls.at(-1).headers["x-pudding-request-source"], "remote");
      const body = { provider: `local_agent:${agent}`, model: "fixture" };
      const selected = await request(f.base, f.remotePath("/api/sessions/s1"), { ...signedIn, method: "PATCH", body });
      assert.equal(selected.status, 200);
      assert.deepEqual(f.calls.at(-1).body, body);
      assert.equal(f.calls.at(-1).headers["x-pudding-request-source"], "remote");
    }
    const credits = f.remotePath("/api/remote/quota/acp?provider=local_agent%3Aqoder-cn");
    assert.equal((await request(f.base, credits)).status, 401);
    assert.deepEqual((await request(f.base, credits, signedIn)).json().credits, [{ kind: "plan", remaining: 12 }]);
    assert.equal(f.calls.at(-1).headers["x-pudding-request-source"], "remote");
    const quota = f.remotePath("/api/remote/quota/antigravity");
    assert.equal((await request(f.base, quota)).status, 401);
    const quotaRes = await request(f.base, quota + "?refresh=1", signedIn);
    assert.equal(quotaRes.status, 200);
    assert.equal(quotaRes.json().groups[0].name, "Gemini");
    assert.equal(f.calls.at(-1).path, "/remote/quota/antigravity?refresh=1");
    const account = f.remotePath("/api/remote/codex/account");
    assert.equal((await request(f.base, account)).status, 401);
    assert.equal((await request(f.base, account, signedIn)).json().active, "saved");
    const select = { method: "POST", body: { id: "saved" } };
    assert.equal((await request(f.base, account + "/select", { ...select, origin })).status, 401);
    assert.equal((await request(f.base, account + "/select", { ...select, cookie: f.cookie })).status, 403);
    assert.equal((await request(f.base, account + "/select", { ...select, ...signedIn })).status, 200);
    assert.deepEqual(f.calls.at(-1).body, select.body);
    for (const [method, path] of [
      ["GET", "/desktop/local-agent-catalog"], ["GET", "/desktop/local-agent-quota"], ["GET", "/desktop/codex/account"], ["GET", "/desktop/codex/models"],
      ["PUT", "/settings"], ["GET", "/desktop/agents"], ["POST", "/desktop/agent-test"], ["POST", "/remote/models/acp"],
      ["GET", "/desktop/acp-quota?provider=local_agent%3Aqoder-cn"],
      ["GET", "/desktop/acp-catalog?provider=local_agent%3Aantigravity"], ["GET", "/desktop/acp-catalog?provider=local_agent%3Aqoder-cn"],
      ["POST", "/desktop/codex/account/login"], ["POST", "/desktop/codex/account/logout"],
      ["POST", "/remote/codex/account/login"], ["POST", "/remote/codex/account/logout"],
    ]) {
      const result = await request(f.base, f.remotePath("/api" + path), { ...signedIn, method });
      assert.equal(result.status, 403, path);
      assert.equal(f.calls.some(call => call.path === path), false, path);
    }
    f.revoke();
    for (const path of [modelIndex, f.remotePath("/api/remote/models/acp?provider=local_agent%3Aacp_fixture&model=fixture"), credits]) {
      assert.equal((await request(f.base, path, signedIn)).status, 401, path);
    }
  });
}
