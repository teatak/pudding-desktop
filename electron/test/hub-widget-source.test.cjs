const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { hubWidgetDirectory } = require("../smoke/hub-widget-source.cjs");

test("smoke fixtures use migrated sources even when legacy sources differ", async t => {
  const hub = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-hub-source-"));
  t.after(() => fs.rm(hub, {recursive:true,force:true}));
  for (const [folder, text] of [["widgets", "old fixture"], ["extensions/widgets", "active source"]]) {
    const source = path.join(hub, folder, "gomoku", "source");
    await fs.mkdir(source, {recursive:true});
    await fs.writeFile(path.join(source,"App.tsx"), text);
  }
  const selected = hubWidgetDirectory(hub,"gomoku");
  assert.equal(await fs.readFile(path.join(selected,"source/App.tsx"),"utf8"),"active source");
});

test("missing current sources fail instead of falling back to retired sources", async t => {
  const hub = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-hub-source-"));
  t.after(() => fs.rm(hub, {recursive:true,force:true}));
  const legacy = path.join(hub,"widgets/shared-todo");
  await fs.mkdir(path.join(legacy,"source"), {recursive:true});
  const current = path.join(hub,"extensions/widgets/shared-todo");
  assert.equal(hubWidgetDirectory(hub,"shared-todo"),current);
  await fs.mkdir(path.join(hub,"extensions/widgets/shared-todo/releases/1.0.0"), {recursive:true});
  await assert.rejects(fs.access(path.join(hubWidgetDirectory(hub,"shared-todo"),"source")), {code:"ENOENT"});
});
