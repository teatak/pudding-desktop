const assert = require("node:assert/strict");
module.exports = async ({
  api,
  js,
  page,
  otherPage,
  showOther,
  showCurrent,
  invoke,
  call,
  target,
  todo,
  waitFor,
  check,
  screenshot,
  window,
}) => {
  const q = JSON.stringify;
  const saved = () => api(`/studio/items/${todo.id}/data`);
  const setInput = (selector, value) =>
    page.executeJavaScript(
      `(()=>{const input=document.querySelector(${q(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${q(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
  const click = async (selector) => {
    // Filters and inline editing update React asynchronously. Wait for the next
    // control before clicking it instead of throwing inside the widget guest.
    await waitFor(
      () => page.executeJavaScript(`!!document.querySelector(${q(selector)})`),
      `Todo control ${selector}`,
    );
    await page.executeJavaScript(`document.querySelector(${q(selector)}).click()`);
  };
  const original = await saved(),
    item = await api(`/studio/items/${todo.id}`);
  const legacy = [
    { id: "legacy-active", title: "旧任务 $& {count}", done: false },
    { id: "legacy-completed", title: "旧任务已完成", done: true },
  ];
  await api(`/studio/items/${todo.id}/data`, "PUT", {
    revisionHash: item.activeRevision,
    expectedVersion: original.version,
    data: {
      ...original.data,
      tasks: [...original.data.tasks, ...legacy],
      unrelated: { keep: "原样保留" },
    },
  });
  await waitFor(
    () =>
      page.executeJavaScript(
        "!!document.querySelector('[data-task-id=legacy-active]')",
      ),
    "legacy task displayed without migration",
  );
  const seeded = await saved();
  assert.equal(
    await page.executeJavaScript(
      "document.querySelector('[data-task-id=legacy-completed]')===null",
    ),
    true,
  );
  await click("#completed-toggle");
  assert.equal(
    await page.executeJavaScript(
      "document.querySelector('[data-task-id=legacy-completed] .td-task-title').textContent",
    ),
    legacy[1].title,
  );
  await click("[data-filter=active]");
  assert.equal(
    await page.executeJavaScript(
      "!!document.querySelector('[data-task-id=legacy-completed]')",
    ),
    false,
  );
  await click("[data-filter=completed]");
  assert.equal(
    await page.executeJavaScript(
      "document.querySelectorAll('[data-task-id]').length",
    ),
    1,
  );
  assert.equal(
    (await saved()).version,
    seeded.version,
    "filters and disclosure do not write data",
  );
  await click("[data-filter=all]");
  await click("[data-task-id=legacy-active] [data-edit]");
  await setInput("[data-edit-title]", "取消的草稿");
  await page.executeJavaScript(
    "document.querySelector('[data-edit-title]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))",
  );
  assert.equal((await saved()).version, seeded.version);
  await click("[data-task-id=legacy-active] [data-edit]");
  await setInput("[data-edit-title]", "旧任务已编辑");
  await click("[data-save]");
  await waitFor(
    async () =>
      (await saved()).data.tasks.find((t) => t.id === "legacy-active").title ===
      "旧任务已编辑",
    "inline edit",
  );
  // Hidden pages suspend storage queries; activating one reads current shared data.
  await showOther();
  await waitFor(
    () =>
      otherPage.executeJavaScript(
        "document.body.innerText.includes('旧任务已编辑')",
      ),
    "second opening sees shared changes",
  );
  await showCurrent();
  await click("[data-task-id=legacy-active] [data-complete]");
  await waitFor(
    async () =>
      (await saved()).data.tasks.find((t) => t.id === "legacy-active").done,
    "completion persists",
  );
  await click("[data-filter=completed]");
  await click("[data-task-id=legacy-active] [data-complete]");
  await waitFor(
    async () =>
      !(await saved()).data.tasks.find((t) => t.id === "legacy-active").done,
    "reopen persists",
  );
  await click("[data-filter=all]");
  await setInput("#new-task", "输入法待办");
  const beforeIME = await saved();
  await page.executeJavaScript(
    "document.querySelector('#new-task').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}))",
  );
  assert.equal((await saved()).version, beforeIME.version);
  await page.executeJavaScript(
    "document.querySelector('#new-task').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))",
  );
  await waitFor(
    async () =>
      (await saved()).data.tasks.some((t) => t.title === "输入法待办"),
    "Enter adds after composition",
  );
  const uiTask = (await saved()).data.tasks.find(
    (t) => t.title === "输入法待办",
  );
  await click(`[data-task-id="${uiTask.id}"] [data-delete]`);
  await waitFor(
    async () => !(await saved()).data.tasks.some((t) => t.id === uiTask.id),
    "UI deletion",
  );
  check(
    "Todo preserves old IDs/state and unrelated data; inline editing, cancellation, filtering, completion, reopening and IME-safe addition share persistent storage across openings",
  );
  const added = (await invoke("addTasks", { titles: ["批量甲", "批量乙"] }))
    .result;
  assert.equal(added.tasks.length, 2);
  assert.equal(added.counts.total, (await saved()).data.tasks.length);
  const updated = (
    await invoke("updateTasks", {
      updates: [
        { id: added.tasks[0].id, title: "批量已改", done: true },
        { id: added.tasks[1].id, done: true },
      ],
    })
  ).result;
  assert.equal(updated.tasks.length, 2);
  assert.ok(updated.tasks.every((t) => t.done));
  const noopVersion = (await saved()).version;
  assert.deepEqual(
    (
      await invoke("updateTasks", {
        updates: [{ id: added.tasks[0].id, done: true }],
      })
    ).result.tasks,
    [],
  );
  assert.equal((await saved()).version, noopVersion);
  const beforeBad = await saved();
  const observed = JSON.parse(
    (await call("widget_observe", { targetID: target.targetID })).content[0]
      .text,
  );
  assert.deepEqual(observed.interfaces.map((i) => i.name).sort(), [
    "addTasks",
    "deleteTasks",
    "listTasks",
    "updateTasks",
  ]);
  const bad = await call("widget_invoke", {
    targetID: target.targetID,
    name: "updateTasks",
    input: {
      updates: [
        { id: "legacy-active", title: "不应写入" },
        { id: "missing", done: true },
      ],
    },
    expectedStateVersion: observed.stateVersion,
  });
  assert.equal(bad.isError, true);
  assert.deepEqual(await saved(), beforeBad);
  const first = (await invoke("listTasks", { status: "completed", limit: 1 }))
    .result;
  const second = (
    await invoke("listTasks", { status: "completed", offset: 1, limit: 1 })
  ).result;
  assert.equal(first.tasks.length, 1);
  assert.equal(first.hasMore, true);
  assert.notEqual(first.tasks[0].id, second.tasks[0].id);
  assert.ok((await invoke("listTasks")).result.tasks.every((t) => !t.done));
  const removed = (
    await invoke("deleteTasks", { ids: added.tasks.map((t) => t.id) })
  ).result;
  assert.deepEqual(
    removed.deletedIDs,
    added.tasks.map((t) => t.id),
  );
  assert.equal(removed.tasks, undefined);
  assert.deepEqual((await saved()).data.unrelated, { keep: "原样保留" });
  // Interleave a genuine competing storage write immediately before this UI's CAS.
  await page.executeJavaScript("window.__todoConflictOnce()");
  await setInput("#new-task", "冲突不得覆盖");
  await click("form button");
  await waitFor(
    () => page.executeJavaScript("!!document.querySelector('[role=alert]')"),
    "conflict surfaced",
  );
  const conflict = await saved();
  assert.ok(
    (
      await page.executeJavaScript(
        "document.querySelector('[role=alert]').textContent",
      )
    ).includes("列表已在其他窗口更新"),
  );
  assert.equal(
    await js("document.body.textContent.includes('widget_data_conflict')"),
    false,
  );
  assert.equal(conflict.data.concurrentMarker, "retained");
  assert.equal(
    conflict.data.tasks.some((t) => t.title === "冲突不得覆盖"),
    false,
  );
  check(
    "Todo batch interfaces return only changes, paginate reads, reject an invalid whole batch, avoid no-op writes and surface real CAS conflicts without overwriting data",
  );
  const stable = await saved();
  const fs=require("node:fs"), path=require("node:path");
  const translated=JSON.parse(fs.readFileSync(path.join(process.env.PUDDING_HUB_DIR,"extensions/widgets/shared-todo/source/src/locales.json"),"utf8"));
  for (const [locale, title, placeholder] of [
    ["en", "Todo", "What needs doing?"],
    ["zh-TW", "待辦", "接下來要做什麼？"],
    ["zh-CN", "待办", "接下来要做什么？"],
    ...Object.entries(translated).map(([locale,{messages:m}])=>[locale,m.title,m.placeholder]),
  ]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    await waitFor(
      () =>
        page.executeJavaScript(
          `document.querySelector('h1').textContent===${q(title)}`,
        ),
      "Todo locale " + locale,
    );
    assert.equal(
      await page.executeJavaScript(
        "document.querySelector('#new-task').placeholder",
      ),
      placeholder,
    );
    assert.ok(
      (
        await page.executeJavaScript(
          "document.querySelector('[role=alert]').textContent",
        )
      ).includes(
        translated[locale]?.messages.conflict ?? (locale === "en"
          ? "another window"
          : locale === "zh-TW"
            ? "其他視窗"
            : "其他窗口"),
      ),
    );
    assert.deepEqual(await saved(), stable);
    const obs = JSON.parse(
      (await call("widget_observe", { targetID: target.targetID })).content[0]
        .text,
    );
    assert.ok(
      obs.interfaces
        .find((i) => i.name === "addTasks")
        .description.startsWith(
          translated[locale]?.messages.descAdd ?? (locale === "en" ? "Add" : locale === "zh-TW" ? "批次" : "批量"),
        ),
    );
    await screenshot("todo-" + locale);
  }
  await js(`import('/src/i18n/index.ts').then(m=>m.setLocale("zh-CN"))`);
  await waitFor(()=>page.executeJavaScript('document.querySelector("h1").textContent==="待办"'),"restore Todo locale");
  await click("[role=alert] button");
  await setInput("#new-task", "");
  for (const [theme, background] of [
    ["light", "rgb(255, 255, 255)"],
    ["dark", "oklch(0.19 0 0)"],
  ]) {
    await js(`import('/src/theme/theme.ts').then(m=>m.setTheme(${q(theme)}))`);
    await waitFor(
      () => js(`document.documentElement.style.colorScheme===${q(theme)}`),
      "host theme " + theme,
    );
    await waitFor(
      () =>
        page.executeJavaScript(
          `getComputedStyle(document.body).backgroundColor===${q(background)}`,
        ),
      "Todo theme " + theme,
    );
    await new Promise((resolve) => setTimeout(resolve, 200)); // Allow both surfaces to paint before capturing.
    await screenshot("todo-" + theme);
  }
  const bounds = window.getBounds();
  window.setSize(980, 800);
  await waitFor(() => page.executeJavaScript("innerWidth<600"), "narrow Todo");
  assert.equal(
    await page.executeJavaScript(
      "document.documentElement.scrollWidth<=innerWidth",
    ),
    true,
  );
  await screenshot("todo-narrow");
  window.setBounds(bounds);
  page.reload();
  await waitFor(
    () =>
      page.executeJavaScript(
        "!!document.querySelector('[data-task-id=legacy-active]')",
      ),
    "Todo data survives reload",
  );
  assert.deepEqual((await saved()).data, stable.data);
  check(
    "Todo live eight-language text/interfaces, light/dark themes and narrow layout work without changing tasks; reload retains all legacy records",
  );
};
