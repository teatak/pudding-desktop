// Interactive Windows acceptance of the actual packaged Electron/preload/DPAPI
// and bundled Remote resources, with a real isolated Go relay over HTTPS/WSS.
const assert = require("node:assert/strict");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {connectCDP, freePort, waitFor} = require("./windows-packaged-smoke.cjs");
const {proxyServer, jsonRequest, startSSE, stopChild, closeServer} = require("./remote-access-smoke.cjs");
const {createTestTLS} = require("../electron/test/fixtures/remote-tls.cjs");
const {assertPortAvailable} = require("./desktop-dev.cjs");
const {defaultLANAddress} = require("../electron/remote-access-policy.cjs");

async function run(appDir, relayBinary, report) {
  const home = path.join(report, "fixture-home");
  const daemonPort = await freePort(), debugPort = await freePort(), inspectPort = await freePort(), relayPort = await freePort(), lanPort = await freePort();
  const apiBase = `http://127.0.0.1:${daemonPort}`;
  const lanHost = defaultLANAddress();
  assert.ok(lanHost, "select a real VMware LAN address, not loopback");
  const secret = crypto.randomBytes(32).toString("hex");
  const secretFile = path.join(report, "relay-admin-secret");
  fs.writeFileSync(secretFile, secret);
  const tls = {cert: fs.readFileSync(process.env.PUDDING_REMOTE_SMOKE_CERT_FILE), key: fs.readFileSync(process.env.PUDDING_REMOTE_SMOKE_KEY_FILE), minVersion: "TLSv1.2"};
  const proxy = proxyServer(tls, () => `http://127.0.0.1:${relayPort}`);
  await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
  const relayOrigin = `https://127.0.0.1:${proxy.address().port}`;
  const relayLog = fs.openSync(path.join(report, "relay.log"), "w");
  const relay = spawn(relayBinary, [`--listen=127.0.0.1:${relayPort}`, `--data-file=${path.join(report, "relay-registrations.json")}`],
    {env: {...process.env, PUDDING_RELAY_ADMIN_SECRET_FILE: secretFile}, stdio: ["ignore", relayLog, relayLog]});
  let app, cdp, mainProcess, sse, provider, failure;
  const errors = [], checks = [];
  const check = text => { checks.push(text); console.log(`PASS ${text}`); };
  const env = {...process.env, PUDDING_HOME: home, PUDDING_ELECTRON_USER_DATA_DIR: path.join(home, "user-data"),
    PUDDING_DAEMON_ADDR: `127.0.0.1:${daemonPort}`, PUDDING_DEV_REGISTER_OAUTH: "0", PUDDING_DISABLE_UPDATE_CHECK: "1", PUDDING_LOCALE: "en"};
  for (const key of ["ELECTRON_RUN_AS_NODE", "PUDDING_DEV_URL", "PUDDING_API_BASE", "PUDDING_DAEMON_BIN", "PUDDING_DEV_LAUNCHER", "PUDDING_SMOKE_SCENARIO"]) delete env[key];
  const appLogs = [];
  async function startApp() {
    const log = fs.openSync(path.join(report, `electron-${appLogs.length}.log`), "w"); appLogs.push(log);
    const profile = await require("./windows-package.cjs").packagedProfile(appDir);
    app = spawn(path.join(appDir, `${profile.name}.exe`), [`--remote-debugging-port=${debugPort}`, `--inspect=127.0.0.1:${inspectPort}`], {cwd: appDir, env, stdio: ["ignore", log, log]});
    const page = await waitFor(async () => {
      assert.equal(app.exitCode, null, "packaged Electron exited during startup");
      try { return (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(page => page.type === "page" && page.url.startsWith(apiBase)); }
      catch { return false; }
    }, "packaged renderer");
    cdp = await connectCDP(page.webSocketDebuggerUrl, errors); await cdp.call("Runtime.enable");
    await waitFor(() => js("Boolean(window.puddingElectronDesktop?.remoteAccess)"), "actual packaged remote preload");
    // Preload exists before the production React entry has initialized the shell.
    // Wait for the real Windows titlebar, not an arbitrary delay or fixture state.
    await waitFor(() => js("document.querySelectorAll('[data-windows-titlebar] [data-application-menu]').length >= 4"), "production Windows shell ready");
  }
  async function js(expression) {
    const result = await cdp.call("Runtime.evaluate", {expression, returnByValue: true, awaitPromise: true});
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails)); return result.result.value;
  }
  const bridge = (method, value) => js(`window.puddingElectronDesktop.remoteAccess.${method}(${value === undefined ? "" : JSON.stringify(value)})`);
  async function quitApp() {
    const target = await waitFor(async () => {
      try { return (await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json()).find(target => target.webSocketDebuggerUrl); } catch { return false; }
    }, "own packaged app inspector");
    mainProcess = await connectCDP(target.webSocketDebuggerUrl, []);
    await mainProcess.call("Runtime.evaluate", {expression: "process.mainModule.require('electron').app.quit()"});
    mainProcess.socket.close(); mainProcess = null; cdp.socket.close(); cdp = null;
    await waitFor(() => app.exitCode !== null, "own packaged app quit"); assert.equal(app.exitCode, 0); app = null;
  }
  try {
    await waitFor(async () => { try { return (await jsonRequest(relayOrigin, "/healthz")).value.status === "ok"; } catch { return false; } }, "real HTTPS relay");
    await startApp();
    assert.equal(await js("document.documentElement.dataset.shell"), "electron-windows");
    const token = fs.readFileSync(path.join(home, "daemon.token"), "utf8").trim();
    const local = (route, options = {}) => jsonRequest(apiBase, route, {...options, headers: {Authorization: `Bearer ${token}`, ...options.headers}});
    let status = await bridge("getStatus");
    assert.equal(status.settings.enabled, false, "remote must be opt-in");
    assert.equal(status.devices.length, 0);
    check("actual packaged Windows main/preload starts with remote disabled and isolated data");
    const registered = (await jsonRequest(relayOrigin, "/admin/api/desktops", {method: "POST", status: 201,
      headers: {Authorization: `Bearer ${secret}`, Origin: relayOrigin}, body: {desktopID: status.desktopID, label: "Packaged Windows acceptance"}})).value;
    const settings = {enabled: true, lan: {enabled: true, port: lanPort}, relay: {enabled: true, url: relayOrigin, credential: registered.token}};
    await bridge("saveSettings", settings);
    status = await waitFor(async () => { const next = await bridge("getStatus"); assert.notEqual(next.lan.state, "error", JSON.stringify(next.lan)); assert.notEqual(next.relay.state, "error", JSON.stringify(next.relay)); return next.lan.state === "connected" && next.relay.state === "connected" ? next : false; }, "packaged LAN and WSS relay");
    const preferences = fs.readFileSync(path.join(home, "config", "desktop-preferences.json"), "utf8");
    assert.ok(!preferences.includes(registered.token), "relay credential is not plaintext");
    assert.equal(status.settings.relay.credentialConfigured, true);
    assert.equal(status.settings.relay.credential, undefined);
    check("LAN and real WSS relay connect together; Windows DPAPI protects the relay credential");
    const phones = {};
    const remoteAssets = path.join(appDir, "resources", "app", "web", "dist", "remote");
    const packagedHTML = fs.readFileSync(path.join(remoteAssets, "index.html"), "utf8");
    for (const mode of ["lan", "relay"]) {
      const url = new URL(status[mode].url), base = status[mode].url.replace(/\/$/, "");
      await jsonRequest(base, "/api/sessions", {status: 401});
      let html;
      for (const route of ["/", "/index.html", "/pair", "/s/sess_packaged_probe"]) {
        const page = await fetch(base + route); assert.equal(page.status, 200);
        assert.equal(page.headers.get("cache-control"), "no-store");
        html = await page.text();
        assert.equal(html, packagedHTML.replaceAll("__PUDDING_REMOTE_BASE__", `/d/${status.desktopID}/`));
      }
      for (const match of html.matchAll(/(?:src|href)="(\.\/assets\/[^" ]+)"/g)) {
        const resource = await fetch(new URL(match[1], base + "/")); assert.equal(resource.status, 200);
        assert.equal(resource.headers.get("cache-control"), "public, max-age=3600");
        assert.deepEqual(Buffer.from(await resource.arrayBuffer()), fs.readFileSync(path.join(remoteAssets, match[1])));
      }
      const pairing = await bridge("createPairing", mode);
      const claimed = await jsonRequest(base, "/remote/pairings/request", {method: "POST", headers: {Origin: url.origin}, body: {code: pairing.code, deviceName: `Packaged ${mode}`}});
      const cookieHeader = claimed.response.headers.get("set-cookie"); assert.match(cookieHeader, /HttpOnly/);
      if (mode === "relay") assert.match(cookieHeader, /Secure/);
      const cookie = cookieHeader.split(";", 1)[0];
      const request = (route, options = {}) => jsonRequest(base, route, {...options, headers: {Origin: url.origin, Cookie: cookie, ...options.headers}});
      await jsonRequest(base, "/remote/pairings/request", {method: "POST", status: 401, headers: {Origin: url.origin}, body: {code: pairing.code, deviceName: "Replay"}});
      await request("/api/providers", {status: 403});
      phones[mode] = {base, request, cookie, device: claimed.value.device};
      check(`${mode}: packaged deep-link assets, one-use pairing, cookie protection and denied secret routes`);
    }
    provider = http.createServer(async (request, response) => {
      for await (const _chunk of request) { /* Drain the isolated fixture request. */ }
      response.writeHead(200, {"Content-Type": "text/event-stream"});
      response.end(`data: ${JSON.stringify({choices: [{index: 0, delta: {content: "PACKAGED_REMOTE_OK"}, finish_reason: null}]})}\n\ndata: ${JSON.stringify({choices: [{index: 0, delta: {}, finish_reason: "stop"}]})}\n\ndata: [DONE]\n\n`);
    });
    await new Promise(resolve => provider.listen(0, "127.0.0.1", resolve));
    await local("/providers", {method: "POST", status: 201, body: {id: "remote-packaged", displayName: "Isolated packaged fixture", protocol: "openai-compatible", baseURL: `http://127.0.0.1:${provider.address().port}/v1`, apiKey: "fixture", models: [{id: "echo"}]}});
    const session = (await phones.lan.request("/api/sessions", {method: "POST", status: 201, body: {title: "Packaged Remote", provider: "remote-packaged", model: "echo"}})).value;
    sse = await startSSE(phones.relay.base + `/api/sessions/${session.id}/events`, phones.relay.cookie);
    const turn = (await phones.relay.request(`/api/sessions/${session.id}/submit`, {method: "POST", status: 202, body: {clientMessageID: crypto.randomUUID(), text: "Packaged relay acceptance"}})).value;
    await waitFor(() => sse.events.some(event => event.type === "turn.completed"), "packaged relay canonical SSE");
    assert.equal((await local(`/sessions/${session.id}/turns/${turn.turnID}`)).value.status, "completed");
    const messages = (await phones.lan.request(`/api/sessions/${session.id}/messages`)).value.messages;
    assert.ok(messages.some(message => message.text === "PACKAGED_REMOTE_OK"));
    sse.controller.abort(); await sse.done; sse = null;
    for (const mode of ["lan", "relay"]) {
      const item = (await phones[mode].request("/api/studio/items", {method: "POST", status: 201, body: {kind: "doc", name: `Packaged ${mode}`}})).value;
      const content = (await phones[mode].request(`/api/studio/items/${item.id}/content`)).value;
      await phones[mode].request(`/api/studio/items/${item.id}/content`, {method: "PUT", body: {clientRequestID: crypto.randomUUID(), expectedHash: content.contentHash, body: `Saved through packaged ${mode}`}});
      assert.equal((await local(`/studio/items/${item.id}/content`)).value.body, `Saved through packaged ${mode}`);
    }
    check("packaged LAN and relay share canonical sessions, submit/SSE history and Studio writes");
    await quitApp(); await startApp();
    status = await waitFor(async () => { const next = await bridge("getStatus"); return next.lan.state === "connected" && next.relay.state === "connected" ? next : false; }, "DPAPI credential reload and reconnect");
    await phones.lan.request("/api/sessions"); await phones.relay.request("/api/sessions");
    check("packaged restart decrypts DPAPI credential, reconnects both entries and retains grants");
    await bridge("revokeDevice", phones.relay.device.id);
    await phones.relay.request("/api/sessions", {status: 401}); await phones.lan.request("/api/sessions");
    check("canonical device revocation rejects relay access while LAN stays authorized");
    await bridge("saveSettings", {...status.settings, relay: {...status.settings.relay, enabled: false}});
    status = await bridge("getStatus"); assert.equal(status.relay.state, "disabled"); assert.equal(status.lan.state, "connected");
    await phones.lan.request("/api/sessions");
    await waitFor(async () => (await fetch(phones.relay.base + "/")).status === 503, "offline desktop page has no relay fallback");
    assert.equal((await fetch(relayOrigin + "/admin")).status, 200);
    check("disabling relay returns 503 for its desktop page, keeps admin available and preserves LAN");
    await bridge("saveSettings", {...status.settings, enabled: false});
    assert.equal((await bridge("getStatus")).lan.state, "disabled");
    const shot = await cdp.call("Page.captureScreenshot", {format: "png"}); fs.writeFileSync(path.join(report, "packaged-remote.png"), Buffer.from(shot.data, "base64"));
    assert.deepEqual(errors, []);
    await quitApp();
    for (const port of [daemonPort, debugPort, inspectPort, lanPort]) await assertPortAvailable(port);
    check("remote shutdown and packaged quit release owned listeners; no renderer errors");
  } catch (error) { failure = error; }
  finally {
    sse?.controller.abort(); cdp?.socket.close(); mainProcess?.socket.close();
    await stopChild(app); await stopChild(relay);
    if (provider) await closeServer(provider);
    proxy.destroySockets(); await closeServer(proxy);
    for (const log of appLogs) fs.closeSync(log); fs.closeSync(relayLog);
    fs.writeFileSync(path.join(report, "result.json"), JSON.stringify({passed: !failure, checks, errors, error: failure?.stack, appDir, home, lanHost}, null, 2));
    fs.rmSync(home, {recursive: true, force: true});
    fs.rmSync(secretFile, {force: true}); fs.rmSync(path.join(report, "relay-registrations.json"), {force: true});
  }
  if (failure) throw failure;
}
async function main() {
  assert.equal(process.platform, "win32");
  const [appDir, relayBinary] = process.argv.slice(2).map(value => path.resolve(value));
  assert.ok(appDir && relayBinary && process.argv.length === 4, "pass unpacked app directory and real relay executable");
  if (!process.env.PUDDING_REMOTE_SMOKE_TRUST_READY) {
    const report = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-remote-package-results-"));
    console.log(`Packaged remote report: ${report}`);
    const tls = createTestTLS(report);
    try {
      const child = spawn(process.execPath, [__filename, appDir, relayBinary], {stdio: "inherit", env: {...process.env,
        NODE_EXTRA_CA_CERTS: tls.certPath, PUDDING_REMOTE_SMOKE_TRUST_READY: "1", PUDDING_REMOTE_SMOKE_CERT_FILE: tls.certPath, PUDDING_REMOTE_SMOKE_KEY_FILE: tls.keyPath, PUDDING_REMOTE_PACKAGE_REPORT: report}});
      const [code] = await once(child, "exit"); process.exitCode = code ?? 1;
    } finally { fs.rmSync(path.join(report, "tls"), {recursive: true, force: true}); }
  } else await run(appDir, relayBinary, process.env.PUDDING_REMOTE_PACKAGE_REPORT);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
