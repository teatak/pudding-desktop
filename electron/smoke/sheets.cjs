const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
module.exports = async ({
  api,
  js,
  waitFor,
  click,
  clickText,
  check,
  screenshot,
  window,
  home,
  dialog,
}) => {
  const navigate = (search) =>
    js(
      `(async()=>{const {router}=await import('/src/main.tsx');const{invalidateStudioItems}=await import('/src/studio/client.ts');await invalidateStudioItems(router.options.context.queryClient);await router.options.context.queryClient.invalidateQueries({queryKey:['sessions']});await router.options.context.queryClient.invalidateQueries({queryKey:['providers']});await router.navigate({to:'/',search:${JSON.stringify(search)}})})()`,
    );
  const root = (id) => `[data-native-sheet="${id}"]`;
  const cell = (id, rowID, columnID) =>
    `${root(id)} [data-sheet-row="${rowID}"] [data-sheet-column="${columnID}"] [data-cell-input]`;
  const visible = (selector) =>
    `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.getBoundingClientRect().height>0)`;
  const ready = (id) =>
    waitFor(
      () => js(`!!${visible(root(id) + " [data-cell-input]")}`),
      "table editor ready",
    );
  const type = async (selector, value) => {
    await js(
      `(()=>{const e=${visible(selector)};if(!e)throw new Error('input not found');e.focus();e.select();})()`,
    );
    await window.webContents.insertText(value);
  };
  const content = (id) => api(`/studio/items/${id}/content`);
  const menu = (id) => click(`${root(id)} button[aria-label="更多操作"]`);
  await navigate({ view: "studio" });
  const rendererStart = await js("performance.timeOrigin");
  await click("[data-sheet-create]");
  await waitFor(
    () => js("!!document.querySelector('[data-native-sheet]')"),
    "new table opens",
  );
  const id = await js(
    "document.querySelector('[data-native-sheet]').dataset.nativeSheet",
  );
  await ready(id);
  let initial = await content(id);
  const [a, b, c] = initial.body.columns.map((column) => column.id),
    r = initial.body.rows[0].id;
  await type(cell(id, r, a), "Initial human value");
  await waitFor(
    async () =>
      (await content(id)).body.rows[0].cells[a] === "Initial human value",
    "cell autosaves",
  );
  assert.equal((await api(`/studio/items/${id}`)).kind, "sheet");
  assert.equal(await js("performance.timeOrigin"), rendererStart,
    "first table load and autosave must not reload the renderer with HMR enabled");
  check("first table load keeps the renderer alive with an empty Vite cache and HMR enabled");
  check(
    "Studio creates and directly edits a native table without a conversation or build",
  );

  const tsv = '"公司,甲"\t0012\t"two\nlines"\r\nBeta\tFALSE\t=SUM(A1)\r\n';
  await js(
    `(()=>{const e=${visible(cell(id, r, a))};e.focus();const data=new DataTransfer();data.setData('text/plain',${JSON.stringify(tsv)});e.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()`,
  );
  await waitFor(
    async () => (await content(id)).body.rows.length === 2,
    "rectangle paste adds rows",
  );
  let pasted = await content(id);
  const r2 = pasted.body.rows[1].id;
  assert.deepEqual(
    pasted.body.rows.map((row) => [row.cells[a], row.cells[b], row.cells[c]]),
    [
      ["公司,甲", "0012", "two\nlines"],
      ["Beta", "FALSE", "=SUM(A1)"],
    ],
  );
  assert.equal(await js(`${visible(cell(id, r, c))}.value`), "two\nlines");
  check(
    "Excel/Numbers rectangle paste preserves quoted tabs, multiline text, leading zeros and literal formulas",
  );

  // A real Chat tool turn writes while a human edit remains in the shared buffer.
  let step = 0,
    release,
    waiting = false;
  const failures = [];
  const provider = http.createServer(async (req, res) => {
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      const send = (delta, finish) =>
        res.write(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
        );
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      let name, args;
      if (!body.tools.some((t) => t.function.name === "builtin_sheet_edit")) {
        name = "builtin_plugin_load";
        args = { plugin_id: "sheet-authoring" };
      } else if (step++ === 0) {
        name = "builtin_sheet_read";
        args = { item_id: id };
      } else if (step === 2) {
        waiting = true;
        await new Promise((resolve) => {
          release = resolve;
        });
        name = "builtin_sheet_edit";
        args = {
          item_id: id,
          operations: [
            { kind: "set_cell", rowID: r, columnID: b, value: "AI edited" },
          ],
        };
      }
      if (name)
        send(
          {
            tool_calls: [
              {
                index: 0,
                id: `table-${step}-${name}`,
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          "tool_calls",
        );
      else send({ content: "表格已更新" }, "stop");
      res.write("data: [DONE]\n\n");
      res.end();
    } catch (error) {
      failures.push(String(error));
      res.end();
    }
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  try {
    await api("/providers", "POST", {
      id: "table-smoke",
      displayName: "Table smoke",
      protocol: "openai-compatible",
      baseURL: `http://127.0.0.1:${provider.address().port}/v1`,
      apiKey: "fixture",
      models: [
        {
          id: "sheet",
          contextWindow: 64000,
          capabilities: { tools: true },
          limits: { maxOutputTokens: 2048 },
        },
      ],
    });
    const session = await api("/sessions", "POST", {
      title: "Table author",
      provider: "table-smoke",
      model: "sheet",
    });
    const mount = await api(
      `/sessions/${session.id}/studio/items/${id}/open`,
      "POST",
      {},
    );
    await navigate({ session: session.id });
    await js(
      `(async()=>{const w=await import('/src/state/workspaceStore.ts');w.setWorkspaceOpen(${JSON.stringify(session.id)},true);w.setWorkspaceActiveTab(${JSON.stringify(session.id)},${JSON.stringify("studio:" + mount.id)})})()`,
    );
    await ready(id);
    const turn = await api(`/sessions/${session.id}/submit`, "POST", {
      clientMessageID: "table-edit",
      text: `请读取并修改 @sheet/${id}(Data)`,
    });
    await waitFor(() => waiting, "AI is ready to edit");
    await type(cell(id, r, a), "Concurrent human");
    assert.equal(
      await js(
        `(async()=>{const{useSheetDrafts}=await import('/src/studio/sheetDrafts.ts');return !!useSheetDrafts.getState().drafts[${JSON.stringify(id)}]?.cells[${JSON.stringify(r + "/" + a)}]})()`,
      ),
      true,
    );
    release();
    await waitFor(async () => {
      assert.deepEqual(failures, []);
      return (
        (await api(`/sessions/${session.id}/turns/${turn.turnID}`)).status ===
        "completed"
      );
    }, "Chat table tool completes");
    await waitFor(async () => {
      const table = await content(id);
      return (
        table.body.rows[0].cells[a] === "Concurrent human" &&
        table.body.rows[0].cells[b] === "AI edited"
      );
    }, "human and AI changes coexist");
    await waitFor(
      () =>
        js(
          `Array.from(document.querySelectorAll(${JSON.stringify(cell(id, r, b))})).every(e=>e.value==='AI edited')`,
        ),
      "both table views refresh",
    );
    const versions = await api(`/studio/items/${id}/revisions`);
    assert.ok(
      versions.revisions.some(
        (v) =>
          v.author?.sessionID === session.id &&
          v.author?.turnID === turn.turnID,
      ),
    );
    assert.equal((await api(`/sessions/${session.id}`)).activeMode, "chat");
    check(
      "Chat table tools update by ID while a human edits another cell; both views refresh and versions record session/turn authors",
    );
  } finally {
    release?.();
    await new Promise((resolve) => provider.close(resolve));
  }
  await navigate({ view: "studio", item: id });
  await ready(id);
  const beforeSort = await content(id);
  await click(`${root(id)} [data-sheet-header="${a}"] button`);
  await waitFor(
    () =>
      js(
        `!!${visible(root(id) + " button")} && [...document.querySelectorAll(${JSON.stringify(root(id) + " button")})].some(e=>e.textContent==='恢复原始顺序')`,
      ),
    "sort enabled",
  );
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal((await content(id)).revisionID, beforeSort.revisionID);
  await clickText("恢复原始顺序", `${root(id)} button`);
  await click(`${root(id)} [data-sheet-row-menu="${r2}"]`);
  await clickText("向上移动", "[role=menuitem]");
  await waitFor(
    async () => (await content(id)).body.rows[0].id === r2,
    "row reorder saves by ID",
  );
  await click(`${root(id)} [data-sheet-column-menu="${b}"]`);
  await clickText("向左移动", "[role=menuitem]");
  await waitFor(
    async () => (await content(id)).body.columns[0].id === b,
    "column reorder saves by ID",
  );
  check(
    "sorting stays local; moving rows and columns changes canonical order while retaining their IDs",
  );

  const exportPath = path.join(home, "sheet.csv"),
    originalDialog = dialog.showSaveDialog;
  dialog.showSaveDialog = async () => ({
    canceled: false,
    filePath: exportPath,
  });
  try {
    await menu(id);
    await clickText("导出 CSV", "[role=menuitem]");
    await waitFor(() => fs.existsSync(exportPath), "native CSV export");
  } finally {
    dialog.showSaveDialog = originalDialog;
  }
  const exported = fs.readFileSync(exportPath, "utf8");
  const grid = (table) => [
    table.columns.map((column) => column.name),
    ...table.rows.map((row) =>
      table.columns.map((column) => row.cells[column.id] ?? ""),
    ),
  ];
  const exportedGrid = await js(
    `(async()=>{const{parseDelimited}=await import('/src/studio/sheetModel.ts');return parseDelimited(${JSON.stringify(exported)})})()`,
  );
  assert.deepEqual(exportedGrid, grid((await content(id)).body));
  await js(
    `(()=>{const e=document.querySelector(${JSON.stringify(root(id) + " [data-sheet-import]")});const data=new DataTransfer();data.items.add(new File([${JSON.stringify(exported)}],'roundtrip.csv',{type:'text/csv'}));e.files=data.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
  await waitFor(
    async () =>
      (await api("/studio/items")).items.some(
        (item) => item.name === "roundtrip",
      ),
    "CSV import creates a table",
  );
  const imported = (await api("/studio/items")).items.find(
    (item) => item.name === "roundtrip",
  );
  assert.deepEqual(grid((await content(imported.id)).body), exportedGrid);
  check(
    "native CSV export and import round-trip all cell values and headers without overwriting the original table",
  );

  const typed = await api("/studio/items", "POST", {
    kind: "sheet",
    name: "Typed table",
    body: {
      columns: [
        { id: "text", name: "文本", type: "text" },
        { id: "number", name: "数字", type: "number" },
        { id: "date", name: "日期", type: "date" },
        {
          id: "select",
          name: "状态",
          type: "select",
          options: ["Todo", "Done"],
        },
        { id: "checkbox", name: "完成", type: "checkbox" },
        { id: "link", name: "链接", type: "link" },
      ],
      rows: [
        {
          id: "r",
          cells: {
            text: "Original",
            number: 1,
            date: "2026-10-03",
            select: "Todo",
            checkbox: false,
            link: "https://example.com",
          },
        },
      ],
    },
  });
  await navigate({ view: "studio", item: typed.id });
  await ready(typed.id);
  const typedInitial = await content(typed.id);
  await type(cell(typed.id, "r", "number"), "invalid");
  await waitFor(
    () =>
      js(
        `!!document.querySelector(${JSON.stringify(root(typed.id) + " [data-sheet-error]")})`,
      ),
    "invalid number is visible",
  );
  assert.equal((await content(typed.id)).body.rows[0].cells.number, 1);
  await type(cell(typed.id, "r", "number"), "12.5");
  await waitFor(
    async () => (await content(typed.id)).body.rows[0].cells.number === 12.5,
    "corrected number saves",
  );
  await click(cell(typed.id, "r", "checkbox"));
  await click(cell(typed.id, "r", "select"));
  await clickText("Done", "[role=option]");
  await waitFor(async () => {
    const row = (await content(typed.id)).body.rows[0].cells;
    return row.checkbox === true && row.select === "Done";
  }, "typed widgets save typed values");
  await type(cell(typed.id, "r", "text"), "Changed");
  await window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Tab" });
  await window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Tab" });
  await waitFor(
    () =>
      js(
        `document.activeElement.closest('[data-sheet-column]')?.dataset.sheetColumn==='number'`,
      ),
    "Tab moves to next cell",
  );
  await waitFor(
    async () => (await content(typed.id)).body.rows[0].cells.text === "Changed",
    "text saves before history",
  );
  await screenshot("native-table-types");
  check(
    "six column types render; invalid input is retained and rejected, corrected input saves, checkboxes/selects stay typed and Tab moves cells",
  );
  await click(`${root(typed.id)} [data-native-history-trigger]`);
  await click("[data-native-history-version]");
  await click(`[data-native-version="${typedInitial.revisionID}"]`);
  await waitFor(() => js("!!document.querySelector('[data-native-restore]:not(:disabled)')"), "history version loaded");
  await click("[data-native-restore]");
  await waitFor(
    async () =>
      (await content(typed.id)).body.rows[0].cells.text === "Original",
    "restored version saves",
  );
  assert.notEqual(
    (await content(typed.id)).revisionID,
    typedInitial.revisionID,
  );
  check("table version history restores content as a new version");

  await waitFor(
    () => js("!document.querySelector('[data-native-history]')"),
    "history closes",
  );
  await click(`${root(typed.id)} [data-sheet-add-column]`);
  await type("[data-sheet-column-name]", "Quantity");
  await click("[data-sheet-column-submit]");
  await waitFor(
    async () => (await content(typed.id)).body.columns.length === 7,
    "new column saves",
  );
  const quantity = (await content(typed.id)).body.columns.find(
    (column) => column.name === "Quantity",
  ).id;
  await type(cell(typed.id, "r", quantity), "12");
  await waitFor(
    async () => (await content(typed.id)).body.rows[0].cells[quantity] === "12",
    "new column text saves",
  );
  const reveal = (selector) =>
    js(
      `${visible(selector)}.scrollIntoView({block:'nearest',inline:'nearest'})`,
    );
  await reveal(`${root(typed.id)} [data-sheet-column-menu="${quantity}"]`);
  await click(`${root(typed.id)} [data-sheet-column-menu="${quantity}"]`);
  await clickText("列设置", "[role=menuitem]");
  await type("[data-sheet-column-name]", "Count");
  await click("[data-sheet-column-type]");
  await clickText("数字", "[role=option]");
  await click("[data-sheet-column-submit]");
  await waitFor(async () => {
    const table = await content(typed.id);
    return (
      table.body.columns.some(
        (column) =>
          column.id === quantity &&
          column.name === "Count" &&
          column.type === "number",
      ) && table.body.rows[0].cells[quantity] === 12
    );
  }, "column conversion is atomic and keeps its ID");
  await click(`${root(typed.id)} [data-sheet-add-row]`);
  await waitFor(
    async () => (await content(typed.id)).body.rows.length === 2,
    "new row saves",
  );
  const added = (await content(typed.id)).body.rows[1].id;
  await reveal(`${root(typed.id)} [data-sheet-row-menu="${added}"]`);
  await click(`${root(typed.id)} [data-sheet-row-menu="${added}"]`);
  await clickText("删除行", "[role=menuitem]");
  await waitFor(
    async () => (await content(typed.id)).body.rows.length === 1,
    "row deletes",
  );
  await reveal(`${root(typed.id)} [data-sheet-column-menu="${quantity}"]`);
  await click(`${root(typed.id)} [data-sheet-column-menu="${quantity}"]`);
  await clickText("删除列", "[role=menuitem]");
  await waitFor(
    async () => (await content(typed.id)).body.columns.length === 6,
    "column deletes",
  );
  assert.equal(
    (await content(typed.id)).body.rows[0].cells[quantity],
    undefined,
  );
  check(
    "column dialog adds, renames and converts typed cells atomically; row/column deletion removes the intended IDs",
  );

  const large = await api("/studio/items", "POST", {
    kind: "sheet",
    name: "10,000 rows",
    body: {
      columns: [{ id: "c", name: "Value", type: "text" }],
      rows: Array.from({ length: 10000 }, (_, i) => ({
        id: `r${i}`,
        cells: { c: String(i) },
      })),
    },
  });
  await navigate({ view: "studio", item: large.id });
  await ready(large.id);
  assert.ok(
    await js(
      `document.querySelectorAll(${JSON.stringify(root(large.id) + " [data-sheet-row]")}).length<80`,
    ),
  );
  await js(
    `document.querySelector(${JSON.stringify(root(large.id) + " [data-sheet-viewport]")}).scrollTop=360000;`,
  );
  await waitFor(
    () =>
      js(
        `!!document.querySelector(${JSON.stringify(cell(large.id, "r9999", "c"))})`,
      ),
    "last virtual row renders",
  );
  await type(cell(large.id, "r9999", "c"), "Last row edit");
  await waitFor(
    async () =>
      (await content(large.id)).body.rows[9999].cells.c === "Last row edit",
    "last virtual cell saves",
  );
  await assert.rejects(
    api("/studio/items", "POST", {
      kind: "sheet",
      name: "Too many",
      body: {
        columns: Array.from({ length: 101 }, (_, i) => ({
          id: `c${i}`,
          name: String(i),
          type: "text",
        })),
        rows: [],
      },
    }),
    /columns/,
  );
  await waitFor(
    () =>
      js(
        `(async()=>{const{useSheetDrafts}=await import('/src/studio/sheetDrafts.ts');return !useSheetDrafts.getState().drafts[${JSON.stringify(large.id)}]})()`,
      ),
    "large table save acknowledged",
  );
  await new Promise((resolve) => {
    window.webContents.once("did-finish-load", resolve);
    window.webContents.reload();
  });
  await ready(large.id);
  await waitFor(
    async () =>
      (await content(large.id)).body.rows[9999].cells.c === "Last row edit",
    "reload retains table",
  );
  check(
    "10,000 rows use a bounded DOM; the final row is editable, reload retains data, and column limits return explicit errors",
  );
};
