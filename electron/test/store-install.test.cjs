const test = require('node:test');
const assert = require('node:assert/strict');
const { installStoreUpdate } = require('../store-install.cjs');

function fixture(overrides = {}) {
  const calls = [];
  const operation = { metadata: { installedVersion: '0.6.0.0', requiresConfirmation: false },
    commit: async () => { calls.push('install'); return 'completed'; },
    dispose: async () => calls.push('dispose') };
  const options = { store: { prepareInstall: async () => { calls.push('ready'); return operation; } }, owner: {},
    prepare: async () => { calls.push('stop'); return true; }, restore: async () => calls.push('restore'),
    record: async () => calls.push('record'), clearRecord: async () => calls.push('clear'),
    onInstalling: () => calls.push('installing'), completed: async () => calls.push('quit'),
    unknown: async () => calls.push('unknown'), isEnding: () => false, ...overrides };
  return { calls, operation, options, run: () => installStoreUpdate(options) };
}

test('Store installation checks availability and drains services before committing', async () => {
  for (const requiresConfirmation of [false, true]) {
    const f = fixture({ onInstalling: mode => f.calls.push(mode ? 'show confirmation' : 'silent') });
    f.operation.metadata.requiresConfirmation = requiresConfirmation;
    assert.equal(await f.run(), 'completed');
    assert.deepEqual(f.calls, ['ready', 'stop', 'record', requiresConfirmation ? 'show confirmation' : 'silent', 'install', 'quit', 'dispose']);
  }
});
test('removed update offer does not stop services or request installation', async () => {
  const f = fixture(); f.operation.metadata = null;
  assert.equal(await f.run(), 'no-update');
  assert.deepEqual(f.calls, ['ready', 'dispose', 'clear']);
});
test('unsaved document cancellation never commits an installation', async () => {
  const f = fixture({ prepare: async () => false });
  assert.equal(await f.run(), 'canceled');
  assert.deepEqual(f.calls, ['ready', 'dispose', 'clear', 'restore']);
});
test('OS cancellation restores services and clears the pending update', async () => {
  const f = fixture(); f.operation.commit = async () => 'canceled';
  assert.equal(await f.run(), 'canceled');
  assert.deepEqual(f.calls, ['ready', 'stop', 'record', 'installing', 'dispose', 'clear', 'restore']);
});
test('partial shutdown failure restores before surfacing the error and never installs', async () => {
  const f = fixture({ prepare: async () => { throw new Error('daemon still running'); } });
  await assert.rejects(f.run(), /daemon still running/);
  assert.deepEqual(f.calls, ['ready', 'dispose', 'clear', 'restore']);
});
test('unknown installation result retains journal and never restarts the old daemon', async () => {
  const f = fixture(); f.operation.commit = async () => { throw Object.assign(new Error('pipe closed'), { code: 'STORE_UPDATE_UNKNOWN' }); };
  assert.equal(await f.run(), 'pending');
  assert.deepEqual(f.calls, ['ready', 'stop', 'record', 'installing', 'unknown', 'dispose']);
});
test('Windows closing the app wins over cancellation recovery', async () => {
  const f = fixture({ isEnding: () => true }); f.operation.commit = async () => { throw new Error('helper terminated'); };
  assert.equal(await f.run(), 'pending');
  assert.deepEqual(f.calls, ['ready', 'stop', 'record', 'installing', 'dispose']);
});
test('explicit install error restores services without marking success', async () => {
  const f = fixture(); f.operation.commit = async () => { throw new Error('Store rejected update'); };
  await assert.rejects(f.run(), /Store rejected update/);
  assert.deepEqual(f.calls, ['ready', 'stop', 'record', 'installing', 'dispose', 'clear', 'restore']);
});

test('journal cleanup failure cannot strand a canceled update with stopped services', async () => {
  const f = fixture({ clearRecord: async () => { throw new Error('disk error'); } });
  f.operation.commit = async () => 'canceled';
  await assert.rejects(f.run(), /disk error/);
  assert.equal(f.calls.at(-1), 'restore');
});

test('native installation progress reaches the waiting UI without bypassing cancellation recovery', async () => {
  const received = [];
  const f = fixture({ onProgress: value => received.push(value) });
  f.options.store.prepareInstall = async (owner, onProgress) => {
    assert.equal(owner, f.options.owner);
    return { ...f.operation, commit: async () => {
      assert.deepEqual(f.calls, ['stop', 'record', 'installing']);
      onProgress({ state: 'Deploying', percent: 90 });
      return 'canceled';
    } };
  };
  assert.equal(await f.run(), 'canceled');
  assert.deepEqual(received, [{ state: 'Deploying', percent: 90 }]);
  assert.deepEqual(f.calls.slice(-3), ['dispose', 'clear', 'restore']);
});
