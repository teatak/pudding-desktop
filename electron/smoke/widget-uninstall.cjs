const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');

module.exports = async ({ api, js, waitFor, click, clickText, check, screenshot, home, token, sessionID }) => {
  const q = JSON.stringify, sha = (text) => createHash('sha256').update(text).digest('hex');
  const registryURL = 'https://teatak.github.io/pudding-hub/widgets/registry.json';
  const files = {
    'widget.json': q({ schemaVersion: 1, sdkVersion: '1', entry: 'src/App.tsx', sources: {}, operations: {} }),
    'src/App.tsx': "import {useStorage} from '@pudding/widget'; export default function App(){const saved=useStorage();return <main style={{padding:32}}><h1>Uninstall fixture</h1><p>{JSON.stringify(saved.data?.data)}</p></main>}",
  };
  const pkg = { kind: 'pudding.widget.source-package', schemaVersion: 2, id: 'test/hub/widgets/uninstall', version: '1.0.0',
    title: { en: 'Installed original', 'zh-CN': '安装的原版' }, description: { en: 'Removal regression' },
    requires: { protocolVersion: 18, sdkVersion: '1' }, source: { files }, fileHashes: Object.fromEntries(Object.entries(files).map(([name, content]) => [name, sha(content)])) };
  const raw = q(pkg);
  const registry = { kind: 'pudding.widget.registry', schemaVersion: 2, name: 'fixtures', title: { en: 'Widgets' }, items: [
    { id: pkg.id, title: pkg.title, description: pkg.description, releases: [{ version: pkg.version, package: 'uninstall.json', packageHash: sha(raw), requires: pkg.requires }] },
  ] };
  await js(`(()=>{const original=window.fetch.bind(window);const files=${q({ [registryURL]: q(registry), [new URL('uninstall.json', registryURL)]: raw })};window.fetch=(input,options)=>files[input]?Promise.resolve(new Response(files[input])):original(input,options)})()`);
  const refresh = () => js("import('/src/main.tsx').then(({router})=>router.options.context.queryClient.invalidateQueries())");
  const navigate = async (search) => {
    await refresh();
    await js(`import('/src/main.tsx').then(({router})=>router.navigate({to:'/',search:${q(search)}}))`);
  };
  const installed = () => api('/studio/items');
  const archived = () => api('/studio/items?scope=archived');
  const install = async () => {
    const item = await api('/studio/items/install', 'POST', { packageJSON: raw, packageHash: sha(raw), packageID: pkg.id,
      version: pkg.version, registryURL, clientRequestID: randomUUID(), mode: 'install', locale: 'zh-CN' });
    const built = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
    assert.ok(built.ok, q(built.diagnostics));
    return api(`/studio/items/${item.id}/activate`, 'POST', { expectedRevision: item.revision, revisionHash: item.headRevision });
  };
  const original = await install();
  await navigate({ view: 'studio' });
  await waitFor(() => js(`!!document.querySelector('[data-studio-list-item="${original.id}"]') && !!document.querySelector('[data-studio-ai-create]')`), 'installed original remains in sidebar');
  assert.equal(await js("document.querySelectorAll('[data-studio-recent]').length"), 0, 'installed originals do not appear in Continue creating');
  assert.equal(await js("Array.from(document.querySelectorAll('[data-studio-empty] h3')).some(e=>e.textContent==='继续创作')"), false, 'empty Continue creating section is hidden');
  await api(`/studio/items/${original.id}/data`, 'PUT', { revisionHash: original.activeRevision, expectedVersion: 0, data: { tasks: ['Keep until confirmed'] } });
  const { widget: copy } = await api(`/studio/items/${original.id}/draft`, 'POST', { clientRequestID: randomUUID(), copyName: original.name });
  assert.ok(copy.origin.copy);
  const authored = await api('/studio/items', 'POST', { kind: 'widget', name: '自己创建的组件' });
  await navigate({ view: 'studio' });
  await waitFor(() => js("document.querySelectorAll('[data-studio-recent]').length===2"), 'authored widget and same-name copy appear in Continue creating');
  assert.deepEqual((await js("Array.from(document.querySelectorAll('[data-studio-recent]')).map(e=>e.dataset.studioRecent)")).sort(), [copy.id, authored.id].sort());
  check('Continue creating excludes installed originals and retains authored widgets and customized copies');
  const side = (item, label) => `li:has([data-studio-list-item="${item.id}"]) button[aria-label="${label}"]`;
  const confirm = '[data-widget-uninstall-confirm]';
  const cancel = async () => {
    await click('[data-widget-uninstall-dialog] [data-dialog-cancel]:not([data-dialog-dismiss])');
    await waitFor(() => js("!document.querySelector('[data-widget-uninstall-dialog]')"), 'uninstall dialog closed');
  };
  const confirmation = async () => {
    await waitFor(() => js(`!!document.querySelector('${confirm}')`), 'uninstall requires confirmation');
    const text = await js("document.querySelector('[data-widget-uninstall-dialog]').textContent");
    assert.match(text, /本地数据.*原有数据不会恢复/);
  };
  await navigate({ view: 'studio', widgetLibrary: 'installed' });
  await waitFor(() => js(`!!document.querySelector('[data-hub-installed="${original.id}"]')`), 'installed original shown');
  await click(side(original, '卸载')); await confirmation(); await cancel();
  assert.equal((await api(`/studio/items/${original.id}/data`)).data.tasks.length, 1);
  assert.equal(await js(`!!document.querySelector(${q(side(original, '归档'))})`), false);
  await click(side(authored, '归档'));
  await waitFor(async () => (await archived()).items.some((item) => item.id === authored.id), 'authored widget archived');
  assert.equal(await js("!!document.querySelector('[role=alertdialog]')"), false);
  await click(`[data-hub-installed="${copy.id}"] [data-hub-archive]`);
  await waitFor(async () => (await archived()).items.some((item) => item.id === copy.id), 'copy archived');
  assert.equal(await js("!!document.querySelector('[role=alertdialog]')"), false);
  await click(`[data-hub-archived="${copy.id}"] [data-hub-restore]`);
  await waitFor(async () => (await installed()).items.some((item) => item.id === copy.id), 'copy restored');
  assert.equal((await api(`/studio/items/${copy.id}/data`)).data.tasks.length, 1);
  check('Originals require uninstall confirmation; authored widgets and same-name copies archive without confirmation');

  const restoredCopy = await api(`/studio/items/${copy.id}`);
  await api(`/studio/items/${copy.id}`, 'PATCH', { name: 'Customized copy', expectedRevision: restoredCopy.revision });
  // The workspace resource menu must use the same canonical provenance.
  const mount = await api(`/sessions/${sessionID}/studio/items/${original.id}/open`, 'POST', {});
  await navigate({ session: sessionID });
  await js(`import('/src/state/workspaceStore.ts').then(m=>{m.setWorkspaceOpen(${q(sessionID)},true);m.openWorkspaceView(${q(sessionID)},'library')})`);
  await waitFor(() => js(`!!Array.from(document.querySelectorAll('[data-library-row]')).find(e=>e.textContent.includes(${q(original.name)}))`), 'workspace original card');
  const resourceMenu = `[data-library-row]:has([data-library-open]) button[aria-label$="${original.name}"]`;
  await waitFor(() => js(`(()=>{const e=document.querySelector(${q(resourceMenu)});if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`), 'workspace opening transition finished');
  await click(resourceMenu);
  await waitFor(() => js("Array.from(document.querySelectorAll('[role=menuitem]')).some(e=>e.textContent==='卸载')"), 'workspace uninstall label');
  assert.equal(await js("Array.from(document.querySelectorAll('[role=menuitem]')).some(e=>e.textContent==='归档')"), false);
  await clickText('卸载', '[role=menuitem]'); await confirmation(); await cancel();
  check('Workspace resource cards offer uninstall for installed originals');

  await navigate({ view: 'studio', widgetLibrary: 'installed' });
  await click(`[data-hub-installed="${original.id}"] [data-hub-uninstall]`); await confirmation();
  await js("Promise.all(document.querySelector('[data-widget-uninstall-dialog]').getAnimations({subtree:true}).map(a=>a.finished)).then(()=>undefined)");
  await screenshot('widget-uninstall-confirm');
  // A failed DELETE keeps the confirmation open and can be retried.
  await js(`(()=>{const previous=window.fetch.bind(window);window.__restoreUninstallFetch=()=>window.fetch=previous;window.fetch=(input,options)=>String(input).endsWith('/studio/items/${original.id}')&&options?.method==='DELETE'?Promise.resolve(new Response(JSON.stringify({error:'fixture_delete_failed'}),{status:409})):previous(input,options)})()`);
  await click(confirm);
  await waitFor(() => js("document.body.textContent.includes('卸载小组件失败')"), 'uninstall failure surfaced');
  assert.equal((await api(`/studio/items/${original.id}/data`)).data.tasks.length, 1);
  assert.ok(await js(`!!document.querySelector('${confirm}')`));
  await js('void window.__restoreUninstallFetch()'); await cancel();
  check('Cancel and failed uninstall preserve data and allow retry');

  // Delete from the active detail toolbar to exercise tab and guest cleanup.
  await navigate({ view: 'studio', item: original.id });
  await waitFor(() => js(`!!document.querySelector('webview[data-widget-guest^="${original.id}:"][data-widget-ready="true"]')`), 'original running');
  await click(`[data-studio-detail-tab="${original.id}"] button[aria-haspopup="menu"]`);
  await clickText('卸载', '[role=menuitem]'); await confirmation(); await click(confirm);
  await waitFor(async () => !(await installed()).items.some((item) => item.id === original.id), 'original uninstalled');
  await waitFor(() => js(`!document.querySelector('[data-studio-list-item="${original.id}"]')&&!document.querySelector('webview[data-widget-guest^="${original.id}:\"]')`), 'tabs and guests removed');
  assert.equal(fs.existsSync(path.join(home, 'studio', original.id)), false, 'managed source and build files deleted');
  const dbCounts = JSON.parse(execFileSync('python3', ['-c', `import sqlite3,json,sys
c=sqlite3.connect(sys.argv[1]);id=sys.argv[2]
print(json.dumps({t:c.execute('SELECT count(*) FROM '+t+' WHERE '+col+'=?',(id,)).fetchone()[0] for t,col in [('studio_items','id'),('studio_item_revisions','item_id'),('widget_data','item_id'),('widget_pages','item_id'),('studio_mounts','item_id')]}))`, path.join(home, 'data/pudding.db'), original.id], { encoding: 'utf8' }));
  assert.ok(Object.values(dbCounts).every((count) => count === 0), q(dbCounts));
  assert.equal((await api(`/sessions/${sessionID}/studio/mounts`)).items.some((item) => item.id === mount.id), false);
  assert.equal((await api(`/studio/items/${copy.id}/data`)).data.tasks.length, 1, 'copy retains independent data');
  check('Confirmed uninstall deletes source files, revisions, local data, pages and mounts while retaining the copy');

  await navigate({ view: 'studio', widgetLibrary: 'browse' });
  await waitFor(() => js(`!!document.querySelector('[data-hub-widget="${pkg.id}"]')`), 'catalog entry after uninstall');
  await click(`[data-hub-widget="${pkg.id}"] [data-hub-install]`);
  let reinstalled;
  await waitFor(async () => { reinstalled = (await installed()).items.find((item) => item.origin?.packageID === pkg.id && !item.origin.copy); return !!reinstalled?.activeRevision; }, 'reinstalled original');
  assert.notEqual(reinstalled.id, original.id);
  assert.equal((await api(`/studio/items/${reinstalled.id}/data`)).version, 0);
  check('Reinstall creates a fresh original without restoring deleted data');

  assert.ok((await archived()).items.some((item) => item.id === authored.id));
};
