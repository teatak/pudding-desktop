const assert = require("node:assert/strict");
const test = require("node:test");

const { BrowserBridgeServer, classifyError } = require("../browser-bridge-server.cjs");

test("only authenticated camera requests capture a photo and disconnect cancels a pending shot", async t => {
  const started = Promise.withResolvers();
  const cancelled = Promise.withResolvers();
  let calls = 0;
  const server = new BrowserBridgeServer({}, async signal => {
    if (++calls === 1) return { jpeg: "photo" };
    signal.addEventListener("abort", () => cancelled.resolve(), { once: true });
    started.resolve();
    await cancelled.promise;
  });
  t.after(() => server.stop());
  const { url, token } = await server.start();
  const post = (key, signal) => fetch(url + "/desktop/camera", {
    method: "POST", headers: { authorization: "Bearer " + key }, signal,
  });
  assert.equal((await post("invalid")).status, 401);
  assert.equal(calls, 0);
  assert.deepEqual(await (await post(token)).json(), { jpeg: "photo" });
  const controller = new AbortController();
  const pending = post(token, controller.signal);
  await started.promise;
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await cancelled.promise;
});

test("batch close reports confirmed tabs on veto and keeps forced session disposal separate", async (t) => {
  const released = [];
  const server = new BrowserBridgeServer({
    async closeSession({sessionID}) {
      assert.equal(sessionID, "drafts");
      throw Object.assign(new Error("browser tab close cancelled"), {code:"browser_close_cancelled", closedTabIDs:["first"]});
    },
    releaseSession({sessionID}) { released.push(sessionID); },
  });
  t.after(() => server.stop());
  const {url, token} = await server.start();
  const post = path => fetch(url + "/browser/session/" + path, {
    method:"POST", headers:{authorization:"Bearer " + token}, body:JSON.stringify({sessionID:"drafts"}),
  });
  const result = await post("close");
  assert.equal(result.status, 409);
  assert.deepEqual(await result.json(), {error:"browser tab close cancelled",code:"browser_close_cancelled",retryable:false,closedTabIDs:["first"]});
  assert.deepEqual(released, []);
  assert.deepEqual(await (await post("release")).json(), {ok:true});
  assert.deepEqual(released, ["drafts"]);
});

test("rejected opens use the identity-checked rollback route, not ordinary close", () => {
  const request = {sessionID:"session",tabID:"tab",openID:"open"};
  const server = new BrowserBridgeServer({
    discardOpen(value) { assert.deepEqual(value, request); return {discarded:true}; },
    closeTab() { assert.fail("rollback used an unconditional close"); },
  });
  assert.deepEqual(server.route("/browser/tabs/discard-open", request), {discarded:true});
});

test("concurrent bridge starts share one listener and complete identity", async (t) => {
  const server = new BrowserBridgeServer({});
  t.after(() => server.stop());

  const first = server.start();
  const second = server.start();
  assert.equal(first, second);
  const [left, right] = await Promise.all([first, second]);
  assert.deepEqual(left, right);
  assert.match(left.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(left.token.length, 48);
});

test("a bridge start requested during stop waits for the old listener", async (t) => {
  const server = new BrowserBridgeServer({});
  t.after(() => server.stop());

  const first = await server.start();
  const stopping = server.stop();
  const restarted = server.start();
  await stopping;
  const second = await restarted;

  assert.notEqual(second.url, first.url);
  assert.notEqual(second.token, first.token);
  assert.equal(server.url, second.url);
  assert.equal(server.token, second.token);
});

test("classifies page element failures separately from missing tabs", () => {
  for(const code of ['browser_renderer_crashed','browser_renderer_unresponsive','browser_debugger_detached','browser_page_closed']) {
    assert.deepEqual(classifyError(Object.assign(new Error('page unavailable'),{code})),{status:409,code,retryable:false,message:'page unavailable'});
  }
  const auth=classifyError(Object.assign(new Error('user authentication pending'),{code:'browser_authentication_required'}));
  assert.deepEqual(auth,{status:409,code:'browser_authentication_required',retryable:false,message:'user authentication pending'});
  assert.deepEqual(classifyError(new Error("target element not found")), {
    status: 422,
    code: "element_not_found",
    retryable: false,
    message: "target element not found",
  });
  assert.deepEqual(classifyError(new Error("browser tab not found")), {
    status: 404,
    code: "browser_tab_not_found",
    retryable: false,
    message: "browser tab not found",
  });
  assert.deepEqual(classifyError(new Error("target is not editable: native value setter missing")), {
    status: 422,
    code: "element_not_editable",
    retryable: false,
    message: "target is not editable: native value setter missing",
  });
  assert.deepEqual(classifyError(new Error("browser input did not produce the expected value")), {
    status: 422,
    code: "input_value_mismatch",
    retryable: false,
    message: "browser input did not produce the expected value",
  });
});

test("classifies transient CDP and webview failures as retryable", () => {
  assert.equal(classifyError(new Error("browser_webview_not_ready")).retryable, true);
  assert.equal(classifyError(new Error("cdp detached during browser navigation")).code, "cdp_detached");
  assert.equal(classifyError(new Error("browser navigation timed out")).code, "navigation_timeout");
  for (const code of ['browser_screenshot_prepare_timeout','browser_screenshot_prepare_failed','browser_screenshot_capture_failed']) {
    const error = Object.assign(new Error('screenshot stage failed'), {code});
    assert.deepEqual(classifyError(error), {code, status:code.endsWith('timeout')?504:503, retryable:true, message:error.message});
  }
});

test("target changes require fresh observation rather than replaying input", () => {
  for (const [message, code, status] of [
    ["target reference expired or changed; observe again", "element_stale", 409],
    ["coordinate observation expired", "observation_stale", 409],
    ["coordinate outside target bounds. Use an element ref.", "coordinate_target_mismatch", 422],
    ['browser frame document changed; observe again', 'browser_frame_expired', 409],
    ['browser popup not found or closed', 'browser_window_not_found', 404],
    ['browser frame is obscured or outside the viewport', 'element_not_interactable', 422],
    ["target selector is ambiguous; use a reference from observe", "element_ambiguous", 422],
    ["target moved before click; observe again", "element_moved", 409],
    ["target element is moving; observe again", "element_moved", 409],
  ]) {
    assert.deepEqual(classifyError(new Error(message)), {message, code, status, retryable:false});
  }
});

test("classifies persistent webview limits", () => {
  assert.deepEqual(classifyError(new Error("browser tab limit reached")), {
    status: 429,
    code: "browser_tab_limit_reached",
    retryable: false,
    message: "browser tab limit reached",
  });
});

test("classifies rejected file URLs and only trusts bridge navigation requests", async () => {
  assert.deepEqual(classifyError(new Error("file URL is outside the session project")), {
    status: 403,
    code: "file_url_not_allowed",
    retryable: false,
    message: "file URL is outside the session project",
  });
  let received;
  const server = new BrowserBridgeServer({
    loadURL(request) {
      received = request;
      return { ok: true };
    },
  });
  await server.route("/browser/tabs/open", { fileRoot: "/project" });
  assert.equal(received._fileAuthorized, true);
  assert.equal(received.fileRoot, "/project");
});

test("routes native tab creation without waiting for a webview", async () => {
  let received;
  const server = new BrowserBridgeServer({
    createTab(request) {
      received = request;
      return { status: "pending", tabID: request.tabID };
    },
  });
  const result = await server.route("/browser/tabs/create", {
    sessionID: "session-1",
    tabID: "tab-1",
    url: "about:blank",
  });
  assert.equal(received._fileAuthorized, true);
  assert.equal(result.status, "pending");
  assert.equal(result.tabID, "tab-1");
});

test("routes project file grant revocation", async () => {
  let received;
  const server = new BrowserBridgeServer({
    revokeFileAccess(request) {
      received = request;
      return { closedTabIDs: ["tab-file"] };
    },
  });
  const result = await server.route("/browser/session/revoke-file-access", { sessionID: "session-1" });
  assert.deepEqual(received, { sessionID: "session-1" });
  assert.deepEqual(result, { closedTabIDs: ["tab-file"] });
});


test('disconnect cancels queued input without cancelling another request', {timeout: 5000}, async t => {
  const {BrowserHost} = require('../browser-host.cjs');
  const host = new BrowserHost();
  let release, accepted, closed;
  host.inputQueue = new Promise(resolve => { release = resolve; });
  const received = new Promise(resolve => { accepted = resolve; });
  const disconnected = new Promise(resolve => { closed = resolve; });
  const hits = [];
  let throttled = true;
  const slot={commandQueue:Promise.resolve(),webContents:{isDestroyed:()=>false,
    getBackgroundThrottling:()=>throttled,setBackgroundThrottling:value=>{throttled=value;},
    debugger:{isAttached:()=>true,sendCommand:async()=>({})}}};
  host.ensureDebugger=async()=>{};
  host.click = request => {
    const queued = host.runInputCommand(slot, () => { hits.push(request.tabID); return {ok:true}; });
    if (request.tabID === 'cancelled') accepted();
    return queued;
  };
  const server = new BrowserBridgeServer(host);
  const {url, token} = await server.start();
  t.after(async () => { release(); await server.stop(); });
  server.server.on('request', (req, res) => res.once('close', closed));
  const abort = new AbortController();
  const post = (tabID, signal) => fetch(url + '/browser/tabs/click', {
    method:'POST', headers:{authorization:'Bearer ' + token, 'content-type':'application/json'},
    body:JSON.stringify({sessionID:'fixture',tabID}), signal,
  });
  const first = post('cancelled',abort.signal);
  const rejected = assert.rejects(first, {name:'AbortError'});
  await received;
  abort.abort();
  await rejected;
  await disconnected;
  const second = post('live');
  release();
  assert.equal((await second).status,200);
  assert.deepEqual(hits,['live']);
  assert.equal(throttled,true);
});

test('cancellation, uncertain delivery and wait timeout are never retryable', () => {
  for (const code of ['browser_operation_cancelled','browser_action_outcome_unknown','browser_wait_timeout','browser_dialog_open','browser_dialog_expired','browser_permission_required']) {
    assert.equal(classifyError(Object.assign(new Error('test'),{code})).code, code);
    assert.equal(classifyError(Object.assign(new Error('test'),{code})).retryable,false);
  }
});


test('dialog route preserves target and explicit false response', async () => {
  let received;
  const server = new BrowserBridgeServer({dialog: request => { received = request; return {result:{responded:true}}; }});
  const request={sessionID:'s',tabID:'t',windowID:'w',action:'respond',dialogID:'d',accept:false};
  assert.deepEqual(await server.route('/browser/tabs/dialog',request), {result:{responded:true}});
  assert.deepEqual(received,request);
});

test('file routes authorize only the private upload bridge and preserve download scope',async()=>{
 let upload,download;
 const server=new BrowserBridgeServer({upload:input=>{upload=input;return {ok:true}},download:input=>{download=input;return {downloads:[]}}});
 await server.route('/browser/tabs/upload',{sessionID:'session',tabID:'tab',selector:'#file',files:['/snapshot/file.txt']});
 assert.equal(upload._fileAuthorized,true);assert.deepEqual(upload.files,['/snapshot/file.txt']);
 await server.route('/browser/downloads',{sessionID:'session',action:'wait',knownIDs:[]});
 assert.deepEqual(download,{sessionID:'session',action:'wait',knownIDs:[]});
 assert.equal(classifyError(new Error('browser download not found')).status,404);
 assert.equal(classifyError(Object.assign(new Error('upload outcome unknown after file selection: invalid target'),{code:'browser_action_outcome_unknown'})).code,'browser_action_outcome_unknown');
});
