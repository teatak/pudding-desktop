const test = require('node:test');
const assert = require('node:assert/strict');
const {prepareBrowserPresentation, acquireBrowserCaptureAwake} = require('../browser-presentation.cjs');

function contents(throttled = true) {
  return {
    destroyed: false, throttled,
    isDestroyed() {return this.destroyed;},
    getBackgroundThrottling() {return this.throttled;},
    setBackgroundThrottling(value) {assert.equal(this.destroyed, false); this.throttled = value;},
  };
}

test('concurrent tab captures retain their shared shell until the last release', () => {
  const shell = contents(), first = contents(), second = contents(false);
  first.hostWebContents = second.hostWebContents = shell;
  const releaseFirst = acquireBrowserCaptureAwake(first), releaseSecond = acquireBrowserCaptureAwake(second);
  assert.deepEqual([shell.throttled, first.throttled, second.throttled], [false,false,false]);
  releaseFirst(); releaseFirst();
  assert.deepEqual([shell.throttled, first.throttled, second.throttled], [false,true,false]);
  releaseSecond();
  assert.deepEqual([shell.throttled, first.throttled, second.throttled], [true,true,false]);
});

test('capture lease restores the shell on acquisition failure and ignores destroyed contents on release', () => {
  const shell = contents(), guest = contents(); guest.hostWebContents = shell;
  const set = guest.setBackgroundThrottling;
  guest.setBackgroundThrottling = () => {throw new Error('guest unavailable');};
  assert.throws(() => acquireBrowserCaptureAwake(guest), /guest unavailable/);
  assert.equal(shell.throttled, true);
  guest.setBackgroundThrottling = set;
  const release = acquireBrowserCaptureAwake(guest);
  guest.destroyed = true;
  release();
  assert.equal(shell.throttled, true);
});

function fixture() {
  const sender = {...contents(), getZoomFactor: () => 1.25};
  const size = {width: 2000, height: 1500};
  const guest = {
    ...contents(),
    hostWebContents: sender, getType: () => 'webview', isDestroyed: () => false,
    getZoomFactor: () => 1,
    capturePage: async (_rect, options) => {
      assert.deepEqual(options, {stayHidden:true, stayAwake:true});
      return {isEmpty: () => false, getSize: () => size};
    },
    executeJavaScript: async () => ({width:1000, height:750, devicePixelRatio:2}),
  };
  return {sender, guest, size};
}

test('presentation validates both guest layout and painted pixels with host/page zoom', async () => {
  const {sender, guest, size} = fixture();
  assert.equal(await prepareBrowserPresentation(sender, guest, {width:800,height:600}), true);
  size.width = 1280;
  size.height = 720;
  assert.equal(await prepareBrowserPresentation(sender, guest, {width:800,height:600}), false, 'correct DOM geometry must not reveal an old-sized compositor frame');
});

test('presentation rejects foreign guests and invalid dimensions before capturing', async () => {
  const {sender, guest} = fixture();
  guest.capturePage = () => {throw new Error('unexpected capture');};
  await assert.rejects(prepareBrowserPresentation({}, guest, {width:800,height:600}), /target not found/);
  await assert.rejects(prepareBrowserPresentation(sender, guest, {width:NaN,height:600}), /invalid.*dimensions/);
});

test('a superseded Viz surface is not ready; other capture failures remain errors', async () => {
  const {sender, guest} = fixture();
  guest.capturePage = async () => {throw new Error('UnknownVizError');};
  assert.equal(await prepareBrowserPresentation(sender,guest,{width:800,height:600}),false);
  guest.capturePage = async () => {throw new Error('capture failed');};
  await assert.rejects(prepareBrowserPresentation(sender,guest,{width:800,height:600}),/capture failed/);
});

test('capture waits for the guest layout frames rather than only the host RAF', async () => {
  const {sender, guest} = fixture();
  let releaseLayout;
  const layout = new Promise(resolve => {releaseLayout = resolve;});
  const evaluate = guest.executeJavaScript;
  guest.executeJavaScript = script => script.includes('requestAnimationFrame') ? layout : evaluate(script);
  const capture = guest.capturePage;
  let captured = false;
  guest.capturePage = (...args) => {captured = true; return capture(...args);};
  const preparing = prepareBrowserPresentation(sender,guest,{width:800,height:600});
  await Promise.resolve();
  assert.equal(captured,false);
  releaseLayout();
  assert.equal(await preparing,true);
  assert.equal(captured,true);
});

test('presentation timeout restores throttling and prevents late capture after layout resumes', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const {sender,guest}=fixture();
  let resume;
  guest.executeJavaScript=()=>new Promise(resolve=>{resume=resolve;});
  let captures=0;
  guest.capturePage=async()=>{captures++; throw new Error('late capture');};
  const pending=prepareBrowserPresentation(sender,guest,{width:800,height:600});
  const rejected=assert.rejects(pending,/presentation timed out/);
  assert.equal(sender.throttled,false); assert.equal(guest.throttled,false);
  t.mock.timers.tick(5000);
  await rejected;
  assert.equal(sender.throttled,true); assert.equal(guest.throttled,true);
  resume(); await Promise.resolve();
  assert.equal(captures,0);
});
