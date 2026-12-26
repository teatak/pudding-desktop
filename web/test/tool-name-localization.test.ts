import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { createWidgetSourceTools } = await server.ssrLoadModule("/src/mcp/widgetSourceTools.ts");
const { toolDisplayName, toolIcon, toolDisplayDescription, toolDisplayMetadata, pluginToolPresentation, genericACPToolDisplay } = await server.ssrLoadModule("/src/lib/toolPresentation.ts");
const { acpToolDisplayMetadata, acpToolSummary } = await server.ssrLoadModule("/src/lib/acpToolPresentation.ts");
const { toolDescriptions } = await server.ssrLoadModule("/src/i18n/toolDescriptions.ts");
const { createWidgetInteractionTools } = await server.ssrLoadModule("/src/mcp/widgetInteractionTools.ts");
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { supportedLocales } = await server.ssrLoadModule("/src/i18n/locales.ts");
const widgetTools = createWidgetSourceTools("", new QueryClient());

test("main conversation tools have names, descriptions and specific icons in every locale", async () => {
  for (const locale of supportedLocales) {
    const t = (key: string) => translate(key, locale);
    const { default: names } = await server.ssrLoadModule(`/src/i18n/locales/${locale}/transcript.ts`);
    for (const action of ["list", "read", "send"]) {
      const name = `builtin_session_${action}`;
      const metadata = toolDisplayMetadata[name];
      assert.ok(names[metadata.nameKey]?.trim(), `${locale}: ${name} display name`);
      assert.ok(toolDescriptions[locale][metadata.descriptionKey]?.trim(), `${locale}: ${name} description`);
      assert.equal(toolDisplayName(name, "missing", t), names[metadata.nameKey]);
      assert.equal(toolDisplayDescription(name, t), toolDescriptions[locale][metadata.descriptionKey]);
      assert.notEqual(toolIcon(name), toolIcon("unknown_tool"));
    }
  }
});

test("scheduled task labels distinguish actions and keep the generic tool name in the catalog", () => {
  const name = "builtin_scheduled_task";
  const cases = [
    [{ action: "list" }, "list"], [{ action: "create" }, "create"],
    [{ action: "update", enabled: false }, "pause"], [{ action: "update", enabled: true }, "resume"],
    [{ action: "update", enabled: true, name: "new" }, "update"], [{ action: "run" }, "run"],
    [{ action: "delete" }, "delete"], [{ action: "delete_many" }, "deleteMany"],
  ] as const;
  for (const locale of supportedLocales) {
    const t = (key: string) => translate(key, locale);
    assert.equal(toolDisplayName(name, "", t), t("schedule.title"));
    for (const [args, key] of cases) {
      const label = t(`schedule.tool.${key}`);
      assert.notEqual(label, `schedule.tool.${key}`);
      assert.equal(toolDisplayName(name, "", t, JSON.stringify(args)), label);
    }
  }
});

test("native ACP tools use localized actions without inheriting built-in descriptions", () => {
  for (const locale of ["zh-CN", "zh-TW", "en", "ja", "ko", "es", "de", "fr"]) {
    const t = (key: string) => translate(key, locale);
    for (const [name, metadata] of Object.entries(acpToolDisplayMetadata) as [string, { nameKey: string }][]) {
      assert.equal(toolDisplayName(name, "missing", t), t(metadata.nameKey));
      assert.notEqual(t(metadata.nameKey), metadata.nameKey, `${locale}: ${name}`);
      assert.notEqual(toolIcon(name), toolIcon("unknown_tool"), `${name}: specific activity icon`);
      assert.equal(toolDisplayDescription(name, t), undefined, "native permissions and arguments differ from Pudding tools");
    }
    assert.equal(toolIcon("antigravity.run_command"), toolIcon("builtin_command_run"));
    assert.equal(toolIcon("antigravity.read_file"), toolIcon("builtin_file_read"));
    for (const kind of ["read", "edit", "search", "execute", "delete", "move", "fetch", "switch_mode", "think"]) {
      const op = genericACPToolDisplay("acp_example.native", {}, kind);
      assert.notEqual(t(op.nameKey), op.nameKey, `${locale}: ${kind}`);
      assert.notEqual(op.icon, toolIcon("unknown_tool"), kind);
      assert.equal(genericACPToolDisplay("qoder-cn.native", {}, kind).icon, op.icon);
    }
    assert.equal(genericACPToolDisplay("acp_example.native", {}, "read").icon, toolIcon("builtin_file_read"));
    assert.equal(genericACPToolDisplay("acp_example.native", {}, "execute").icon, toolIcon("builtin_command_run"));
    assert.equal(toolDisplayName("antigravity.custom_action", "missing", t), "custom action");
    assert.equal(toolDisplayName("antigravity.customAction-v2", "missing", t), "custom Action v2");
    assert.equal(toolDisplayName("qoder.ReadFile", "missing", t), "Read File");
    assert.equal(toolDisplayName("qoder-cn.custom_action", "missing", t), "custom action");
  }
});

test("ACP summaries use operation targets and explicit results without counting transport data", () => {
  const t = (key: string) => translate(key, "en");
  for (const [name, input, expected] of [
    ["view_file", { AbsolutePath: "/tmp/read.txt" }, "/tmp/read.txt"],
    ["multi_replace_file_content", { TargetFile: "src/main.ts" }, "src/main.ts"],
    ["list_dir", { DirectoryPath: "/tmp" }, "/tmp"],
    ["find_by_name", { Pattern: "*.ts", SearchDirectory: "/tmp" }, "*.ts"],
    ["grep_search", { Query: "TODO", SearchPath: "/tmp" }, "TODO"],
    ["read_url_content", { Url: "https://example.com/docs" }, "https://example.com/docs"],
    ["generate_image", { ImageName: "diagram" }, "diagram"],
    ["notebook_edit", { NotebookPath: "analysis.ipynb" }, "analysis.ipynb"],
    ["send_message", { Recipient: "worker" }, "worker"],
    ["read_resource", { uri: "docs://guide" }, "docs://guide"],
    ["run_workflow", { ScriptPath: "/tmp/workflow.py" }, "/tmp/workflow.py"],
    ["swarm", { action: "status", name: "reviewers" }, "reviewers"],
    ["invoke_subagent", { TypeName: "code_reviewer" }, "code_reviewer"],
    ["enter_plan_mode", { reason: "Needs design alignment" }, "Needs design alignment"],
    ["exit_plan_mode", { plan: "\n## Implementation Plan\n\n- Step 1" }, "Implementation Plan"],
    ["new_tool", { toolSummary: "Look up\n  project context" }, "Look up project context"],
  ] as const) {
    assert.equal(acpToolSummary(`antigravity.${name}`, input, { content: [{}], used: 1, size: 100 }, t), expected);
  }
  for (const name of Object.keys(acpToolDisplayMetadata)) {
    assert.equal(acpToolSummary(name, {}, { content: [{}], used: 1, size: 100 }, t), t("transcript.toolAgentReturned"), name);
  }
  assert.equal(acpToolSummary("antigravity.run_command", {}, { exit_code: 0 }, t), t("transcript.codeSucceeded"));
  assert.equal(acpToolSummary("antigravity.command_status", {}, { exit_code: 7 }, t), t("transcript.codeExitCode").replace("{code}", "7"));
  assert.equal(acpToolSummary("antigravity.read_file", { Path: 42, path: "file.txt" }, null, t), "file.txt");
  const longPath = "/Users/test/workspace/github.com/example/project/.temp/acceptance/workspace/checkout.py";
  const args = Object.freeze({ TargetFile: longPath });
  assert.equal(acpToolSummary("antigravity.edit_file", args, null, t), `…${longPath.slice(-71)}`);
  assert.equal(args.TargetFile, longPath, "only the summary is shortened; the full original path is preserved");
  assert.equal(acpToolSummary("antigravity.new_tool", null, null, t), t("transcript.toolAgentReturned"));
  assert.equal(acpToolSummary("antigravity.update_steps", { steps: [{ status: "done", title: "Read" }, { status: "in_progress", title: "Check" }] }, null, t), t("transcript.toolAgentStepsProgress").replace("{done}", "1").replace("{total}", "2"));
  assert.equal(acpToolSummary("builtin_file_read", {}, {}, t), undefined, "built-in presentation stays separate");
});

test("registered widget tools have translated transcript labels and preserve historical display", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const t = (key: string) => translate(key, locale);
    for (const tool of widgetTools) {
      assert.match(tool.name, /^widget_/);
      const label = toolDisplayName(tool.name, "missing", t);
      assert.doesNotMatch(label, /_|^transcript\./);
      assert.notEqual(label, tool.name.replaceAll("_", " "), `${locale}: ${tool.name} needs a display name`);
    }
    for (const suffix of ["list", "open", "read", "draft_open", "commit", "preview", "inspect", "activate"]) {
      const historicName = `canvas_${suffix}`;
      const name = `widget_${suffix}`;
      assert.equal(toolDisplayName(historicName, "missing", t), toolDisplayName(name, "missing", t));
      assert.equal(toolIcon(historicName), toolIcon(name));
    }
  }
});

test("current plugin calls and canonical app calls share localized labels and icons", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const t = (key: string) => translate(key, locale);
    for (const suffix of ["load", "unload", "save"]) {
      const name = `builtin_plugin_${suffix}`;
      const historicName = `builtin_app_${suffix}`;
      const label = toolDisplayName(name, "missing", t);
      assert.doesNotMatch(label, /_|^transcript\./);
      assert.equal(toolDisplayName(historicName, "missing", t), label);
      assert.equal(toolIcon(historicName), toolIcon(name));
    }
    assert.equal(toolDisplayName("plugin_mcp__example__read", "missing", t), t("transcript.toolPluginMCP"));
    assert.equal(toolDisplayName("app_mcp__example__read", "missing", t), t("transcript.toolPluginMCP"));
    assert.equal(toolIcon("app_mcp__example__read"), toolIcon("plugin_mcp__example__read"));
  }
});

test("native document, table and Studio tools have display names in all three languages", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    for (const name of ["builtin_studio_list","builtin_studio_open","builtin_page_create","builtin_page_read","builtin_page_edit","builtin_sheet_create","builtin_sheet_read","builtin_sheet_edit"]) {
      const label = toolDisplayName(name, "missing", (key: string) => translate(key, locale));
      assert.doesNotMatch(label, /_|^(doc|table|note|page)\./);
      assert.notEqual(label, "missing");
      assert.ok(toolIcon(name));
    }
  }
});

test("legacy doc and note calls keep their labels, icons and descriptions without duplicate tools", async () => {
  const { currentPageToolName } = await server.ssrLoadModule("/src/lib/pageToolCompat.ts");
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const t = (key: string) => translate(key, locale);
    for (const action of ["create", "read", "edit", "rename"]) {
      const oldDoc = `builtin_doc_${action}`;
      const oldNote = `builtin_note_${action}`;
      const current = `builtin_page_${action}`;
      assert.equal(currentPageToolName(oldDoc), current);
      assert.equal(currentPageToolName(oldNote), current);
      assert.equal(currentPageToolName(current), current);
      assert.ok(toolDisplayMetadata[current]);
      assert.equal(toolDisplayMetadata[oldDoc], undefined);
      assert.equal(toolDisplayName(oldDoc, "missing", t), toolDisplayName(current, "missing", t));
      assert.equal(toolDisplayName(oldNote, "missing", t), toolDisplayName(current, "missing", t));
      assert.equal(toolIcon(oldDoc), toolIcon(current));
      assert.equal(toolIcon(oldNote), toolIcon(current));
      assert.equal(toolDisplayDescription(oldDoc, t), toolDisplayDescription(current, t));
      assert.equal(toolDisplayDescription(oldNote, t), toolDisplayDescription(current, t));
      assert.deepEqual(pluginToolPresentation({ name: oldDoc, kind: "builtin" }, t), pluginToolPresentation({ name: current, kind: "builtin" }, t));
      assert.deepEqual(pluginToolPresentation({ name: oldNote, kind: "builtin" }, t), pluginToolPresentation({ name: current, kind: "builtin" }, t));
    }
  }
  for (const name of [undefined, "builtin_doc_delete", "builtin_doc_read_extra", "custom_action"]) {
    assert.equal(currentPageToolName(name), name);
  }
});

test("UI metadata has complete locale copy and the same names and icons in catalog and transcript", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const t = (key: string) => translate(key, locale);
    for (const [name, metadata] of Object.entries(toolDisplayMetadata) as [string, { nameKey: string; descriptionKey?: string }][]) {
      assert.notEqual(t(metadata.nameKey), metadata.nameKey, `${locale}: ${name}`);
      const display = pluginToolPresentation({ name, kind: "builtin", description: "Model instructions" }, t);
      assert.equal(display.name, toolDisplayName(name, "missing", t));
      assert.equal(display.icon, toolIcon(name));
      if (metadata.descriptionKey) {
        // Check the requested dictionary directly so English fallback cannot hide missing translations.
        assert.ok(toolDescriptions[locale][metadata.descriptionKey]?.trim(), `${locale}: ${name}`);
        assert.equal(display.description, toolDescriptions[locale][metadata.descriptionKey]);
        assert.equal(display.description, toolDisplayDescription(name, t));
      }
    }
  }
});

test("all registered widget tools have localized UI descriptions without changing their model definitions", () => {
  const registeredTools = [...widgetTools, ...createWidgetInteractionTools("test-token")];
  const originals = registeredTools.map((tool) => JSON.stringify(tool));
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const t = (key: string) => translate(key, locale);
    for (const tool of registeredTools) {
      const display = pluginToolPresentation({ ...tool, kind: "builtin" }, t);
      assert.ok(toolDisplayMetadata[tool.name]?.descriptionKey, `${tool.name} needs UI copy`);
      assert.notEqual(display.description, tool.description);
      assert.doesNotMatch(display.description, /^tools\.description\./);
    }
  }
  assert.deepEqual(registeredTools.map((tool) => JSON.stringify(tool)), originals);
});

test("third-party MCP titles, raw descriptions, schemas and unknown-tool fallbacks are preserved", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const t = (key: string) => translate(key, locale);
    for (const name of ["search_issues", "widget_list", "builtin_browser_open"]) {
      const tool = Object.freeze({
        name, kind: "mcp", title: "Server title", description: "Server instructions; keep verbatim.",
        inputSchema: Object.freeze({ type: "object", properties: { query: { type: "string" } } }),
      });
      const before = JSON.stringify(tool);
      const display = pluginToolPresentation(tool, t);
      assert.equal(display.name, tool.title);
      assert.equal(display.description, tool.description);
      assert.equal(JSON.stringify(tool), before);
      assert.equal(pluginToolPresentation({ ...tool, description: undefined }, t).description, undefined);
    }
    assert.equal(pluginToolPresentation({ name: "search_issues", kind: "mcp" }, t).name, "Search issues");
    assert.equal(pluginToolPresentation({ name: "custom_action", kind: "api", description: "Custom copy" }, t).description, "Custom copy");
    assert.equal(toolDisplayName("custom_action", "missing", t), "custom action");
    assert.equal(toolDisplayName(undefined, "missing", t), "missing");
  }
});


test("subagent tools and their historical names share localized labels, icons and descriptions", () => {
  const originalActions = ["list", "dispatch", "send", "wait", "stop"];
  const archiveActions = [...originalActions, "archive", "restore"];
  const actions = [...archiveActions, "reset"];
  const historicalActions = { subsession: actions, subtask: archiveActions, collaboration: originalActions };
  for (const locale of supportedLocales) {
    const t = (key: string) => translate(key, locale);
    for (const suffix of actions) {
      const current = `builtin_subagent_${suffix}`;
      assert.ok(toolDisplayMetadata[current]);
      assert.ok(toolDisplayMetadata[current].descriptionKey, `${current} needs a description key`);
      const label = toolDisplayName(current, "missing", t);
      assert.doesNotMatch(label, /_|^(transcript|collaboration)\./);
      const desc = toolDisplayDescription(current, t);
      assert.ok(desc && !desc.startsWith("tools.description."), `${current} has invalid description: ${desc}`);
      for (const [prefix, shipped] of Object.entries(historicalActions)) {
        if (!shipped.includes(suffix)) continue;
        const old = `builtin_${prefix}_${suffix}`;
        assert.equal(toolDisplayMetadata[old], undefined, "do not duplicate registry entries");
        assert.equal(toolDisplayName(old, "missing", t), label);
        assert.equal(toolIcon(old), toolIcon(current));
        assert.equal(toolDisplayDescription(old, t), toolDisplayDescription(current, t));
      }
    }
  }
});

test("temporary workspace has a localized name and description", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const t = (key: string) => translate(key, locale);
    assert.equal(toolDisplayName("builtin_temp_workspace", "missing", t), t("transcript.toolTempWorkspace"));
    assert.equal(toolDisplayDescription("builtin_temp_workspace", t), t("tools.description.builtin_temp_workspace"));
  }
});
