const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");

const {
  configureManagedBrowserPermissions,
  managedBrowserPartition,
} = require("../browser-permissions.cjs");

class FakeSession extends EventEmitter {
  preloads = [];

  registerPreloadScript(script) {
    this.preloads.push(script);
  }

  setPermissionCheckHandler(handler) {
    this.permissionCheckHandler = handler;
  }

  setPermissionRequestHandler(handler) {
    this.permissionRequestHandler = handler;
  }

  setDevicePermissionHandler(handler) {
    this.devicePermissionHandler = handler;
  }
}

test("managed browser denies remote content permissions and device selection", () => {
  const browserSession = new FakeSession();
  configureManagedBrowserPermissions(browserSession);
  configureManagedBrowserPermissions(browserSession);

  assert.equal(managedBrowserPartition, "persist:pudding-default");
  assert.deepEqual(browserSession.preloads.map(script => script.type).sort(), ["frame", "service-worker"]);
  assert.equal(browserSession.permissionCheckHandler(), false);
  assert.equal(browserSession.devicePermissionHandler(), false);
  let permissionGranted = true;
  browserSession.permissionRequestHandler(undefined, "media", (granted) => {
    permissionGranted = granted;
  });
  assert.equal(permissionGranted, false);

  for (const eventName of ["select-hid-device", "select-serial-port", "select-usb-device"]) {
    let prevented = false;
    let selectedDevice = "device-1";
    browserSession.emit(
      eventName,
      { preventDefault: () => { prevented = true; } },
      {},
      (deviceID) => { selectedDevice = deviceID; },
    );
    assert.equal(prevented, true);
    assert.equal(selectedDevice, "");
    assert.equal(browserSession.listenerCount(eventName), 1);
  }
});

const {BrowserPermissions} = require('../browser-permissions.cjs');
const {browserInteractionGate} = require('../browser-webauthn.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
let nextFrame=0;
function frame(url) {
  return {url,origin:new URL(url).origin,frameTreeNodeId:++nextFrame,detached:false,isDestroyed:()=>false,get framesInSubtree(){return [this,...(this.children || [])]}};
}
function fixture(t) {
  const session=new FakeSession(), main=frame('https://top.test/page');
  const contents=Object.assign(new EventEmitter(),{session,mainFrame:main,isDestroyed:()=>false,reload(){this.reloads=(this.reloads || 0)+1;this.emit('did-start-navigation',{isSameDocument:false,isMainFrame:true,frame:main});queueMicrotask(()=>{this.emit('did-frame-navigate',{},main.url,200,'',true);this.emit('did-finish-load');});}});
  const owner={sessionID:'s',tabID:'t'}, prompts=[];
  const controller=new BrowserPermissions({owner:source=>source===contents?owner:null,prompt:(_contents,data,signal)=>new Promise(resolve=>{prompts.push({data,signal,resolve});signal.addEventListener('abort',()=>resolve(false),{once:true});})});
  const gate=controller.bind(contents);t.after(()=>controller.close());
  const details=(selected=main,extra={})=>({isMainFrame:selected===main,requestingUrl:selected.url,...extra});
  const request=(permission='media',selected=main,extra={mediaTypes:['video']})=>new Promise(resolve=>session.permissionRequestHandler(contents,permission,resolve,details(selected,extra)));
  const check=(permission='media',selected=main,extra={mediaType:'video'})=>session.permissionCheckHandler(contents,permission,selected.origin,details(selected,extra));
  return {session,main,contents,owner,controller,prompts,gate,details,request,check};
}
test('closing an old permission controller preserves its replacement and closing the current one restores deny defaults',t=>{
 const f=fixture(t),replacement=new BrowserPermissions({owner:()=>null,prompt:()=>assert.fail('unexpected permission')});
 replacement.bind(f.contents);const handler=f.session.permissionRequestHandler;
 f.controller.close();assert.equal(f.session.permissionRequestHandler,handler);
 replacement.close();assert.notEqual(f.session.permissionRequestHandler,handler);
 let allowed;f.session.permissionRequestHandler(f.contents,'media',value=>{allowed=value;},{});assert.equal(allowed,false);
 f.contents.emit('destroyed');assert.equal(f.contents.listenerCount('did-start-navigation'),0);
});

test('permission decisions are explicit, per capability and document, with no automatic replay',async t=>{
 const f=fixture(t);assert.equal(f.check(),false);
 const result=f.request();await tick();assert.equal(f.prompts.length,1);
 assert.deepEqual(f.prompts[0].data.permissions,['camera']);
 assert.throws(()=>f.gate.guard(),{code:'browser_permission_required'});
 f.prompts[0].resolve(true);assert.equal(await result,true);assert.equal(f.check(),true);
 assert.equal(f.check('media',f.main,{mediaType:'audio'}),false);
 assert.equal(await f.request(),true);assert.equal(f.prompts.length,1);
 f.main.url+='?spa=1';f.contents.emit('did-start-navigation',{isSameDocument:true,isMainFrame:true,frame:f.main});
 assert.equal(f.check(),true);
 f.contents.emit('did-start-navigation',{isSameDocument:false,isMainFrame:true,frame:f.main});
 assert.equal(f.check(),false);assert.deepEqual(f.controller.list(),[]);
});
test('canceling pending permission dismisses the prompt without remembering a denial',async t=>{
 const f=fixture(t), result=f.request();await tick();
 browserInteractionGate(f.gate).cancel();
 assert.equal(await result,false);assert.equal(f.prompts[0].signal.aborted,true);
 assert.equal(f.gate.read(),null);assert.deepEqual(f.controller.list(),[]);
 const retry=f.request();await tick();assert.equal(f.prompts.length,2);
 f.prompts[1].resolve(true);assert.equal(await retry,true);
});
test('denial stays local to this visit and reset reloads only its owning target',async t=>{
 const f=fixture(t);const result=f.request();await tick();f.prompts[0].resolve(false);
 assert.equal(await result,false);assert.equal(await f.request(),false);assert.equal(f.prompts.length,1);
 const record=f.controller.list()[0];assert.equal(record.decision,'denied');
 await f.controller.revoke(record.id);assert.equal(f.contents.reloads,1);assert.deepEqual(f.controller.list(),[]);
 await assert.rejects(f.controller.revoke(record.id),/expired/);
});
test('iframe permissions use the actual requesting origin and never grant the top page or sibling frames',async t=>{
 const f=fixture(t),child=frame('https://child.test/capture');f.main.children=[child];
 const result=f.request('media',child,{mediaTypes:['audio','video'],securityOrigin:child.origin});await tick();
 assert.deepEqual(f.prompts[0].data,{origin:'https://child.test',topOrigin:'https://top.test',permissions:['microphone','camera']});
 f.prompts[0].resolve(true);assert.equal(await result,true);assert.equal(f.check('media',child),true);assert.equal(f.check(),false);
 const sibling=frame(child.url);f.main.children.push(sibling);
 assert.equal(f.check('media',sibling),false,'ambiguous URLs must not inherit permission');
 assert.equal(await f.request('media',sibling),false);
 f.main.children.pop();
 assert.equal(f.session.permissionCheckHandler(f.contents,'media',f.main.origin,f.details(child,{mediaType:'video',securityOrigin:child.origin})),false);
 f.main.children=[];f.controller.prune(f.controller.states.get(f.contents));assert.deepEqual(f.controller.list(),[]);
});
test('unknown, opaque, insecure, detached and mismatched request origins cannot open an approval prompt',async t=>{
 const f=fixture(t);
 for(const permission of ['display-capture','usb','serial','hid','notifications','fileSystem','media']) {
  assert.equal(await f.request(permission,f.main,{}),false);
 }
 const child=frame('https://child.test/');child.origin='null';f.main.children=[child];
 assert.equal(await f.request('media',child),false);
 f.main.origin='http://insecure.test';f.main.url='http://insecure.test/';assert.equal(await f.request(),false);
 f.main.origin='https://top.test';f.main.url='https://top.test/page';
 assert.equal(await f.request('media',f.main,{mediaTypes:['video'],securityOrigin:'https://spoof.test'}),false);
 child.origin='https://child.test';child.detached=true;assert.equal(await f.request('media',child),false);
 assert.equal(f.prompts.length,0);
});
test('navigation, frame removal, crash and close cancel prompts and ignore late approval',async t=>{
 for(const cancel of ['navigate','remove','crash','close']) {
  const f=fixture(t),child=frame('https://child.test/');f.main.children=[child];
  const result=f.request('media',child);await tick();const prompt=f.prompts[0];
  const closed=f.gate.waitForClose();
  if(cancel==='navigate') f.contents.emit('did-start-navigation',{isSameDocument:false,isMainFrame:false,frame:child});
  if(cancel==='remove') {f.main.children=[];f.controller.prune(f.controller.states.get(f.contents));}
  if(cancel==='crash') f.contents.emit('render-process-gone');
  if(cancel==='close') f.contents.emit('destroyed');
  await closed;assert.equal(await result,false);assert.equal(prompt.signal.aborted,true);
  prompt.resolve(true);await tick();assert.deepEqual(f.controller.list(),[]);
 }
});
test('clipboard read and location require separate decisions; active approvals are serialized',async t=>{
 const f=fixture(t);const read=f.request('clipboard-read',f.main,{});await tick();
 assert.equal(await f.request('geolocation',f.main,{}),false);
 f.prompts[0].resolve(true);assert.equal(await read,true);
 assert.equal(f.check('clipboard-read',f.main,{}),true);assert.equal(f.check('geolocation',f.main,{}),false);
 const location=f.request('geolocation',f.main,{});await tick();f.prompts[1].resolve(true);assert.equal(await location,true);
 assert.equal(f.check('geolocation',f.main,{}),true);
});
test('clipboard sanitized write auto-allows valid secure frames without prompting, matching Chrome',async t=>{
 const f=fixture(t);
 assert.equal(f.check('clipboard-sanitized-write',f.main,{}),true);
 assert.equal(await f.request('clipboard-sanitized-write',f.main,{}),true);
 assert.equal(f.prompts.length,0);
 assert.deepEqual(f.controller.list(),[]);
 const insecure=frame('http://example.test/');f.main.children=[insecure];
 assert.equal(f.check('clipboard-sanitized-write',insecure,{}),false);
 assert.equal(await f.request('clipboard-sanitized-write',insecure,{}),false);
 assert.equal(f.prompts.length,0);
});
test('permissions pause the shared interaction gate and resolve when the user decides',async t=>{
 const f=fixture(t);const idle={read:()=>null,guard(){},subscribe:()=>()=>{},waitForClose:()=>Promise.resolve()};
 const combined=browserInteractionGate(idle,idle,f.gate);let interrupted;
 const unsubscribe=combined.subscribe(error=>interrupted=error);
 const pending=f.request();await tick();assert.equal(interrupted.code,'browser_permission_required');
 const closed=combined.waitForClose();f.prompts[0].resolve(false);assert.equal(await pending,false);await closed;
 assert.equal(combined.read(),null);unsubscribe();
});

test('old-document requests during navigation are denied until the new document commits',async t=>{
 const f=fixture(t);
 f.contents.emit('did-start-navigation',{isSameDocument:false,isMainFrame:true,frame:f.main});
 assert.equal(await f.request(),false);assert.equal(f.prompts.length,0);
 f.contents.emit('did-frame-navigate',{},f.main.url,200,'',true);
 const pending=f.request();await tick();assert.equal(f.prompts.length,1);
 f.prompts[0].resolve(true);assert.equal(await pending,true);
});
test('reset forces only its own reload past beforeunload and reports reload failures',async t=>{
 const f=fixture(t);const pending=f.request();await tick();f.prompts[0].resolve(true);await pending;
 let forced=false;
 f.contents.reload=()=>{
   f.contents.emit('will-prevent-unload',{preventDefault:()=>{forced=true;}});
   queueMicrotask(()=>f.contents.emit('did-fail-load',{},-105,'name not resolved','https://top.test',true));
 };
 await assert.rejects(f.controller.revoke(f.controller.list()[0].id),/reload failed/);
 assert.equal(forced,true);assert.equal(f.contents.listenerCount('will-prevent-unload'),0);
 assert.equal(f.check(),false);assert.deepEqual(f.controller.list(),[]);
});
test('moving a page to another conversation cannot reuse its permission decisions',async t=>{
 const f=fixture(t);const pending=f.request();await tick();f.prompts[0].resolve(true);await pending;
 f.owner.sessionID='other';assert.equal(f.check(),false);assert.deepEqual(f.controller.list(),[]);
});
