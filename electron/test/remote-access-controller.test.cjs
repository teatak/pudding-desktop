const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { once } = require("node:events");
const net = require("node:net");
const { RemoteAccessController } = require("../remote-access.cjs");
const { AUTHORIZATION_POLICY, defaultSettings } = require("../remote-access-policy.cjs");
async function unusedPort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function harness(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-remote-controller-"));
  const calls = [];
  const safeStorage = { isEncryptionAvailable: () => true,
    encryptStringAsync: async (text) => Buffer.from(`test-cipher:${text}`),
    decryptStringAsync: async (bytes) => ({ result: bytes.toString().slice(12) }) };
  const fetchImpl = async (url, options) => {
    const route = new URL(url).pathname;
    if (route === "/remote/events") return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(Buffer.from("event: remote.ready\ndata: {}\n\n"));
      options.signal.addEventListener("abort", () => controller.error(new Error("stopped")), { once: true });
    } }));
    calls.push({ route, method: options.method, body: options.body && JSON.parse(options.body) });
    if (route === "/remote/access") return Response.json({ desktopID: "desktop1", lanHostname: true, devices: [], pairings: [] });
    if (route === "/remote/pairings") return Response.json({ id: "pair1", code: "ABCDEFGH", expiresAt: new Date(Date.now() + 300000).toISOString() });
    return new Response(null, { status: 204 });
  };
  const controller = new RemoteAccessController({ apiBase: "http://127.0.0.1:9679", getToken: () => "local-only", staticDir: root,
    preferencesPath: path.join(root, "preferences.json"), safeStorage, fetchImpl, getLANAddress: () => "127.0.0.1", getLocalHostname: async () => "", ...options });
  t.after(async () => { await controller.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  await controller.start();
  const settings = { ...defaultSettings(), enabled: true, lan: { enabled: true, port: await unusedPort() } };
  return { controller, root, calls, settings };
}
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, { agent: false }, (response) => {
      const parts = []; response.on("data", (bytes) => parts.push(bytes));
      response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(parts)) }));
    }).on("error", reject);
  });
}
test("LAN controller serves certificate-free HTTP, derives pairing scope, and closes its listener when disabled", async (t) => {
  const { controller, settings, calls } = await harness(t);
  const status = await controller.saveSettings(settings);
  assert.equal(status.lan.state, "connected");
  assert.equal(status.relay.state, "disabled");
  assert.equal(status.lan.url, `http://127.0.0.1:${settings.lan.port}/d/desktop1/`);
  assert.deepEqual((await get(status.lan.url + "remote/config")).body, { desktopID: "desktop1", mode: "lan", protocol: 3, compatibleProtocols: [3], authorizationPolicy: AUTHORIZATION_POLICY });
  const pairing = await controller.createPairing("lan");
  assert.equal(pairing.url, status.lan.url + "pair#code=ABCDEFGH");
  assert.deepEqual(calls.at(-1).body, { mode: "lan", origin: `http://127.0.0.1:${settings.lan.port}` });
  await controller.cancelPairing("pair1");
  assert.deepEqual(calls.at(-1), { route: "/remote/pairings/pair1", method: "DELETE", body: undefined });
  await controller.saveSettings({ ...settings, enabled: false });
  await assert.rejects(get(status.lan.url + "remote/config"), { code: "ECONNREFUSED" });
  await assert.rejects(controller.createPairing("lan"), { code: "remote_endpoint_not_connected" });
});
test("updating relay configuration preserves the independent LAN listener and redacts its credential", async (t) => {
  const { controller, settings } = await harness(t);
  const initial = await controller.saveSettings(settings);
  const server = controller.server;
  const status = await controller.saveSettings({ ...settings, relay: { enabled: false, url: "https://relay.example", credential: "desktop-secret" } });
  assert.equal(controller.server, server);
  assert.equal(status.settings.relay.credentialConfigured, true);
  assert.equal(JSON.stringify(status).includes("desktop-secret"), false);
  assert.equal((await get(initial.lan.url + "remote/config")).status, 200);
});

test("automatic LAN updates the listener after disconnect and pairs each browser with its selected address", async t => {
  let address = "127.0.0.1";
  const { controller, settings, calls } = await harness(t, {
    getLANAddress: () => address, getLocalHostname: async () => "my-mac.local",
  });
  assert.equal((await controller.getStatus()).lanHostname, "my-mac.local");
  const { lan } = await controller.saveSettings(settings);
  assert.equal(new URL(lan.url).hostname, "my-mac.local");
  const pairing = await controller.createPairing("lan");
  assert.equal(new URL(pairing.url).origin, new URL(lan.url).origin);
  assert.equal(calls.at(-1).body.origin, new URL(lan.url).origin);
  const ipPairing = await controller.createPairing("lan", true);
  assert.equal(new URL(ipPairing.url).origin, new URL(lan.ipURL).origin);
  assert.equal(calls.at(-1).body.origin, new URL(lan.ipURL).origin);
  assert.equal((await get(lan.ipURL + "remote/config")).status, 200);
  const request = host => new Promise((resolve, reject) => {
    http.get(lan.ipURL + "remote/config", { headers: { host, origin: "http://" + host } }, res => { res.resume(); resolve(res.statusCode); }).on("error", reject);
  });
  assert.equal(await request(new URL(lan.url).host), 200);
  assert.equal(await request("another.local"), 403);
  const disconnected = once(controller.server, "close", { signal: AbortSignal.timeout(8000) });
  address = "";
  await disconnected;
  assert.equal((await controller.getStatus()).detectedLANAddress, "");
  assert.equal(controller.server, null);
  await assert.rejects(controller.createPairing("lan"), { code: "remote_endpoint_not_connected" });
  address = "127.0.0.1";
  await controller.refreshLAN();
  assert.equal((await controller.getStatus()).lan.url, lan.url);
  assert.equal((await get(lan.ipURL + "remote/config")).status, 200);
});
test("an occupied LAN port reports an explicit error without taking over the listener", async (t) => {
  const { controller, settings } = await harness(t);
  const existing = net.createServer();
  await new Promise(resolve => existing.listen(settings.lan.port, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => existing.close(resolve)));
  const status = await controller.saveSettings(settings);
  assert.deepEqual(status.lan, { state: "error", error: "EADDRINUSE" });
  assert.equal(controller.server, null);
  assert.equal(existing.listening, true);
});


for (const [source, marker] of [
  ["released desktop", { authorizationPolicy: 3 }],
  ["Agent preview", { authorizationPolicy: 4 }],
  ["legacy browser marker", { browserProtocol: 2 }],
  ["missing marker", {}],
]) {
  test(`paired browsers and unused codes survive upgrade from ${source}, a settings change and restart`, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-policy-upgrade-"));
    const preferencesPath = path.join(root, "preferences.json");
    const previousSettings = { enabled: false, lan: { enabled: false, port: 18443 }, relay: { enabled: false, url: "" } };
    fs.writeFileSync(preferencesPath, JSON.stringify({ remoteAccess: { settings: previousSettings, credential: "", ...marker } }));
    const access = { desktopID: "desktop1", devices: [{ id: "lan_phone", mode: "lan" }, { id: "relay_phone", mode: "relay" }], pairings: [{ id: "old_code" }] };
    const fetchImpl = async (url, options) => {
      assert.equal(options.method, "GET");
      assert.equal(new URL(url).pathname, "/remote/access");
      return Response.json(access);
    };
    const make = () => new RemoteAccessController({
      apiBase: "http://127.0.0.1:9679", getToken: () => "fixture-token", staticDir: root, preferencesPath, safeStorage: {}, fetchImpl,
      getLANAddress: () => "127.0.0.1", getLocalHostname: async () => "",
    });
    const first = make();
    const second = make();
    t.after(async () => { await first.stop(); await second.stop(); fs.rmSync(root, { recursive: true, force: true }); });
    const before = await first.getStatus();
    assert.deepEqual(before.devices, access.devices);
    assert.deepEqual(before.pairings, access.pairings);
    const updated = await first.saveSettings({ ...previousSettings, lan: { enabled: false, port: 18444 } });
    assert.equal(updated.settings.lan.port, 18444);
    await first.stop();
    const after = await second.getStatus();
    assert.equal(after.settings.lan.port, 18444);
    assert.deepEqual(after.devices, access.devices);
    assert.deepEqual(after.pairings, access.pairings);
    const saved = JSON.parse(fs.readFileSync(preferencesPath)).remoteAccess;
    assert.equal(saved.authorizationPolicy, 3, "v0.15.1 revokes grants if this marker differs from 3");
    assert.equal("browserProtocol" in saved, false);
  });
}

test("canceled update resumes the same remote settings and listener without revoking grants", async t => {
  const { controller, settings, calls } = await harness(t);
  const before = await controller.saveSettings(settings);
  const saved = JSON.stringify(before.settings);
  const revocations = calls.filter(call => call.method === "DELETE").length;
  await controller.stop();
  await assert.rejects(get(before.lan.url + "remote/config"), { code: "ECONNREFUSED" });
  await controller.resume();
  const after = await controller.getStatus();
  assert.equal(JSON.stringify(after.settings), saved);
  assert.equal(after.lan.url, before.lan.url);
  assert.equal((await get(after.lan.url + "remote/config")).status, 200);
  assert.equal(calls.filter(call => call.method === "DELETE").length, revocations);
});
