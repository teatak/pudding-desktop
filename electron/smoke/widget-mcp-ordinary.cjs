const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");

// Exercise a currently distributed, ordinary Widget without joining an activity.
module.exports = async ({ api, js, waitFor, check, screenshot, token, call, rawCall }) => {
  const q = JSON.stringify, hash = text => createHash("sha256").update(text).digest("hex");
  const root = hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "shared-todo");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const files = {};
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else files[path.relative(path.join(root, "source"), file)] = fs.readFileSync(file, "utf8");
    }
  }
  walk(path.join(root, "source"));
  const pkg = { kind: "pudding.widget.source-package", schemaVersion: 2, ...manifest, icon: undefined,
    source: { files }, fileHashes: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, hash(text)])) };
  const raw = q(pkg);
  let item = await api("/studio/items/install", "POST", { packageJSON: raw, packageHash: hash(raw),
    registryURL: "https://teatak.github.io/pudding-hub/extensions/widgets/registry.json", packageID: pkg.id,
    version: pkg.version, mode: "install", clientRequestID: randomUUID(), locale: "zh-CN" });
  const built = await js(`import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`);
  assert.equal(built.ok, true, q(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, "POST", { expectedRevision: item.revision, revisionHash: item.headRevision });
  const session = await api("/sessions", "POST", { title: "Ordinary Widget fixture", provider: "mock", model: "mock-model" });
  const mount = await api(`/sessions/${session.id}/studio/items/${item.id}/open`, "POST", {});
  await js(`(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(session.id)},true);w.setWorkspaceActiveTab(${q(session.id)},${q("studio:"+mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(session.id)}}});})()`);
  let target;
  await waitFor(async () => { target = (await call(0, "widget_targets")).targets.find(t => t.itemID === item.id); return !!target; }, "MCP discovers ordinary Shared Todo", 30000);
  assert.equal(target.runID, undefined);
  const observe = () => call(0, "widget_observe", { targetID: target.targetID, include: ["interfaces"] });
  const observed = await observe();
  for (const name of ["listTasks", "addTasks", "updateTasks", "deleteTasks"]) assert.ok(observed.interfaces.some(i => i.name === name), name);
  const invoke = async (name, input = {}) => (await call(0, "widget_invoke", { targetID: target.targetID, name, input,
    expectedStateVersion: (await observe()).stateVersion })).result;
  const title = "MCP 原文 $& {text}\nsecond line";
  const added = await invoke("addTasks", { titles: [title] });
  assert.equal(added.tasks.length, 1);
  const id = added.tasks[0].id;
  assert.equal(added.tasks[0].title, title);
  await invoke("updateTasks", { updates: [{ id, done: true }] });
  const completed = await invoke("listTasks", { status: "completed" });
  assert.equal(completed.tasks.length, 1);
  assert.equal(completed.tasks[0].id, id);
  assert.equal(completed.tasks[0].title, title);
  assert.equal(completed.tasks[0].done, true);
  check("ordinary Shared Todo is discoverable and editable through MCP without an activity or participant join");

  const invalid = await rawCall(0, "widget_invoke", { targetID: target.targetID, name: "addTasks", input: { titles: [""] }, expectedStateVersion: (await observe()).stateVersion });
  assert.equal(invalid.isError, true);
  assert.equal((await invoke("listTasks", { status: "all" })).tasks.length, 1, "invalid inputs must not mutate storage");
  await invoke("deleteTasks", { ids: [id] });
  assert.equal((await invoke("listTasks", { status: "all" })).tasks.length, 0);
  assert.equal((await js("window.puddingElectronDesktop.widgetMCP.clients()")).length, 0);
  assert.equal((await rawCall(0, "widget_wait", { timeoutSeconds: 0 })).isError, true, "ordinary calls never implicitly join");
  await screenshot("widget-mcp-ordinary-todo");
  check("ordinary MCP validation and storage CRUD preserve text and never implicitly join the candidate pool");
  await js("(async()=>{const {router}=await import('/src/main.tsx');await router.navigate({to:'/',search:{view:'studio'}});})()");
  await waitFor(async () => !(await call(0, "widget_targets")).targets.some(t => t.itemID === item.id), "hidden ordinary Widget revoked");
  assert.equal((await rawCall(0, "widget_observe", { targetID: target.targetID })).isError, true);
  check("hiding an ordinary Widget revokes stale MCP target access");
};
