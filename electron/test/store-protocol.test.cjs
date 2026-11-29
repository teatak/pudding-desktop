const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { startStoreOperation, windowOwner } = require('../windows-store-updates.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(command = 'download') {
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => child.emit('close', null, 'SIGTERM');
  const progress = [], sent = [];
  child.stdin.on('data', value => sent.push(value.toString()));
  const operation = startStoreOperation({ helperPath: 'helper', command, owner: command === 'download-silent' ? undefined : { hwnd: '123', pid: 5 },
    onProgress: value => progress.push(value), launch: (_, args, options) => {
      assert.deepEqual(args, command === 'download-silent' ? [command] : [command, '123', '5']); assert.equal(options.windowsHide, true); return child;
    } });
  const emit = data => child.stdout.write(JSON.stringify({ protocol: 1, ...data })+'\n');
  const ready = (requiresConfirmation = false) => emit({ event: 'ready', packageFamily: 'Teatak.Pudding_test', installedVersion: '0.6.0.0', requiresConfirmation });
  return { child, operation, progress, sent, emit, ready };
}
test('64-bit native owner handles are transferred without number precision loss', () => {
  const handle = Buffer.alloc(8); handle.writeBigUInt64LE(9007199254740993n);
  assert.equal(windowOwner({ isDestroyed: () => false, getNativeWindowHandle: () => handle }).hwnd, '9007199254740993');
});

test('silent downloads use no Pudding owner and return policy refusal without an install request', async () => {
  const f = fixture('download-silent');
  f.ready(); f.emit({ event: 'result', state: 'requires-user' }); f.child.emit('close', 0, null);
  assert.equal(await f.operation.result, 'requires-user');
  assert.deepEqual(f.sent, []);
  await f.operation.dispose();
});

test('policy refusal is only valid for a ready silent operation', async () => {
  for (const command of ['download', 'install', 'download-silent']) {
    const f = fixture(command);
    if (command !== 'download-silent') f.ready();
    f.emit({ event: 'result', state: 'requires-user' });
    await assert.rejects(f.operation.result);
    await f.operation.dispose();
  }
});
test('100% progress cannot complete a download before a result and clean exit', async () => {
  const f = fixture(); let done = false;
  f.operation.result.then(() => done = true);
  f.ready(); f.emit({ event: 'progress', percent: 100 }); await tick();
  assert.deepEqual(f.progress, [100]); assert.equal(done, false);
  f.emit({ event: 'result', state: 'completed' }); await tick(); assert.equal(done, false);
  f.child.emit('close', 0, null); assert.equal(await f.operation.result, 'completed');
});
test('silent and interactive installation both require an explicit commit and only commit once', async () => {
  for (const requiresConfirmation of [false, true]) {
    const f = fixture('install'); f.ready(requiresConfirmation);
    assert.equal((await f.operation.ready).requiresConfirmation, requiresConfirmation);
    assert.deepEqual(f.sent, []);
    const a = f.operation.commit(), b = f.operation.commit();
    assert.deepEqual(f.sent, ['install\n']);
    f.emit({ event: 'result', state: 'canceled' }); f.child.emit('close', 0, null);
    assert.deepEqual(await Promise.all([a,b]), ['canceled','canceled']);
  }
});
test('missing installation consent mode stops the handshake before any install request', async () => {
  const f = fixture('install');
  f.emit({ event: 'ready', packageFamily: 'Teatak.Pudding_test', installedVersion: '0.6.0.0' });
  await assert.rejects(f.operation.ready, /consent mode/);
  assert.deepEqual(f.sent, []);
  await f.operation.dispose();
});
test('EOF after an install request is unknown, not success or a safe retry', async () => {
  const f = fixture('install'); f.ready(); await f.operation.ready;
  const result = f.operation.commit(); f.child.emit('close', 0, null);
  await assert.rejects(result, { code: 'STORE_UPDATE_UNKNOWN' });
});
test('explicit native error retains HRESULT and allows restoration', async () => {
  const f = fixture('install'); f.ready(); await f.operation.ready;
  const result = f.operation.commit(); f.emit({ event: 'error', message: 'access denied', code: -2147024891 }); f.child.emit('close', 1, null);
  await assert.rejects(result, error => /80070005/.test(error.message) && error.code !== 'STORE_UPDATE_UNKNOWN');
});
test('no-update may finish before ready and does not send an install request', async () => {
  const f = fixture('install'); f.emit({ event: 'result', state: 'no-update' }); f.child.emit('close', 0, null);
  assert.equal(await f.operation.ready, null); assert.equal(await f.operation.commit(), 'no-update'); assert.deepEqual(f.sent, []);
});
test('malformed or oversized output fails without claiming the app is current', async () => {
  for (const text of ['not JSON\n', 'x'.repeat(65537), '{"protocol":2,"event":"ready"}\n']) {
    const f = fixture(); f.child.stdout.write(text); await assert.rejects(f.operation.result); await f.operation.dispose();
  }
});
test('JSON lines can be split across stdout chunks', async () => {
  const f = fixture(); f.ready(); f.child.stdout.write('{"protocol":1,"event":"res');
  f.child.stdout.write('ult","state":"completed"}\n'); f.child.emit('close',0,null);
  assert.equal(await f.operation.result, 'completed');
});

test('install progress preserves native phase, not total download percentage, and never completes the operation', async () => {
  const f = fixture('install'); f.ready(); await f.operation.ready;
  let done = false;
  const result = f.operation.commit().then(value => { done = true; return value; });
  f.emit({ event: 'progress', percent: 100, packagePercent: 80, state: 'Downloading' });
  f.emit({ event: 'progress', percent: 100, packagePercent: 90, state: 'Deploying' });
  f.emit({ event: 'progress', percent: 100, packagePercent: 100, state: 'Completed' });
  await tick();
  assert.deepEqual(f.progress, [
    { state: 'Downloading', percent: 80 }, { state: 'Deploying', percent: 90 }, { state: 'Completed', percent: 100 },
  ]);
  assert.equal(done, false);
  f.emit({ event: 'result', state: 'canceled' }); f.child.emit('close', 0, null);
  assert.equal(await result, 'canceled');
});

test('malformed install progress cannot be presented as a successful installation', async () => {
  for (const progress of [
    { percent: 100 }, { percent: 100, packagePercent: '100', state: 'Deploying' },
    { percent: 100, packagePercent: 100, state: 'not-a-Windows-state' },
  ]) {
    const f = fixture('install'); f.ready(); await f.operation.ready;
    const result = f.operation.commit(); f.emit({ event: 'progress', ...progress });
    await assert.rejects(result, { code: 'STORE_UPDATE_UNKNOWN' });
    assert.deepEqual(f.progress, []); await f.operation.dispose();
  }
});
