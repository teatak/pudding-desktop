import assert from "node:assert/strict";
import { after, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
after(() => server.close());
const requests = await server.ssrLoadModule('/src/lib/projectRequests.ts');
const drafts = await server.ssrLoadModule('/src/state/projectFileDrafts.ts');
const transport = await server.ssrLoadModule('/src/state/apiTransport.ts');
const base = await server.ssrLoadModule('/src/state/apiBase.ts');
const date = '2026-10-22T00:00:00Z';
const project = (id: string) => ({ id, name: 'Current', rootDirs: [], createdAt: date, updatedAt: date, lastActivityAt: date });
const input = { name: 'Project', rootDirs: [] };
const merge = { targetProjectID: 'target', sourceProjectID: 'source', name: 'Merged', rootDirs: ['/root'], expectedTargetUpdatedAt: date, expectedSourceUpdatedAt: date };

for (const kind of ['create', 'merge']) test(`${kind}: lost result reuses exact identity; confirmed next action gets a new identity`, async t => {
 const client = new QueryClient(), calls: any[] = [];
 let fail = true;
 t.mock.method(globalThis, 'fetch', async (_url, init) => { calls.push(JSON.parse(init.body)); if (fail) { fail = false; throw new TypeError('lost response'); } return Response.json(project('original')); });
 const run = () => kind === 'create' ? requests.createProjectOnce(client, 'token', input) : requests.mergeProjectsOnce(client, 'token', merge);
 await assert.rejects(run(), /lost response/);
 assert.equal((await run()).id, 'original');
 assert.deepEqual(calls[0], calls[1]);
 await run(); assert.notEqual(calls[2].clientRequestID, calls[0].clientRequestID);
});
for (const kind of ['create', 'merge']) test(`${kind}: concurrent retries share the in-flight request`, async t => {
 let complete!: () => void; let calls = 0;
 t.mock.method(globalThis, 'fetch', async () => { calls++; await new Promise<void>(r => { complete = r; }); return Response.json(project('one')); });
 const client = new QueryClient();
 const run = () => kind === 'create' ? requests.createProjectOnce(client, 'token', input) : requests.mergeProjectsOnce(client, 'token', merge);
 const first = run(), second = run(); assert.equal(first, second); complete(); await first; assert.equal(calls, 1);
});
test('explicitly canceled creation, changed payload and different clients/auth have independent intents', async t => {
 const client = new QueryClient(), calls: any[] = [];
 t.mock.method(globalThis, 'fetch', async (_url, init) => { calls.push(JSON.parse(init.body)); throw new TypeError('offline'); });
 const run = (c = client, token = 'token', value = input) => assert.rejects(requests.createProjectOnce(c, token, value));
 await run(); assert.equal(requests.hasProjectCreationAttempt(client, 'token', input), true);
 requests.forgetProjectCreationAttempt(client, 'token', input); await run();
 await run(client, 'token', { ...input, name: 'New intent' }); await run(client, 'other'); await run(new QueryClient());
 assert.equal(new Set(calls.map(v => v.clientRequestID)).size, 5);
});

test('Windows file drops retain local and shared paths and ignore device names', async () => {
 const { getLocalFilePath } = await server.ssrLoadModule('/src/lib/desktopBridge.ts');
 for (const path of ['C:\\项目\\文档.txt', '\\\\server\\share\\文档.txt']) assert.equal(getLocalFilePath({ path }), path);
 assert.equal(getLocalFilePath({ path: '\\\\.\\pipe\\test' }), '');
});

const file = { rootID: 'root', path: 'file.txt' };
const content = { baseContent: 'Original', baseRevision: 'hash', content: 'Unsaved' };
function setupStorage() {
 const dom = new JSDOM('', { url: 'https://pudding.test/' });
 Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
 transport.configureCookieAuthentication(false);
 drafts.clearProjectFileDrafts();
 return dom;
}
test('project drafts survive renderer state replacement and restore original comparison version', () => {
 const dom = setupStorage(); let stop = drafts.startProjectFileDraftPersistence();
 drafts.putProjectFileDraft('session', file, content);
 const original = drafts.getProjectFileDraft('session', file);
 dom.window.dispatchEvent(new dom.window.Event('beforeunload'));
 stop(); drafts.clearProjectFileDrafts(); stop = drafts.startProjectFileDraftPersistence();
 assert.deepEqual(drafts.getProjectFileDraft('session', file), original);
 stop(); dom.window.close();
});
test('save/discard clears persisted content immediately and new editing has a new generation', () => {
 const dom = setupStorage(), stop = drafts.startProjectFileDraftPersistence();
 drafts.putProjectFileDraft('session', file, content); const id = drafts.getProjectFileDraft('session', file).id;
 dom.window.dispatchEvent(new dom.window.Event('beforeunload')); assert.equal(dom.window.localStorage.length, 1);
 drafts.putProjectFileDraft('session', file); assert.equal(dom.window.localStorage.length, 0);
 drafts.putProjectFileDraft('session', file, content); assert.notEqual(drafts.getProjectFileDraft('session', file).id, id);
 drafts.putProjectFileDraft('session', file, { ...content, content: content.baseContent }); assert.equal(drafts.hasProjectFileDrafts(), false);
 stop(); dom.window.close();
});
test('editing back to the old base while a save is unacknowledged remains recoverable', () => {
 const dom = setupStorage(); let stop = drafts.startProjectFileDraftPersistence();
 drafts.putProjectFileDraft('session', file, { ...content, submittedContent: 'Submitted', content: content.baseContent });
 const original = drafts.getProjectFileDraft('session', file); assert.equal(drafts.hasProjectFileDrafts(), true);
 stop(); drafts.clearProjectFileDrafts(); stop = drafts.startProjectFileDraftPersistence();
 assert.deepEqual(drafts.getProjectFileDraft('session', file), original);
 drafts.putProjectFileDraft('session', file, { baseContent: 'Submitted', baseRevision: 'saved', content: content.baseContent });
 assert.equal(drafts.getProjectFileDraft('session', file).content, content.baseContent);
 stop(); dom.window.close();
});
test('same file in different conversations remains independent', () => {
 const dom = setupStorage();
 drafts.putProjectFileDraft('one', file, content); drafts.putProjectFileDraft('two', file, { ...content, content: 'Other' });
 drafts.putProjectFileDraft('one', file);
 assert.equal(drafts.getProjectFileDraft('two', file).content, 'Other'); dom.window.close();
});
test('quota failures retain in-memory drafts and keep unload protection required', t => {
 const dom = setupStorage(), stop = drafts.startProjectFileDraftPersistence();
 t.mock.method(dom.window.Storage.prototype, 'setItem', () => { throw new Error('quota'); });
 drafts.putProjectFileDraft('session', file, content); dom.window.dispatchEvent(new dom.window.Event('beforeunload'));
 assert.equal(drafts.hasProjectFileDrafts(), true); assert.equal(drafts.getProjectFileDraft('session', file).content, 'Unsaved');
 stop(); dom.window.close();
});
test('remote authorization clearing removes persisted buffers and different desktops do not share them', () => {
 const dom = setupStorage(); transport.configureCookieAuthentication(true); base.configureRemoteAPIBase('desktop-one');
 let stop = drafts.startProjectFileDraftPersistence(); drafts.putProjectFileDraft('session', file, content); stop();
 base.configureRemoteAPIBase('desktop-two'); stop = drafts.startProjectFileDraftPersistence(); assert.equal(drafts.hasProjectFileDrafts(), false); stop();
 base.configureRemoteAPIBase('desktop-one'); stop = drafts.startProjectFileDraftPersistence(); assert.equal(drafts.hasProjectFileDrafts(), true);
 drafts.clearProjectFileDrafts(); assert.equal(dom.window.localStorage.length, 0); stop(); dom.window.close(); transport.configureCookieAuthentication(false);
});

test('project tree queries only reachable directories and retains file identity and status rows', async () => {
  const { projectTreeDirectories, projectTreeRows } = await server.ssrLoadModule('/src/components/project/projectTreeRows.ts');
  const roots = [{ id: 'r', path: '/repo', name: 'repo' }];
  const expanded = new Set(['r:.', 'r:src', 'r:src/nested', 'r:closed/nested', 'missing:.']);
  assert.deepEqual(projectTreeDirectories(roots, expanded).map(({ path }: any) => path), ['.', 'src', 'src/nested']);
  const entry = (path: string, type = 'file') => ({ name: path.split('/').at(-1), path, type });
  const listings = new Map([
    ['r:.', { data: { entries: [entry('src', 'dir'), entry('closed', 'dir'), entry('last.ts')] } }],
    ['r:src', { data: { entries: [entry('src/nested', 'dir'), entry('src/a.ts')], truncated: true } }],
    ['r:src/nested', { error: new Error('unavailable') }],
  ]);
  const rows = projectTreeRows(roots, expanded, listings);
  assert.deepEqual(rows.map(({ key }: any) => key), ['r:.', 'r:src', 'r:src/nested', 'r:src/nested:error', 'r:src/a.ts', 'r:src:truncated', 'r:closed', 'r:last.ts']);
  assert.deepEqual(rows.find(({ key }: any) => key === 'r:src/a.ts').guides, [1]);
  expanded.delete('r:src');
  assert.deepEqual(projectTreeDirectories(roots, expanded).map(({ path }: any) => path), ['.']);
  assert.deepEqual(projectTreeRows(roots, expanded, listings).map(({ key }: any) => key), ['r:.', 'r:src', 'r:closed', 'r:last.ts']);
  assert.deepEqual(projectTreeRows([{ ...roots[0], temporary: true }], new Set(), listings).map(({ key, depth }: any) => [key, depth]), [['r:src', 0], ['r:closed', 0], ['r:last.ts', 0]]);
});

test('empty temporary roots stay hidden and reappear when files arrive, including while collapsed', async () => {
  const { projectTreeDirectories, projectTreeRows } = await server.ssrLoadModule('/src/components/project/projectTreeRows.ts');
  const roots = [
    { id: 'r', path: '/repo', name: 'repo' },
    { id: 'tmp', path: '/scratch', name: 'Temporary files', temporary: true },
  ];
  const expanded = new Set(['tmp:nested']);
  assert.deepEqual(projectTreeDirectories(roots, expanded).map(({ root, path }: any) => [root.id, path]), [['tmp', '.']], 'refresh the temporary root without fetching its collapsed descendants');
  const listings = new Map<string, any>();
  const keys = () => projectTreeRows(roots, expanded, listings).map(({ key }: any) => key);
  assert.deepEqual(keys(), ['r:.'], 'the temporary root stays hidden while the first listing is pending');
  listings.set('tmp:.', { data: { entries: [] } });
  assert.deepEqual(keys(), ['r:.'], 'empty regular roots remain visible');
  listings.set('tmp:.', { data: { entries: [{ name: 'result.txt', path: 'result.txt', type: 'file' }] } });
  assert.deepEqual(keys(), ['r:.', 'tmp:.']);
  expanded.add('tmp:.');
  assert.deepEqual(keys(), ['r:.', 'tmp:.', 'tmp:result.txt']);
  listings.set('tmp:.', { data: { entries: [] } });
  assert.deepEqual(keys(), ['r:.'], 'removing the last file hides the root again');
  listings.set('tmp:.', { data: { entries: [] }, error: new Error('unavailable') });
  assert.deepEqual(keys(), ['r:.', 'tmp:.', 'tmp:.:error'], 'read errors are not treated as an empty directory');
  listings.set('tmp:.', { data: { entries: [], truncated: true } });
  assert.deepEqual(keys(), ['r:.', 'tmp:.', 'tmp:.:truncated'], 'incomplete results are not treated as empty');
});

test('project tree compacts single-child directory chains like Java packages', async () => {
  const { projectTreeRows } = await server.ssrLoadModule('/src/components/project/projectTreeRows.ts');
  const roots = [{ id: 'r', path: '/repo', name: 'repo' }];
  const entry = (path: string, type = 'file') => ({ name: path.split('/').at(-1), path, type });
  const expanded = new Set([
    'r:.',
    'r:src',
    'r:src/main',
    'r:src/main/java',
    'r:src/main/java/com',
    'r:src/main/java/com/app',
  ]);
  const listings = new Map([
    ['r:.', { data: { entries: [entry('src', 'dir'), entry('pom.xml')] } }],
    ['r:src', { data: { entries: [entry('src/main', 'dir')] } }],
    ['r:src/main', { data: { entries: [entry('src/main/java', 'dir')] } }],
    ['r:src/main/java', { data: { entries: [entry('src/main/java/com', 'dir')] } }],
    ['r:src/main/java/com', { data: { entries: [entry('src/main/java/com/app', 'dir')] } }],
    ['r:src/main/java/com/app', { data: { entries: [entry('src/main/java/com/app/App.java')] } }],
  ]);

  const rows = projectTreeRows(roots, expanded, listings);
  assert.deepEqual(
    rows.map((row: any) => [row.key, row.displayName ?? row.entry?.name, row.depth]),
    [
      ['r:.', 'repo', 0],
      ['r:src/main/java/com/app', 'src/main/java/com/app', 1],
      ['r:src/main/java/com/app/App.java', 'App.java', 2],
      ['r:pom.xml', 'pom.xml', 1],
    ],
  );
  assert.equal(rows[1].entry.name, 'app');
  assert.deepEqual(rows[1].compactPaths, ['src', 'src/main', 'src/main/java', 'src/main/java/com', 'src/main/java/com/app']);

  // Collapsing the tail keeps the compacted folder row visible without its children.
  const creating = projectTreeRows(roots, expanded, listings, 'r:src/main');
  assert.equal(creating[1].key, 'r:src/main', 'inline creation stays under the requested directory');
  assert.equal(creating[2].depth, creating[1].depth + 1);
  const layout = (parent: string) => projectTreeRows(roots, expanded, listings, parent)
    .map((row: any) => row.kind === 'newFile' ? ['input', row.depth] : row.key);
  assert.deepEqual(layout('r:.'), ['r:.', 'r:src/main/java/com/app', 'r:src/main/java/com/app/App.java', ['input', 1], 'r:pom.xml']);
  assert.deepEqual(layout('r:src/main'), ['r:.', 'r:src/main', 'r:src/main/java/com/app', 'r:src/main/java/com/app/App.java', ['input', 2], 'r:pom.xml']);
  expanded.delete('r:src/main/java/com/app');
  const collapsed = projectTreeRows(roots, expanded, listings);
  assert.deepEqual(
    collapsed.map((row: any) => [row.key, row.displayName ?? row.entry?.name, row.depth]),
    [
      ['r:.', 'repo', 0],
      ['r:src/main/java/com/app', 'src/main/java/com/app', 1],
      ['r:pom.xml', 'pom.xml', 1],
    ],
  );
});

test('untitled tabs recover separately, including empty tabs, until explicitly discarded', () => {
 const dom = setupStorage();
 let stop = drafts.startProjectFileDraftPersistence();
 const first = { rootID: drafts.UNTITLED_ROOT, path: 'Untitled-1' };
 const second = { ...first, path: 'Untitled-2' };
 const empty = { baseContent: '', baseRevision: '', content: '' };
 drafts.putProjectFileDraft('session', first, empty);
 assert.equal(drafts.hasProjectFileDrafts(), false, 'empty untitled tabs do not block closing');
 drafts.putProjectFileDraft('session', file, { ...content, content: '' });
 assert.equal(drafts.hasProjectFileDrafts(), true, 'clearing a saved file still needs confirmation');
 drafts.putProjectFileDraft('session', file);
 drafts.putProjectFileDraft('session', second, { ...empty, content: 'notes' });
 stop(); drafts.clearProjectFileDrafts(); stop = drafts.startProjectFileDraftPersistence();
 assert.equal(drafts.getProjectFileDraft('session', first).content, '');
 assert.equal(drafts.getProjectFileDraft('session', second).content, 'notes');
 drafts.putProjectFileDraft('session', first);
 drafts.putProjectFileDraft('session', second);
 assert.equal(drafts.hasProjectFileDrafts(), false);
 stop(); dom.window.close();
});
