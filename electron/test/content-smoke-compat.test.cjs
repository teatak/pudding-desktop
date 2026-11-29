const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalizeContentSmokeEnvironment } = require('../smoke/content-smoke-compat.cjs');
test('old Page smoke invocations retain explicit configuration without opting in automatically', () => {
  const env = { PUDDING_NOTE_MODEL: 'fixture', PUDDING_NOTE_PROFILE: 'profile', PUDDING_SMOKE_SCENARIO: 'note-stream-live' };
  normalizeContentSmokeEnvironment(env);
  assert.equal(env.PUDDING_PAGE_MODEL, 'fixture');
  assert.equal(env.PUDDING_PAGE_PROFILE, 'profile');
  assert.equal(env.PUDDING_SMOKE_SCENARIO, 'page-stream-live');
  const empty = {}; normalizeContentSmokeEnvironment(empty); assert.deepEqual(empty, {});
});
test('canonical Page smoke values win, including an explicit empty opt-out', () => {
  const env = { PUDDING_PAGE_MODEL: '', PUDDING_NOTE_MODEL: 'old', PUDDING_SMOKE_SCENARIO: 'overview' };
  normalizeContentSmokeEnvironment(env);
  assert.equal(env.PUDDING_PAGE_MODEL, '');
  assert.equal(env.PUDDING_SMOKE_SCENARIO, 'overview');
});

test('the old native tables smoke name maps to Sheets without changing Markdown table tests', () => {
  const env = { PUDDING_SMOKE_SCENARIO: 'tables' };
  normalizeContentSmokeEnvironment(env);
  assert.equal(env.PUDDING_SMOKE_SCENARIO, 'sheets');
});
