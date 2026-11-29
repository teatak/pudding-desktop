const { hubWidgetDirectory } = require("./hub-widget-source.cjs");
// Acceptance uses actual DeepSeek Flash tool calls; all data lives in the
// disposable source desktop, never in the user's installed release.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { webContents } = require("electron");
module.exports = async ({
  api,
  js,
  waitFor,
  check,
  screenshot,
  token,
  reportDir,
}) => {
  const q = JSON.stringify,
    hash = (s) => createHash("sha256").update(s).digest("hex");
  const root = hubWidgetDirectory(process.env.PUDDING_HUB_DIR, "shared-todo");
  const manifest = JSON.parse(
      fs.readFileSync(path.join(root, "manifest.json"), "utf8"),
    ),
    files = {};
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else
        files[path.relative(path.join(root, "source"), p)] = fs.readFileSync(
          p,
          "utf8",
        );
    }
  }
  walk(path.join(root, "source"));
  const pkg = {
    kind: "pudding.widget.source-package",
    schemaVersion: 2,
    ...manifest,
    icon: undefined,
    source: { files },
    fileHashes: Object.fromEntries(
      Object.entries(files).map(([k, v]) => [k, hash(v)]),
    ),
  };
  const raw = q(pkg);
  let item = await api("/studio/items/install", "POST", {
    packageJSON: raw,
    packageHash: hash(raw),
    registryURL: "https://teatak.github.io/pudding-hub/widgets/registry.json",
    packageID: pkg.id,
    version: pkg.version,
    mode: "install",
    clientRequestID: randomUUID(),
    locale: "zh-CN",
  });
  const built = await js(
    `import('/src/studio/client.ts').then(m=>m.buildWidget(${q(token)},${q(item.id)},${q(item.headRevision)}))`,
  );
  assert.equal(built.ok, true, q(built.diagnostics));
  item = await api(`/studio/items/${item.id}/activate`, "POST", {
    expectedRevision: item.revision,
    revisionHash: item.headRevision,
  });
  const legacy = [
    { id: "legacy-pending", title: "旧待办：保留名称和ID", done: false },
    { id: "legacy-done", title: "旧待办：已经完成", done: true },
  ];
  await api(`/studio/items/${item.id}/data`, "PUT", {
    revisionHash: item.activeRevision,
    expectedVersion: 0,
    data: { tasks: legacy, unrelated: { preserve: true } },
  });
  const session = await api("/sessions", "POST", {
    title: "待办真实验收",
    provider: process.env.PUDDING_GOMOKU_PROFILE,
    model: "deepseek-flash",
  });
  const mount = await api(
    `/sessions/${session.id}/studio/items/${item.id}/open`,
    "POST",
    {},
  );
  await js(
    `(async()=>{const {router}=await import('/src/main.tsx');const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${q(session.id)},true);w.setWorkspaceActiveTab(${q(session.id)},${q("studio:" + mount.id)});await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:{session:${q(session.id)}}});})()`,
  );
  let page;
  await waitFor(async () => {
    const id = await js(
      `document.querySelector('webview[data-session-id="${session.id}"][data-widget-ready="true"]')?.getWebContentsId()`,
    );
    if (id) page = webContents.fromId(id);
    return (
      page &&
      (await page.executeJavaScript("!!document.querySelector('#new-task')"))
    );
  }, "real Todo page ready");
  const before = await api(`/studio/items/${item.id}/data`);
  assert.deepEqual(before.data.tasks, legacy);
  const submission = {
    clientMessageID: randomUUID(),
    parts: [
      {
        type: "text",
        text: '这是待办小组件真实接口验收，请直接操作当前打开的待办，不要求确认，不编辑源码。通过 widget_targets / widget_observe 发现接口，用 widget_invoke 操作。先 listTasks，status:"all",limit:1，按 hasMore 分页核对已有两项旧任务；它们不能删除、改名或改变完成状态。然后一次 addTasks 批量添加“模型新增甲”“模型新增乙”“临时待办”三项；一次 updateTasks 把甲改名“模型已修改甲”并完成，把乙改名“模型已修改乙”且保持未完成。随后 deleteTasks 删除刚创建的“临时待办”，按需查询 active 和 completed 验证最终状态，确认只有两项新增任务留下。每个接口只调用必要次数，成功返回只含变化项是正常的。不要修改旧任务。最后简短报告。',
      },
    ],
  };
  const turn = await js(
    `import('/src/api/client.ts').then(m=>m.submitMessage(${q(token)},${q(session.id)},${q(submission)}))`,
  );
  await waitFor(
    async () => {
      const current = await api(`/sessions/${session.id}/turns/${turn.turnID}`);
      assert.notEqual(current.status, "failed", q(current));
      return current.status === "completed";
    },
    "DeepSeek Flash edits Todo through batch interfaces",
    240000,
  );
  const final = await api(`/studio/items/${item.id}/data`);
  assert.deepEqual(final.data.tasks.slice(0, 2), legacy);
  assert.deepEqual(final.data.unrelated, { preserve: true });
  assert.equal(final.data.tasks.length, 4);
  assert.deepEqual(
    final.data.tasks.slice(2).map(({ title, done }) => ({ title, done })),
    [
      { title: "模型已修改甲", done: true },
      { title: "模型已修改乙", done: false },
    ],
  );
  assert.equal(
    final.version,
    before.version + 3,
    "add/update/delete each commit exactly once",
  );
  const history = await api(`/sessions/${session.id}/messages`);
  fs.writeFileSync(
    path.join(reportDir, "todo-live-session.json"),
    q({
      sessionID: session.id,
      model: session.model,
      legacy,
      final,
      messages: history.messages,
    }),
    { mode: 0o600 },
  );
  const parts = history.messages.flatMap((m) => m.parts || []),
    calls = parts.filter((p) => p.type === "tool_use");
  const invoked = calls
    .filter((p) => p.name === "widget_invoke")
    .map((p) => p.args.name);
  for (const name of ["addTasks", "updateTasks", "deleteTasks", "listTasks"])
    assert.ok(invoked.includes(name), name);
  assert.ok(
    !invoked.some((name) =>
      ["addTask", "completeTask", "deleteTask"].includes(name),
    ),
  );
  for (const result of parts.filter(
    (p) => p.type === "tool_result" && p.name === "widget_invoke" && p.ok,
  )) {
    const call = calls.find((c) => c.id === result.id);
    const value = JSON.parse(result.content).result;
    if (["addTasks", "updateTasks"].includes(call.args.name)) {
      assert.ok(value.tasks.every((t) => !t.id.startsWith("legacy-")));
      assert.equal(value.tasks.length, call.args.name === "addTasks" ? 3 : 2);
    }
    if (call.args.name === "deleteTasks") {
      assert.equal(value.tasks, undefined);
      assert.equal(value.deletedIDs.length, 1);
    }
  }
  assert.ok(
    calls.some(
      (c) =>
        c.name === "widget_invoke" &&
        c.args.name === "listTasks" &&
        c.args.input.offset === 1,
    ),
  );
  await waitFor(
    () =>
      page.executeJavaScript(
        "document.body.textContent.includes('模型已修改乙')",
      ),
    "actual model changes appear in UI",
  );
  await page.executeJavaScript(
    "document.querySelector('#completed-toggle').click()",
  );
  await screenshot("todo-live-complete");
  page.reload();
  await waitFor(
    () =>
      page.executeJavaScript(
        "document.body.textContent.includes('模型已修改乙')",
      ),
    "real Todo survives reload",
  );
  assert.deepEqual(
    (await api(`/studio/items/${item.id}/data`)).data,
    final.data,
  );
  check(
    "DeepSeek Flash discovers Todo batch interfaces, paginates, adds/renames/completes/deletes with compact receipts, preserves both legacy records and reloads the shared list",
  );
};
