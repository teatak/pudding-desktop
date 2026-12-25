// Run: PUDDING_CORE_BINARY=<fresh core binary> PUDDING_RELAY_BINARY=<relay binary> node scripts/remote-access-smoke.cjs
// Node 24+ and Go; build web/dist/remote first. Windows uses the same env vars with .exe paths.
// This script exercises three real processes over loopback HTTPS/WSS. The
// temporary certificate is trusted by a child process only through
// NODE_EXTRA_CA_CERTS; production trust and TLS settings are untouched.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createTestTLS } = require('../electron/test/fixtures/remote-tls.cjs');
const { createTestSafeStorage } = require('../electron/test/fixtures/safe-storage.cjs');
const { PluginCredentialBridge } = require('../electron/plugin-credential-bridge.cjs');
const { RemoteAccessGateway } = require('../electron/remote-access-gateway.cjs');
const { RemoteTunnelClient } = require('../electron/remote-tunnel-client.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const desktopRoot = path.resolve(__dirname, '..');

async function eventually(check, description, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { const value = await check(); if (value) return value; } catch (failure) { last = failure; }
    await delay(50);
  }
  throw new Error(`${description} timed out${last ? ': ' + last.message : ''}`);
}
async function listen(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return server.address().port; }
async function freePort() { const server = net.createServer(); const port = await listen(server); await new Promise(resolve => server.close(resolve)); return port; }
async function closeServer(server) { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)); }
function binaryOption(name, envName) {
  const index = process.argv.indexOf(name);
  const value = index < 0 ? process.env[envName] : process.argv[index + 1];
  if (!value) throw new Error(`Set ${envName} or ${name} to a freshly built binary`);
  return path.resolve(value);
}
function child(binary, args, env) {
  const processChild = spawn(binary, args, { stdio: ['pipe', 'ignore', 'ignore'], env: { ...process.env, ...env } });
  processChild.on('error', failure => { processChild.startFailure = failure; });
  return processChild;
}
async function stopChild(processChild, managed = false) {
  if (!processChild || processChild.exitCode !== null || processChild.signalCode !== null) return;
  const exited = once(processChild, 'exit');
  if (managed) processChild.stdin.end(); else processChild.kill('SIGTERM');
  const timer = setTimeout(() => processChild.kill('SIGKILL'), 5000);
  await exited; clearTimeout(timer);
  if (processChild.exitCode === null && processChild.signalCode === null) await exited;
}
async function jsonRequest(base, route, { method = 'GET', body, headers = {}, status = 200 } = {}) {
  const response = await fetch(base + route, { method, headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, status, `${method} ${route}`);
  return { response, value: status === 204 ? undefined : await response.json() };
}
function proxyServer(tls, target) {
  const sockets = new Set();
  const server = https.createServer(tls, (req, res) => {
    const outgoing = http.request(target() + req.url, { method: req.method, headers: { ...req.headers, host: new URL('https://' + req.headers.host).hostname, 'x-forwarded-proto': 'https' } }, upstream => {
      res.writeHead(upstream.statusCode, upstream.headers);
      upstream.pipe(res);
    });
    outgoing.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.on('aborted', () => outgoing.destroy());
    res.on('close', () => outgoing.destroy());
    req.pipe(outgoing);
  });
  server.on('connection', socket => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
  server.on('upgrade', (req, socket, head) => {
    const outgoing = http.request(target() + req.url, { method: 'GET', headers: { ...req.headers, host: new URL('https://' + req.headers.host).hostname, 'x-forwarded-proto': 'https' } });
    outgoing.once('upgrade', (response, upstream, upstreamHead) => {
      socket.write(`HTTP/1.1 ${response.statusCode} Switching Protocols\r\n` + Object.entries(response.headers).map(([name, value]) => `${name}: ${value}\r\n`).join('') + '\r\n');
      if (head.length) upstream.write(head);
      if (upstreamHead.length) socket.write(upstreamHead);
      socket.pipe(upstream); upstream.pipe(socket);
      socket.once('close', () => upstream.destroy());
      upstream.once('close', () => socket.destroy());
    });
    outgoing.once('error', () => socket.destroy());
    outgoing.end();
  });
  server.destroySockets = () => { for (const socket of sockets) socket.destroy(); };
  return server;
}
async function startSSE(url, cookie, after = '0') {
  const controller = new AbortController();
  const response = fetch(url, { headers: { Cookie: cookie, 'Last-Event-ID': after, Accept: 'text/event-stream' }, signal: controller.signal });
  const events = [];
  let terminated = false;
  const done = (async () => {
    try {
      const result = await response;
      assert.equal(result.status, 200, 'SSE status');
      assert.match(result.headers.get('content-type'), /text\/event-stream/);
      let buffer = '';
      for await (const chunk of result.body) {
        buffer += Buffer.from(chunk).toString('utf8').replaceAll('\r', '');
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          const id = /^id: (\d+)$/m.exec(frame)?.[1];
          const type = /^event: (.+)$/m.exec(frame)?.[1];
          if (type) events.push({ id: id ? Number(id) : undefined, type });
        }
      }
    } catch (failure) { if (!controller.signal.aborted && !['TypeError', 'AbortError'].includes(failure.name)) throw failure; }
    finally { terminated = true; }
  })();
  done.catch(() => undefined);
  return { events, done, controller, get terminated() { return terminated; } };
}

async function run() {
  const coreBinary = binaryOption('--core-binary', 'PUDDING_CORE_BINARY');
  const relayBinary = binaryOption('--relay-binary', 'PUDDING_RELAY_BINARY');
  await Promise.all([fs.access(coreBinary), fs.access(relayBinary)]);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pudding-remote-integration-'));
  const coreHome = path.join(root, 'core');
  const secretFile = path.join(root, 'admin-secret');
  const adminSecret = crypto.randomBytes(32).toString('hex');
  await fs.writeFile(secretFile, adminSecret, { mode: 0o600 });
  const assets = process.env.PUDDING_REMOTE_ASSETS_DIR || path.join(desktopRoot, 'web/dist/remote');
  await fs.access(path.join(assets, 'index.html'));
  const servedAssets = path.join(root, 'browser');
  await fs.cp(assets, servedAssets, { recursive: true });
  const tls = { cert: await fs.readFile(process.env.PUDDING_REMOTE_SMOKE_CERT_FILE), key: await fs.readFile(process.env.PUDDING_REMOTE_SMOKE_KEY_FILE), minVersion: 'TLSv1.2' };
  const corePort = await freePort(), relayPort = await freePort();
  const coreBase = `http://127.0.0.1:${corePort}`, relayInternal = `http://127.0.0.1:${relayPort}`;
  const publicRelay = proxyServer(tls, () => relayInternal);
  const relayOrigin = `https://127.0.0.1:${await listen(publicRelay)}`;
  const credentials = new PluginCredentialBridge({ home: coreHome, safeStorage: createTestSafeStorage() });
  let core, relay, gateway, tunnel, lan, sse, revokedSSE;
  let connections = 0;
  try {
    await credentials.start();
    core = child(coreBinary, ['--home', coreHome, '--addr', `127.0.0.1:${corePort}`, '--mock'], { PUDDING_HOME: coreHome, PUDDING_ELECTRON_MANAGED: '1', PUDDING_ELECTRON_BROWSER_BRIDGE_URL: '', PUDDING_ELECTRON_BROWSER_BRIDGE_TOKEN: '', PUDDING_ELECTRON_COMPUTER_BRIDGE_URL: '', PUDDING_ELECTRON_COMPUTER_BRIDGE_TOKEN: '' });
    const daemonToken = await eventually(async () => { if (core.startFailure) throw core.startFailure; return (await fs.readFile(path.join(coreHome, 'daemon.token'), 'utf8')).trim(); }, 'fresh core token');
    const localHeaders = { Authorization: `Bearer ${daemonToken}` };
    const local = (route, options = {}) => jsonRequest(coreBase, route, { ...options, headers: { ...localHeaders, ...options.headers } });
    const access = await eventually(async () => (await local('/remote/access')).value, 'core remote identity');
    const desktopID = access.desktopID;
    gateway = new RemoteAccessGateway({ apiBase: coreBase, getToken: () => daemonToken, staticDir: servedAssets, desktopID });
    gateway.startWatch();
    await eventually(() => gateway.watchReady, 'canonical authorization watcher');
    lan = http.createServer((req, res) => void gateway.handle(req, res, { mode: 'lan', origin: lanOrigin }));
    const lanOrigin = `http://127.0.0.1:${await listen(lan)}`;
    relay = child(relayBinary, [`--listen=127.0.0.1:${relayPort}`, `--data-file=${path.join(root, 'registrations.json')}`], { PUDDING_RELAY_ADMIN_SECRET_FILE: secretFile });
    await eventually(async () => { if (relay.startFailure) throw relay.startFailure; return (await jsonRequest(relayOrigin, '/healthz')).value.status === 'ok'; }, 'real relay health');
    const admin = (route, options = {}) => jsonRequest(relayOrigin, '/admin/api/desktops' + route, { ...options, headers: { Authorization: `Bearer ${adminSecret}`, Origin: relayOrigin, ...options.headers } });
    const registration = (await admin('', { method: 'POST', body: { desktopID, label: 'Integration' }, status: 201 })).value;
    tunnel = new RemoteTunnelClient({ url: relayOrigin, desktopID, token: registration.token, handle: (req, res) => gateway.handle(req, res, { mode: 'relay', origin: relayOrigin }), onState: state => { if (state.state === 'connected') connections++; } });
    tunnel.start();
    await eventually(() => tunnel.ready, 'authenticated real WSS hello');
    const relayBase = relayOrigin + `/d/${desktopID}`, lanBase = lanOrigin + `/d/${desktopID}`;
    async function pair(base, mode, origin) {
      console.log(`STEP pair ${mode}`);
      const code = (await local('/remote/pairings', { method: 'POST', body: { mode, origin }, status: 201 })).value;
      const claimed = await jsonRequest(base, '/remote/pairings/request', { method: 'POST', body: { code: code.code, deviceName: `${mode} smoke` }, headers: { Origin: origin } });
      const cookie = claimed.response.headers.get('set-cookie');
      assert.match(cookie, mode === 'relay' ? /HttpOnly; Secure; SameSite=Strict/ : /HttpOnly; SameSite=Strict/);
      assert.ok(claimed.value.device.id);
      await jsonRequest(base, '/remote/pairings/request', { method: 'POST', body: { code: code.code, deviceName: 'Replay' }, headers: { Origin: origin }, status: 401 });
      return { cookie: cookie.split(';', 1)[0], device: claimed.value.device };
    }
    console.log('STEP authenticated WSS / standard heartbeat');
    await delay(41000);
    assert.ok(tunnel.ready, 'Node client answers standard WebSocket Ping');
    assert.equal(connections, 1, 'heartbeat keeps the original authenticated tunnel');
    const relayPhone = await pair(relayBase, 'relay', relayOrigin);
    const lanPhone = await pair(lanBase, 'lan', lanOrigin);
    const phone = (route, options = {}) => jsonRequest(relayBase, route, { ...options, headers: { Origin: relayOrigin, Cookie: relayPhone.cookie, ...options.headers } });
    await eventually(() => gateway.watchReady, 'watcher after pairing');
    await local('/providers', {method:'POST',status:201,body:{id:'mock',displayName:'Public model catalog',protocol:'openai-compatible',baseURL:'http://127.0.0.1:1/private',apiKey:'smoke-secret-never-forward',models:[{id:'echo'},{id:'alternate',providerOptions:{openai:{reasoning_effort:'high'},privateSecret:'never-forward'}}]}});
    console.log('STEP REST session');
    const session = (await phone('/api/sessions', { method: 'POST', body: { title: 'Remote integration', provider: 'mock', model: 'echo' }, status: 201 })).value;
    assert.ok((await phone('/api/sessions')).value.sessions.some(value => value.id === session.id));
    for(const [base,origin,cookie] of [[relayBase,relayOrigin,relayPhone.cookie],[lanBase,lanOrigin,lanPhone.cookie]]){
      const remote=(route,options={})=>jsonRequest(base,route,{...options,headers:{Origin:origin,Cookie:cookie,...options.headers}});
      assert.equal((await remote('/remote/config')).value.protocol,3);
      const catalog=(await remote('/remote/models')).value;
      assert.equal(catalog.models.find(model=>model.model==='alternate').configuration.providerOptions.openai.reasoning_effort,'high');
      assert.ok(!JSON.stringify(catalog).includes('never-forward'));
      await remote(`/api/sessions/${session.id}`,{method:'PATCH',body:{provider:'mock',model:'alternate',reasoningEffort:'high'}});
      assert.equal((await local(`/sessions/${session.id}`)).value.model,'alternate');
      const previousMode = (await local(`/sessions/${session.id}`)).value.approvalMode;
      const approvalMode = previousMode === 'auto' ? 'ask' : 'auto';
      const viaRelay = base === relayBase;
      await remote(`/api/sessions/${session.id}`, {
        method: 'PATCH', body: { approvalMode }, status: viaRelay ? 200 : 400,
      });
      assert.equal((await local(`/sessions/${session.id}`)).value.approvalMode, viaRelay ? approvalMode : previousMode);
      const document=(await remote('/api/studio/items',{method:'POST',body:{kind:'page',name:'Remote transport document'},status:201})).value;
      const content=(await remote(`/api/studio/items/${document.id}/content`)).value;
      const text=`Saved through ${base===relayBase?'relay':'LAN'}`;
      await remote(`/api/studio/items/${document.id}/content`,{method:'PUT',body:{clientRequestID:crypto.randomUUID(),expectedHash:content.contentHash,body:text}});
      assert.equal((await local(`/studio/items/${document.id}/content`)).value.body,text);
      await remote('/api/providers',{status:403});
      const apps=(await remote('/api/plugins')).value;
      assert.ok(apps.plugins.every(plugin=>!plugin.endpoints));
    }
    console.log('STEP public models, scoped model PATCH, Relay-only approval mode and Studio writes through LAN and relay');

    await jsonRequest(lanBase, '/api/sessions', { headers: { Cookie: relayPhone.cookie }, status: 401 });
    for (const base of [relayBase, lanBase]) for (const route of ['/', '/index.html', '/pair', `/s/${session.id}`]) {
      const response = await fetch(base + route, { signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.ok(html.includes(`<base href="/d/${desktopID}/" />`));
      assert.ok(!html.includes('__PUDDING_REMOTE_BASE__'));
      assert.match(response.headers.get('content-security-policy'), /base-uri 'self'/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      for (const relative of [...html.matchAll(/(?:src|href)="(\.\/assets\/[^\"]+)"/g)].map(match => match[1])) {
        const asset = await fetch(new URL(relative, base + '/'), { signal: AbortSignal.timeout(10000) });
        assert.equal(asset.status, 200, 'deep-link static asset');
        assert.equal(asset.headers.get('cache-control'), 'public, max-age=3600');
        assert.deepEqual(Buffer.from(await asset.arrayBuffer()), await fs.readFile(path.join(servedAssets, relative)), 'desktop owns the exact asset bytes');
      }
    }
    console.log('STEP trusted HTTPS deep-link assets');
    const originalHTML = await fs.readFile(path.join(servedAssets, 'index.html'), 'utf8');
    await fs.writeFile(path.join(servedAssets, 'index.html'), originalHTML.replace('</head>', '<meta name="relay-smoke-desktop-build" content="updated"></head>'));
    const updatedPage = await fetch(relayBase + '/pair', { signal: AbortSignal.timeout(10000) });
    assert.match(await updatedPage.text(), /relay-smoke-desktop-build/);
    assert.ok(tunnel.ready && connections === 1, 'desktop browser update keeps the same relay and tunnel');
    await fs.writeFile(path.join(servedAssets, 'index.html'), originalHTML);
    console.log('STEP desktop-only UI update reaches the unchanged relay');
    const payload = Buffer.alloc(3 * 32768 + 13, 65);
    const form = new FormData(); form.set('file', new Blob([payload], { type: 'text/plain' }), 'smoke.txt');
    const upload = await fetch(relayBase + `/api/sessions/${session.id}/attachments`, { method: 'POST', headers: { Origin: relayOrigin, Cookie: relayPhone.cookie }, body: form, signal: AbortSignal.timeout(15000) });
    assert.equal(upload.status, 200, 'reverse tunnel attachment upload');
    const attachment = await upload.json();
    const download = await fetch(relayBase + '/api' + attachment.url, { headers: { Cookie: relayPhone.cookie }, signal: AbortSignal.timeout(15000) });
    assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), payload);
    const activeForm = new FormData();
    activeForm.set('file', new Blob(['<!doctype html><html><script>throw new Error("test fixture")</script></html>'], { type: 'text/html' }), 'active.xhtml');
    const activeUpload = await fetch(relayBase + `/api/sessions/${session.id}/attachments`, { method: 'POST', headers: { Origin: relayOrigin, Cookie: relayPhone.cookie }, body: activeForm, signal: AbortSignal.timeout(15000) });
    assert.equal(activeUpload.status, 200, 'active-document fixture upload');
    const activeAttachment = await activeUpload.json();
    for (const [base, cookie] of [[relayBase, relayPhone.cookie], [lanBase, lanPhone.cookie]]) {
      const document = await fetch(base + '/api' + activeAttachment.url, { headers: { Cookie: cookie }, signal: AbortSignal.timeout(15000) });
      assert.equal(document.status, 200);
      assert.equal(document.headers.get('x-content-type-options'), 'nosniff');
      assert.match(document.headers.get('content-security-policy'), /default-src 'none'/);
      assert.match(document.headers.get('content-security-policy'), /sandbox/);
      await document.arrayBuffer();
    }
    console.log('STEP attachment upload/download');
    sse = await startSSE(relayBase + `/api/sessions/${session.id}/events`, relayPhone.cookie);
    console.log('STEP submit');
    const submitted = (await phone(`/api/sessions/${session.id}/submit`, { method: 'POST', body: { clientMessageID: crypto.randomUUID(), text: Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ') }, status: 202 })).value;
    await eventually(() => sse.events.find(event => event.type === 'turn.started'), 'SSE turn.started');
    console.log('STEP SSE started, cancel');
    await phone(`/api/sessions/${session.id}/cancel`, { method: 'POST', body: {}, status: 202 });
    await eventually(() => sse.events.find(event => event.type === 'turn.cancelled'), 'canonical canceled lifecycle');
    console.log('STEP SSE terminal lifecycle');
    const turn = (await phone(`/api/sessions/${session.id}/turns/${submitted.turnID}`)).value;
    assert.equal(turn.status, 'cancelled');
    const seqs = sse.events.filter(event => event.id !== undefined).map(event => event.id);
    assert.ok(seqs.length >= 2); for (let i = 1; i < seqs.length; i++) assert.ok(seqs[i] > seqs[i - 1], 'monotonic SSE seq');
    console.log('STEP SSE abort and resume');
    sse.controller.abort(); await sse.done;
    const resumed = await startSSE(relayBase + `/api/sessions/${session.id}/events`, relayPhone.cookie, String(seqs[0]));
    await eventually(() => resumed.events.some(event => event.type === 'turn.cancelled'), 'Last-Event-ID replay');
    assert.ok(resumed.events.every(event => event.id === undefined || event.id > seqs[0]));
    resumed.controller.abort(); await resumed.done;
    console.log('STEP encoded canonical question reopen/answer/retry');
    const questionTurn = (await phone(`/api/sessions/${session.id}/submit`, { method: 'POST', body: { clientMessageID: crypto.randomUUID(), text: 'question fixture' }, status: 202 })).value;
    await eventually(async () => (await phone(`/api/sessions/${session.id}/turns/${questionTurn.turnID}`)).value.status === 'completed', 'completed fixture turn');
    const callID = 'question_call';
    const questionID = `${questionTurn.turnID}:${callID}`;
    const questionSchema = { type: 'form', title: 'Remote question fixture', steps: [{ id: 'choice', title: 'Choose', type: 'single_select', required: true, options: [{ value: 'yes', label: 'Yes' }] }] };
    // Only the isolated test DB is seeded: canonical tool parts recover a timed-out
    // question without a provider/UI bridge fixture or any production write path.
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(coreHome, 'data', 'pudding.db'));
    try {
      db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
      const assistant = db.prepare("SELECT id, created_at, turn_index FROM messages WHERE session_id=? AND turn_id=? AND role='assistant' ORDER BY created_at DESC LIMIT 1").get(session.id, questionTurn.turnID);
      assert.ok(assistant, 'fixture uses a real completed assistant message');
      const toolUse = [{ type: 'tool_use', id: callID, name: 'builtin_request_user_input', args: questionSchema }];
      db.prepare("UPDATE messages SET parts=?, text='', search_tokens='' WHERE id=?").run(JSON.stringify(toolUse), assistant.id);
      const toolResult = [{ type: 'tool_result', id: callID, name: 'builtin_request_user_input', ok: true, content: JSON.stringify({ requestID: questionID, status: 'timeout' }) }];
      db.prepare("INSERT INTO messages (id,session_id,turn_id,role,text,parts,turn_index,created_at) VALUES (?,?,?,'tool','',?,?,?)").run(crypto.randomUUID(), session.id, questionTurn.turnID, JSON.stringify(toolResult), assistant.turn_index + 1, assistant.created_at + 1);
      db.exec('COMMIT');
    } finally { db.close(); }
    const questionRoute = `/api/sessions/${session.id}/input-requests/${encodeURIComponent(questionID)}`;
    const recovered = (await phone(questionRoute)).value;
    assert.equal(recovered.id, questionID); assert.equal(recovered.status, 'timeout'); assert.deepEqual(recovered.args, questionSchema);
    const reopened = (await phone(questionRoute)).value;
    assert.equal(reopened.id, questionID); assert.equal(reopened.status, 'timeout');
    const answer = { action: 'answer', text: 'Remote fixture: yes', parts: [{ type: 'form_result', title: questionSchema.title, schema: questionSchema, result: { choice: 'yes' } }, { type: 'text', text: 'Remote fixture: yes' }] };
    const answered = (await phone(questionRoute, { method: 'POST', body: answer })).value;
    assert.equal(answered.request.id, questionID); assert.equal(answered.request.status, 'answered');
    await eventually(async () => (await phone(`/api/sessions/${session.id}/turns/${answered.turnID}`)).value.status === 'completed', 'canonical question answer turn');
    const retried = (await phone(questionRoute, { method: 'POST', body: answer })).value;
    assert.equal(retried.request.status, 'answered');
    const canonicalAnswer = (await phone(`/api/sessions/${session.id}/messages`)).value.messages.filter(message => message.clientMessageID === `input-flow-${questionID}`);
    assert.equal(canonicalAnswer.length, 1, 'retry keeps one canonical question answer');
    assert.equal(canonicalAnswer[0].role, 'user');
    assert.deepEqual(canonicalAnswer[0].parts.find(part => part.type === 'form_result').result, { choice: 'yes' });
    revokedSSE = await startSSE(relayBase + `/api/sessions/${session.id}/events`, relayPhone.cookie);
    await eventually(() => revokedSSE.events.some(event => event.id), 'active stream before revoke');
    console.log('STEP canonical device revoke');
    await local(`/remote/devices/${relayPhone.device.id}`, { method: 'DELETE', status: 204 });
    await eventually(() => revokedSSE.terminated, 'canonical device revocation closes active SSE');
    await phone('/api/sessions', { status: 401 });
    const relayPhone2 = await pair(relayBase, 'relay', relayOrigin);
    const relayCredentialStream = await startSSE(relayBase + `/api/sessions/${session.id}/events`, relayPhone2.cookie);
    await eventually(() => relayCredentialStream.events.some(event => event.id), 'active stream before relay revoke');
    console.log('STEP relay revoke');
    await admin('/' + desktopID, { method: 'DELETE', status: 204 });
    await eventually(() => !tunnel.ready && relayCredentialStream.terminated, 'relay credential revocation closes WSS and SSE');
    await jsonRequest(relayBase, '/api/sessions', { status: 503 });
    await jsonRequest(relayBase, '/pair', { status: 503 });
    console.log('STEP relay outage / LAN independence');
    await stopChild(relay); relay = null;
    const direct = await jsonRequest(lanBase, '/api/sessions', { headers: { Cookie: lanPhone.cookie } });
    assert.ok(direct.value.sessions.some(value => value.id === session.id), 'LAN survives relay outage');
  } finally {
    sse?.controller.abort(); revokedSSE?.controller.abort();
    tunnel?.stop();
    await gateway?.stop();
    if (lan) await closeServer(lan);
    publicRelay.destroySockets(); await closeServer(publicRelay);
    await stopChild(relay); await stopChild(core, true);
    await credentials.stop();
    await fs.rm(root, { recursive: true, force: true });
  }
  console.log('PASS remote access: real core + relay + Node gateway/client; LAN HTTP + trusted relay HTTPS/WSS; one-use authorization code/cookie; REST; upload/download/CSP/nosniff; SSE/cancel/resume; encoded canonical question reopen/answer/retry; device and relay revocation; desktop-owned deep links/assets and desktop-only UI updates; LAN after relay outage');
}

async function main() {
  if (!process.env.PUDDING_REMOTE_SMOKE_TRUST_READY) {
    const trustDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pudding-remote-test-trust-'));
    const generated = createTestTLS(trustDir);
    const ca = generated.certPath;
    try {
      const processChild = spawn(process.execPath, [__filename, ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, NODE_EXTRA_CA_CERTS: ca, PUDDING_REMOTE_SMOKE_TRUST_READY: '1', PUDDING_REMOTE_SMOKE_CERT_FILE: generated.certPath, PUDDING_REMOTE_SMOKE_KEY_FILE: generated.keyPath } });
      const [code] = await once(processChild, 'exit');
      process.exitCode = code ?? 1;
    } finally { await fs.rm(trustDir, { recursive: true, force: true }); }
  } else await run();
}
if (require.main === module) main().catch(failure => { console.error(failure.stack || failure.message); process.exitCode = 1; });
module.exports = {proxyServer, jsonRequest, startSSE, stopChild, closeServer};
