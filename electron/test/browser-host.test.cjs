const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { pathToFileURL } = require("node:url");
const { layoutFormControls } = require('./helpers/form-layout.cjs');

const { BrowserHost } = require("../browser-host.cjs");
const {runBrowserOperation,checkCancellation,markInputDispatched}=require('../browser-operation.cjs');
const {browserContentsLifetime}=require('../browser-contents-lifetime.cjs');

test('one contents lifetime releases only owned listeners, runs all cleanups and reports failures', () => {
  const contents=new EventEmitter(),debug=new EventEmitter(),unrelated=()=>{};
  contents.on('destroyed',unrelated);debug.on('message',unrelated);
  const lifetime=browserContentsLifetime(contents),calls=[];
  for(let i=0;i<30;i++) {
    assert.equal(browserContentsLifetime(contents),lifetime);
    lifetime.on(debug,'event-'+i,()=>calls.push('event'));
    lifetime.add(()=>{calls.push(i);if(i===3)throw new Error('cleanup fixture failure');});
  }
  assert.equal(contents.listenerCount('destroyed'),2);
  assert.throws(()=>contents.emit('destroyed'),AggregateError);
  assert.deepEqual(calls,Array.from({length:30},(_,i)=>i));
  assert.deepEqual(debug.eventNames(),['message']);assert.deepEqual(contents.listeners('destroyed'),[unrelated]);
  contents.emit('destroyed');assert.equal(calls.length,30);
});

class FakeDebugger extends EventEmitter {
  constructor(webContents) {
    super();
    this.webContents = webContents;
    this.attached = false;
    this.attachCount = 0;
    this.commands = [];
    this.currentLoaderID = "loader-current";
  }

  isAttached() {
    return this.attached;
  }

  attach() {
    this.attached = true;
    this.attachCount += 1;
  }

  detach() {
    this.attached = false;
    this.emit("detach", {}, "target closed");
  }

  async sendCommand(method, params = {}) {
    this.commands.push({ method, params });
    if (method === "Page.enable" && this.failPageEnableOnce) {
      this.failPageEnableOnce = false;
      throw new Error("Page.enable failed once");
    }
    if (method === "Page.navigate") {
      const loaderID = `loader-${this.commands.length}`;
      this.webContents.url = params.url;
      if (!this.suppressNavigationEvent) {
        queueMicrotask(() => {
          this.currentLoaderID = loaderID;
          this.emit("message", {}, "Page.frameNavigated", { frame: { id: "main", loaderId: loaderID, url: params.url } });
        });
      }
      return { frameId: "main", loaderId: loaderID };
    }
    if (method === "Page.reload" || method === "Page.navigateToHistoryEntry") {
      const loaderID = `loader-${this.commands.length}`;
      if (this.deferNavigationCommand) {
        await new Promise((resolve) => {
          this.resolveNavigationCommand = resolve;
        });
      }
      if (!this.suppressNavigationEvent) {
        queueMicrotask(() => {
          this.currentLoaderID = loaderID;
          this.emit("message", {}, "Page.frameNavigated", { frame: { id: "main", loaderId: loaderID, url: this.webContents.url } });
        });
      }
      return {};
    }
    if (method === "Page.getNavigationHistory") {
      if (this.navigationHistoryFailures > 0) {
        this.navigationHistoryFailures -= 1;
        throw new Error("Not attached to an active page");
      }
      return this.history || { currentIndex: 0, entries: [{ id: 1, url: this.webContents.url }] };
    }
    if (method === "Page.getFrameTree") {
      return { frameTree: { frame: { id: "main", loaderId: this.currentLoaderID, url: this.webContents.url } } };
    }
    if (method === "Page.getLayoutMetrics") {
      const size = this.layoutSize || { width: 800, height: 600 };
      return {
        cssLayoutViewport: this.layoutViewport || { clientWidth: 800, clientHeight: 600 },
        cssContentSize: size,
      };
    }
    if (method === "Runtime.evaluate") {
      if (params.expression.includes("document.title") && params.expression.includes('link[rel~="icon"]') && this.pageMetadata) {
        return { result: { value: JSON.stringify(this.pageMetadata) } };
      }
      if (this.evaluateValues?.length) {
        return { result: { value: this.evaluateValues.shift() } };
      }
      return { result: { value: '{"width":800,"height":600,"deviceScaleFactor":1}' } };
    }
    return {};
  }
}

class FakeWebContents extends EventEmitter {
  constructor(id) {
    super();
    this.on("-run-dialog", () => {});
    this.id = id;
    this.url = "about:blank";
    this.destroyed = false;
    this.reloadCount = 0;
    this.stopCount = 0;
    this.findRequestID = 0;
    this.findRequests = [];
    this.stopFindActions = [];
    this.zoomFactor = 1;
    this.backgroundThrottling = true;
    this.hostWebContents = {
      getZoomFactor: () => 1, isDestroyed: () => false, backgroundThrottling: true,
      getBackgroundThrottling() { return this.backgroundThrottling; },
      setBackgroundThrottling(value) { this.backgroundThrottling = value; },
    };
    this.debugger = new FakeDebugger(this);
  }

  isDestroyed() {
    return this.destroyed;
  }

  getBackgroundThrottling() { return this.backgroundThrottling; }
  setBackgroundThrottling(value) { this.backgroundThrottling = value; }

  getURL() {
    return this.url;
  }

  getTitle() {
    return this.url;
  }

  reload() {
    this.reloadCount += 1;
    if (this.suppressReloadNavigationEvent) {
      return;
    }
    const loaderID = `loader-native-reload-${this.reloadCount}`;
    queueMicrotask(() => {
      this.debugger.currentLoaderID = loaderID;
      this.debugger.emit("message", {}, "Page.frameNavigated", {
        frame: { id: "main", loaderId: loaderID, url: this.url },
      });
      if (!this.suppressReloadFinishEvent) {
        queueMicrotask(() => this.emit("did-finish-load"));
      }
      if (!this.suppressReloadStopEvent) {
        queueMicrotask(() => this.emit("did-stop-loading"));
      }
    });
  }

  stop() {
    this.stopCount += 1;
    this.emit("did-stop-loading");
  }

  findInPage(text, options) {
    this.findRequestID += 1;
    this.findRequests.push({ text, options });
    return this.findRequestID;
  }

  stopFindInPage(action) {
    this.stopFindActions.push(action);
  }

  getZoomFactor() {
    return this.zoomFactor;
  }

  setZoomFactor(factor) {
    this.zoomFactor = factor;
  }

  print(options, callback) {
    this.printOptions = options;
    callback(this.printSuccess !== false, this.printFailureReason || "");
  }

  setWindowOpenHandler(handler) {
    this.windowOpenHandler = handler;
  }

  close(options) {
    this.closeOptions = options;
    let proceed = true;
    if (this.preventUnload) {
      proceed = false;
      this.emit("will-prevent-unload", { preventDefault() { proceed = true; } });
    }
    // Native Electron guests ignore proceed unless this completion is vetoed.
    let prevented = false;
    this.emit("-before-unload-fired", { preventDefault() { prevented = true; } }, proceed);
    if (!prevented) this.destroy();
  }

  destroy() {
    this.destroyed = true;
    this.emit("destroyed");
  }
}

class FakeBrowserWindow extends EventEmitter {
  constructor(webContents) {
    super();
    this.webContents = webContents;
    this.destroyed = false;
  }

  isDestroyed() {
    return this.destroyed;
  }

  isFocused() { return false; }

  destroy() {
    this.destroyed = true;
    this.emit("closed");
  }
}

async function recoveryFixture(t,hooks) {
  const host=new BrowserHost(undefined,undefined,undefined,undefined,undefined,hooks);
  const request={sessionID:'recovery',tabID:'tab'},slot=host.ensureSlot(request),contents=new FakeWebContents(901);
  contents.url='https://recovery.test/form';slot.webContents=contents;slot.committedURL=contents.url;slot.displayURL=contents.url;
  contents.loadURL=async url=>{
    contents.url=url;contents.emit('dom-ready');
    contents.debugger.emit('message',{},'Page.frameNavigated',{frame:{id:'main',loaderId:'new-document',url}});
    contents.emit('did-finish-load');contents.emit('did-stop-loading');
  };
  host.bindSlotEvents(slot);await host.ensureDebugger(slot);
  t.after(()=>host.closeAll());
  return {host,slot,contents,request};
}

test('crash rejects running and queued work immediately and recovery does not replay either',async t=>{
  const {host,slot,contents,request}=await recoveryFixture(t);
  let resume,late=0;const held=new Promise(resolve=>{resume=resolve;});
  const running=host.runCommand(slot,async()=>{await held;checkCancellation();late++;});
  const queued=host.runInputCommand(slot,async()=>{late++;});
  const rejected=Promise.all([assert.rejects(running,{code:'browser_renderer_crashed'}),assert.rejects(queued,{code:'browser_renderer_crashed'})]);
  await new Promise(resolve=>setImmediate(resolve));
  contents.emit('render-process-gone',{}, {reason:'crashed'});
  await rejected;
  assert.equal(host.listTabs(request).tabs[0].loadError.code,'browser_renderer_crashed');
  await assert.rejects(host.runCommand(slot,()=>{}),{code:'browser_renderer_crashed'},'the command API must remain promise-based for background listeners');
  await assert.rejects(host.observe(request),{code:'browser_renderer_crashed'});
  const result=await host.reload(request);
  assert.equal(result.loadError,undefined);assert.equal(result.url,'https://recovery.test/form');
  resume();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(late,0);
  assert.equal(await host.runInputCommand(slot,async()=>42),42);
});

test('renderer loss after input reports unknown outcome and releases the global input queue',async t=>{
  const {host,slot,contents}=await recoveryFixture(t);
  let resume,late=0;const held=new Promise(resolve=>{resume=resolve;});
  const pending=runBrowserOperation(new AbortController().signal,()=>host.runInputCommand(slot,async()=>{
    markInputDispatched();await held;checkCancellation();late++;
  }));
  const rejected=assert.rejects(pending,{code:'browser_action_outcome_unknown'});
  await new Promise(resolve=>setImmediate(resolve));contents.emit('unresponsive');await rejected;
  const healthy={webContents:new FakeWebContents(902),commandQueue:Promise.resolve()};
  assert.equal(await host.runInputCommand(healthy,async()=>7),7,'another tab cannot remain blocked by the failed renderer');
  contents.emit('responsive');
  resume();await new Promise(resolve=>setImmediate(resolve));assert.equal(late,0);
});

for (const failure of ['unresponsive','crash','detach']) {
  test(`${failure} recovery keeps a stale type end separate from the next input`, {timeout:2000}, async t => {
    const {typePrepareScript} = require('../page-operations.cjs');
    const {host,slot,contents,request} = await recoveryFixture(t);
    const oldRequest = {...request,selector:'#input',text:'old'};
    const newRequest = {...request,selector:'#input',text:'new'};
    let resumeOld,resumeNew,enteredOld,enteredNew,next;
    const oldReady = new Promise(resolve => {enteredOld=resolve;});
    const newReady = new Promise(resolve => {enteredNew=resolve;});
    const oldHeld = new Promise(resolve => {resumeOld=resolve;});
    const newHeld = new Promise(resolve => {resumeNew=resolve;});
    const starts=[],ends=[];
    host.onAutomationStart=event=>{starts.push(event);return true;};
    host.onAutomationEnd=event=>{ends.push(event);};
    const send=contents.debugger.sendCommand.bind(contents.debugger);
    contents.debugger.sendCommand=async(method,params)=>{
      if(method!=='Runtime.evaluate') return send(method,params);
      if(params.expression===typePrepareScript(oldRequest)) {enteredOld();await oldHeld;}
      if(params.expression===typePrepareScript(newRequest)) {enteredNew();await newHeld;}
      return {result:{value:'{"matchesExpected":true}'}};
    };
    t.after(async()=>{resumeOld();resumeNew();if(next)await next.catch(()=>{});});
    const code={unresponsive:'browser_renderer_unresponsive',crash:'browser_renderer_crashed',detach:'browser_debugger_detached'}[failure];
    const interrupted=assert.rejects(host.type(oldRequest),{code});
    await oldReady;
    if(failure==='detach') contents.debugger.detach();
    else contents.emit(failure==='crash'?'render-process-gone':'unresponsive');
    await interrupted;
    assert.equal(slot.automatedInputDepth,0,'a dead generation cannot keep suppressing user gestures');
    if(failure==='unresponsive') contents.emit('responsive');
    if(failure==='crash') await host.navigateUserTab(request,'reload');
    contents.emit('before-input-event',{}, {type:'keyDown'});
    assert.equal(host.consumeCredentialUserGesture(contents),true);
    next=host.type(newRequest);next.catch(()=>{});
    await newReady;
    assert.equal(starts.length,2,'new input must not wait for the failed renderer callback');
    assert.ok(starts[0].operationID);assert.ok(starts[1].operationID);
    assert.notEqual(starts[0].operationID,starts[1].operationID);
    resumeOld();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(ends.length,1);
    assert.equal(ends[0].operationID,starts[0].operationID,'late end must retain the interrupted operation identity');
    assert.equal(ends[0].ok,false);
    assert.equal(slot.automatedInputDepth,1,'late cleanup cannot decrement the new input generation');
    assert.equal(contents.debugger.commands.filter(({method,params})=>method==='Emulation.setFocusEmulationEnabled'&&!params.enabled).length,0);
    resumeNew();await next;
    assert.equal(ends[1].operationID,starts[1].operationID);assert.equal(ends[1].ok,true);
    assert.equal(slot.automatedInputDepth,0);
  });
}

test('a whole polling wait is invalidated even if the renderer recovers between reads',async t=>{
  const {host,contents,request}=await recoveryFixture(t);
  contents.debugger.evaluateValues=['{"matched":false}'];
  const pending=host.wait({...request,condition:'visible',selector:'#later',timeoutMs:1000});
  const rejected=assert.rejects(pending,{code:'browser_renderer_unresponsive'});
  await new Promise(resolve=>setImmediate(resolve));contents.emit('unresponsive');contents.emit('responsive');await rejected;
  assert.equal(host.listTabs(request).tabs[0].loadError,undefined);
});

test('explicit hung-page recovery terminates the old renderer and loads a fresh URL once',async t=>{
  const {host,contents,request}=await recoveryFixture(t);let kills=0,loads=0;
  const load=contents.loadURL;
  contents.forcefullyCrashRenderer=()=>{kills++;queueMicrotask(()=>contents.emit('render-process-gone',{}, {reason:'killed'}));};
  contents.loadURL=async url=>{loads++;await load(url);};
  contents.emit('unresponsive');
  await Promise.all([host.navigateUserTab(request,'reload'),host.navigateUserTab(request,'reload')]);
  assert.equal(kills,1);assert.equal(loads,1);assert.equal(contents.reloadCount,0,'recovery must not resubmit a prior POST');
  assert.equal(host.listTabs(request).tabs[0].loadError,undefined);
});

test('a later explicit URL follows recovery and each request receives its own result', {timeout:2000}, async t => {
  const {host,contents,request}=await recoveryFixture(t);
  let release,started;
  const held=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  const loads=[],load=contents.loadURL,originalURL=contents.url;
  contents.loadURL=async url=>{loads.push(url);if(loads.length===1){started();await held;}return load(url);};
  t.after(release);
  contents.emit('render-process-gone');
  const recovering=host.navigateUserTab(request,'reload');
  await entered;
  const desired='https://different.test/new-page';
  const opening=host.openUserURL({...request,url:desired});
  const duplicate=host.openUserURL({...request,url:desired});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(loads,[originalURL]);
  release();
  const [first,second,repeated]=await Promise.all([recovering,opening,duplicate]);
  assert.equal(first.url,originalURL);assert.equal(second.url,desired);assert.equal(repeated.url,desired);
  assert.deepEqual(loads,[originalURL,desired]);
  assert.equal(host.listTabs(request).tabs[0].url,desired);
  assert.equal(contents.reloadCount,0,'recovery navigation always uses a new GET');
});

test('recovery keeps coordinating URLs after dom-ready until its current request settles', {timeout:2000}, async t => {
  const {host,slot,contents,request}=await recoveryFixture(t);
  let release,started;
  const held=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  const loads=[],load=contents.loadURL,originalURL=contents.url;
  contents.loadURL=async url=>{loads.push(url);await load(url);if(loads.length===1){started();await held;}};
  t.after(release);
  contents.emit('render-process-gone');
  const recovering=host.navigateUserTab(request,'reload');
  await entered;
  assert.equal(slot.runtime.error,null);
  const same=host.navigateUserTab(request,'reload');
  const desired='https://different.test/after-dom-ready';
  const opening=host.openUserURL({...request,url:desired});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(loads,[originalURL]);assert.equal(contents.reloadCount,0);
  release();
  const [first,repeated,second]=await Promise.all([recovering,same,opening]);
  assert.equal(first.url,originalURL);assert.equal(repeated.url,originalURL);assert.equal(second.url,desired);
  assert.deepEqual(loads,[originalURL,desired]);
});

for(const outcome of ['failure','cancellation']) {
  test(`a new recovery URL still loads after the previous request's ${outcome}`, {timeout:2000}, async t => {
    const {host,contents,request}=await recoveryFixture(t);
    let release,started;
    const held=new Promise(resolve=>{release=resolve;});
    const entered=new Promise(resolve=>{started=resolve;});
    const loads=[],load=contents.loadURL,originalURL=contents.url;
    contents.loadURL=async url=>{
      loads.push(url);
      if(loads.length===1) {
        started();await held;
        if(outcome==='failure') throw Object.assign(new Error('navigation failed'),{code:'ERR_FAILED'});
      }
      return load(url);
    };
    t.after(release);
    contents.emit('render-process-gone');
    const controller=new AbortController();
    const recovering=runBrowserOperation(controller.signal,()=>host.navigateUserTab(request,'reload'));
    const rejected=assert.rejects(recovering,{code:outcome==='failure'?'ERR_FAILED':'browser_action_outcome_unknown'});
    await entered;
    const desired=`https://different.test/after-${outcome}`;
    const opening=host.openUserURL({...request,url:desired});
    await new Promise(resolve=>setImmediate(resolve));
    if(outcome==='cancellation') controller.abort();
    release();await rejected;
    assert.equal((await opening).url,desired);
    assert.deepEqual(loads,[originalURL,desired]);
  });
}

test('debugger detachment invalidates queued work and resets observations before new commands',async t=>{
  const {host,slot,contents}=await recoveryFixture(t);
  let resume,resets=0;slot.commandQueue=new Promise(resolve=>{resume=resolve;});
  const queued=host.runCommand(slot,()=>assert.fail('stale queued command ran'));
  const rejected=assert.rejects(queued,{code:'browser_debugger_detached'});
  contents.debugger.detach();await rejected;resume();
  contents.mainFrame={framesInSubtree:[{detached:false,isDestroyed:()=>false,executeJavaScript:async expression=>{assert.ok(expression.includes('pudding.page.targets'));resets++;}}]};
  assert.equal(await host.runCommand(slot,async()=>5),5);assert.equal(resets,1);
  assert.equal(contents.debugger.attachCount,2);
});

for (const closing of [true, false]) {
  test(`popup debugger setup interrupted by ${closing ? 'native close' : 'live detach'} ignores the late frame reply`, {timeout:2000}, async t=>{
    const {host,slot}=await recoveryFixture(t);
    const contents=new FakeWebContents(903),window=new FakeBrowserWindow(contents);
    const started=Promise.withResolvers(),reply=Promise.withResolvers();
    const send=contents.debugger.sendCommand.bind(contents.debugger);
    contents.debugger.sendCommand=(method,...args)=>{
      if(method==='Target.setAutoAttach') {
        started.resolve();
        return reply.promise;
      }
      return send(method,...args);
    };
    const errors=t.mock.method(console,'error',()=>{});
    host.bindPopupWindow(slot,window);
    await started.promise;
    const [popup]=host.popupTargets.values();
    const code=closing ? 'browser_page_closed' : 'browser_debugger_detached';
    const interrupted=assert.rejects(popup.cdpReady,{code});
    // Electron can complete the last pending command before reporting destroyed.
    if(closing) contents.emit('will-destroy');
    contents.debugger.detach();
    reply.resolve({});
    await interrupted;
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(popup.cdpAttached,false);
    assert.equal(errors.mock.callCount(),closing ? 0 : 1);
    if(closing) {
      await assert.rejects(host.ensureDebugger(popup),{code});
      assert.equal(contents.debugger.attachCount,1);
      contents.destroy();
      window.destroy();
      assert.deepEqual(host.listWindows(slot),[]);
    } else {
      assert.equal(errors.mock.calls[0].arguments[1].code,code);
      await host.ensureDebugger(popup);
      assert.equal(contents.debugger.attachCount,2);
    }
  });
}

test('popup crash recovery stays with its owner and a recovered page dismisses its prompt',async t=>{
  const prompts=[];
  const {host,slot,contents}=await recoveryFixture(t,{showRecovery:async(source,data,signal)=>{
    prompts.push({source,data,signal});return new Promise(()=>{});
  }});
  const popupContents=new FakeWebContents(903),window=new FakeBrowserWindow(popupContents);
  window.isFocused=()=>false;
  host.bindPopupWindow(slot,window,{url:'https://popup.test/'});
  await new Promise(resolve=>setImmediate(resolve));
  popupContents.emit('unresponsive');
  assert.equal(prompts.length,1);assert.equal(prompts[0].source,popupContents);
  assert.equal(slot.runtime.error,null);assert.equal(contents.destroyed,false);
  popupContents.emit('responsive');assert.equal(prompts[0].signal.aborted,true);
});

test('a popup can recover when a crash interrupts its initial frame tracking setup', {timeout: 2000}, async t => {
  const {host,slot,request}=await recoveryFixture(t);
  const contents=new FakeWebContents(903),debug=contents.debugger;
  const errors=t.mock.method(console,'error',()=>{});
  contents.url='https://popup.test/';
  const started=Promise.withResolvers(),interrupted=Promise.withResolvers();
  const send=debug.sendCommand.bind(debug);
  let interruptedOnce=false;
  debug.sendCommand=(method,params)=>{
    if(method==='Page.addScriptToEvaluateOnNewDocument' && !interruptedOnce) {
      interruptedOnce=true;
      started.resolve();
      return interrupted.promise;
    }
    return send(method,params);
  };
  const loads=[];
  contents.loadURL=async url=>{
    loads.push(url);
    // Electron delivers the old command's failure when recovery navigates.
    interrupted.reject(new Error('Target crashed'));
    contents.emit('dom-ready');
  };
  host.bindPopupWindow(slot,new FakeBrowserWindow(contents),{url:contents.url});
  await started.promise;
  contents.emit('render-process-gone');
  const [{windowID}]=host.listWindows(slot);
  await host.reload({...request,windowID});
  assert.deepEqual(loads,[contents.url]);
  assert.deepEqual(errors.mock.calls.map(call=>call.arguments[1].code),['browser_renderer_crashed']);
  assert.ok(debug.commands.some(command=>command.method==='Target.setAutoAttach'),
    'frame tracking must finish on the recovered popup');
});

test('popup automation never activates or restores windows and an old end cannot release new input', async t => {
  const {host,slot}=await recoveryFixture(t);
  const contents=new FakeWebContents(904),window=new FakeBrowserWindow(contents);
  const focusChanges=[];
  window.isMinimized=()=>true;window.isFocused=()=>true;
  window.restore=()=>focusChanges.push('restore');
  window.focus=()=>focusChanges.push('popup');
  contents.focus=()=>focusChanges.push('contents');
  host.bindPopupWindow(slot,window,{url:'https://popup.test/'});
  const popup=[...host.popupTargets.values()][0];
  const old=host.createAutomation(popup,'type');host.noteAutomationStart(popup,old);
  contents.emit('unresponsive');contents.emit('responsive');
  const next=host.createAutomation(popup,'type');host.noteAutomationStart(popup,next);
  host.noteAutomationEnd(popup,old,false);
  assert.deepEqual(focusChanges,[]);assert.equal(popup.automatedInputDepth,1);
  host.noteAutomationEnd(popup,next,true);
  assert.deepEqual(focusChanges,[]);assert.equal(popup.automatedInputDepth,0);
});

test("waits for a renderer webview and navigates it through persistent CDP", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const request = { sessionID: "session-1", tabID: "tab-1", url: "https://example.com/" };
  const opening = host.ensure(request);

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(required.length, 1);
  assert.match(required[0].requestID, /^webview_/);
  assert.equal(required[0].url, request.url);

  const webContents = new FakeWebContents(42);
  await host.registerWebContents({ ...required[0], webContentsID: 42 }, webContents);
  const opened = await opening;
  assert.equal(opened.url, request.url);
  assert.equal(opened.runtimeID, "webContents:42");
  assert.equal(webContents.debugger.attachCount, 1);
  assert.ok(webContents.debugger.commands.some(({ method }) => method === "Page.navigate"));

  await host.loadURL({ ...request, url: "https://example.org/" });
  assert.equal(webContents.debugger.attachCount, 1);
  assert.equal(webContents.debugger.isAttached(), true);
  assert.equal(webContents.url, "https://example.org/");

  host.closeAll();
});

test("reserves a new tab before its renderer webview is ready", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));

  const created = host.createTab({
    sessionID: "session-create",
    tabID: "tab-create",
    url: "about:blank",
  });

  assert.equal(created.status, "pending");
  assert.equal(created.tabID, "tab-create");
  assert.equal(created.runtimeID, "");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(required.length, 1);
  assert.equal(required[0].tabID, "tab-create");
  host.closeAll();
});

test("rejected-open rollback matches the exact open, not just the tab or renderer ID", async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  const open = openID => host.loadURL({...request, url:contents.url, openID});
  await open("old");
  await open("fresh");
  assert.deepEqual(host.discardOpen({...request, openID:"old"}), {discarded:false});
  assert.equal(host.getSlot(request), slot);
  assert.equal(contents.isDestroyed(), false);
  assert.deepEqual(host.discardOpen({...request, openID:"fresh"}), {discarded:true});
  assert.equal(host.slots.size, 0, "rollback must release native slot quota");
  assert.equal(contents.isDestroyed(), true);
  const replacement = host.ensureSlot(request);
  replacement.openID = "replacement";
  assert.deepEqual(host.discardOpen({...request, openID:"fresh"}), {discarded:false});
  assert.equal(host.getSlot(request), replacement);
  assert.deepEqual(host.discardOpen(request), {discarded:false}, "missing identity cannot delete a tab");
});

test("user navigation revokes the previous tool open's rollback ownership", async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  await host.loadURL({...request, url:contents.url, openID:"old"});
  host.startUserNavigation(slot, contents, "https://user.example/", () => {});
  assert.deepEqual(host.discardOpen({...request, openID:"old"}), {discarded:false});
  assert.equal(host.getSlot(request), slot);
  assert.equal(contents.isDestroyed(), false);
});

test("a URL tab starts loading its destination without publishing a blank tab", async (t) => {
  const required = [], updates = [];
  const host = new BrowserHost(value => updates.push(value), undefined, undefined, value => required.push(value));
  t.after(() => host.closeAll());
  const url = "https://example.com/initial";
  const created = host.createTab({ sessionID: "initial-url", url });
  assert.match(created.tabID, /^tab_/);
  assert.equal(created.url, url);
  assert.equal(created.loading, true);
  assert.equal(created.status, "pending");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(required[0].url, url);
  const contents = new FakeWebContents(442);
  const opened = await host.registerWebContents(required[0], contents);
  assert.equal(opened.url, url);
  assert.deepEqual(contents.debugger.commands.filter(command => command.method === "Page.navigate").map(command => command.params.url), [url]);
  assert.ok(updates.length > 0);
  assert.ok(updates.every(update => update.url === url));
  const blank = host.createTab({ sessionID: "initial-url" });
  assert.notEqual(blank.tabID, created.tabID);
  assert.equal(blank.url, "about:blank");
  assert.equal(blank.loading, false);
});

test("a user-created tab attaches while its initial page is still loading", async (t) => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, request => required.push(request));
  t.after(() => host.closeAll());
  const url = "https://example.com/slow";
  const tab = host.createTab({ sessionID: "initial-user-url", url }, { userNavigation: true });
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(446);
  let requestedURL;
  let rejectLoad;
  contents.loadURL = target => {
    requestedURL = target;
    return new Promise((_resolve, reject) => { rejectLoad = reject; });
  };

  const attached = await host.registerWebContents(required[0], contents);
  assert.equal(requestedURL, url);
  assert.equal(attached.url, url);
  assert.equal(attached.loading, true);
  assert.equal(attached.runtimeID, "webContents:446");

  const stopped = host.stop(tab);
  assert.equal(stopped.url, "about:blank");
  assert.equal(stopped.loading, false);
  rejectLoad(Object.assign(new Error("Navigation cancelled"), { code: "ERR_ABORTED", url }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.getTab(tab).loadError, undefined);
});

test("initial URL failure keeps the destination error page and rejects invalid URLs before creation", async (t) => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, value => required.push(value));
  t.after(() => host.closeAll());
  const request = { sessionID: "initial-error", url: "https://bad.example/" };
  const created = host.createTab(request);
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(443);
  const send = contents.debugger.sendCommand.bind(contents.debugger);
  contents.debugger.sendCommand = (method, params) => method === "Page.navigate"
    ? Promise.resolve({ errorText: "net::ERR_NAME_NOT_RESOLVED" }) : send(method, params);
  await assert.rejects(host.registerWebContents(required[0], contents), /ERR_NAME_NOT_RESOLVED/);
  const failed = host.getTab({ ...request, tabID: created.tabID });
  assert.equal(failed.url, request.url);
  assert.equal(failed.loading, false);
  assert.equal(failed.loadError.code, "ERR_NAME_NOT_RESOLVED");
  for (const url of ["javascript:alert(1)", "file:///private/file.html"]) {
    assert.throws(() => host.createTab({ sessionID: request.sessionID, url }), /invalid browser url|outside the session project/);
  }
  assert.equal(host.listTabs(request).tabs.length, 1);
});

test("a silent ensure keeps a restored browser tab in the background", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const opening = host.ensure({
    sessionID: "session-restore",
    tabID: "tab-restore",
    url: "https://example.com/",
    activate: false,
  });

  await new Promise((resolve) => setImmediate(resolve));
  await host.registerWebContents(required[0], new FakeWebContents(142));
  const restored = await opening;

  assert.equal(restored.activate, false);
  host.closeAll();
});

test("keeps a managed tab while Electron replaces its webview guest", async () => {
  const required = [];
  const updates = [];
  const host = new BrowserHost(
    (snapshot) => updates.push(snapshot),
    undefined,
    undefined,
    (request) => required.push(request),
  );
  const request = {
    sessionID: "session-guest-replacement",
    tabID: "tab-guest-replacement",
    url: "https://example.com/",
  };
  const opening = host.ensure(request);

  await new Promise((resolve) => setImmediate(resolve));
  const firstGuest = new FakeWebContents(144);
  await host.registerWebContents(required[0], firstGuest);
  await opening;
  assert.equal(host.getSlot(request).webviewRequestID, required[0].requestID);

  firstGuest.destroy();
  await new Promise((resolve) => setImmediate(resolve));
  const pending = host.listTabs({ sessionID: request.sessionID }).tabs;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].status, "pending");
  assert.notEqual(updates.at(-1).status, "lost");
  assert.ok(required.at(-1).requestID);
  assert.notEqual(required.at(-1).requestID, required[0].requestID, 'replacing native contents remounts the view');

  const replacementGuest = new FakeWebContents(145);
  const restored = await host.registerWebContents(required.at(-1), replacementGuest);
  assert.equal(restored.runtimeID, "webContents:145");
  assert.equal(host.listTabs({ sessionID: request.sessionID }).tabs.length, 1);
  await host.closeTab(request);
  assert.equal(updates.at(-1).webviewRequestID, required.at(-1).requestID);
  const previousRequestID = required.at(-1).requestID;
  const reopened = host.ensure(request);
  await new Promise(resolve => setImmediate(resolve));
  assert.notEqual(required.at(-1).requestID, previousRequestID);
  await host.registerWebContents(required.at(-1), new FakeWebContents(146));
  await reopened;
  host.closeAll();
});

test("preserves CDP frame fragments when attaching and navigating a webview", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const request = { sessionID: "session-fragment", tabID: "tab-fragment", url: "https://example.com/docs#intro" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const guest = new FakeWebContents(149);
  guest.url = request.url;
  const sendCommand = guest.debugger.sendCommand.bind(guest.debugger);
  guest.debugger.sendCommand = async (method, params) => method === "Page.getFrameTree"
    ? { frameTree: { frame: { id: "main", url: "https://example.com/docs", urlFragment: "#intro" } } }
    : sendCommand(method, params);
  try {
    await host.registerWebContents(required[0], guest);
    await opening;
    assert.equal(host.listTabs({ sessionID: request.sessionID }).tabs[0].url, request.url);
    guest.debugger.emit("message", {}, "Page.frameNavigated", {
      frame: { id: "main", loaderId: "next", url: "https://example.com/guide?q=1", urlFragment: "#install" },
    });
    assert.equal(host.listTabs({ sessionID: request.sessionID }).tabs[0].url, "https://example.com/guide?q=1#install");
  } finally {
    host.closeAll();
  }
});

test("recognizes only URLs owned by a managed browser tab", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const opening = host.ensure({
    sessionID: "session-attachment",
    tabID: "tab-attachment",
    url: "https://example.com/managed",
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(host.allowsAttachmentURL("https://example.com/managed"), true);
  assert.equal(host.allowsAttachmentURL("https://example.com/unmanaged"), false);
  await host.registerWebContents(required[0], new FakeWebContents(143));
  await opening;
  host.closeAll();
});

test("publishes one balanced open lifecycle while creating a new browser tab", async () => {
  let required;
  const lifecycle = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    (event) => {
      lifecycle.push(`start:${event.action}`);
      return true;
    },
    (request) => {
      required = request;
    },
    (event) => {
      lifecycle.push(`end:${event.action}:${event.ok}`);
    },
  );
  const request = { sessionID: "session-new-open", tabID: "tab-new-open", url: "https://example.com/" };
  const opening = host.loadURL(request);

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(required.url, request.url);
  assert.deepEqual(lifecycle, ["start:open"]);

  await host.registerWebContents(required, new FakeWebContents(71));
  const opened = await opening;
  assert.equal(opened.url, request.url);
  assert.deepEqual(lifecycle, ["start:open", "end:open:true"]);
  host.closeAll();
});

test("managed browser cancels Web Bluetooth device selection", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const opening = host.ensure({ sessionID: "session-bluetooth", tabID: "tab-bluetooth" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(43);
  await host.registerWebContents(required[0], webContents);
  await opening;

  let prevented = false;
  let selectedDevice = "device-1";
  webContents.emit(
    "select-bluetooth-device",
    { preventDefault: () => { prevented = true; } },
    [{ deviceId: "device-1" }],
    (deviceID) => { selectedDevice = deviceID; },
  );
  assert.equal(prevented, true);
  assert.equal(selectedDevice, "");
  host.closeAll();
});

test("uses native webContents for page find, print, and tab zoom", async () => {
  const required = [];
  const found = [];
  const interactions = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    undefined,
    (request) => required.push(request),
    undefined,
    {
      foundInPage: (result) => found.push(result),
      interaction: (event) => interactions.push(event),
    },
  );
  const request = { sessionID: "session-page-controls", tabID: "tab-page-controls" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(44);
  await host.registerWebContents(required[0], webContents);
  await opening;

  assert.deepEqual(host.findInPage({ ...request, text: "pudding" }), { requestID: 1 });
  assert.deepEqual(webContents.findRequests, [{ text: "pudding", options: { forward: true, findNext: false, matchCase: false } }]);
  webContents.emit("found-in-page", {}, { requestId: 1, activeMatchOrdinal: 2, matches: 3, finalUpdate: true });
  assert.deepEqual(found, [{ ...request, requestID: 1, activeMatchOrdinal: 2, matches: 3, finalUpdate: true }]);
  assert.deepEqual(host.findInPage({ ...request, text: "browser" }), { requestID: 2 });
  webContents.emit("found-in-page", {}, { requestId: 1, activeMatchOrdinal: 3, matches: 3, finalUpdate: true });
  assert.equal(found.length, 1);
  assert.deepEqual(host.stopFindInPage(request), { ok: true });
  assert.equal(webContents.stopFindActions.at(-1), "clearSelection");

  assert.deepEqual(host.zoom({ ...request, action: "in" }), { factor: 1.1, percent: 110 });
  assert.deepEqual(host.zoom({ ...request, action: "out" }), { factor: 1, percent: 100 });
  assert.deepEqual(host.zoom({ ...request, action: "reset" }), { factor: 1, percent: 100 });
  assert.deepEqual(host.getZoom(request), { factor: 1, percent: 100 });

  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-stoppable", url: "https://example.com/" },
  });
  assert.equal(host.listTabs({ sessionID: request.sessionID }).tabs[0].loading, true);
  const stopped = host.stop(request);
  assert.equal(webContents.stopCount, 1);
  assert.equal(stopped.loading, false);
  assert.equal(stopped.navigationSettled, true);

  assert.deepEqual(await host.print(request), { ok: true, canceled: false, reason: "" });
  assert.deepEqual(webContents.printOptions, { printBackground: true, usePrinterDefaultPageSize: true });
  webContents.printSuccess = false;
  webContents.printFailureReason = "Print job canceled";
  assert.deepEqual(await host.print(request), { ok: false, canceled: true, reason: "Print job canceled" });
  webContents.emit("before-mouse-event", {}, { type: "mouseDown" });
  webContents.emit("before-input-event", {}, { type: "keyDown", key: "Escape" });
  assert.deepEqual(interactions, [
    { ...request, kind: "pointer" },
    { ...request, kind: "keyboard", key: "Escape" },
  ]);
  webContents.destroyed = true;
  assert.deepEqual(host.stopFindInPage(request), { ok: true });
  assert.deepEqual(host.stopFindInPage({ sessionID: "missing", tabID: "missing" }), { ok: true });
  host.closeAll();
});

test('authentication reset blocks new tabs, late webview registrations and popups until the cache is cleared', async () => {
  const host=new BrowserHost();let release;
  host.authReset.getSession=()=>({closeAllConnections:()=>new Promise(resolve=>{release=resolve;}),clearAuthCache:async()=>{}});
  const reset=host.authReset.reset(),request={sessionID:'reset-session',tabID:'late-tab',url:'https://example.test'};
  assert.throws(()=>host.createTab(request),{code:'browser_authentication_reset'});
  assert.deepEqual(host.handleWindowOpen({}, {url:request.url}),{action:'deny'});
  const contents=new FakeWebContents(999);
  await assert.rejects(host.registerWebContents(request,contents),{code:'browser_authentication_reset'});
  assert.equal(contents.isDestroyed(),true);assert.equal(host.slots.size,0);
  release();await reset;
  assert.equal(host.createTab(request).tabID,request.tabID);host.closeAll();
});

test('closing a managed page ends pending and queued work, aborts recovery and releases all owned listeners', async () => {
  const required=[],host=new BrowserHost(undefined,undefined,undefined,r=>required.push(r));
  const request={sessionID:'lifetime',tabID:'tab'},opening=host.ensure(request);
  await new Promise(resolve=>setImmediate(resolve));
  const contents=new FakeWebContents(990),unrelated=()=>{};
  contents.on('custom-owner-event',unrelated);contents.debugger.on('custom-debug-event',unrelated);
  await host.registerWebContents(required[0],contents);await opening;
  const slot=host.getSlot(request),recovery=new AbortController();slot.recoveryPrompt=recovery;
  const initial=Object.fromEntries(contents.eventNames().map(name=>[name,contents.listenerCount(name)]));
  for(let i=0;i<20;i++) await host.registerWebContents(request,contents);
  assert.deepEqual(Object.fromEntries(contents.eventNames().map(name=>[name,contents.listenerCount(name)])),initial);
  let release,continued=false;
  const running=host.runCommand(slot,async()=>{await new Promise(resolve=>{release=resolve;});checkCancellation();continued=true;});
  const queued=host.runCommand(slot,()=>{continued=true;});
  const rejected=Promise.all([assert.rejects(running,{code:'browser_page_closed'}),assert.rejects(queued,{code:'browser_page_closed'})]);
  await new Promise(resolve=>setImmediate(resolve));
  host.destroySlot(slot);await rejected;release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(continued,false);assert.equal(recovery.signal.aborted,true);
  assert.equal(host.permissions.states.size,0);assert.equal(slot.fileContexts.contexts.size,0);
  assert.deepEqual(contents.eventNames(),['custom-owner-event']);assert.deepEqual(contents.debugger.eventNames(),['custom-debug-event']);
  host.closeAll();
});

test("reads the current non-editable browser text selection", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const request = { sessionID: "session-selection", tabID: "tab-selection" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(62);
  await host.registerWebContents(required[0], webContents);
  await opening;

  webContents.debugger.evaluateValues = [JSON.stringify({ selectionText: "selected browser text" })];
  assert.deepEqual(await host.readSelection(request), { selectionText: "selected browser text" });
  const evaluation = webContents.debugger.commands.filter(({ method }) => method === "Runtime.evaluate").at(-1);
  assert.match(evaluation.params.expression, /window\.getSelection/);
  assert.match(evaluation.params.expression, /contenteditable/);

  host.closeAll();
});

test("browser observations and click results redact password input values", async () => {
  const required = [];
  const lifecycle = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    (event) => {
      lifecycle.push(`start:${event.action}`);
      return true;
    },
    (request) => required.push(request),
    (event) => lifecycle.push(`end:${event.action}:${event.ok}`),
  );
  const request = { sessionID: "session-password", tabID: "tab-password" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(63);
  await host.registerWebContents(required[0], webContents);
  await opening;

  webContents.debugger.evaluateValues = [JSON.stringify({
    title: "Login",
    url: "https://example.com/login",
    readyState: "complete",
    text: "",
    textChars: 0,
    truncated: false,
    elements: [],
    totalElements: 125,
    nextOffset: 60,
  })];
  const observation = await host.observe({...request, offset: 30});
  assert.equal(observation.totalElements, 125);
  assert.equal(observation.nextOffset, 60);
  const observeEvaluation = webContents.debugger.commands.filter(({ method }) => method === "Runtime.evaluate").at(-1);
  assert.match(observeEvaluation.params.expression, /const offset = 30;/);
  assert.match(observeEvaluation.params.expression, /isPasswordInput/);
  assert.match(observeEvaluation.params.expression, /isPasswordInput\(el\) \? "" : el\.value/);
  assert.deepEqual(lifecycle, ["start:observe", "end:observe:true"]);

  webContents.debugger.evaluateValues = [JSON.stringify({
    ok: true,
    tag: "input",
    text: "Password",
    x: 20,
    y: 20,
    cursorX: 20,
    cursorY: 20,
    method: "pointer",
  })];
  await host.click({ ...request, selector: "#password" });
  const clickEvaluation = webContents.debugger.commands
    .filter(({ method, params }) => method === "Runtime.evaluate" && params.expression.includes("page.state.click"))
    .at(-1);
  assert.ok(clickEvaluation);

  host.closeAll();
});

test("reads browser text selected inside a child frame", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const request = { sessionID: "session-frame-selection", tabID: "tab-frame-selection" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(66);
  webContents.mainFrame = {
    framesInSubtree: [
      {
        isDestroyed: () => false,
        executeJavaScript: async () => JSON.stringify({ selectionText: "" }),
      },
      {
        isDestroyed: () => false,
        executeJavaScript: async () => JSON.stringify({ selectionText: "selected child frame text" }),
      },
    ],
  };
  await host.registerWebContents(required[0], webContents);
  await opening;

  assert.deepEqual(await host.readSelection(request), {
    selectionText: "selected child frame text",
  });

  host.closeAll();
});

test("falls back to the webview selection cache after focus moves to the composer", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const request = { sessionID: "session-selection-cache", tabID: "tab-selection-cache" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(63);
  await host.registerWebContents(required[0], webContents);
  await opening;

  assert.deepEqual(
    host.noteSelection(webContents, { selectionText: "cached browser text" }),
    {
      selected: true,
      selectionText: "cached browser text",
      sessionID: request.sessionID,
      tabID: request.tabID,
    },
  );
  const evaluationsBeforeCachedRead = webContents.debugger.commands.filter(
    ({ method }) => method === "Runtime.evaluate",
  ).length;
  assert.deepEqual(await host.readSelection(request), { selectionText: "cached browser text" });
  assert.equal(
    webContents.debugger.commands.filter(({ method }) => method === "Runtime.evaluate").length,
    evaluationsBeforeCachedRead + 1,
  );

  assert.deepEqual(
    host.noteSelection(webContents, { selectionText: "" }),
    {
      selected: false,
      selectionText: "",
      sessionID: request.sessionID,
      tabID: request.tabID,
    },
  );
  webContents.debugger.evaluateValues = [JSON.stringify({ selectionText: "" })];
  assert.deepEqual(await host.readSelection(request), { selectionText: "" });

  host.closeAll();
});

test("prefers the current live selection over an older cache in the same tab", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const request = { sessionID: "session-live-selection", tabID: "tab-live-selection" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(67);
  await host.registerWebContents(required[0], webContents);
  await opening;

  host.noteSelection(webContents, { selectionText: "older cached selection" });
  webContents.debugger.evaluateValues = [JSON.stringify({ selectionText: "current live selection" })];
  assert.deepEqual(await host.readSelection(request), { selectionText: "current live selection" });
  webContents.debugger.evaluateValues = [JSON.stringify({ selectionText: "" })];
  assert.deepEqual(await host.readSelection(request), { selectionText: "current live selection" });

  host.closeAll();
});

test("does not leak a cached selection from another browser tab", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const sessionID = "session-selection-tabs";
  const firstRequest = { sessionID, tabID: "tab-first", url: "https://first.example/" };
  const firstOpening = host.ensure(firstRequest);
  await new Promise((resolve) => setImmediate(resolve));
  const firstContents = new FakeWebContents(64);
  await host.registerWebContents(required.shift(), firstContents);
  await firstOpening;

  const secondRequest = { sessionID, tabID: "tab-second", url: "https://second.example/" };
  const secondOpening = host.ensure(secondRequest);
  await new Promise((resolve) => setImmediate(resolve));
  const secondContents = new FakeWebContents(65);
  await host.registerWebContents(required.shift(), secondContents);
  await secondOpening;

  host.noteSelection(secondContents, { selectionText: "Google selection" });
  firstContents.debugger.evaluateValues = [JSON.stringify({ selectionText: "" })];
  assert.deepEqual(await host.readSelection(firstRequest), { selectionText: "" });
  assert.deepEqual(await host.readSelection(secondRequest), { selectionText: "Google selection" });

  host.closeAll();
});

test("tracks browser selection changes through the CDP binding", async () => {
  const required = [];
  const selectionChanges = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    undefined,
    (request) => required.push(request),
    undefined,
    { selectionChanged: (selection) => selectionChanges.push(selection) },
  );
  const request = { sessionID: "session-cdp-selection", tabID: "tab-cdp-selection" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(68);
  await host.registerWebContents(required[0], webContents);
  await opening;

  assert.ok(webContents.debugger.commands.some(
    ({ method, params }) => method === "Runtime.addBinding" && params.name === "__puddingBrowserSelectionChanged",
  ));
  assert.ok(webContents.debugger.commands.some(
    ({ method, params }) => method === "Page.addScriptToEvaluateOnNewDocument"
      && params.source.includes("selectionchange"),
  ));
  webContents.debugger.emit("message", {}, "Runtime.bindingCalled", {
    name: "__puddingBrowserSelectionChanged",
    payload: JSON.stringify({ selectionText: "selected through cdp" }),
  });
  assert.deepEqual(selectionChanges, [{
    selected: true,
    selectionText: "selected through cdp",
    sessionID: request.sessionID,
    tabID: request.tabID,
  }]);
  webContents.debugger.evaluateValues = [JSON.stringify({ selectionText: "" })];
  assert.deepEqual(await host.readSelection(request), { selectionText: "selected through cdp" });

  host.closeAll();
});

test("captures dynamically updated favicons and publishes the resolved local image", async () => {
  const required = [];
  const snapshots = [];
  const resolutions = [];
  const resolved = "data:image/png;base64,cG5n";
  const host = new BrowserHost(
    (snapshot) => snapshots.push(snapshot),
    undefined,
    undefined,
    (request) => required.push(request),
    undefined,
    {
      resolveFavicon: async (request) => {
        resolutions.push(request);
        return resolved;
      },
    },
  );
  const opening = host.ensure({ sessionID: "session-favicon", tabID: "tab-favicon", url: "https://discord.com/login" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(49);
  await host.registerWebContents(required[0], webContents);
  await opening;

  webContents.emit("page-favicon-updated", {}, ["javascript:alert(1)", "https://discord.com/assets/favicon.ico"]);
  assert.equal(snapshots.at(-1).faviconURL, resolved, "keep the decoded icon while the replacement loads");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(resolutions, [
    {
      url: "https://discord.com/favicon.ico",
      pageURL: "https://discord.com/login",
    },
    {
      url: "https://discord.com/assets/favicon.ico",
      pageURL: "https://discord.com/login",
    },
  ]);
  assert.equal(snapshots.at(-1).faviconURL, resolved);
  host.closeAll();
});

test("keeps a decoded favicon across CDN updates, empty events and failed replacements, but not across sites", async () => {
  const required = [];
  const initial = "data:image/png;base64,YQ==";
  const replacement = "data:image/png;base64,Yg==";
  const pending = new Map();
  const host = new BrowserHost(undefined, undefined, undefined, request => required.push(request), undefined, {
    resolveFavicon: request => request.url === "https://news.qq.com/favicon.ico"
      ? Promise.resolve(initial)
      : new Promise(resolve => pending.set(request.url,resolve)),
  });
  const request = {sessionID:"favicon-retained",tabID:"favicon-retained",url:"https://news.qq.com/article"};
  const opening = host.ensure(request);
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(72);
  await host.registerWebContents(required[0],contents);
  await opening;
  await new Promise(resolve => setImmediate(resolve));
  const current = () => host.listTabs(request).tabs[0];
  assert.equal(current().faviconURL,initial);
  assert.equal(current().faviconStale,false,"the decoded site icon belongs to the current page");
  contents.emit("page-favicon-updated",{},[]);
  assert.equal(current().faviconURL,initial);

  const cdn = "https://mat1.gtimg.com/qqcdn/favicon.ico";
  contents.emit("page-favicon-updated",{},[cdn]);
  assert.equal(current().faviconURL,initial);
  pending.get(cdn)(replacement);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(current().faviconURL,replacement);
  contents.emit("page-favicon-updated",{},[]);
  assert.equal(current().faviconURL,replacement);

  const superseded = "https://mat1.gtimg.com/superseded.ico";
  contents.emit("page-favicon-updated",{},[superseded]);
  contents.emit("page-favicon-updated",{},[cdn]);
  pending.get(superseded)("data:image/png;base64,ZA==");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(current().faviconURL,replacement,"returning to the current icon cancels a pending replacement");

  const invalid = "https://mat1.gtimg.com/broken.ico";
  contents.emit("page-favicon-updated",{},[invalid]);
  pending.get(invalid)("");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(current().faviconURL,replacement,"a failed replacement must not erase a working icon");
  contents.emit("page-favicon-updated",{},[invalid]);
  const retried = "data:image/png;base64,Yw==";
  pending.get(invalid)(retried);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(current().faviconURL,retried,"a failed candidate may be retried later");

  const late = "https://mat1.gtimg.com/late.ico";
  contents.emit("page-favicon-updated",{},[late]);
  contents.debugger.emit("message",{},"Page.frameNavigated",{frame:{id:"main",loaderId:"other-site",url:"https://other.example/"}});
  assert.equal(current().faviconURL,"https://other.example/favicon.ico");
  assert.equal(current().faviconStale,true);
  pending.get(late)(replacement);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(current().faviconURL,"https://other.example/favicon.ico","a late icon from the old site must not return");
  host.closeAll();
});

test("publishes a provisional site favicon before the page reports its final icon", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const request = { sessionID: "session-favicon-navigation", tabID: "tab-favicon-navigation", url: "https://www.google.com/" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(71);
  await host.registerWebContents(required[0], webContents);
  await opening;

  const faviconURL = "https://www.google.com/favicon.ico";
  webContents.emit("page-favicon-updated", {}, [faviconURL]);
  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-search", url: "https://www.google.com/search?q=weather" },
  });
  assert.equal(host.listTabs(request).tabs[0].faviconURL, faviconURL);
  assert.equal(host.listTabs(request).tabs[0].faviconStale, false);

  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-example", url: "https://example.com/" },
  });
  assert.equal(host.listTabs(request).tabs[0].faviconURL, "https://example.com/favicon.ico");
  assert.equal(host.listTabs(request).tabs[0].faviconStale, true);

  const nextFaviconURL = "https://example.com/favicon.ico";
  webContents.emit("page-favicon-updated", {}, [nextFaviconURL]);
  assert.equal(host.listTabs(request).tabs[0].faviconURL, nextFaviconURL);
  assert.equal(host.listTabs(request).tabs[0].faviconStale, false);

  webContents.emit("page-favicon-updated", {}, []);
  assert.equal(host.listTabs(request).tabs[0].faviconURL, "");
  host.closeAll();
});

test("marks only a successfully settled navigation as a history visit", async () => {
  const required = [];
  const snapshots = [];
  const host = new BrowserHost(
    (snapshot) => snapshots.push(snapshot),
    undefined,
    undefined,
    (request) => required.push(request),
  );
  const request = { sessionID: "session-history", tabID: "tab-history", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(72);
  await host.registerWebContents(required[0], webContents);
  await opening;
  snapshots.length = 0;

  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-redirect", url: "https://www.sina.com.cn/" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(snapshots.some((snapshot) => snapshot.navigationSettled), false);
  assert.equal(snapshots.at(-1).loading, true);

  webContents.emit("did-finish-load");
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.equal(snapshots.at(-1).url, "https://www.sina.com.cn/");
  assert.equal(snapshots.at(-1).loading, false);
  assert.equal(snapshots.at(-1).navigationSettled, true);

  webContents.emit("did-finish-load");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(snapshots.filter((snapshot) => snapshot.navigationSettled).length, 1);

  webContents.emit("page-favicon-updated", {}, ["https://www.sina.com.cn/favicon.ico"]);
  assert.equal(snapshots.at(-1).navigationSettled, undefined);

  webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://missing.example/", true);
  webContents.emit("did-finish-load");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(snapshots.at(-1).navigationSettled, undefined);
  host.closeAll();
});

test("does not record a meta-refresh source page before the final navigation settles", async () => {
  const required = [];
  const snapshots = [];
  const host = new BrowserHost(
    (snapshot) => snapshots.push(snapshot),
    undefined,
    undefined,
    (request) => required.push(request),
  );
  const request = { sessionID: "session-meta-refresh", tabID: "tab-meta-refresh", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(73);
  await host.registerWebContents(required[0], webContents);
  await opening;
  snapshots.length = 0;

  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-source", url: "https://sina.com/" },
  });
  webContents.emit("did-finish-load");
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(snapshots.filter((snapshot) => snapshot.navigationSettled).map((snapshot) => snapshot.url), []);

  webContents.emit("did-start-navigation", {}, "https://www.sina.com.cn/", false, true);
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.deepEqual(snapshots.filter((snapshot) => snapshot.navigationSettled).map((snapshot) => snapshot.url), []);

  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-final", url: "https://www.sina.com.cn/" },
  });
  webContents.emit("did-finish-load");
  await new Promise((resolve) => setTimeout(resolve, 550));
  assert.deepEqual(snapshots.filter((snapshot) => snapshot.navigationSettled).map((snapshot) => snapshot.url), [
    "https://www.sina.com.cn/",
  ]);
  host.closeAll();
});

test("captures title and favicon when the page loaded before webview registration", async () => {
  const required = [];
  const snapshots = [];
  const resolved = "data:image/png;base64,cG5n";
  const host = new BrowserHost(
    (snapshot) => snapshots.push(snapshot),
    undefined,
    undefined,
    (request) => required.push(request),
    undefined,
    { resolveFavicon: async () => resolved },
  );
  const url = "https://buzzhive.example/admin/#dashboard";
  const faviconURL = "https://buzzhive.example/assets/favicon.png";
  const opening = host.ensure({ sessionID: "session-loaded-metadata", tabID: "tab-loaded-metadata", url });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(70);
  webContents.url = url;
  webContents.debugger.pageMetadata = { url, title: "BuzzHive Admin", faviconURL };

  const registered = await host.registerWebContents(required[0], webContents);
  await opening;

  assert.equal(registered.title, "BuzzHive Admin");
  assert.equal(registered.faviconURL, resolved);
  assert.equal(snapshots.at(-1).faviconURL, resolved);
  host.closeAll();
});

test("opens tab-like blank targets as managed browser tabs", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const opening = host.ensure({ sessionID: "session-window-tab", tabID: "tab-opener", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(44);
  await host.registerWebContents(required[0], webContents);
  await opening;
  webContents.url = "https://example.com/source";

  const result = webContents.windowOpenHandler({
    url: "https://example.com/next",
    frameName: "_blank",
    features: "",
    disposition: "foreground-tab",
    referrer: { url: "https://example.com/source", policy: "strict-origin-when-cross-origin" },
  });

  assert.deepEqual(result, { action: "deny" });
  const tabs = host.listTabs({ sessionID: "session-window-tab" }).tabs;
  assert.equal(tabs.length, 2);
  const nextTab = tabs.find((tab) => tab.tabID !== "tab-opener");
  assert.equal(nextTab.url, "https://example.com/next");
  assert.equal(nextTab.activate, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(required.length, 2);
  const nextContents = new FakeWebContents(47);
  let requested;
  nextContents.loadURL = (url, options) => {
    requested = { url, ...options };
    return new Promise(() => {});
  };
  const attached = await host.registerWebContents(required[1], nextContents);
  assert.equal(attached.loading, true);
  assert.deepEqual(requested, {
    url: "https://example.com/next",
    httpReferrer: { url: "https://example.com/source", policy: "strict-origin-when-cross-origin" },
  });
  host.closeAll();
});

test("keeps background link targets inactive", async () => {
  const required = [];
  const host = new BrowserHost(undefined, undefined, undefined, (request) => required.push(request));
  const opening = host.ensure({ sessionID: "session-background-tab", tabID: "tab-opener", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(48);
  await host.registerWebContents(required[0], webContents);
  await opening;

  assert.deepEqual(webContents.windowOpenHandler({
    url: "https://example.com/background",
    frameName: "_blank",
    features: "",
    disposition: "background-tab",
  }), { action: "deny" });
  const background = host.listTabs({ sessionID: "session-background-tab" }).tabs.find((tab) => tab.tabID !== "tab-opener");
  assert.equal(background.activate, false);
  const source = host.getSlot({sessionID:'session-background-tab',tabID:'tab-opener'});
  const click = host.createAutomation(source, 'click');
  host.noteAutomationStart(source, click);
  const link = {url: 'https://example.com/from-model', frameName: '_blank', disposition: 'foreground-tab'};
  assert.deepEqual(webContents.windowOpenHandler(link), {action:'deny'});
  assert.equal(host.listTabs(source).tabs.find(tab=>tab.url===link.url).activate, false);
  const popup = webContents.windowOpenHandler({...link, features:'popup,width=420'});
  assert.equal(popup.overrideBrowserWindowOptions.show, false);
  host.noteAutomationEnd(source, click, true);
  assert.equal(webContents.windowOpenHandler({...link, features:'popup,width=420'}).overrideBrowserWindowOptions.show, true);
  host.closeAll();
});

test("allows real child windows when native WindowProxy semantics are required", async () => {
  const required = [];
  const created = [];
  const blocked = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    undefined,
    (request) => required.push(request),
    undefined,
    {
      options: () => ({ backgroundColor: "#123456", webPreferences: { javascript: true, nodeIntegration: true } }),
      created: (window, context) => created.push({ window, context }),
      blockedNavigation: (context) => blocked.push(context),
    },
  );
  const opening = host.ensure({ sessionID: "session-window-popup", tabID: "tab-opener", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const openerContents = new FakeWebContents(45);
  await host.registerWebContents(required[0], openerContents);
  await opening;
  openerContents.url = "https://example.com/source";

  const result = openerContents.windowOpenHandler({
    url: "https://example.com/popup",
    frameName: "oauth-popup",
    features: "width=480,height=640",
    disposition: "new-window",
  });
  assert.equal(result.action, "allow");
  assert.equal(result.outlivesOpener, false);
  assert.equal(result.overrideBrowserWindowOptions.backgroundColor, "#123456");
  assert.equal(result.overrideBrowserWindowOptions.webPreferences.partition, "persist:pudding-default");
  assert.equal(result.overrideBrowserWindowOptions.webPreferences.contextIsolation, true);
  assert.equal(result.overrideBrowserWindowOptions.webPreferences.nodeIntegration, false);
  assert.equal(result.overrideBrowserWindowOptions.webPreferences.sandbox, true);
  assert.equal(result.overrideBrowserWindowOptions.webPreferences.webviewTag, false);

  const noOpenerResult = openerContents.windowOpenHandler({
    url: "https://example.com/detached",
    frameName: "_blank",
    features: "noopener,noreferrer,width=480",
    disposition: "new-window",
  });
  assert.equal(noOpenerResult.action, "allow");
  assert.equal(noOpenerResult.outlivesOpener, true);
  assert.equal(openerContents.windowOpenHandler({
    url: "",
    frameName: "",
    features: "",
    disposition: "foreground-tab",
  }).action, "allow");
  assert.equal(openerContents.windowOpenHandler({
    url: "blob:https://example.com/7f3f05ba-25d6-4f6a-b35c-e53fb7ec87d1",
    frameName: "blob-popup",
    features: "width=480",
    disposition: "new-window",
  }).action, "allow");
  assert.deepEqual(openerContents.windowOpenHandler({
    url: "blob:https://evil.example/7f3f05ba-25d6-4f6a-b35c-e53fb7ec87d1",
    frameName: "blob-popup",
    features: "width=480",
    disposition: "new-window",
  }), { action: "deny" });

  const popupContents = new FakeWebContents(46);
  const popupWindow = new FakeBrowserWindow(popupContents);
  openerContents.emit("did-create-window", popupWindow, { url: "https://example.com/popup" });
  assert.equal(created.length, 1);
  assert.equal(created[0].window, popupWindow);
  assert.equal(created[0].context.sessionID, "session-window-popup");
  assert.equal(typeof popupContents.windowOpenHandler, "function");
  const ownerRequest = {sessionID:'session-window-popup', tabID:'tab-opener'};
  const popupTargets = host.listWindows(host.getSlot(ownerRequest));
  assert.equal(popupTargets.length, 1);
  const popupRequest = {...ownerRequest, windowID:popupTargets[0].windowID};
  assert.equal(host.requireLiveSlot(popupRequest).webContents, popupContents);
  assert.throws(() => host.requireLiveSlot({...popupRequest, tabID:'another-tab'}), /popup not found/);
  assert.throws(() => host.requireLiveSlot({...popupRequest, sessionID:'another-session'}), /popup not found/);
  assert.equal(host.listTabs(ownerRequest).tabs.length, 1);
  let blobPrevented = false;
  popupContents.emit(
    "will-navigate",
    { preventDefault: () => { blobPrevented = true; } },
    "blob:https://example.com/7f3f05ba-25d6-4f6a-b35c-e53fb7ec87d1",
  );
  assert.equal(blobPrevented, false);

  let prevented = false;
  popupContents.emit("will-navigate", { preventDefault: () => { prevented = true; } }, "javascript:alert(1)");
  assert.equal(prevented, true);
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].url, "javascript:alert(1)");
  popupContents.preventUnload = true;
  await assert.rejects(host.closeSession(ownerRequest), {code:"browser_close_cancelled"});
  assert.equal(host.requireLiveSlot(popupRequest).webContents, popupContents);
  assert.equal(host.requireLiveSlot(ownerRequest).webContents, openerContents);
  popupContents.preventUnload = false;
  await host.closeSession(ownerRequest);
  assert.equal(popupWindow.isDestroyed(), true);
  assert.throws(() => host.requireLiveSlot(popupRequest), /popup not found/);
});

test("the native view picks up a URL changed between creation and attachment", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  const target = {sessionID: 'pending', tabID: 'changed'};
  host.createTab({...target, url: "https://initial.test/"});
  await new Promise(resolve => setImmediate(resolve));
  host.createTab({...target, url: "https://latest.test/"});
  const contents = new FakeWebContents(145);
  await host.registerWebContents({...target, requestID: required.requestID}, contents);
  assert.equal(contents.getURL(), "https://latest.test/");
  host.closeAll();
});

test("rejects a stale renderer registration", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, (request) => {
    required = request;
  });
  const opening = host.ensure({ sessionID: "session-2", tabID: "tab-2", url: "https://example.com/" });
  await new Promise((resolve) => setImmediate(resolve));

  await assert.rejects(
    host.registerWebContents({ ...required, requestID: "webview_stale" }, new FakeWebContents(43)),
    /stale browser webview registration/,
  );
  await assert.rejects(
    host.registerWebContents({ ...required, requestID: "" }, new FakeWebContents(46)),
    /stale browser webview registration/,
  );
  host.closeAll();
  await assert.rejects(opening, /browser tab closed/);
});

test("a late renderer registration cannot recreate a closed tab", async () => {
  const required = [];
  const updates = [];
  const host = new BrowserHost(
    (snapshot) => updates.push(snapshot),
    undefined,
    undefined,
    (request) => required.push(request),
  );
  const request = { sessionID: "session-closed-registration", tabID: "tab-closed", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(143);
  await host.registerWebContents(required[0], webContents);
  await opening;

  const closedSlot = host.getSlot(request);
  await host.closeTab(request);
  const updateCountAfterClose = updates.length;
  await assert.rejects(
    host.registerWebContents(required[0], new FakeWebContents(144)),
    /stale browser webview registration/,
  );
  host.noteUpdated(closedSlot);
  assert.equal(updates.length, updateCountAfterClose);
  assert.deepEqual(host.listTabs({ sessionID: request.sessionID }).tabs, []);
  host.closeAll();
});

test("retries CDP setup when the same webview registers again", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, (request) => {
    required = request;
  });
  const opening = host.ensure({ sessionID: "session-retry", tabID: "tab-retry", url: "https://example.com/" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(45);
  webContents.debugger.failPageEnableOnce = true;

  await assert.rejects(host.registerWebContents(required, webContents), /Page\.enable failed once/);
  await host.registerWebContents(required, webContents);
  const opened = await opening;

  assert.equal(opened.url, "https://example.com/");
  assert.equal(webContents.debugger.attachCount, 2);
  assert.equal(webContents.debugger.isAttached(), true);
  host.closeAll();
});

test("rejects full-page screenshots and clips outside the viewport before capture", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, (request) => {
    required = request;
  });
  const opening = host.ensure({ sessionID: "session-3", tabID: "tab-3", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(44);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.debugger.layoutSize = { width: 20_000, height: 2_000 };
  let captures = 0;
  webContents.capturePage = async () => { captures++; };

  await assert.rejects(
    host.screenshot({ sessionID: "session-3", tabID: "tab-3", fullPage: true }),
    /Full-page screenshots are not supported/,
  );
  await assert.rejects(
    host.screenshot({ sessionID: "session-3", tabID: "tab-3", clip: { x: 800, y: 0, width: 20, height: 10 } }),
    /invalid screenshot clip/,
  );
  assert.equal(captures, 0);
  host.closeAll();
});

test("prepares and releases the webview surface around screenshots", async (t) => {
  let required;
  let prepared = true;
  const lifecycle = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    (event) => {
      lifecycle.push(`start:${event.action}`);
      return prepared;
    },
    (request) => {
      required = request;
    },
    (event) => {
      lifecycle.push(`end:${event.action}:${event.ok}`);
    },
  );
  t.after(() => host.closeAll());
  const request = { sessionID: "session-screenshot", tabID: "tab-screenshot", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(70);
  const throttling = () => [webContents.hostWebContents.getBackgroundThrottling(), webContents.getBackgroundThrottling()];
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(png);
  png.writeUInt32BE(800, 16);
  png.writeUInt32BE(600, 20);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.executeJavaScript = async () => {
    assert.deepEqual(throttling(), [false, false]);
  };
  let captures = 0;
  webContents.capturePage = async (rect, options) => {
    captures++;
    assert.deepEqual(throttling(), [false, false]);
    assert.equal(rect, undefined, 'capture the viewport without clipping');
    assert.deepEqual(options, {stayHidden:true, stayAwake:true});
    return {toPNG: () => png};
  };

  webContents.debugger.layoutSize = { width: 20_000, height: 20_000 };
  webContents.debugger.layoutViewport = {clientWidth:784, clientHeight:584};
  const screenshot = await host.screenshot(request);
  // Scrollbar gutters belong to the captured surface, even though CDP's
  // layout viewport excludes them. Keep the image-to-click mapping unshrunk.
  assert.deepEqual(screenshot.captureBounds, { x: 0, y: 0, width: 800, height: 600 });
  assert.equal(screenshot.viewportWidth, 800);
  assert.equal(screenshot.viewportHeight, 600);
  assert.equal(screenshot.width, 800);
  assert.equal(screenshot.height, 600);
  assert.deepEqual(lifecycle, ["start:screenshot", "end:screenshot:true"]);
  assert.deepEqual(throttling(), [true, true]);

  png.writeUInt32BE(660, 16);
  const clipped = await host.screenshot(request);
  assert.deepEqual(clipped.captureBounds, { x: 0, y: 0, width: 660, height: 600 });
  assert.equal(clipped.viewportWidth, 800);
  assert.deepEqual(lifecycle.splice(2), ["start:screenshot", "end:screenshot:true"]);

  prepared = false;
  await assert.rejects(host.screenshot(request), {code:'browser_screenshot_prepare_failed'});
  assert.deepEqual(throttling(), [true, true]);
  assert.deepEqual(lifecycle, [
    "start:screenshot",
    "end:screenshot:true",
    "start:screenshot",
    "end:screenshot:false",
  ]);
  prepared = true;
  webContents.capturePage = async () => {captures++; throw new Error('capture backend rejected');};
  await assert.rejects(host.screenshot(request), {code:'browser_screenshot_capture_failed'});
  assert.deepEqual(throttling(), [true, true]);
  webContents.capturePage = async () => {captures++; return {toPNG: () => Buffer.alloc(0)};};
  await assert.rejects(host.screenshot(request), {code:'browser_screenshot_capture_failed', message:/empty image/});
  assert.deepEqual(throttling(), [true, true]);

  let finishPreparation;
  prepared = new Promise(resolve => { finishPreparation = resolve; });
  const controller = new AbortController();
  const cancelled = runBrowserOperation(controller.signal, () => host.screenshot(request));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(throttling(), [false, false]);
  const beforeCancel = captures;
  controller.abort();
  await assert.rejects(cancelled, {code:'browser_operation_cancelled'});
  assert.deepEqual(throttling(), [true, true]);
  finishPreparation(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(captures, beforeCancel);

  prepared = true;
  const beforeCapture = new AbortController();
  const send = webContents.debugger.sendCommand.bind(webContents.debugger);
  const observation = require('../page-operations.cjs').observationScript();
  webContents.debugger.sendCommand = async (method, params) => {
    const result = await send(method, params);
    if (method === 'Runtime.evaluate' && params.expression === observation) beforeCapture.abort();
    return result;
  };
  await assert.rejects(runBrowserOperation(beforeCapture.signal, () => host.screenshot(request)), {code:'browser_operation_cancelled'});
  assert.equal(captures, beforeCancel, 'cancellation after observation must not dispatch pixel capture');
  assert.deepEqual(throttling(), [true, true]);
});

test("rejects navigation immediately when the webview reports a main-frame load failure", async () => {
  let required;
  let latestSnapshot;
  const host = new BrowserHost((snapshot) => {
    latestSnapshot = snapshot;
  }, undefined, undefined, (request) => {
    required = request;
  });
  const opening = host.ensure({ sessionID: "session-fail", tabID: "tab-fail", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(47);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.debugger.suppressNavigationEvent = true;

  const navigation = host.loadURL({ sessionID: "session-fail", tabID: "tab-fail", url: "https://bad.example/" });
  await new Promise((resolve) => setImmediate(resolve));
  webContents.debugger.history = {
    currentIndex: 1,
    entries: [{ id: 1, url: "about:blank" }, { id: 2, url: "https://bad.example/" }],
  };
  webContents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://bad.example/", true);
  await assert.rejects(navigation, /browser navigation failed: ERR_NAME_NOT_RESOLVED/);
  await host.getSlot({ sessionID: "session-fail", tabID: "tab-fail" }).commandQueue;
  assert.equal(latestSnapshot.loadError.code, "ERR_NAME_NOT_RESOLVED");
  assert.equal(latestSnapshot.canGoBack, true);
  host.closeAll();
});

for (const kind of ["web", "file"]) test(`main-frame failures match normalized ${kind} URLs without accepting unrelated events`, async t => {
  const {host,slot,contents,request} = await recoveryFixture(t);
  let url = "https://missing.example/", alias = "https://MISSING.example:443", previousURL = "https://previous.example/";
  let file;
  if (kind === "file") {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-browser-failure-url-"));
    t.after(() => fs.rmSync(root, {recursive:true,force:true}));
    file = path.join(root, "entry page.html");
    fs.writeFileSync(file, "<h1>File fixture</h1>");
    url = pathToFileURL(fs.realpathSync(file)).href;
    alias = pathToFileURL(file).href.replace("file://", "file://localhost").replace("%20", " ");
    previousURL = pathToFileURL(path.join(root, "previous.html")).href;
    host.ensureSlot({...request,fileRoot:root,_fileAuthorized:true});
  }
  assert.notEqual(alias,url);
  host.beginUserNavigation(slot,url);
  for (const [failedURL,code,mainFrame] of [[previousURL,-2,true],[alias,-2,false],[alias,-3,true]]) {
    contents.emit("did-fail-load", {}, code, code === -3 ? "ERR_ABORTED" : "ERR_FAILED", failedURL, mainFrame);
    assert.equal(host.getTab(request).loadError,undefined);
    assert.equal(host.getTab(request).loading,true);
  }
  contents.emit("did-fail-load", {}, -2, "ERR_FAILED", alias, true);
  const failed = host.getTab(request);
  assert.equal(failed.url,url);
  assert.equal(failed.loadError?.code,"ERR_FAILED");
  assert.equal(failed.loading,false);
  await slot.commandQueue;
  if (file) {
    fs.unlinkSync(file); fs.mkdirSync(file);
    host.beginUserNavigation(slot,url);
    contents.emit("did-fail-load", {}, -10, "ERR_ACCESS_DENIED", url, true);
    assert.equal(host.getTab(request).loadError?.code,"ERR_ACCESS_DENIED", "an exact URL failure still applies if its file can no longer normalize");
    assert.equal(host.getTab(request).loading,false);
    await slot.commandQueue;
  }
});

test("preflight errors use inert native history entries without granting file access", async t => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  t.after(() => host.closeAll());
  const request = { sessionID: "error-history", tabID: "tab" };
  const opening = host.ensure({ ...request, url: "about:blank" });
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(147);
  const debuggerClient = contents.debugger;
  debuggerClient.history = { currentIndex: 0, entries: [{ id: 1, url: "about:blank" }] };
  const send = debuggerClient.sendCommand.bind(debuggerClient);
  debuggerClient.sendCommand = async (method, params) => {
    const history = debuggerClient.history;
    if (method === "Page.navigate") {
      history.entries.splice(history.currentIndex + 1);
      history.entries.push({ id: history.entries.length + 1, url: params.url });
      history.currentIndex++;
    } else if (method === "Page.navigateToHistoryEntry") {
      history.currentIndex = history.entries.findIndex(entry => entry.id === params.entryId);
      contents.url = history.entries[history.currentIndex].url;
    }
    return send(method, params);
  };
  await host.registerWebContents(required, contents);
  await opening;
  const error = { code: "ERR_FILE_NOT_FOUND", description: "missing file" };
  const failedURL = "file:///not-approved/missing.html?q=1#intro";
  const failed = await host.showNavigationError({ ...request, url: failedURL }, error);
  assert.equal(failed.url, failedURL);
  assert.equal(failed.title, failedURL);
  assert.deepEqual(failed.loadError, error);
  assert.equal(failed.canGoBack, true);
  assert.equal(failed.loading, false);
  assert.match(contents.url, /^about:blank#pudding-error=/);
  assert.deepEqual(host.getSlot(request).fileRoots, []);
  assert.equal(host.allowsFileURL({ ...request, url: failedURL }), false);
  const blank = await host.back(request);
  assert.equal(blank.url, "about:blank");
  assert.equal(blank.loadError, undefined);
  assert.equal(blank.canGoBack, false);
  assert.equal(blank.canGoForward, true);
  const forward = await host.forward(request);
  assert.equal(forward.url, failedURL);
  assert.deepEqual(forward.loadError, error);
  await host.back(request);
  const next = await host.loadURL({ ...request, url: "https://example.com/" });
  assert.equal(next.canGoForward, false);
  assert.equal(next.loadError, undefined);
  assert.deepEqual(debuggerClient.history.entries.map(entry => entry.url), ["about:blank", "https://example.com/"]);
  await host.closeTab(request);
  assert.equal(await host.showNavigationError({ ...request, url: failedURL }, error), null);
});

test("an immediate CDP navigation error rejects cleanly before a commit event", async t => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  t.after(() => host.closeAll());
  const request = { sessionID: "early-error", tabID: "tab", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(148);
  await host.registerWebContents(required, contents);
  await opening;
  const send = contents.debugger.sendCommand.bind(contents.debugger);
  contents.debugger.sendCommand = (method, params) => method === "Page.navigate"
    ? Promise.resolve({ errorText: "net::ERR_UNSAFE_PORT" }) : send(method, params);
  await assert.rejects(host.loadURL({ ...request, url: "http://127.0.0.1:1/" }), /ERR_UNSAFE_PORT/);
  const failed = host.getTab(request);
  assert.equal(failed.loadError?.code, "ERR_UNSAFE_PORT", "the error page is published before the request rejects");
  assert.equal(failed.loading, false);
  contents.debugger.sendCommand = send;
  await host.showNavigationError({ ...request, url: "file:///missing.html" }, {
    code: "ERR_FILE_NOT_FOUND", description: "missing file",
  });
  contents.debugger.sendCommand = (method, params) => method === "Page.navigate"
    ? Promise.resolve({ errorText: "net::ERR_UNSAFE_PORT" }) : send(method, params);
  await assert.rejects(host.loadURL({ ...request, url: "http://127.0.0.1:1/" }), /ERR_UNSAFE_PORT/);
  const nextFailure = host.getTab(request);
  assert.equal(nextFailure.url, "http://127.0.0.1:1/", "a previous inert file error must not mask the new failed URL");
  assert.equal(nextFailure.title, nextFailure.url);
  assert.equal(nextFailure.loadError?.code, "ERR_UNSAFE_PORT");
  await new Promise(resolve => setImmediate(resolve));
});

test("late failure events and renderer reports cannot replace a newer navigation", async t => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  t.after(() => host.closeAll());
  const request = { sessionID: "late-error", tabID: "tab", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(149);
  await host.registerWebContents(required, contents);
  await opening;
  const error = { code: "ERR_FILE_NOT_FOUND", description: "missing file" };
  contents.debugger.suppressNavigationEvent = true;
  const next = host.showNavigationError({ ...request, url: "file:///next-missing.html" }, error);
  void next.catch(() => undefined);
  await new Promise(resolve => setImmediate(resolve));
  contents.emit("did-fail-load", {}, -6, error.code, "file:///previous-missing.html", true);
  assert.equal(host.getTab(request).loadError, undefined, "late native failure is ignored while a newer URL is loading");
  contents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: host.getSlot(request).navigationWaiter.loaderID, url: contents.url },
  });
  assert.equal((await next).url, "file:///next-missing.html");
  const registered = await host.registerWebContents({ ...request, url: "file:///previous-missing.html", loadError: error }, contents);
  assert.equal(registered.url, "file:///next-missing.html", "renderer registration cannot write error state back into native history");
});

test("redirect failures use the latest native navigation target", async t => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  t.after(() => host.closeAll());
  const request = { sessionID: "redirect-error", tabID: "tab", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(150);
  await host.registerWebContents(required, contents);
  await opening;
  contents.debugger.suppressNavigationEvent = true;
  const next = host.loadURL({ ...request, url: "https://redirect.example/" });
  await new Promise(resolve => setImmediate(resolve));
  contents.emit("did-start-navigation", {}, "https://redirect.example/", false, true);
  contents.emit("did-redirect-navigation", {}, "https://missing.example/", false, true);
  contents.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://missing.example/", true);
  await assert.rejects(next, /ERR_NAME_NOT_RESOLVED/);
  assert.equal(host.getTab(request).url, "https://missing.example/");
});

test("rejects a second live webview for the same session tab", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, (request) => {
    required = request;
  });
  const opening = host.ensure({ sessionID: "session-live", tabID: "tab-live", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  await host.registerWebContents(required, new FakeWebContents(48));
  await opening;

  await assert.rejects(
    host.registerWebContents(required, new FakeWebContents(49)),
    /browser webview already registered/,
  );
  host.closeAll();
});

test("click type and scroll use only the expected CDP command sequences", async () => {
  let required;
  const lifecycle = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    (event) => {
      lifecycle.push(`start:${event.action}`);
      return true;
    },
    (request) => {
      required = request;
    },
    (event) => {
      lifecycle.push(`end:${event.action}:${event.ok}`);
    },
  );
  const opening = host.ensure({ sessionID: "session-actions", tabID: "tab-actions", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(50);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.debugger.commands = [];
  webContents.debugger.evaluateValues = [
    '{"ok":true,"tag":"button","x":20,"y":30,"method":"pointer"}',
    '{"ok":true}',
    '{"ok":true,"tag":"input","cursorX":20,"cursorY":30,"expectedValueLength":7,"expectedValueHash":"12345678"}',
    '{"ok":true,"tag":"input"}',
    '{"ok":true,"tag":"input","textLength":7,"valueLength":7,"matchesExpected":true,"cursorX":20,"cursorY":30,"method":"target"}',
    '{"ok":true,"x":400,"y":300,"cursorX":400,"cursorY":300}',
    '{"ok":true,"x":0,"y":600,"cursorX":400,"cursorY":300,"method":"target"}',
  ];

  await host.click({ sessionID: "session-actions", tabID: "tab-actions", selector: "#save" });
  await host.type({ sessionID: "session-actions", tabID: "tab-actions", selector: "#name", text: "Pudding", clear: true });
  await host.scroll({ sessionID: "session-actions", tabID: "tab-actions", deltaY: 600 });

  assert.deepEqual(lifecycle, [
    "start:click",
    "end:click:true",
    "start:type",
    "end:type:true",
    "start:scroll",
    "end:scroll:true",
  ]);

  assert.deepEqual(webContents.debugger.commands.filter(({method})=>method==='Emulation.setFocusEmulationEnabled').map(({params})=>params.enabled),[true,false,true,false,true,false]);
  const pageCommands = webContents.debugger.commands.filter(({method})=>method!=='Emulation.setFocusEmulationEnabled');
  const methods = pageCommands.map(({ method }) => method);
  assert.deepEqual(methods, [
    "Runtime.evaluate",
    "Input.dispatchMouseEvent",
    "Runtime.evaluate",
    "Input.dispatchMouseEvent",
    "Input.dispatchMouseEvent",
    "Runtime.evaluate",
    "Runtime.evaluate",
    "Runtime.evaluate",
    "Runtime.evaluate",
    "Runtime.evaluate",
  ]);
  assert.equal(pageCommands[0].params.userGesture, undefined);
  assert.doesNotMatch(pageCommands[0].params.expression, /el\.click\(\)|focusTarget\.focus/);
  assert.deepEqual(webContents.debugger.commands.filter(({method}) => method === "Input.dispatchMouseEvent").map(({ params }) => params.type), [
    "mouseMoved",
    "mousePressed",
    "mouseReleased",
  ]);
  assert.deepEqual(webContents.debugger.commands.filter(({method}) => method === "Input.dispatchMouseEvent").map(({ params }) => params.button), ["none", "left", "left"]);
  assert.ok(webContents.debugger.commands.filter(({method}) => method === "Input.dispatchMouseEvent").every(({ params }) => params.x === 20 && params.y === 30));
  assert.match(pageCommands[5].params.expression, /replace\(\/\uFEFF\/g, ""\)/);
  assert.match(pageCommands[5].params.expression, /range\.collapse\(true\)/);
  assert.match(pageCommands[6].params.expression, /inputEvent\("beforeinput", true\)/);
  assert.match(pageCommands[6].params.expression, /setter\.call\(el, nextValue\)/);
  assert.match(pageCommands[6].params.expression, /if \(inserted && !sawInput\) dispatchInput\(\)/);
  assert.match(pageCommands[7].params.expression, /replace\(\/\uFEFF\/g, ""\)/);
  assert.match(pageCommands[8].params.expression, /target\.scrollBy/);
  assert.match(pageCommands[0].params.expression, /elementFromPoint/);
  assert.match(pageCommands[0].params.expression, /not hittable/);
  host.closeAll();
});

test("rejects controlled input when the resulting value does not match", async () => {
  let required;
  const completed = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    undefined,
    (request) => {
      required = request;
    },
    (event) => completed.push(event),
  );
  const opening = host.ensure({ sessionID: "session-controlled", tabID: "tab-controlled", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(51);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.debugger.evaluateValues = [
    '{"ok":true,"tag":"input","expectedValueLength":1,"expectedValueHash":"12345678"}',
    '{"ok":true,"tag":"input"}',
    '{"ok":true,"tag":"input","valueLength":1,"matchesExpected":false,"method":"target"}',
  ];

  await assert.rejects(
    host.type({ sessionID: "session-controlled", tabID: "tab-controlled", selector: "#name", text: "P" }),
    /did not produce the expected value/,
  );
  assert.equal(completed.length, 1);
  assert.equal(completed[0].action, "type");
  assert.equal(completed[0].ok, false);
  host.closeAll();
});

test('form commit does not publish a value rejected before or during input', async () => {
  const {JSDOM}=require('../../web/node_modules/jsdom');
  let required;
  const host=new BrowserHost(undefined,undefined,undefined,request=>{required=request;});
  const request={sessionID:'form-rejected-commit',tabID:'tab',url:'about:blank'};
  const opening=host.ensure(request);
  await new Promise(resolve=>setImmediate(resolve));
  const contents=new FakeWebContents(151);
  await host.registerWebContents(required,contents);await opening;
  const send=contents.debugger.sendCommand.bind(contents.debugger);
  try {
    for(const [rejection,text] of [['beforeinput','desired'],['beforeinput','original'],['input','desired'],['change','desired']]) {
      const {window}=new JSDOM('<input value="original">',{runScripts:'outside-only'});
      layoutFormControls(window);
      const el=window.document.querySelector('input'),commits=[];
      el.addEventListener(rejection,event=>{
        if(rejection==='beforeinput') event.preventDefault();
        else el.value='rejected';
      });
      for(const name of ['input','change','blur']) el.addEventListener(name,()=>commits.push(name));
      contents.debugger.sendCommand=(method,params)=>method==='Runtime.evaluate'
        ? Promise.resolve({result:{value:window.eval(params.expression)}}):send(method,params);
      try {
        await assert.rejects(host.type({...request,selector:'input',text,clear:true,commit:true}),/expected value/);
        assert.deepEqual(commits,{beforeinput:[],input:['input'],change:['input','change']}[rejection],
          `stop at ${rejection} rejection, even if the requested value was already present`);
      } finally {window.close();}
    }
  } finally {host.closeAll();}
});

test("dispatches a real pointer click and target-scoped input", async () => {
  let required;
  const host = new BrowserHost(
    undefined,
    undefined,
    undefined,
    (request) => {
      required = request;
    },
  );
  const opening = host.ensure({ sessionID: "session-unfocused", tabID: "tab-unfocused", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(54);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.debugger.commands = [];
  webContents.debugger.evaluateValues = [
    '{"ok":true,"tag":"button","x":20,"y":30,"method":"pointer"}',
    '{"ok":true}',
    '{"ok":true,"tag":"input","expectedValueLength":1,"expectedValueHash":"12345678"}',
    '{"ok":true,"tag":"input"}',
    '{"ok":true,"tag":"input","valueLength":1,"matchesExpected":true,"method":"target"}',
  ];

  await host.click({ sessionID: "session-unfocused", tabID: "tab-unfocused", selector: "#save" });
  await host.type({ sessionID: "session-unfocused", tabID: "tab-unfocused", selector: "#name", text: "P" });
  assert.deepEqual(webContents.debugger.commands.filter(({method})=>method==='Emulation.setFocusEmulationEnabled').map(({params})=>params.enabled),[true,false,true,false]);
  const pageCommands=webContents.debugger.commands.filter(({method})=>method!=='Emulation.setFocusEmulationEnabled');
  assert.deepEqual(pageCommands.map(({ method }) => method), [
    "Runtime.evaluate",
    "Input.dispatchMouseEvent",
    "Runtime.evaluate",
    "Input.dispatchMouseEvent",
    "Input.dispatchMouseEvent",
    "Runtime.evaluate",
    "Runtime.evaluate",
    "Runtime.evaluate",
  ]);
  assert.equal(pageCommands[0].params.userGesture, undefined);
  assert.deepEqual(webContents.debugger.commands.filter(({method}) => method === "Input.dispatchMouseEvent").map(({ params }) => params.type), [
    "mouseMoved",
    "mousePressed",
    "mouseReleased",
  ]);
  assert.equal(pageCommands.slice(4).some(({ params }) => params.userGesture), false);
  host.closeAll();
});

test("input focus preparation failures prevent dispatch and always complete their lifecycle", async () => {
  let required;
  let failure = false;
  const completed = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    () => { if (failure instanceof Error) throw failure; return failure; },
    (request) => {
      required = request;
    },
    (event) => completed.push(event),
  );
  const opening = host.ensure({ sessionID: "session-focus-failed", tabID: "tab-focus-failed", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(55);
  await host.registerWebContents(required, webContents);
  await opening;
  const request={sessionID:"session-focus-failed",tabID:"tab-focus-failed",selector:"#save",text:"value",value:"option"};
  for (const action of ['click','type','select']) for (failure of [false,new Error('focus preparation failed')]) {
    webContents.debugger.commands = [];completed.length=0;
    await assert.rejects(host[action](request),/focus preparation failed/);
    assert.deepEqual(webContents.debugger.commands,[
      {method:'Emulation.setFocusEmulationEnabled',params:{enabled:true}},
      {method:'Emulation.setFocusEmulationEnabled',params:{enabled:false}},
    ]);
    assert.equal(completed.length,1);assert.equal(completed[0].action,action);assert.equal(completed[0].ok,false);
    assert.equal(host.getSlot(request).automatedInputDepth,0);
    assert.equal(webContents.getBackgroundThrottling(),true);
    assert.equal(webContents.hostWebContents.getBackgroundThrottling(),true);
  }
  host.closeAll();
});

test("reload ignores stale main-frame events until a new loader commits", async () => {
  let required;
  const lifecycle = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    (event) => {
      lifecycle.push(`start:${event.action}`);
      return true;
    },
    (request) => {
      required = request;
    },
    (event) => {
      lifecycle.push(`end:${event.action}:${event.ok}`);
    },
  );
  const opening = host.ensure({ sessionID: "session-reload", tabID: "tab-reload", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(52);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.suppressReloadNavigationEvent = true;

  let settled = false;
  const reload = host.reload({ sessionID: "session-reload", tabID: "tab-reload" }).finally(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(webContents.reloadCount, 1);
  assert.equal(webContents.debugger.commands.some(({ method }) => method === "Page.reload"), false);
  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-current", url: "about:blank" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);

  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-reloaded", url: "about:blank" },
  });
  webContents.emit("did-finish-load");
  await reload;
  assert.equal(settled, true);
  assert.deepEqual(lifecycle, ["start:reload", "end:reload:true"]);
  host.closeAll();
});

test("reload completes when the replacement main frame finishes", async () => {
  let required;
  const lifecycle = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    (event) => lifecycle.push(`start:${event.action}`),
    (request) => {
      required = request;
    },
    (event) => lifecycle.push(`end:${event.action}:${event.ok}`),
  );
  const opening = host.ensure({ sessionID: "session-reload-load", tabID: "tab-reload-load", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(61);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.suppressReloadFinishEvent = true;
  webContents.suppressReloadStopEvent = true;

  let settled = false;
  const reload = host.reload({ sessionID: "session-reload-load", tabID: "tab-reload-load" }).finally(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  assert.deepEqual(lifecycle, ["start:reload"]);

  webContents.emit("did-finish-load");
  await reload;
  assert.deepEqual(lifecycle, ["start:reload", "end:reload:true"]);
  host.closeAll();
});

test("reload shares one deadline between commit and main-frame load", async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  contents.suppressReloadNavigationEvent = true;
  const watched = ["did-finish-load", "did-stop-loading", "did-fail-load"];
  const listeners = watched.map(event => contents.listenerCount(event));
  t.mock.timers.enable({apis:["setTimeout", "Date"], now:Date.now()});
  let settled = false;
  const reloading = host.reload(request).finally(() => { settled = true; });
  const rejected = assert.rejects(reloading, /browser main-frame load timed out/);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(14_000);
  contents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame:{id:"main", loaderId:"delayed-reload", url:contents.url},
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(slot.mainFrameLoadWaiter);
  t.mock.timers.tick(999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  t.mock.timers.tick(1);
  await rejected;
  assert.equal(slot.mainFrameLoadWaiter, null);
  assert.deepEqual(watched.map(event => contents.listenerCount(event)), listeners);
});

test("reload cancellation releases a pending history read without publishing its late result", async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  const send = contents.debugger.sendCommand.bind(contents.debugger);
  let finishHistory;
  t.mock.method(contents.debugger, "sendCommand", (method, ...args) => method === "Page.getNavigationHistory"
    ? new Promise(resolve => { finishHistory = resolve; }) : send(method, ...args));
  const controller = new AbortController();
  const reloading = runBrowserOperation(controller.signal, () => host.reload(request));
  const rejected = assert.rejects(reloading, {code:"browser_operation_cancelled"});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof finishHistory, "function");
  assert.equal(slot.navigationWaiter, null);
  assert.equal(slot.mainFrameLoadWaiter, null);
  controller.abort();
  await rejected;
  assert.equal(require("node:events").getEventListeners(controller.signal, "abort").length, 0);
  assert.equal(await host.runCommand(slot, async () => 42), 42);
  const currentEntries = [{id:10, url:"https://current.test/"}];
  slot.historyIndex = 0;
  slot.historyEntries = currentEntries;
  finishHistory({currentIndex:1, entries:[{id:1, url:contents.url}, {id:2, url:"https://stale.test/"}]});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(slot.historyIndex, 0);
  assert.equal(slot.historyEntries, currentEntries);
});

test("reload history cannot extend the remaining navigation deadline even after load finishes", async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  contents.suppressReloadNavigationEvent = true;
  const send = contents.debugger.sendCommand.bind(contents.debugger);
  let finishHistory;
  t.mock.method(contents.debugger, "sendCommand", (method, ...args) => method === "Page.getNavigationHistory"
    ? new Promise(resolve => { finishHistory = resolve; }) : send(method, ...args));
  const currentEntries = slot.historyEntries;
  t.mock.timers.enable({apis:["setTimeout", "Date"], now:Date.now()});
  let settled = false;
  const reloading = host.reload(request).finally(() => { settled = true; });
  const rejected = assert.rejects(reloading, /browser history navigation timed out/);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(14_000);
  contents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame:{id:"main", loaderId:"delayed-reload-history", url:contents.url},
  });
  contents.emit("did-finish-load");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof finishHistory, "function");
  assert.equal(slot.loading, false);
  t.mock.timers.tick(999);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  t.mock.timers.tick(1);
  await rejected;
  finishHistory({currentIndex:0, entries:[{id:1, url:"https://late.test/"}]});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(slot.historyEntries, currentEntries);
});

test("reload discards history returned after a user navigation supersedes it", async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  const send = contents.debugger.sendCommand.bind(contents.debugger);
  let finishHistory;
  let finishCurrentHistory;
  t.mock.method(contents.debugger, "sendCommand", (method, ...args) => {
    if (method === "Page.getNavigationHistory") {
      return new Promise(resolve => {
        if (!finishHistory) finishHistory = resolve; else finishCurrentHistory = resolve;
      });
    }
    return send(method, ...args);
  });
  const reloading = host.reload(request);
  const rejected = assert.rejects(reloading, /navigation superseded/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof finishHistory, "function");
  await host.openUserURL({...request, url:"https://current.test/"});
  const currentEntries = [{id:10, url:contents.url}];
  slot.historyIndex = 0;
  slot.historyEntries = currentEntries;
  finishHistory({currentIndex:1, entries:[{id:1, url:"https://old.test/"}, {id:2, url:"https://stale.test/"}]});
  await rejected;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(slot.historyIndex, 0);
  assert.equal(slot.historyEntries, currentEntries);
  finishCurrentHistory?.({currentIndex:0, entries:currentEntries});
  await new Promise(resolve => setImmediate(resolve));
});

for (const stage of ["commit", "load"]) test(`reload cancellation releases the ${stage} wait immediately`, async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  contents.suppressReloadNavigationEvent = stage === "commit";
  contents.suppressReloadFinishEvent = true;
  contents.suppressReloadStopEvent = true;
  const watched = ["did-finish-load", "did-stop-loading", "did-fail-load"];
  const listeners = watched.map(event => contents.listenerCount(event));
  const controller = new AbortController();
  const reloading = runBrowserOperation(controller.signal, () => host.reload(request));
  const rejected = assert.rejects(reloading, {code:"browser_operation_cancelled"});
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(stage === "commit" ? slot.navigationWaiter : slot.mainFrameLoadWaiter);
  controller.abort();
  await rejected;
  assert.equal(slot.navigationWaiter, null);
  assert.equal(Boolean(slot.mainFrameLoadWaiter), false);
  assert.deepEqual(watched.map(event => contents.listenerCount(event)), listeners);
  assert.equal(require("node:events").getEventListeners(controller.signal, "abort").length, 0);
  assert.equal(await host.runCommand(slot, async () => 42), 42);
});

for (const replacement of ["navigation", "close"]) test(`reload stops waiting when ${replacement} replaces its page`, async t => {
  const {host, slot, contents, request} = await recoveryFixture(t);
  contents.suppressReloadFinishEvent = true;
  contents.suppressReloadStopEvent = true;
  const watched = ["did-finish-load", "did-stop-loading", "did-fail-load"];
  const listeners = watched.map(event => contents.listenerCount(event));
  const reloading = host.reload(request);
  const rejected = assert.rejects(reloading, replacement === "navigation" ? /navigation superseded/ : /page closed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(slot.mainFrameLoadWaiter);
  if (replacement === "navigation") {
    await host.openUserURL({...request, url:"https://replacement.test/"});
  } else {
    host.destroySlot(slot);
  }
  await rejected;
  assert.equal(slot.mainFrameLoadWaiter, null);
  assert.deepEqual(watched.map(event => contents.listenerCount(event)), replacement === "navigation" ? listeners : [0, 0, 0]);
});

test("reload preserves the existing title until same-url metadata changes", async () => {
  let required;
  const host = new BrowserHost(
    undefined,
    undefined,
    undefined,
    (request) => {
      required = request;
    },
  );
  const opening = host.ensure({ sessionID: "session-reload-title", tabID: "tab-reload-title", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(60);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.emit("page-title-updated", {}, "Dashboard");

  const reloaded = await host.reload({ sessionID: "session-reload-title", tabID: "tab-reload-title" });

  assert.equal(reloaded.title, "Dashboard");
  host.closeAll();
});

test("waits for readable history after a document swap", async () => {
  let required;
  const lifecycle = [];
  const host = new BrowserHost(
    undefined,
    undefined,
    (event) => {
      lifecycle.push(`start:${event.action}`);
      return true;
    },
    (request) => {
      required = request;
    },
    (event) => {
      lifecycle.push(`end:${event.action}:${event.ok}`);
    },
  );
  const request = { sessionID: "session-history-swap", tabID: "tab-history-swap", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(60);
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.debugger.commands = [];
  webContents.debugger.navigationHistoryFailures = 1;

  const snapshot = await host.loadURL({ ...request, url: "https://example.com/after-swap" });
  assert.equal(snapshot.url, "https://example.com/after-swap");
  assert.equal(
    webContents.debugger.commands.filter(({ method }) => method === "Page.getNavigationHistory").length,
    2,
  );
  assert.deepEqual(lifecycle, ["start:open", "end:open:true"]);
  host.closeAll();
});

test("refreshes back and forward availability after page-driven navigation", async () => {
  let required;
  const updates = [];
  const host = new BrowserHost(
    (snapshot) => updates.push(snapshot),
    undefined,
    undefined,
    (request) => {
      required = request;
    },
  );
  const opening = host.ensure({ sessionID: "session-history", tabID: "tab-history", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(56);
  await host.registerWebContents(required, webContents);
  await opening;

  webContents.debugger.history = {
    currentIndex: 1,
    entries: [
      { id: 1, url: "https://example.com/first" },
      { id: 2, url: "https://example.com/second" },
    ],
  };
  webContents.debugger.emit("message", {}, "Page.frameNavigated", {
    frame: { id: "main", loaderId: "loader-second", url: "https://example.com/second" },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.at(-1).canGoBack, true);
  assert.equal(updates.at(-1).canGoForward, false);

  webContents.debugger.history = {
    currentIndex: 0,
    entries: [
      { id: 1, url: "https://example.com/first" },
      { id: 2, url: "https://example.com/second" },
    ],
  };
  webContents.debugger.emit("message", {}, "Page.navigatedWithinDocument", {
    frameId: "main",
    url: "https://example.com/first",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(updates.at(-1).canGoBack, false);
  assert.equal(updates.at(-1).canGoForward, true);
  host.closeAll();
});

test("the new tab and its first website do not expose each other's history actions during navigation", async t => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  t.after(() => host.closeAll());
  const request = { sessionID: "start-history", tabID: "first" };
  host.createTab(request);
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(57);
  const entries = [{ id: 1, url: "about:blank" }, { id: 2, url: "https://example.com/" }];
  const history = contents.debugger.history = { currentIndex: 0, entries };
  contents.navigationHistory = {
    getActiveIndex: () => history.currentIndex,
    canGoToOffset: offset => Boolean(entries[history.currentIndex + offset]),
    getEntryAtIndex: index => entries[index],
    goToOffset: () => {}, // The native request returns before Chromium commits the new document.
  };
  await host.registerWebContents(required, contents);
  assert.equal(host.getTab(request).canGoForward, true);
  for (const [action, index] of [["forward", 1], ["back", 0]]) {
    const pending = await host.navigateUserTab(request, action);
    assert.equal(pending.url, entries[index].url);
    assert.equal(pending.canGoBack, false);
    assert.equal(pending.canGoForward, false);
    history.currentIndex = index;
    contents.url = entries[index].url;
    contents.debugger.emit("message", {}, "Page.frameNavigated", { frame: { id: "main", url: contents.url } });
    await new Promise(resolve => setImmediate(resolve));
    const committed = host.getTab(request);
    assert.equal(committed.canGoBack, index === 1);
    assert.equal(committed.canGoForward, index === 0);
    contents.emit("did-finish-load");
  }

  // Reopen the same site immediately after Back, then stop before it commits.
  contents.isLoading = () => false;
  contents.emit("did-start-navigation", {}, entries[1].url, false, true);
  assert.equal(host.getTab(request).url, entries[1].url);
  const stopped = host.stop(request);
  assert.equal(stopped.url, "about:blank");
  assert.equal(stopped.loading, false);
  assert.equal(stopped.canGoForward, true);
});

test("history navigation uses the target entry instead of frame URL events", async () => {
  let required;
  const updates = [];
  const lifecycle = [];
  const host = new BrowserHost(
    (snapshot) => updates.push(snapshot),
    undefined,
    (event) => {
      lifecycle.push(`start:${event.action}`);
      return true;
    },
    (request) => {
      required = request;
    },
    (event) => {
      lifecycle.push(`end:${event.action}:${event.ok}`);
    },
  );
  const request = { sessionID: "session-hash-history", tabID: "tab-hash-history", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(57);
  await host.registerWebContents(required, webContents);
  await opening;

  const targetURL = "https://example.com/admin/#dashboard";
  webContents.debugger.history = {
    currentIndex: 0,
    entries: [
      { id: 1, url: "about:blank" },
      { id: 2, url: targetURL },
    ],
  };
  webContents.debugger.suppressNavigationEvent = true;
  const sendCommand = webContents.debugger.sendCommand.bind(webContents.debugger);
  webContents.debugger.sendCommand = async (method, params = {}) => {
    if (method === "Page.navigateToHistoryEntry") {
      const nextIndex = webContents.debugger.history.entries.findIndex((entry) => entry.id === params.entryId);
      webContents.debugger.history.currentIndex = nextIndex;
      webContents.url = webContents.debugger.history.entries[nextIndex].url;
    }
    return sendCommand(method, params);
  };

  const forwarded = await host.forward(request);
  assert.equal(forwarded.url, targetURL);
  assert.equal(forwarded.canGoBack, true);
  assert.equal(updates.some((snapshot) => snapshot.url === targetURL), true);

  const backed = await host.back(request);
  assert.equal(backed.url, "about:blank");
  assert.equal(backed.canGoBack, false);
  assert.equal(backed.canGoForward, true);
  assert.deepEqual(lifecycle, [
    "start:forward",
    "end:forward:true",
    "start:back",
    "end:back:true",
  ]);
  host.closeAll();
});

test("page metadata events do not enqueue CDP work ahead of navigation", async () => {
  const required = [];
  const updates = [];
  const host = new BrowserHost(
    (snapshot) => updates.push(snapshot),
    undefined,
    undefined,
    (request) => required.push(request),
  );
  const opening = host.ensure({ sessionID: "session-metadata", tabID: "tab-metadata", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(59);
  await host.registerWebContents(required[0], webContents);
  await opening;
  webContents.debugger.commands = [];

  webContents.emit("page-title-updated", {}, "Dashboard");
  webContents.debugger.emit("message", {}, "Page.loadEventFired", {});
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(updates.at(-1).title, "Dashboard");
  assert.equal(webContents.debugger.commands.some(({ method }) => method === "Runtime.evaluate"), false);
  host.closeAll();
});

test("credential state lookup tolerates a tab close race", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, (request) => {
    required = request;
  });
  const request = { sessionID: "session-credential-close", tabID: "tab-credential-close", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(58);
  await host.registerWebContents(required, webContents);
  await opening;
  assert.equal(host.credentialContextIfLive(request)?.webContentsID, 58);

  await host.closeTab(request);
  assert.equal(host.credentialContextIfLive(request), null);
  assert.throws(() => host.credentialContext(request), /browser tab not found/);
  host.closeAll();
});

test("credential fill consumes one native user gesture and rejects automated input", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, (request) => {
    required = request;
  });
  const request = { sessionID: "session-credential-gesture", tabID: "tab-credential-gesture", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(69);
  await host.registerWebContents(required, webContents);
  await opening;

  webContents.emit("before-mouse-event", {}, { type: "mouseDown" });
  assert.equal(host.consumeCredentialUserGesture(webContents), true);
  assert.equal(host.consumeCredentialUserGesture(webContents), false);

  webContents.emit("before-input-event", {}, { type: "keyDown" });
  host.discardCredentialUserGesture(webContents);
  assert.equal(host.consumeCredentialUserGesture(webContents), false);

  const slot = host.getSlot(request);
  const automation = host.createAutomation(slot, "click");
  host.noteAutomationStart(slot, automation);
  webContents.emit("before-mouse-event", {}, { type: "mouseDown" });
  assert.equal(host.consumeCredentialUserGesture(webContents), false);
  host.noteAutomationEnd(slot, automation);

  webContents.emit("before-input-event", {}, { type: "keyDown" });
  assert.equal(host.consumeCredentialUserGesture(webContents), true);
  host.closeAll();
});

test("allows trusted project files and blocks file navigation outside the grant", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-browser-file-"));
  const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-browser-outside-"));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outsideRoot, { recursive: true, force: true });
  });
  const inside = path.join(root, "inside.html");
  const outside = path.join(outsideRoot, "outside.html");
  fs.writeFileSync(inside, "<h1>inside</h1>");
  fs.writeFileSync(outside, "<h1>outside</h1>");
  const insideURL = pathToFileURL(fs.realpathSync(inside)).toString();
  const outsideURL = pathToFileURL(fs.realpathSync(outside)).toString();

  let required;
  const host = new BrowserHost(undefined, undefined, undefined, (request) => {
    required = request;
  });
  const opening = host.ensure({
    sessionID: "session-file",
    tabID: "tab-file",
    url: insideURL,
    fileRoot: root,
    _fileAuthorized: true,
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(required.url, insideURL);
  const webContents = new FakeWebContents(53);
  await host.registerWebContents(required, webContents);
  assert.equal((await opening).url, insideURL);

  await assert.rejects(
    host.loadURL({ sessionID: "session-file", tabID: "tab-file", url: outsideURL }),
    /outside the session project/,
  );
  let prevented = false;
  webContents.emit("will-navigate", { preventDefault: () => { prevented = true; } }, outsideURL);
  assert.equal(prevented, true);
  host.closeAll();
});

test("native single-file grants do not authorize siblings, symlink retargets or later directories", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pudding-browser-single-file-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "preview.html"), sibling = path.join(root, "private.html");
  fs.writeFileSync(file, "preview"); fs.writeFileSync(sibling, "private");
  const url = pathToFileURL(file).href;
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  t.after(() => host.closeAll());
  const request = { sessionID: "single-file", tabID: "file", url, fileRoot: { file }, _fileAuthorized: true };
  const opening = host.ensure(request);
  await new Promise(resolve => setImmediate(resolve));
  await host.registerWebContents(required, new FakeWebContents(63));
  assert.equal((await opening).url, url);
  await assert.rejects(host.loadURL({ ...request, _fileAuthorized: false, url: pathToFileURL(sibling).href }), /outside the session project/);
  fs.unlinkSync(file);
  assert.equal(host.allowsFileURL(request), true, "the approved URL remains navigable as an error entry after deletion");
  fs.symlinkSync(sibling, file);
  await assert.rejects(host.loadURL({ ...request, _fileAuthorized: false }), /outside the session project/);
  fs.unlinkSync(file); fs.mkdirSync(file); fs.writeFileSync(path.join(file, "nested.html"), "nested");
  await assert.rejects(host.loadURL({ ...request, _fileAuthorized: false, url: pathToFileURL(path.join(file, "nested.html")).href }), /outside the session project/);
});

test("does not accept file grants from an untrusted renderer request", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-browser-untrusted-"));
  const file = path.join(root, "inside.html");
  fs.writeFileSync(file, "<h1>inside</h1>");
  const host = new BrowserHost();
  const request = { sessionID: "session-untrusted", tabID: "tab-untrusted", url: pathToFileURL(file).toString(), fileRoot: root };
  await assert.rejects(host.loadURL(request), /outside the session project/);
  host.closeAll();
  fs.rmSync(root, { recursive: true, force: true });
});

test("revokes project file grants while preserving ordinary web tabs", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-browser-revoke-"));
  const file = path.join(root, "inside.html");
  fs.writeFileSync(file, "<h1>inside</h1>");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const fileURL = pathToFileURL(fs.realpathSync(file)).toString();
  const required = new Map();
  const updates = [];
  const host = new BrowserHost((snapshot) => updates.push(snapshot), undefined, undefined, (request) => {
    required.set(request.tabID, request);
  });

  const fileOpening = host.ensure({ sessionID: "session-revoke", tabID: "tab-file", url: fileURL, fileRoot: root, _fileAuthorized: true });
  const webOpening = host.ensure({ sessionID: "session-revoke", tabID: "tab-web", url: "https://example.com/", fileRoot: root, _fileAuthorized: true });
  await new Promise((resolve) => setImmediate(resolve));
  const fileContents = new FakeWebContents(60);
  const webContents = new FakeWebContents(61);
  await host.registerWebContents(required.get("tab-file"), fileContents);
  await host.registerWebContents(required.get("tab-web"), webContents);
  await Promise.all([fileOpening, webOpening]);

  const filePopupContents = new FakeWebContents(62);
  filePopupContents.url = fileURL;
  filePopupContents.debugger.evaluateValues = [JSON.stringify({url:fileURL})];
  const filePopup = new FakeBrowserWindow(filePopupContents);
  webContents.emit('did-create-window', filePopup, {url:fileURL});
  const webPopupContents = new FakeWebContents(63);
  webPopupContents.url = 'https://example.com/child';
  webPopupContents.debugger.evaluateValues = [JSON.stringify({url:webPopupContents.url})];
  const webPopup = new FakeBrowserWindow(webPopupContents);
  webContents.emit('did-create-window', webPopup, {url:webPopupContents.url});

  const result = await host.revokeFileAccess({ sessionID: "session-revoke" });
  assert.deepEqual(result, { closedTabIDs: ["tab-file"] });
  assert.equal(fileContents.isDestroyed(), true);
  assert.equal(webContents.isDestroyed(), false);
  assert.equal(filePopup.isDestroyed(), true);
  assert.equal(webPopup.isDestroyed(), false);
  assert.equal(webPopupContents.windowOpenHandler({url:fileURL, features:'width=300'}).action, 'deny');
  assert.equal(host.listTabs({ sessionID: "session-revoke" }).tabs.length, 1);
  assert.equal(updates.at(-1).status, "lost");
  await assert.rejects(
    host.loadURL({ sessionID: "session-revoke", tabID: "tab-web", url: fileURL }),
    /outside the session project/,
  );
  host.closeAll();
});

test("caps persistent webviews per session and globally", async () => {
  const host = new BrowserHost();
  const limits = require("../core-contracts.cjs").loadCoreContract("runtime.json").browserTabLimits;
  for (let index = 0; index < limits.perSession; index += 1) {
    host.ensureSlot({ sessionID: "session-limit", tabID: `tab-${index}`, url: "about:blank" });
  }
  assert.throws(
    () => host.ensureSlot({ sessionID: "session-limit", tabID: "tab-over", url: "about:blank" }),
    /browser tab limit reached/,
  );
  for (let index = 0; index < limits.total - limits.perSession; index += 1) {
    host.ensureSlot({ sessionID: "session-limit-2", tabID: `tab-second-${index}`, url: "about:blank" });
  }
  assert.throws(
    () => host.ensureSlot({ sessionID: "session-limit-3", tabID: "tab-global-over", url: "about:blank" }),
    /browser tab limit reached/,
  );
  await host.closeTab({ sessionID: "session-limit", tabID: "tab-0" });
  assert.doesNotThrow(() => host.ensureSlot({ sessionID: "session-limit", tabID: "tab-replacement", url: "about:blank" }));
  host.closeAll();
});

test("ensure retries a failed same-URL file navigation but reuses healthy guests", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pudding-browser-file-retry-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "preview.html");
  fs.writeFileSync(file, "preview");
  const url = pathToFileURL(file).href;
  let required;
  const host = new BrowserHost(undefined, undefined, undefined, request => { required = request; });
  t.after(() => host.closeAll());
  const request = { sessionID: "file-retry", tabID: "file", url };
  const opening = host.ensure({ ...request, fileRoot: { file }, _fileAuthorized: true });
  await new Promise(resolve => setImmediate(resolve));
  const guest = new FakeWebContents(164);
  await host.registerWebContents(required, guest);
  await opening;
  const navigations = () => guest.debugger.commands.filter(command => command.method === "Page.navigate").length;
  const initial = navigations();
  await host.ensure(request);
  assert.equal(navigations(), initial, "healthy same URL is reused");
  fs.unlinkSync(file);
  guest.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", url, true);
  assert.equal(host.listTabs({ sessionID: request.sessionID }).tabs[0].loadError.code, "ERR_FILE_NOT_FOUND");
  fs.writeFileSync(file, "restored");
  const recovered = await host.ensure(request);
  assert.equal(navigations(), initial + 1, "failed committed URL must navigate again");
  assert.equal(recovered.loadError, undefined);
  assert.equal(recovered.url, url);
  await host.ensure(request);
  assert.equal(navigations(), initial + 1, "recovered guest resumes reuse");
});

test("beforeunload cancellation retains the same live page and retry can close it", async () => {
  let required;
  let leave = false;
  let confirmations = 0;
  const updates = [];
  const host = new BrowserHost((update) => updates.push(update), undefined, undefined,
    (request) => { required = request; }, undefined,
    { confirmLeave: () => { confirmations++; return leave; } });
  const request = { sessionID: "form-session", tabID: "form", url: "about:blank" };
  const opening = host.ensure(request);
  await new Promise((resolve) => setImmediate(resolve));
  const contents = new FakeWebContents(501);
  contents.preventUnload = true;
  await host.registerWebContents(required, contents);
  await opening;
  const slot = host.getSlot(request);
  const close = host.closeTab(request);
  const duplicate = host.closeTab(request);
  await assert.rejects(close, { code: "browser_close_cancelled" });
  await assert.rejects(duplicate, { code: "browser_close_cancelled" });
  assert.equal(confirmations, 1);
  assert.equal(host.getSlot(request), slot);
  assert.equal(slot.webContents, contents);
  assert.equal(contents.isDestroyed(), false);
  assert.equal(updates.some((update) => update.status === "lost"), false);
  assert.deepEqual(contents.closeOptions, { waitForBeforeUnload: true });
  leave = true;
  await host.closeTab(request);
  assert.equal(contents.isDestroyed(), true);
  assert.equal(host.getSlot(request), null);
  assert.equal(updates.at(-1).status, "lost");
  host.closeAll();
});

test("a canceled close dismisses only its tab's pending permission and network-auth prompts", async (t) => {
  const required = [], prompts = [];
  const prompt = (contents, _data, signal) => new Promise(resolve => {
    prompts.push({contents, signal});
    signal.addEventListener("abort", () => resolve(false), {once:true});
  });
  const host = new BrowserHost(undefined, undefined, undefined, r => required.push(r), undefined,
    {confirmLeave: () => false, showPermission: prompt, showNetworkAuth: prompt});
  t.after(() => host.closeAll());
  const pages = [];
  for (const id of [601,602]) {
    const request = {sessionID:"close-prompts",tabID:String(id),url:"about:blank"};
    const opening = host.ensure(request);
    await new Promise(resolve => setImmediate(resolve));
    const contents = new FakeWebContents(id);
    contents.mainFrame = {url:"https://example.com/",origin:"https://example.com",frameTreeNodeId:id,
      detached:false,isDestroyed:()=>false,get framesInSubtree(){return [this];}};
    contents.preventUnload = true;
    await host.registerWebContents(required.at(-1), contents);await opening;
    pages.push({request,contents});
  }
  const [first,other] = pages;
  const permissions = [], credentials = [];
  for (const page of pages) {
    host.permissions.request(page.contents,"geolocation",answer => permissions.push([page.contents.id,answer]),
      {isMainFrame:true,requestingUrl:page.contents.mainFrame.url});
    page.contents.emit("login",{preventDefault(){}},{url:"https://example.com/"},
      {host:"example.com",port:443,scheme:"basic"},(...answer) => credentials.push([page.contents.id,answer]));
  }
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(host.closeTab(first.request),{code:"browser_close_cancelled"});
  assert.deepEqual(permissions,[[601,false]]);
  assert.deepEqual(credentials,[[601,[]]]);
  assert.equal(host.getSlot(first.request).interactions.read(),null);
  assert.ok(host.getSlot(other.request).interactions.read());
  assert.ok(prompts.filter(p => p.contents === first.contents).every(p => p.signal.aborted));
  assert.equal(first.contents.isDestroyed(),false);
});

test("closeAll releases popup targets including nested popup owners", async () => {
  let required;
  const host = new BrowserHost(undefined,undefined,undefined,r=>{required=r;});
  const opening=host.ensure({sessionID:"popup-cleanup",tabID:"root",url:"about:blank"});
  await new Promise(resolve=>setImmediate(resolve));
  const root=new FakeWebContents(701);
  await host.registerWebContents(required,root);await opening;
  const child=new FakeBrowserWindow(new FakeWebContents(702));
  root.emit("did-create-window",child,{url:"about:blank"});
  const nested=new FakeBrowserWindow(new FakeWebContents(703));
  child.webContents.emit("did-create-window",nested,{url:"about:blank"});
  assert.equal(host.popupTargets.size,2);
  host.closeAll();
  assert.equal(host.popupTargets.size,0);assert.equal(host.popupWindows.size,0);
  assert.equal(child.isDestroyed(),true);assert.equal(nested.isDestroyed(),true);
});

test('native select validates options and commits values without accepting ambiguous or rejected selections', async () => {
  const {JSDOM} = require('../../web/node_modules/jsdom');
  const {selectScript} = require('../page-operations.cjs');
  const dom = new JSDOM('<select id="dns"><option value="">Choose</option><option value="MX">Mail</option><option value="TLSA">TLS</option><option value="a">Same</option><option value="b">Same</option><option value="off" disabled>Disabled</option></select><div id="custom" role="combobox"></div>', {runScripts:'outside-only'});
  const w=dom.window, select=w.document.querySelector('select');
  layoutFormControls(w);
  const events=[];
  for(const type of ['input','change'])select.addEventListener(type,()=>events.push(type));
  const choose=async input=>w.eval(selectScript({selector:'#dns',...input}));
  try {
    assert.equal(JSON.parse(await choose({label:'Mail'})).value,'MX');
    assert.deepEqual(events,['input','change']);
    assert.equal(JSON.parse(await choose({value:''})).value,'');
    const before=events.length;
    for(const [input,error] of [[{label:'Same'},/ambiguous/],[{value:'missing'},/not found/],[{value:'off'},/not interactable/],[{label:'Mail',value:'MX'},/exactly one/],[{selector:'#custom',label:'Mail'},/native select/]]) await assert.rejects(choose(input),error);
    assert.equal(events.length,before,'invalid options must not dispatch events');
    select.addEventListener('input',()=>{select.value='TLSA';},{once:true});
    await assert.rejects(choose({value:'MX'}),/did not produce the expected value/);
    assert.deepEqual(events.slice(before),['input'],'a reverted selection must not publish a change');
    assert.equal(select.value,'TLSA');
    select.addEventListener('change',()=>{select.value='TLSA';});
    await assert.rejects(choose({value:'MX'}),/did not produce the expected value/);
  } finally {w.close();}
});

test('coordinate observations expire after scroll, mutation, resize, and navigation while refs remain reusable', async () => {
  const {JSDOM}=require('../../web/node_modules/jsdom');
  const {observationScript,clickTargetScript}=require('../page-operations.cjs');
  const dom=new JSDOM('<button id="target">Click</button>',{runScripts:'outside-only'}),w=dom.window;
  const capture=()=>JSON.parse(w.eval(observationScript())).observationID;
  const click=id=>w.eval(clickTargetScript({x:10,y:10,observationID:id,requireObservation:true},'pointer'));
  try {
    await assert.rejects(click(''),/observationID required/);
    for(const change of [()=>{w.scrollY+=10;},()=>{w.document.body.setAttribute('class','changed');},()=>{w.innerWidth+=50;},()=>{w.document.dispatchEvent(new w.Event('scroll'));}]) {
      const id=capture();change();await assert.rejects(click(id),/observation expired/);
    }
    const other=new JSDOM('<body>',{runScripts:'outside-only'});
    try {await assert.rejects(other.window.eval(clickTargetScript({x:10,y:10,observationID:capture(),requireObservation:true},'pointer')),/observation expired/);} finally {other.window.close();}
    const {pageTargets}=require('../page-targets.cjs');
    const page=w.eval(`(${pageTargets.toString()})()`),ref=page.ref(w.document.querySelector('button'));
    w.scrollY+=20;
    assert.equal(page.resolve(ref).id,'target');
  } finally {w.close();}
});


test('cancelled work is dropped at both queue boundaries', async () => {
  const {runBrowserOperation} = require('../browser-operation.cjs');
  for (const queue of ['input','tab','input-tab']) {
    const host = new BrowserHost();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const slot = {commandQueue: gate};
    host.inputQueue = queue === 'input-tab' ? Promise.resolve() : gate;
    const abort = new AbortController();
    let executed = false;
    const operation = runBrowserOperation(abort.signal, () => queue !== 'tab'
      ? host.runInputCommand(slot, () => {executed = true;})
      : host.runCommand(slot, () => {executed = true;}));
    const rejected = assert.rejects(operation, {code:'browser_operation_cancelled'});
    await new Promise(resolve=>setImmediate(resolve));
    abort.abort(); release(); await rejected;
    assert.equal(executed,false,queue);
  }
});

test('cancellation during focus preparation prevents keyboard and form dispatch and restores throttling', async () => {
  const {runBrowserOperation} = require('../browser-operation.cjs');
  let abort = new AbortController();
  let required;
  const host = new BrowserHost(undefined,undefined, event => {
    if (['press-key','type','select'].includes(event.action)) abort.abort();
  },request => {required=request;});
  const request={sessionID:'key-cancel',tabID:'tab',url:'about:blank'};
  const opening=host.ensure(request);
  await new Promise(resolve=>setImmediate(resolve));
  const contents=new FakeWebContents(92);
  await host.registerWebContents(required,contents); await opening;
  try {
    for (const action of ['pressKey','type','select']) {
      abort=new AbortController();contents.debugger.commands=[];
      await assert.rejects(runBrowserOperation(abort.signal,()=>host[action]({...request,key:'Enter',selector:'#field',text:'value',value:'option'})),{code:'browser_operation_cancelled'});
      assert.deepEqual(contents.debugger.commands,[
        {method:'Emulation.setFocusEmulationEnabled',params:{enabled:true}},
        {method:'Emulation.setFocusEmulationEnabled',params:{enabled:false}},
      ]);
      assert.equal(host.getSlot(request).automatedInputDepth,0);
      assert.equal(contents.getBackgroundThrottling(),true);
      assert.equal(contents.hostWebContents.getBackgroundThrottling(),true);
    }
  } finally {host.closeAll();}
});

test('cancelled key and pointer presses still release input and report uncertain outcome', async () => {
  const {runBrowserOperation,markInputDispatched,checkCancellation}=require('../browser-operation.cjs');
  const {pressKey}=require('../browser-actions.cjs');
  const {dispatchMouseClick}=require('../page-operations.cjs');
  for(const kind of ['key','sequence','pointer','right']) {
    const abort=new AbortController(), events=[];
    const slot={sendCDP:async(method,params,options={})=>{
      checkCancellation();
      if(method==='Runtime.evaluate') return {result:{value:'{"ok":true}'}};
      options.onDispatch?.(); events.push(params.type);
      if(['keyDown','rawKeyDown','mousePressed'].includes(params.type)) {markInputDispatched();abort.abort();}
    }};
    const input = kind === 'key' ? {key:'Enter'} : kind === 'sequence' ? {sequence:[{text:'abc'},{key:'Enter'}]} : null;
    await assert.rejects(runBrowserOperation(abort.signal,()=>input?pressKey(slot,input):dispatchMouseClick(slot,1,1,false,{button:kind==='right'?'right':'left'})),{code:'browser_action_outcome_unknown'});
    assert.deepEqual(events,input?['keyDown','keyUp']:['mousePressed','mouseReleased']);
  }
});

test('wait observes delayed results, times out, cancels promptly and preserves fatal errors', async () => {
  const {validateWait,waitForCondition}=require('../browser-actions.cjs');
  const {runBrowserOperation}=require('../browser-operation.cjs');
  const enqueue=callback=>callback();
  let reads=0;
  const slot={sendCDP:async()=>({result:{value:JSON.stringify({matched:++reads>=2,condition:'text',url:'https://fixture/'})}})};
  assert.equal((await waitForCondition(slot,validateWait({condition:'text',text:'Done',timeoutMs:500}),enqueue)).matched,true);
  const missing={sendCDP:async()=>({result:{value:'{"matched":false}'}})};
  await assert.rejects(waitForCondition(missing,validateWait({condition:'visible',selector:'#missing',timeoutMs:20}),enqueue),{code:'browser_wait_timeout'});
  const abort=new AbortController();let ready;
  const reading=new Promise(resolve=>{ready=resolve;});
  const hung={sendCDP:()=>{ready();return new Promise(()=>{});}};
  const waiting=runBrowserOperation(abort.signal,()=>waitForCondition(hung,validateWait({condition:'visible',selector:'#later'}),enqueue));
  const rejected=assert.rejects(waiting,{code:'browser_operation_cancelled'});
  await reading;abort.abort();await rejected;
  const fatal={sendCDP:async()=>{throw new Error('invalid selector');}};
  await assert.rejects(waitForCondition(fatal,validateWait({condition:'visible',selector:'['}),enqueue),/invalid selector/);
});

test('keyboard and wait arguments reject invalid requests', () => {
  const {keyDefinition,keyDefinitions,validateWait}=require('../browser-actions.cjs');
  assert.equal(keyDefinition({key:'a',modifiers:['ControlOrMeta']},'darwin').modifiers,4);
  assert.equal(keyDefinition({key:'a',modifiers:['ControlOrMeta']},'linux').modifiers,2);
  assert.equal(keyDefinition({key:'Tab',modifiers:['Shift']}).modifiers,8);
  for(const input of [{key:'bad'},{key:'Enter',modifiers:'Control'},{key:'a',modifiers:['Unknown']}]) assert.throws(()=>keyDefinition(input),/invalid/);
  assert.equal(keyDefinitions({key:'Backspace',repeat:64}).length,64);
  for (const input of [
    {key:'a',repeat:0}, {key:'a',repeat:1.5}, {key:'a',repeat:65}, {sequence:[]},
    {key:'a',sequence:[{key:'Enter'}]}, {modifiers:['Shift'],sequence:[{key:'a'}]},
    {repeat:2,sequence:[{key:'a'}]}, {sequence:[{key:'Tab',repeat:-1}]},
    {sequence:[{text:'hi',key:'a'}]}, {sequence:[{text:'hi',repeat:2}]},
    {sequence:[{text:''}]}, {sequence:[{text:'字'}]}, {sequence:[{key:'a',repeat:63},{text:'bc'}]},
  ]) assert.throws(()=>keyDefinitions(input),/invalid/);
  for(const input of [{condition:'bad'},{condition:'visible'},{condition:'text',text:''},{condition:'url'}, {condition:'text',text:'ok',url:'x'},{condition:'hidden',selector:'#x',timeoutMs:0},{condition:'hidden',selector:'#x',timeoutMs:15001}]) assert.throws(()=>validateWait(input),/invalid|required/);
});

test('form waits require selectors and preserve an explicit empty value baseline', () => {
  const {validateWait}=require('../browser-actions.cjs');
  for (const condition of ['enabled','disabled','checked','unchecked','expanded','collapsed','value','valueChanged']) {
    const input={condition,selector:'#field',...(['value','valueChanged'].includes(condition)?{value:''}:{})};
    assert.equal(validateWait(input).condition,condition);
    assert.throws(()=>validateWait({...input,selector:undefined}),/selector required/);
    assert.throws(()=>validateWait({...input,text:'irrelevant'}),/invalid fields/);
  }
  assert.equal(validateWait({condition:'valueChanged',selector:'#field',value:''}).value,'');
  for (const input of [
    {condition:'value',selector:'#field'}, {condition:'valueChanged',selector:'#field',value:null},
    {condition:'text',text:'   '}, {condition:'enabled',selector:'#field',value:''},
    {condition:'newTab',knownIDs:[],value:''}, {condition:'url',url:'https://fixture/',value:''},
  ]) assert.throws(()=>validateWait(input),/invalid|required/);
});

test('a transport failure after input dispatch is reported as uncertain, not retryable', async () => {
  const {runBrowserOperation,markInputDispatched}=require('../browser-operation.cjs');
  await assert.rejects(runBrowserOperation(new AbortController().signal,async()=>{
    markInputDispatched();throw new Error('Input.dispatchKeyEvent timed out');
  }),{code:'browser_action_outcome_unknown'});
});

test('hover sends only a move and reports cancellation after delivery as uncertain', async () => {
  const {performHover} = require('../page-operations.cjs');
  const {runBrowserOperation} = require('../browser-operation.cjs');
  const events=[];
  const abort=new AbortController();
  const page={sendCDP:async(method,params,options)=>{
    if(method==='Runtime.evaluate') return {result:{value:'{"x":10,"y":20}'}};
    options?.onDispatch?.(); events.push(params); abort.abort();
  }};
  await assert.rejects(runBrowserOperation(abort.signal,()=>performHover(page,{selector:'#menu'})),{code:'browser_action_outcome_unknown'});
  assert.equal(events.length,1);
  assert.deepEqual([events[0].type,events[0].button,events[0].buttons],['mouseMoved','none',0]);
  const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(runBrowserOperation(cancelled.signal,()=>performHover(page,{selector:'#menu'})),{code:'browser_operation_cancelled'});
  assert.equal(events.length,1);
});

test('read-only frame waits follow renderer swaps but never a replacement frame', async () => {
  const {evaluateFrameWait} = require('../browser-page-context.cjs');
  let live;
  const frame=(tree,process)=>({frameTreeNodeId:tree,processId:process,routingId:1,isDestroyed:()=>false,detached:false,executeJavaScript:async()=>'{"matched":true}'});
  const old=frame(12,1), next=frame(12,2);live=[old];
  const page={webContents:{mainFrame:{get framesInSubtree(){return live}}}};
  old.executeJavaScript=async()=>{live=[next];throw new Error('Render frame was disposed')};
  await assert.rejects(evaluateFrameWait(page,'frame:12:1:1','condition'),{code:'browser_frame_context_changed'});
  const result=await evaluateFrameWait(page,'frame:12:1:1','condition');
  assert.equal(result.frameID,'frame:12:2:1');
  next.executeJavaScript=async()=>{throw new Error('invalid selector')};
  await assert.rejects(evaluateFrameWait(page,'frame:12:1:1','condition'),/invalid selector/);
  live=[frame(13,2)];
  await assert.rejects(evaluateFrameWait(page,'frame:12:1:1','condition'),{code:'browser_frame_expired'});
});

test('new target waits require a prior baseline and reject incompatible fields', () => {
  const {validateWait}=require('../browser-actions.cjs');
  assert.deepEqual(validateWait({condition:'newWindow',knownIDs:[]}).knownIDs,[]);
  for(const input of [
    {condition:'newTab'}, {condition:'newWindow',knownIDs:null}, {condition:'newTab',knownIDs:['']},
    {condition:'newTab',knownIDs:[],frameID:'frame:1:1:1'}, {condition:'newWindow',knownIDs:[],selector:'#x'},
    {condition:'visible',selector:'#x',knownIDs:[]},
  ]) assert.throws(()=>validateWait(input),/required|invalid/);
});

test('wait deadline includes queueing and prevents late reads after timeout', async () => {
  const {validateWait,waitForCondition}=require('../browser-actions.cjs');
  let release,reads=0;
  const blocked=new Promise(resolve=>{release=resolve});
  await assert.rejects(waitForCondition({},validateWait({condition:'newWindow',knownIDs:[],timeoutMs:20}),operation=>blocked.then(operation),async()=>{reads++;return{matched:true}}),{code:'browser_wait_timeout'});
  release();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,0);
});

test('new targets are scoped to their opener and preserve all matches', () => {
  const host=new BrowserHost();
  const owner={sessionID:'session',tabID:'owner'};
  const candidate=(tabID,sessionID,openerTabID,openerWindowID='')=>({tabID,sessionID,openerTabID,openerWindowID,webContents:new FakeWebContents(tabID)});
  for(const tab of [candidate('one','session','owner'),candidate('two','session','owner'),candidate('other','session','other'),candidate('foreign','other','owner'),candidate('nested','session','owner','popup')]) host.slots.set(tab.tabID,tab);
  const result=host.newTargetResult(owner,{}, {condition:'newTab',knownIDs:['nested']});
  assert.deepEqual(result.targets.map(target=>target.tabID),['one','two']);
  assert.deepEqual(host.newTargetResult(owner,{windowID:'popup'},{condition:'newTab',knownIDs:[]}).targets.map(target=>target.tabID),['nested']);
  const root=owner;
  for(const [windowID,parentWindowID,parentSlot] of [['old','',root],['new','popup',root],['wrong','',{}]]) {
    host.popupTargets.set(windowID,{windowID,parentWindowID,parentSlot,webContents:new FakeWebContents(windowID),popupWindow:{isFocused:()=>false}});
  }
  assert.deepEqual(host.newTargetResult(root,{}, {condition:'newWindow',knownIDs:['old']}).targets.map(target=>target.windowID),['new']);
  assert.equal(host.newTargetResult(root,{windowID:'other'}, {condition:'newWindow',knownIDs:[]}).matched,false);
});

test('dialog IDs scope responses, reject invalid input and clear on native cancellation', async () => {
  const {bindBrowserDialogs} = require('../browser-dialogs.cjs');
  const contents=new EventEmitter();let nativeFinish, answers=[];
  contents.on('-run-dialog',(_info,callback)=>{nativeFinish=callback;});
  const dialogs=bindBrowserDialogs(contents,async()=>({accept:false}));
  const info={dialogType:'confirm',messageText:'Confirm?',defaultPromptText:'',frame:{url:'https://example.com/',frameTreeNodeId:1,processId:2,routingId:3}};
  const open=()=>contents.emit('-run-dialog',info,(...answer)=>answers.push(answer));
  open();const first=dialogs.read();assert.equal(first.frameID,'frame:1:2:3');
  assert.throws(()=>dialogs.respond({dialogID:first.dialogID}),/invalid/);
  assert.throws(()=>dialogs.respond({dialogID:first.dialogID,accept:true,promptText:'unexpected'}),/invalid/);
  assert.throws(()=>dialogs.respond({dialogID:'wrong',accept:true}),{code:'browser_dialog_expired'});
  dialogs.respond({dialogID:first.dialogID,accept:false});
  nativeFinish(true); // The delayed native message-box completion must be inert.
  assert.deepEqual(answers,[[false,'']]);assert.equal(dialogs.read(),null);
  open();const second=dialogs.read();assert.notEqual(first.dialogID,second.dialogID);
  contents.emit('-cancel-dialogs');assert.equal(dialogs.read(),null);
  assert.throws(()=>dialogs.respond({dialogID:second.dialogID,accept:true}),{code:'browser_dialog_expired'});
});

test('a dialog interrupts the queue and prevents resumed continuations from sending new input', async () => {
  const {bindBrowserDialogs} = require('../browser-dialogs.cjs');
  const {checkCancellation,releaseInput} = require('../browser-operation.cjs');
  const contents=new EventEmitter();contents.on('-run-dialog',()=>{});
  const dialogs=bindBrowserDialogs(contents,()=>{throw new Error('unexpected prompt');});
  const host=new BrowserHost(), slot={commandQueue:Promise.resolve(),dialogs};
  let resume, afterDialogInput=0, released=0;
  const waiting=new Promise(resolve=>{resume=resolve;});
  const action=host.runCommand(slot,async()=>{
    try {await waiting;checkCancellation();afterDialogInput++;}
    finally {await releaseInput(()=>{checkCancellation();released++;});}
  });
  const rejected=assert.rejects(action,{code:'browser_dialog_open'});
  await new Promise(resolve=>setImmediate(resolve));
  contents.emit('-run-dialog',{dialogType:'alert',messageText:'pause',frame:{url:'https://example.com/'}},resume);
  await rejected;
  await assert.rejects(host.runCommand(slot,()=>{afterDialogInput++;}),{code:'browser_dialog_open'});
  // Permission revocation/cleanup must still run while a dialog blocks page JS.
  await host.runCommand(slot,()=>{slot.revoked=true;},{allowDialog:true});assert.equal(slot.revoked,true);
  dialogs.respond({dialogID:dialogs.read().dialogID,accept:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(afterDialogInput,0);assert.equal(released,1);
  assert.equal(await host.runCommand(slot,()=>42),42);
});

async function popupFixture(t, markup, {frame = false} = {}) {
  const {JSDOM} = require('../../web/node_modules/jsdom');
  const {host, contents, request} = await recoveryFixture(t);
  const {window:mainWindow} = new JSDOM(frame ? `
    <style>* { rotate:none; perspective:none; scale:none; transform:none; }</style>
    <div role="dialog"><iframe></iframe></div>` : markup,
  {url:contents.url, runScripts:'outside-only', pretendToBeVisual:true});
  t.after(() => mainWindow.close());
  const iframe = frame ? mainWindow.document.querySelector('iframe') : null;
  const window = iframe ? iframe.contentWindow : mainWindow;
  const {document} = window;
  if (iframe) document.body.innerHTML = markup;
  window.CSS = {escape:value => value};
  window.focus = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    const x = Number(this.dataset.x ?? 0);
    return {x, y:0, width:40, height:20, left:x, top:0, right:x+40, bottom:20};
  };
  document.elementFromPoint = x => [...document.querySelectorAll('[data-x]')]
    .find(el => el.getBoundingClientRect().left <= x && x < el.getBoundingClientRect().right);
  const reads = new EventEmitter();
  const query = document.querySelectorAll.bind(document);
  document.querySelectorAll = selector => {
    const result = query(selector);
    reads.emit(selector);
    return result;
  };
  const debug = contents.debugger;
  const send = debug.sendCommand.bind(debug);
  let emulated = false, hostFocus = 'composer';
  const ended = [];
  contents.sendInputEvent = event => {
    assert.equal(hostFocus, 'composer');
    assert.equal(emulated, true);
    if (event.type !== 'char') {
      const code = ['Up','Down','Left','Right'].includes(event.keyCode) ? 'Arrow' + event.keyCode : event.keyCode;
      document.activeElement.dispatchEvent(new window.KeyboardEvent(event.type.toLowerCase(), {key:event.keyCode, code, bubbles:true}));
    }
  };
  host.onAutomationStart = event => {
    if (event.needsHostFocus) hostFocus = 'webview';
    return true;
  };
  host.onAutomationEnd = event => {
    hostFocus = 'composer';
    ended.push(event.action);
  };
  Object.defineProperty(document, 'hasFocus', {value:() => emulated});
  debug.sendCommand = async (method, params) => {
    const result = await send(method, params);
    if (method === 'Runtime.evaluate') return {result:{value:await mainWindow.eval(params.expression)}};
    if (method === 'Emulation.setFocusEmulationEnabled') {
      emulated = params.enabled;
      if (!emulated) window.dispatchEvent(new window.Event('blur'));
    }
    if (method === 'Input.dispatchMouseEvent') {
      assert.equal(hostFocus, 'composer');
      assert.equal(emulated, true);
      const x = params.x - (iframe?.getBoundingClientRect().left ?? 0);
      const target = document.elementFromPoint(x, params.y);
      if (params.type === 'mouseMoved') target.dispatchEvent(new window.MouseEvent('mousemove', {bubbles:true}));
      if (params.type === 'mousePressed') target.focus();
      if (params.type === 'mouseReleased') target.click();
    }
    if (method === 'Input.dispatchKeyEvent' && params.type !== 'keyUp') {
      assert.equal(hostFocus, 'webview');
      assert.equal(emulated, true);
      document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', {key:params.key, bubbles:true}));
    }
    return result;
  };
  if (iframe) {
    const rect = {x:100, y:0, left:100, top:0, right:400, bottom:200, width:300, height:200};
    iframe.getBoundingClientRect = () => rect;
    iframe.parentElement.getBoundingClientRect = () => rect;
    iframe.scrollIntoView = () => {};
    Object.defineProperties(iframe, {offsetWidth:{value:rect.width}, offsetHeight:{value:rect.height}});
    mainWindow.document.elementFromPoint = (x, y) =>
      x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom ? iframe : null;
    const parent = {frameTreeNodeId:11, processId:5, routingId:3, isDestroyed:()=>false, executeJavaScript:expression=>mainWindow.eval(expression)};
    const target = {frameTreeNodeId:12, processId:5, routingId:4, parent, isDestroyed:()=>false, executeJavaScript:expression=>window.eval(expression)};
    parent.framesInSubtree = [parent, target];
    contents.mainFrame = parent;
    request.frameID = 'frame:12:5:4';
  }
  contents.executeJavaScript = async () => {};
  const png = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(png);
  png.writeUInt32BE(800, 16);
  png.writeUInt32BE(600, 20);
  contents.capturePage = async () => ({toPNG:() => png});
  const focus = () => debug.commands.filter(c => c.method === 'Emulation.setFocusEmulationEnabled').map(c => c.params.enabled);
  const assertHostRestored = () => {
    assert.equal(hostFocus, 'composer');
    assert.equal(contents.getBackgroundThrottling(), true);
    assert.equal(contents.hostWebContents.getBackgroundThrottling(), true);
  };
  const nextRead = selector => new Promise(resolve => reads.once(selector, resolve));
  return {host, contents, request, document, window, focus, ended, assertHostRestored, nextRead};
}

async function menuFixture(t, options) {
  const fixture = await popupFixture(t, `
    <button id="disclosure" data-x="10" aria-expanded="false" aria-controls="details">Details</button>
    <ol id="details" hidden><li>Local item</li></ol>
    <button id="no-menu" data-x="60" aria-haspopup="menu">Unavailable menu</button>
    <div role="menu" id="unrelated">Unrelated menu</div>
    <button id="open-menu" data-x="110" aria-haspopup="menu" aria-expanded="false">Open menu</button>
    <div role="menu" id="menu" hidden><button id="menu-item" role="menuitem" data-x="160">Choose</button></div>`, options);
  const {document, window, host, request} = fixture;
  const disclosure = document.querySelector('#disclosure'), details = document.querySelector('#details');
  disclosure.onclick = () => {
    details.hidden = !details.hidden;
    disclosure.setAttribute('aria-expanded', String(!details.hidden));
  };
  const menu = document.querySelector('#menu'), opener = document.querySelector('#open-menu');
  const item = document.querySelector('#menu-item');
  const close = () => opener.setAttribute('aria-expanded', 'false');
  opener.onclick = () => window.requestAnimationFrame(() => {
    if (!menu.hidden) { close(); return; }
    menu.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
  });
  item.onclick = () => { item.dataset.chosen = 'true'; close(); };
  window.addEventListener('blur', () => { close(); menu.hidden = true; });
  const open = () => host.click({...request, selector:'#open-menu'});
  return {...fixture, open, menu, item};
}

test('explicit frame clicks inside an outer dialog only retain focus for the frame menu', async t => {
  const {host, request, document, window, open, menu, item, focus, assertHostRestored} = await menuFixture(t, {frame:true});
  const outerDialog = window.frameElement.closest('[role="dialog"]');
  let clicks = 0;
  document.querySelector('#disclosure').addEventListener('click', () => { clicks++; });

  const {result} = await host.click({...request, selector:'#disclosure'});
  assert.equal(result.delivered, true);
  assert.equal(result.frameID, request.frameID);
  assert.equal(clicks, 1);
  assert.equal(document.querySelector('#details').hidden, false);
  assert.equal(outerDialog.hidden, false);
  assert.deepEqual(focus(), [true, false]);
  assertHostRestored();

  assert.equal((await open()).result.delivered, true);
  assert.equal(menu.hidden, false);
  assert.deepEqual(focus(), [true, false, true]);
  assertHostRestored();

  await host.click({...request, selector:'#menu-item'});
  assert.equal(item.dataset.chosen, 'true');
  assert.equal(menu.hidden, true);
  assert.equal(outerDialog.hidden, false);
  assert.deepEqual(focus(), [true, false, true, false]);
  assertHostRestored();
});

test('a key sequence shares focus and releases a retained menu on final Escape', async t => {
  const {host, request, document, open, menu, focus, ended, assertHostRestored} = await menuFixture(t);
  await open();
  const keys = [];
  document.addEventListener('keydown', e => keys.push(e.key));
  const {result} = await host.pressKey({...request, sequence:[{key:'ArrowDown',repeat:2},{key:'Escape'}]});
  assert.deepEqual(keys, ['Down','Down','Escape']);
  assert.deepEqual(result, {count:3, delivered:true, effect:'unverified'});
  assert.deepEqual(ended, ['click', 'press-key']);
  assert.equal(menu.hidden, true);
  assert.deepEqual(focus(), [true,false]);
  assertHostRestored();
});

test('only an open related menu can retain guest focus after click, hover and keyboard input', async t => {
  const {host, request, document, open, menu, item, focus, assertHostRestored} = await menuFixture(t);
  await host.click({...request, selector:'#disclosure'});
  assert.equal(document.querySelector('#details').hidden, false);
  await host.click({...request, selector:'#no-menu'});
  assert.equal(document.querySelector('#unrelated').hidden, false);
  assert.deepEqual(focus(), [true, false, true, false]);

  const click = await open();
  assert.equal(click.result.delivered, true);
  assert.equal('popupCandidate' in click.result, false);
  assert.equal(menu.hidden, false);
  assertHostRestored();
  let hovered = false;
  item.addEventListener('mousemove', () => { hovered = true; });
  await host.hover({...request, selector:'#menu-item'});
  assert.equal(hovered, true);
  assertHostRestored();
  await host.pressKey({...request, key:'ArrowDown'});
  assertHostRestored();
  assert.deepEqual(focus(), [true, false, true, false, true]);
  const choice = (await host.observe({...request, include:'controls'})).elements.find(el => el.selector === '#menu-item');
  await host.click({...request, selector:choice.ref});
  assert.equal(item.dataset.chosen, 'true');
  assert.equal(menu.hidden, true);
  assert.deepEqual(focus(), [true, false, true, false, true, false]);
  assertHostRestored();

  await open();
  await open();
  assert.equal(menu.hidden, true, 'toggling the trigger shut releases guest focus');
  assert.deepEqual(focus().slice(-2), [true, false]);
});

test('observe, screenshot and successful wait extend only guest focus to the next idle deadline', async t => {
  const {host, request, open, focus, ended, assertHostRestored} = await menuFixture(t);
  await open();
  t.mock.timers.enable({apis:['setTimeout','Date'], now:Date.now()});
  const observe = () => host.observe({...request, include:'controls'});
  await observe();
  t.mock.timers.tick(10_000);
  await observe();
  t.mock.timers.tick(10_000);
  assert.deepEqual(focus(), [true]);
  assert.equal((await host.screenshot(request)).width, 800);
  t.mock.timers.tick(10_000);
  assert.deepEqual(focus(), [true]);
  assert.equal((await host.wait({...request, condition:'visible', selector:'#menu-item'})).result.matched, true);
  t.mock.timers.tick(14_999);
  assert.deepEqual(focus(), [true]);
  assert.deepEqual(ended, ['click', 'observe', 'observe', 'screenshot']);
  assertHostRestored();
  t.mock.timers.tick(1);
  assert.deepEqual(focus(), [true, false]);
});

test('keyboard popup focus in an explicit frame clears on Escape, input failure and user takeover', async t => {
  const {host, contents, request, document, window, focus, assertHostRestored} = await popupFixture(t, `
    <button id="combo" role="combobox" aria-expanded="false" aria-controls="choices">Choices</button>
    <div id="choices" role="listbox" hidden><div role="option">First</div></div>`, {frame:true});
  const combo = document.querySelector('#combo'), list = document.querySelector('#choices');
  const show = open => { combo.setAttribute('aria-expanded', String(open)); list.hidden = !open; };
  combo.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) show(true); });
  window.addEventListener('blur', () => show(false));
  const key = key => host.pressKey({...request, selector:'#combo', key});
  await key('Enter');
  assert.equal(list.hidden, false);
  assert.deepEqual(focus(), [true]);
  assertHostRestored();
  await key('Escape');
  assert.deepEqual(focus(), [true, false]);
  await key('Space');
  const prepare = host.onAutomationStart;
  host.onAutomationStart = () => false;
  await assert.rejects(host.hover({...request, selector:'#missing'}), /preparation failed/);
  assert.deepEqual(focus(), [true, false, true, false]);
  host.onAutomationStart = prepare;
  await key('Enter');
  contents.emit('before-mouse-event', {}, {type:'mouseDown'});
  assert.deepEqual(focus(), [true, false, true, false, true, false]);
});

test('failed waits release the popup focus they extended and preserve the reported error', async t => {
  const {host, request, open, focus, nextRead, assertHostRestored} = await menuFixture(t);
  const wait = options => host.wait({...request, condition:'visible', selector:'#missing', ...options});
  await open();
  await assert.rejects(wait({timeoutMs:60}), {code:'browser_wait_timeout'});
  assert.deepEqual(focus(), [true, false]);

  await open();
  const controller = new AbortController();
  const read = nextRead('#missing');
  const pending = runBrowserOperation(controller.signal, () => wait());
  const rejected = assert.rejects(pending, {code:'browser_operation_cancelled'});
  await read;
  controller.abort();
  await rejected;
  assert.deepEqual(focus(), [true, false, true, false]);

  await open();
  await assert.rejects(wait({selector:'['}), /invalid selector/);
  assert.deepEqual(focus(), [true, false, true, false, true, false]);
  assertHostRestored();
});

test('an older wait cannot release guest focus retained by later input', async t => {
  const {host, request, open, focus, nextRead} = await menuFixture(t);
  await open();
  const controller = new AbortController();
  const firstRead = nextRead('#missing');
  const pending = runBrowserOperation(controller.signal, () => host.wait({...request, condition:'visible', selector:'#missing'}));
  const rejected = assert.rejects(pending, {code:'browser_operation_cancelled'});
  await firstRead;
  await host.pressKey({...request, key:'ArrowDown'});
  await nextRead('#missing');
  controller.abort();
  await rejected;
  assert.deepEqual(focus(), [true]);
  await host.pressKey({...request, key:'Escape'});
  assert.deepEqual(focus(), [true, false]);
});

test('observation and screenshot failures release retained guest focus', async t => {
  const {host, contents, request, open, focus, assertHostRestored} = await menuFixture(t);
  await open();
  await assert.rejects(host.observe({...request, frameID:'frame:13:5:4'}), {code:'browser_frame_expired'});
  assert.deepEqual(focus(), [true, false]);
  await open();
  contents.capturePage = async () => { throw new Error('capture backend rejected'); };
  await assert.rejects(host.screenshot(request), {code:'browser_screenshot_capture_failed'});
  assert.deepEqual(focus(), [true, false, true, false]);
  assertHostRestored();
});

test('page focus emulation is released on errors, cancellation and partial setup failure', async () => {
  const {runBrowserOperation,checkCancellation}=require('../browser-operation.cjs');
  for(const mode of ['success','failure','cancel','setup-failure','destroyed']) {
    const host=new BrowserHost(),contents=new FakeWebContents(99);
    contents.debugger.attached=true;
    host.ensureDebugger=async()=>{};
    const slot={webContents:contents,commandQueue:Promise.resolve()},calls=[];
    let focused=false,executed=false;
    contents.debugger.sendCommand=async(method,params)=>{
      assert.equal(method,'Emulation.setFocusEmulationEnabled');
      calls.push(params.enabled);focused=params.enabled;
      if(mode==='setup-failure' && params.enabled) throw new Error('setup failed after dispatch');
      return {};
    };
    const controller=new AbortController();
    const operation=runBrowserOperation(controller.signal,()=>host.runInputCommand(slot,()=>{
      executed=true;assert.equal(focused,true);
      if(mode==='cancel') {controller.abort();checkCancellation();}
      if(mode==='failure') throw new Error('action failed');
      if(mode==='destroyed') contents.destroyed=true;
      return 42;
    }));
    if(['failure','cancel','setup-failure'].includes(mode)) await assert.rejects(operation,/failed|cancelled/);
    else assert.equal(await operation,42);
    assert.equal(executed,mode!=='setup-failure');
    assert.deepEqual(calls,mode==='destroyed'?[true]:[true,false]);
    if(mode!=='destroyed') assert.equal(focused,false);
  }
});

test('a dialog reports promptly and defers focus cleanup without blocking tab cleanup', async () => {
  const {bindBrowserDialogs} = require('../browser-dialogs.cjs');
  const {checkCancellation} = require('../browser-operation.cjs');
  const host=new BrowserHost(),contents=new FakeWebContents(100);
  contents.debugger.attached=true;
  host.ensureDebugger=async()=>{};
  const dialogs=bindBrowserDialogs(contents,()=>{throw new Error('unexpected prompt');});
  const slot={webContents:contents,commandQueue:Promise.resolve(),dialogs};
  let resume, resumedInput=0;
  const suspended=new Promise(resolve=>{resume=resolve;});
  const pending=host.runInputCommand(slot,async()=>{
    await suspended;checkCancellation();resumedInput++;
  });
  const failed=assert.rejects(pending,{code:'browser_dialog_open'});
  await new Promise(resolve=>setImmediate(resolve));
  contents.emit('-run-dialog',{dialogType:'alert',messageText:'pause',frame:{url:'https://example.com/'}},()=>{});
  await failed;
  assert.deepEqual(contents.debugger.commands.map(({params})=>params.enabled),[true]);
  assert.throws(()=>host.runInputCommand(slot,()=>{resumedInput++;}),{code:'browser_dialog_open'});
  await assert.rejects(host.runCommand(slot,()=>{resumedInput++;}),{code:'browser_dialog_open'});
  assert.equal(await host.runCommand(slot,()=>42,{allowDialog:true}),42);
  let inputSettled=false;
  const inputCompletion=slot.inputQueue.then(()=>{inputSettled=true;});
  dialogs.respond({dialogID:dialogs.read().dialogID,accept:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(inputSettled,false,'the suspended operation still owns its page until its finally completes');
  resume();await inputCompletion;
  assert.deepEqual(contents.debugger.commands.map(({params})=>params.enabled),[true,false]);
  assert.equal(resumedInput,0);
  assert.equal(contents.debugger.commands.length,2);
});

test('a modal keeps only its own page waiting for focus cleanup while other sessions receive input', {timeout:2000}, async t => {
  const {bindBrowserDialogs} = require('../browser-dialogs.cjs');
  const host = new BrowserHost(), contents = new FakeWebContents(101), otherContents = new FakeWebContents(102);
  host.ensureDebugger = async () => {};
  contents.debugger.attached = otherContents.debugger.attached = true;
  const dialogs = bindBrowserDialogs(contents, () => { throw new Error('unexpected prompt'); });
  const slot = {sessionID:'modal-session', webContents:contents, commandQueue:Promise.resolve(), dialogs};
  const other = {sessionID:'other-session', webContents:otherContents, commandQueue:Promise.resolve()};
  let resume, finishCleanup, opened, resumedInput = 0, queuedInput = 0;
  const entered = new Promise(resolve => {opened = resolve;});
  const suspended = new Promise(resolve => {resume = resolve;});
  const cleanup = new Promise(resolve => {finishCleanup = resolve;});
  const nativeSend = contents.debugger.sendCommand.bind(contents.debugger);
  contents.debugger.sendCommand = async (method, params) => {
    const result = await nativeSend(method, params);
    if (method === 'Emulation.setFocusEmulationEnabled' && !params.enabled) await cleanup;
    return result;
  };
  t.after(() => {contents.emit('-cancel-dialogs');finishCleanup();resume();host.closeAll();});
  const action = host.runInputCommand(slot, async () => {
    opened();await suspended;checkCancellation();resumedInput++;
  });
  const interrupted = assert.rejects(action, {code:'browser_dialog_open'});
  await entered;
  // A same-page action can already be queued before the modal is announced.
  const queued = host.runInputCommand(slot, () => {queuedInput++;return 'same-page';});
  contents.emit('-run-dialog', {dialogType:'alert', messageText:'pause', frame:{url:'https://example.com/'}}, () => {});
  await interrupted;
  assert.equal(await host.runInputCommand(other, () => 'other-session'), 'other-session');
  assert.equal(queuedInput, 0);
  assert.deepEqual(contents.debugger.commands.map(({params}) => params.enabled), [true]);
  dialogs.respond({dialogID:dialogs.read().dialogID, accept:true});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queuedInput, 0, 'same-page input must wait for the old focus reset');
  assert.equal(await host.runInputCommand(other, () => 'during-cleanup'), 'during-cleanup');
  resume();await new Promise(resolve => setImmediate(resolve));
  assert.equal(queuedInput, 0, 'the completed callback must also wait for focus cleanup');
  finishCleanup();
  assert.equal(await queued, 'same-page');
  assert.equal(resumedInput, 0, 'the interrupted continuation must not replay input');
  assert.equal(queuedInput, 1);
  assert.deepEqual(contents.debugger.commands.map(({params}) => params.enabled), [true,false,true,false]);
});

test('an interrupted type finishes its automation lease before the next same-page input starts', {timeout:2000}, async t => {
  let required, resumeOld, resumeNext, entered, next;
  const lifecycle = [];
  const host = new BrowserHost(undefined, undefined,
    event => {lifecycle.push(`start:${event.action}`);return true;},
    request => {required = request;},
    event => {lifecycle.push(`end:${event.action}:${event.ok}`);});
  const request = {sessionID:'interrupted-type',tabID:'same-page',url:'about:blank'};
  const opening = host.ensure(request);
  await new Promise(resolve => setImmediate(resolve));
  const contents = new FakeWebContents(105);
  await host.registerWebContents(required, contents);await opening;
  const slot = host.getSlot(request);
  const firstEvaluation = new Promise(resolve => {entered = resolve;});
  const oldEvaluation = new Promise(resolve => {resumeOld = resolve;});
  const nextEvaluation = new Promise(resolve => {resumeNext = resolve;});
  const nativeSend = contents.debugger.sendCommand.bind(contents.debugger);
  contents.debugger.evaluateValues = ['{}','{}','{}','{"matchesExpected":true}'];
  let evaluations = 0;
  contents.debugger.sendCommand = async (method, params) => {
    const result = await nativeSend(method, params);
    if (method === 'Runtime.evaluate') {
      if (++evaluations === 1) {entered();await oldEvaluation;}
      else if (evaluations === 2) await nextEvaluation;
    }
    return result;
  };
  t.after(async () => {
    contents.emit('-cancel-dialogs');resumeOld();resumeNext();
    if (next) await next.catch(() => {});
    host.closeAll();
  });
  const interrupted = assert.rejects(host.type({...request,selector:'#input',text:'old'}), {code:'browser_dialog_open'});
  await firstEvaluation;
  contents.emit('-run-dialog', {dialogType:'alert',messageText:'pause',frame:{url:'https://example.com/'}}, () => {});
  await interrupted;
  slot.dialogs.respond({dialogID:slot.dialogs.read().dialogID,accept:true});
  next = host.type({...request,selector:'#input',text:'new'});
  next.catch(() => {});
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(lifecycle, ['start:type'], 'closing the dialog must not let a new lease overtake the suspended operation finally');
  resumeOld();resumeNext();
  await next;
  assert.deepEqual(lifecycle, ['start:type','end:type:false','start:type','end:type:true']);
});

test('the first modal opening during focus cleanup also releases other sessions', {timeout:2000}, async t => {
  const {bindBrowserDialogs} = require('../browser-dialogs.cjs');
  const host = new BrowserHost(), contents = new FakeWebContents(103), otherContents = new FakeWebContents(104);
  host.ensureDebugger = async () => {};
  contents.debugger.attached = otherContents.debugger.attached = true;
  const dialogs = bindBrowserDialogs(contents, () => { throw new Error('unexpected prompt'); });
  let subscriptions = 0;
  const subscribe = dialogs.subscribe;
  dialogs.subscribe = listener => {
    subscriptions++;
    const stop = subscribe(listener);
    return () => {subscriptions--;stop();};
  };
  const slot = {sessionID:'late-modal', webContents:contents, commandQueue:Promise.resolve(), dialogs};
  const other = {sessionID:'other-session', webContents:otherContents, commandQueue:Promise.resolve()};
  let enteredCleanup, finishCleanup;
  const cleaning = new Promise(resolve => {enteredCleanup = resolve;});
  const cleanup = new Promise(resolve => {finishCleanup = resolve;});
  const nativeSend = contents.debugger.sendCommand.bind(contents.debugger);
  contents.debugger.sendCommand = async (method, params) => {
    const result = await nativeSend(method, params);
    if (method === 'Emulation.setFocusEmulationEnabled' && !params.enabled) {
      enteredCleanup();await cleanup;
    }
    return result;
  };
  t.after(() => {contents.emit('-cancel-dialogs');finishCleanup();host.closeAll();});
  const action = host.runInputCommand(slot, () => 42);
  const interrupted = assert.rejects(action, {code:'browser_dialog_open'});
  await cleaning;
  contents.emit('-run-dialog', {dialogType:'alert', messageText:'late modal', frame:{url:'https://example.com/'}}, () => {});
  await interrupted;
  assert.equal(await host.runInputCommand(other, () => 'other-session'), 'other-session');
  assert.deepEqual(contents.debugger.commands.map(({params}) => params.enabled), [true,false]);
  dialogs.respond({dialogID:dialogs.read().dialogID, accept:true});
  finishCleanup();await slot.inputQueue;
  assert.equal(subscriptions, 0, 'completed leases must release all interaction subscriptions');
  assert.equal(await host.runInputCommand(slot, () => 'same-page'), 'same-page');
  assert.equal(subscriptions, 0);
});

test('multiple selection replaces the complete set, clears it, and rejects invalid targets before mutation',async()=>{
  const {JSDOM}=require('../../web/node_modules/jsdom');
  const {selectScript}=require('../page-operations.cjs');
  const dom=new JSDOM('<select id="multi" multiple><option value="a">A</option><option value="b" disabled>B</option><option value="c">C</option></select>',{runScripts:'outside-only'});
  const w=dom.window,el=w.document.querySelector('select');
  layoutFormControls(w);
  const events=[];for(const type of ['input','change']) el.addEventListener(type,()=>events.push(type));
  const choose=async input=>JSON.parse(await w.eval(selectScript({selector:'#multi',...input})));
  try {
    assert.deepEqual((await choose({values:['c','a']})).values,['a','c']);
    for(const input of [{values:['a','b']},{labels:['C','missing']},{values:['a','a']},{values:[],value:'a'},{values:[3]}]) {
      await assert.rejects(choose(input));
      assert.deepEqual(Array.from(el.selectedOptions,o=>o.value),['a','c']);
    }
    assert.deepEqual(events,['input','change']);
    assert.deepEqual((await choose({values:[]})).values,[]);
    assert.deepEqual((await choose({labels:['C']})).values,['c']);
    const before=events.length;
    el.addEventListener('input',()=>{el.options[2].selected=false;},{once:true});
    await assert.rejects(choose({values:['a','c']}),/did not produce/);
    assert.deepEqual(events.slice(before),['input'],'a matching first value cannot conceal a rejected second value');
    el.addEventListener('change',()=>{el.options[0].selected=true;});
    await assert.rejects(choose({values:['c']}),/did not produce/);
  } finally {w.close();}
});

test('complex pointer arguments reject invalid gestures before dispatch',()=>{
  const {clickOptions,inputModifiers}=require('../page-operations.cjs');
  const {validateDrag}=require('../browser-drag.cjs');
  for(const input of [{button:'middle'},{clickCount:0},{clickCount:3},{button:'right',clickCount:2},{modifiers:['Fn']}]) assert.throws(()=>clickOptions(input));
  assert.equal(inputModifiers(['ControlOrMeta','Shift'],'darwin'),12);assert.equal(inputModifiers(['ControlOrMeta'],'win32'),2);
  const valid={source:{selector:'#start'},target:{selector:'#end'}};
  for(const input of [{...valid,target:{x:10,y:20}},{...valid,source:{selector:'#s',x:0}},{...valid,durationMs:0},{...valid,durationMs:3000}]) assert.throws(()=>validateDrag(input));
});

test('drag cancellation after press releases the button, ends native dragging and removes interception listeners',async()=>{
  const {performDrag}=require('../browser-drag.cjs');
  for(const cancelAt of ['mousePressed','mouseMoved','native']) {
    const abort=new AbortController(),events=[],debug=new EventEmitter();
    debug.isAttached=()=>true;debug.sendCommand=async(method,params)=>{events.push({method,...params});};
    const page={webContents:{isDestroyed:()=>false,debugger:debug},sendCDP:async(method,params,options={})=>{
      checkCancellation();
      if(method==='Runtime.evaluate') return {result:{value:JSON.stringify({source:{ref:'start',x:10,y:10},target:{ref:'end',x:50,y:50}})}};
      options.onDispatch?.();events.push({method,...params});
      if(params.type==='mousePressed') markInputDispatched();
      if(cancelAt==='native' && params.type==='mouseMoved' && params.buttons===1) {debug.emit('message',{},'Input.dragIntercepted',{data:{items:[{mimeType:'text/plain',data:'test'}],dragOperationsMask:1}});abort.abort();}
      if(params.type===cancelAt && (cancelAt!=='mouseMoved' || params.buttons===1)) abort.abort();
    }};
    await assert.rejects(runBrowserOperation(abort.signal,()=>performDrag(page,{source:{selector:'#s'},target:{selector:'#t'},durationMs:100})),{code:'browser_action_outcome_unknown'});
    assert.equal(events.filter(e=>e.type==='mouseReleased').length,1);
    assert.equal(events.at(-1).method,'Input.setInterceptDrags');assert.equal(events.at(-1).enabled,false);
    assert.ok(events.some(e=>cancelAt==='native'?e.type==='dragCancel':e.method==='Input.cancelDragging'));assert.equal(debug.listenerCount('message'),0);
    assert.ok(!events.some(e=>e.type==='drop'));
  }
});

test('host.type tolerates dynamic reflow after typing and reports browser_action_outcome_unknown if target is removed or recycled post-input', async () => {
  const {JSDOM}=require('../../web/node_modules/jsdom');
  const {pageTargets}=require('../page-targets.cjs');
  let required;
  const host=new BrowserHost(undefined,undefined,undefined,request=>{required=request;});
  const request={sessionID:'type-reflow',tabID:'tab',url:'about:blank'};
  const opening=host.ensure(request);
  await new Promise(resolve=>setImmediate(resolve));
  const contents=new FakeWebContents(152);
  await host.registerWebContents(required,contents);
  await opening;
  const send=contents.debugger.sendCommand.bind(contents.debugger);
  try {
    // 1. Dynamic reflow (surrounding row text + aria-label mutation) between typing and commit/result succeeds.
    {
      const {window}=new JSDOM('<body><div data-id="draft-1"><div id="row" role="listitem"><textarea id="box" aria-label="Post"></textarea></div></div></body>',{runScripts:'outside-only'});
      layoutFormControls(window);
      const el=window.document.querySelector('#box'), row=window.document.querySelector('#row');
      const ref=window.eval(`(${pageTargets.toString()})()`).ref(el);
      let evalCount=0;
      contents.debugger.sendCommand=(method,params)=>{
        if(method==='Runtime.evaluate') {
          evalCount++;
          if(evalCount===3) {
            el.setAttribute('aria-label','Post with link preview');
            const card=window.document.createElement('div');
            card.textContent='Preview card rendered';
            row.append(card);
          }
          return Promise.resolve({result:{value:window.eval(params.expression)}});
        }
        return send(method,params);
      };
      try {
        const res=await host.type({...request,selector:ref,text:'https://example.com',commit:true});
        assert.equal(res.result.delivered,true);
        assert.equal(res.result.committed,true);
        assert.equal(el.value,'https://example.com');
      } finally {window.close();}
    }
    // 2a. Removing the input during input dispatch after value was written yields browser_action_outcome_unknown.
    {
      const {window}=new JSDOM('<body><div data-id="draft-2"><textarea id="box"></textarea></div></body>',{runScripts:'outside-only'});
      layoutFormControls(window);
      const el=window.document.querySelector('#box');
      const ref=window.eval(`(${pageTargets.toString()})()`).ref(el);
      el.addEventListener('input',()=>el.remove());
      contents.debugger.sendCommand=(method,params)=>method==='Runtime.evaluate'
        ? Promise.resolve({result:{value:window.eval(params.expression)}})
        : send(method,params);
      try {
        await assert.rejects(host.type({...request,selector:ref,text:'hello'}),{code:'browser_action_outcome_unknown'});
        assert.equal(el.value,'hello');
      } finally {window.close();}
    }
    // 2b. Recycling data-id after typing yields browser_action_outcome_unknown rather than element_stale.
    {
      const {window}=new JSDOM('<body><div id="wrap" data-id="draft-3"><textarea id="box"></textarea></div></body>',{runScripts:'outside-only'});
      layoutFormControls(window);
      const el=window.document.querySelector('#box'), wrap=window.document.querySelector('#wrap');
      const ref=window.eval(`(${pageTargets.toString()})()`).ref(el);
      let evalCount=0;
      contents.debugger.sendCommand=(method,params)=>{
        if(method==='Runtime.evaluate') {
          evalCount++;
          if(evalCount===3) wrap.dataset.id='draft-other';
          return Promise.resolve({result:{value:window.eval(params.expression)}});
        }
        return send(method,params);
      };
      try {
        await assert.rejects(host.type({...request,selector:ref,text:'hello'}),{code:'browser_action_outcome_unknown'});
        assert.equal(el.value,'hello');
      } finally {window.close();}
    }
    // 3. Stale ref before typing still fails without browser_action_outcome_unknown (stays element_stale).
    {
      const {window}=new JSDOM('<body><div id="wrap" data-id="draft-4"><textarea id="box"></textarea></div></body>',{runScripts:'outside-only'});
      layoutFormControls(window);
      const el=window.document.querySelector('#box'), wrap=window.document.querySelector('#wrap');
      const ref=window.eval(`(${pageTargets.toString()})()`).ref(el);
      wrap.dataset.id='draft-changed';
      contents.debugger.sendCommand=(method,params)=>method==='Runtime.evaluate'
        ? Promise.resolve({result:{value:window.eval(params.expression)}})
        : send(method,params);
      try {
        await assert.rejects(
          host.type({...request,selector:ref,text:'hello'}),
          error=>error.code===undefined && /reference expired/.test(error.message),
        );
      } finally {window.close();}
    }
  } finally {host.closeAll();}
});

test("contenteditable type sends the entire replacement as one native edit without any keyboard shortcuts", async () => {
  let required;
  const host = new BrowserHost(undefined, undefined, () => true, (request) => { required = request; });
  const opening = host.ensure({ sessionID: "session-ce", tabID: "tab-ce", url: "about:blank" });
  await new Promise((resolve) => setImmediate(resolve));
  const webContents = new FakeWebContents(51);
  const edits = [];
  webContents.insertText = async text => { edits.push(text); };
  await host.registerWebContents(required, webContents);
  await opening;
  webContents.debugger.commands = [];
  webContents.debugger.evaluateValues = [
    '{"ok":true,"tag":"div","isContentEditable":true,"hasExistingText":true,"cursorX":20,"cursorY":30,"expectedValueLength":11,"expectedValueHash":"12345678","expectedCompactLength":11,"expectedCompactHash":"12345678"}',
    true, '{"redirected":false}', // Install and remove the native edit guard.
    '{"ok":true,"tag":"div","textLength":11,"valueLength":11,"matchesExpected":true,"cursorX":20,"cursorY":30,"method":"target"}',
  ];

  await host.type({ sessionID: "session-ce", tabID: "tab-ce", selector: "#composer", text: "line1\r\nline2", clear: true });

  const inputCommands = webContents.debugger.commands.filter(({ method }) => method.startsWith("Input."));
  assert.deepEqual(edits, ["line1\nline2"]);
  assert.deepEqual(inputCommands, [], "CDP keyboard input could edit the user's focused control");
  host.closeAll();
});
