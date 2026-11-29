const test = require('node:test');
const assert = require('node:assert/strict');
const { hasRunningUpdateWork } = require('../update-activity.cjs');

const session = (id, running = false) => ({ id, running });
function fixture(routes) {
  const requests = [];
  return {
    requests,
    run: () => hasRunningUpdateWork({ apiBase: 'http://127.0.0.1:9678', token: 'fixture-token',
      fetchImpl: async (url, options) => {
        assert.equal(options.headers.Authorization, 'Bearer fixture-token');
        assert.ok(options.signal instanceof AbortSignal);
        if (requests.length) assert.equal(options.signal, requests[0].signal, 'one deadline for all reads');
        const route = new URL(url).pathname;
        requests.push({ route, signal: options.signal });
        assert.ok(Object.hasOwn(routes, route), `unexpected route ${route}`);
        const result = routes[route];
        if (result instanceof Error) throw result;
        return { ok: typeof result !== 'number', status: result, json: async () => result };
      },
    }),
  };
}

for (const status of ['running', 'queued']) {
  test(`an idle root with a ${status} child blocks an update`, async () => {
    const f = fixture({ '/sessions': { sessions: [session('parent')] },
      '/sessions/parent/children': { children: [{ session: session('child', status === 'running'), status }] } });
    assert.equal(await f.run(), true);
    assert.deepEqual(f.requests.map(r => r.route), ['/sessions', '/sessions/parent/children']);
  });
}

test('running roots block immediately; idle roots and finished children allow updates', async () => {
  assert.equal(await fixture({ '/sessions': { sessions: [session('busy', true)] } }).run(), true);
  assert.equal(await fixture({ '/sessions': { sessions: [] } }).run(), false);
  const f = fixture({ '/sessions': { sessions: [session('root/a'), session('other')] },
    '/sessions/root%2Fa/children': { children: [{ session: session('done'), status: 'completed' }] },
    '/sessions/other/children': { children: [] } });
  assert.equal(await f.run(), false);
});

test('all roots are inspected even across concurrency batches', async () => {
  const roots = Array.from({ length: 14 }, (_, i) => session(`root-${i}`));
  const routes = { '/sessions': { sessions: roots } };
  for (const root of roots) routes[`/sessions/${root.id}/children`] = { children: [] };
  routes['/sessions/root-13/children'].children.push({ session: session('child', true), status: 'running' });
  const f = fixture(routes);
  assert.equal(await f.run(), true);
  assert.equal(f.requests.length, 15);
});

for (const [name, result] of [
  ['HTTP failure', 503], ['timeout', new Error('activity timeout')],
  ['missing children', {}], ['null child', { children: [null] }],
  ['missing running flag', { children: [{ session: { id: 'child' }, status: 'completed' }] }],
  ['missing status', { children: [{ session: session('child') }] }],
]) {
  test(`${name} while reading children fails closed`, async () => {
    const f = fixture({ '/sessions': { sessions: [session('root')] }, '/sessions/root/children': result });
    await assert.rejects(f.run(), /HTTP 503|activity timeout|Invalid update activity/);
  });
}

test('malformed root snapshots never authorize shutdown', async () => {
  for (const body of [null, {}, { sessions: [null] }, { sessions: [{ id: 'root' }] }]) {
    await assert.rejects(fixture({ '/sessions': body }).run(), /Invalid update activity/);
  }
});
