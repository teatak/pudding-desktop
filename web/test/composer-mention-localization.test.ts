import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { buildComposerMentionReferences } = await server.ssrLoadModule("/src/components/composerMentionData.ts");
const { buildSessionMentionReferences, filterComposerMentionReferences } = await server.ssrLoadModule("/src/components/composerMentionReferences.ts");
const { pluginDisplayName, pluginDisplayDescription } = await server.ssrLoadModule("/src/components/PluginIdentity.tsx");
const { pluginRegistryTitle, pluginRegistryDescription, normalizedPluginRegistryReleases } = await server.ssrLoadModule("/src/lib/pluginCatalog.ts");
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const builtinNames = [
  ["browser", "Browser"], ["skill-authoring", "Skill Authoring"], ["plugin-authoring", "Plugin Authoring"],
  ["capture", "Screenshot & Camera"], ["computer-use", "Computer Use"], ["widget-authoring", "Widget Authoring"],
];
const builtins = builtinNames.map(([id, name]) => ({ id, name, source: "builtin", description: "English source description" }));
const feishu = { id: "feishu", name: "Feishu", source: "installed", description: "English source description",
  skills: [{ id: "documents", name: "Documents", path: "skills/documents/SKILL.md" }] };
const catalogPlugin = { id: "official/feishu", name: "feishu", package: "feishu/package.json", version: "1.0.0",
  title: { "zh-CN": "飞书", "zh-TW": "飛書", en: "Feishu" },
  description: { "zh-CN": "读取飞书文档", "zh-TW": "讀取飛書文件", en: "Read Feishu documents" } };
const unknown = { id: "custom", name: "My private plugin", source: "installed", description: "Custom description" };
const references = (locale: string) => buildComposerMentionReferences({ plugins: [...builtins, feishu, unknown], skills: [],
  catalogPlugins: [catalogPlugin], locale, t: (key: string) => translate(key, locale), token: "" });

test("session mentions exclude the current and archived conversations, prioritize the current project and keep stable target IDs", () => {
  const refs = buildSessionMentionReferences({
    sessions: [
      { id: "current", title: "Current", projectID: "alpha", lastActivityAt: "2026-12-06T12:00:00Z" },
      { id: "archived", title: "Archived", archivedAt: "2026-12-06T12:00:00Z", lastActivityAt: "2026-12-06T12:00:00Z" },
      { id: "other", title: "Review", projectID: "beta", lastActivityAt: "2026-12-06T11:00:00Z" },
      { id: "older", title: "Review\n notes", projectID: "alpha", lastActivityAt: "2026-12-04T10:00:00Z" },
      { id: "recent", title: "Review", projectID: "alpha", lastActivityAt: "2026-12-05T10:00:00Z" },
      { id: "unassigned", title: "", lastActivityAt: "2026-12-03T10:00:00Z" },
    ],
    projects: [{ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }],
    currentSessionID: "current", currentProjectID: "alpha", noProjectLabel: "No project",
  });
  assert.deepEqual(refs.map(ref => ref.id), ["recent", "older", "other", "unassigned"]);
  assert.equal(refs[1].insertText, "@session/older(Review notes)");
  assert.equal(refs[2].insertText, "@session/other(Review)");
  assert.deepEqual(refs.map(ref => ref.description), ["Alpha", "Alpha", "Beta", "No project"]);
  assert.equal(refs[3].insertText, "@session/unassigned");
  assert.deepEqual(filterComposerMentionReferences(refs, "Beta").map(ref => ref.id), ["other"]);
  assert.deepEqual(filterComposerMentionReferences(refs, "session/recent").map(ref => ref.id), ["recent"]);
  assert.deepEqual(filterComposerMentionReferences(refs, "Review").map(ref => ref.id), ["recent", "older", "other"]);
  assert.deepEqual(buildSessionMentionReferences({ sessions: [{ id: "existing", title: "Existing", lastActivityAt: "2026-12-06T10:00:00Z" }], projects: [], noProjectLabel: "No project" }).map(ref => ref.id), ["existing"], "drafts can reference an existing session without creating one");
  assert.deepEqual(buildSessionMentionReferences({ sessions: [
    { id: "project", title: "Project conversation", projectID: "alpha", lastActivityAt: "2026-12-06T10:00:00Z" },
    { id: "unassigned", title: "Unassigned conversation", lastActivityAt: "2026-12-01T10:00:00Z" },
  ], projects: [], noProjectLabel: "No project" }).map(ref => ref.id), ["unassigned", "project"], "unassigned conversations share the current unassigned project");
});

test("all locales expose one conversation submenu, while callers without session access omit it", async () => {
  for (const locale of ["en", "zh-CN", "zh-TW", "ja", "ko", "de", "es", "fr"]) {
    const { default: messages } = await server.ssrLoadModule(`/src/i18n/locales/${locale}/composer.ts`);
    for (const key of ["composer.mentionSessions", "composer.mentionSessionSearch", "composer.mentionBack", "composer.mentionSessionNoProject", "composer.mentionSessionsUnavailable"]) {
      assert.equal(typeof messages[key], "string", `${locale}: ${key}`);
      assert.ok(messages[key].trim());
    }
    const options = { plugins: [], skills: [], locale, token: "", t: (key: string) => translate(key, locale) };
    const refs = buildComposerMentionReferences({ ...options, includeSessions: true });
    const entries = refs.filter(ref => ref.kind === "session");
    assert.equal(entries.length, 1);
    assert.equal(entries[0].submenu, "sessions");
    assert.equal(entries[0].label, messages["composer.mentionSessions"]);
    assert.equal(entries[0].insertText, "", "entering a category never writes a target into the draft");
    assert.equal(buildComposerMentionReferences(options).some(ref => ref.kind === "session"), false);
  }
});

test("plugin mentions and installed names use the current locale and share catalog titles", () => {
  const expected = {
    "zh-CN": ["浏览器", "技能创作", "插件创作", "截图与拍照", "电脑操作", "小组件创作", "飞书"],
    "zh-TW": ["瀏覽器", "技能創作", "外掛創作", "截圖與拍照", "電腦操作", "小工具創作", "飛書"],
    en: [...builtinNames.map(([, name]) => name), "Feishu"],
  };
  for (const [locale, labels] of Object.entries(expected)) {
    const t = (key: string) => translate(key, locale);
    const plugins = references(locale).filter((ref) => ref.kind === "plugin");
    assert.deepEqual(plugins.map((ref) => ref.label), [...labels, unknown.name]);
    assert.equal(pluginDisplayName(feishu, t, locale, catalogPlugin), pluginRegistryTitle(catalogPlugin, locale));
    assert.equal(pluginDisplayDescription(feishu, t, locale, catalogPlugin), pluginRegistryDescription(catalogPlugin, locale));
    assert.equal(plugins.find((ref) => ref.id === "feishu").description, pluginRegistryDescription(catalogPlugin, locale));
    assert.deepEqual(references(locale).filter((ref) => ref.kind === "skill"), []);
    for (const plugin of plugins) assert.equal(plugin.insertText, `@plugin/${plugin.id}(${plugin.label})`);
  }
});

test("translated mentions remain searchable by localized names, original names and IDs", () => {
  const refs = references("zh-CN");
  for (const query of ["飞书", "Feishu", "plugin/飞书", "plugin/FEISHU"]) {
    assert.ok(filterComposerMentionReferences(refs, query).some((ref) => ref.kind === "plugin" && ref.id === "feishu"));
  }
  for (const query of ["电脑操作", "Computer Use", "plugin/computer-use", "plugin/Computer Use"]) {
    assert.deepEqual(filterComposerMentionReferences(refs, query).filter((ref) => ref.kind === "plugin").map((ref) => ref.id), ["computer-use"]);
  }
  assert.deepEqual(filterComposerMentionReferences(refs, "skill/feishu/documents"), []);
});

test("mentions keep standalone skills while excluding builtin and installed plugin skills", async () => {
  const { widgetInteractionPlugin } = await server.ssrLoadModule("/src/mcp/widgetInteractionTools.ts");
  const plugins = [
    { id: "studio", name: "Studio", source: "builtin", skills: [{
      id: "studio", name: "Studio", description: "Read and edit shared Studio documents and tables.",
      path: "skills/studio/SKILL.md",
    }] },
    { ...widgetInteractionPlugin, source: "builtin" },
    feishu,
  ];
  for (const [locale, names] of Object.entries({
    "zh-CN": ["内容库", "小组件交互"],
    "zh-TW": ["內容庫", "小工具互動"],
    en: ["Content Library", "Widget Interaction"],
  })) {
    const t = (key: string) => translate(key, locale);
    const refs = buildComposerMentionReferences({ plugins,
      skills: [{ id: "notes", name: "Notes", description: "Personal notes" }], locale, t, token: "" });
    const skills = refs.filter((ref) => ref.kind === "skill");
    assert.deepEqual(refs.filter((ref) => ref.kind === "plugin").map((ref) => ref.label), [...names, "Feishu"]);
    assert.deepEqual(skills.map((ref) => [ref.id, ref.label, ref.description, ref.insertText]),
      [["notes", "Notes", "Personal notes", "@skill/notes(Notes)"]]);
    for (const query of ["skill/", "skill/notes", "Notes"]) {
      assert.deepEqual(filterComposerMentionReferences(refs, query), skills);
    }
  }
});

test("unlisted and untranslated plugins retain their own names without inventing translations", () => {
  const t = (key: string) => translate(key, "zh-CN");
  assert.equal(pluginDisplayName(unknown, t, "zh-CN"), unknown.name);
  assert.equal(pluginDisplayName(feishu, t, "zh-CN"), "Feishu");
  assert.equal(pluginDisplayName(feishu, t, "zh-CN", { ...catalogPlugin, title: { en: "Feishu" } }), "Feishu");
  assert.equal(pluginDisplayName(feishu, t, "en", { ...catalogPlugin, title: { "zh-CN": "飞书" } }), "Feishu");
  assert.equal(pluginDisplayName({ ...unknown, id: "browser" }, t, "zh-CN"), unknown.name);
  assert.deepEqual(feishu.name, "Feishu", "display translation does not modify installed metadata");
  const widgetInteraction = { id: "widget-interaction", name: "Widget Interaction", source: "builtin" as const, description: "Observe and operate running widgets" };
  assert.equal(pluginDisplayName(widgetInteraction, (key) => translate(key, "zh-CN"), "zh-CN"), translate("plugins.builtin.widgetInteraction.name", "zh-CN"));
  assert.equal(pluginDisplayName(widgetInteraction, (key) => translate(key, "zh-TW"), "zh-TW"), translate("plugins.builtin.widgetInteraction.name", "zh-TW"));
  assert.equal(pluginDisplayName(widgetInteraction, (key) => translate(key, "en"), "en"), translate("plugins.builtin.widgetInteraction.name", "en"));
  assert.equal(pluginDisplayDescription(widgetInteraction, (key) => translate(key, "zh-CN"), "zh-CN"), translate("plugins.builtin.widgetInteraction.desc", "zh-CN"));
  const artifacts = { id: "artifacts", name: "Content Library", source: "builtin" as const, description: "Documents and tables" };
  assert.equal(pluginDisplayName(artifacts, (key) => translate(key, "zh-CN"), "zh-CN"), translate("plugins.builtin.artifacts.name", "zh-CN"));
  assert.equal(pluginDisplayName(artifacts, (key) => translate(key, "zh-TW"), "zh-TW"), translate("plugins.builtin.artifacts.name", "zh-TW"));
  assert.equal(pluginDisplayName(artifacts, (key) => translate(key, "en"), "en"), translate("plugins.builtin.artifacts.name", "en"));
  const studio = { id: "studio", name: "Studio", source: "builtin" as const, description: "Documents and tables" };
  assert.equal(pluginDisplayName(studio, (key) => translate(key, "zh-CN"), "zh-CN"), translate("plugins.builtin.artifacts.name", "zh-CN"));
  assert.equal(pluginDisplayName(studio, (key) => translate(key, "zh-TW"), "zh-TW"), translate("plugins.builtin.artifacts.name", "zh-TW"));
  assert.equal(pluginDisplayName(studio, (key) => translate(key, "en"), "en"), translate("plugins.builtin.artifacts.name", "en"));
  const captureFull = { id: "capture", name: "Image Capture", source: "builtin" as const, tools: [{ name: "builtin_desktop_screenshot" }, { name: "builtin_camera_capture" }] };
  assert.equal(pluginDisplayName(captureFull, (key) => translate(key, "zh-CN"), "zh-CN"), translate("plugins.builtin.capture.name", "zh-CN"));
  const captureScreenshotOnly = { id: "capture", name: "Image Capture", source: "builtin" as const, tools: [{ name: "builtin_desktop_screenshot" }] };
  assert.equal(pluginDisplayName(captureScreenshotOnly, (key) => translate(key, "zh-CN"), "zh-CN"), translate("plugins.builtin.capture.screenshotOnlyName", "zh-CN"));
  assert.equal(pluginDisplayName(captureScreenshotOnly, (key) => translate(key, "zh-TW"), "zh-TW"), translate("plugins.builtin.capture.screenshotOnlyName", "zh-TW"));
  assert.equal(pluginDisplayName(captureScreenshotOnly, (key) => translate(key, "en"), "en"), translate("plugins.builtin.capture.screenshotOnlyName", "en"));
});

test("shared catalog retains desktop release filtering and version ordering", () => {
  const releases = normalizedPluginRegistryReleases({ ...catalogPlugin, releases: [
    { version: "2.0.0", package: "2/package.json", targets: ["desktop"] },
    { version: "3.0.0", package: "3/package.json", targets: ["mobile"] },
  ] });
  assert.deepEqual(releases.map((release) => release.version), ["2.0.0", "1.0.0"]);
});

test("widgets join the mention menu as their own namespace", () => {
  const item = { kind: "widget", id: "canvas_0844b17cc1d608e8", name: "天气对比", icon: "cloud-sun", iconColor: "blue" };
  const refs = buildComposerMentionReferences({ plugins: [], skills: [], studioItems: [item], locale: "zh-CN",
    t: (key: string) => translate(key, "zh-CN"), token: "" });
  const reference = refs.find((ref) => ref.kind === "widget");
  assert.deepEqual([reference.label, reference.insertText, reference.itemIcon], ["天气对比", "@widget/canvas_0844b17cc1d608e8(天气对比)", "cloud-sun"]);
  for (const query of ["天气", "widget", "widget/天气", "canvas_0844", "widget/canvas_0844"]) {
    assert.deepEqual(filterComposerMentionReferences(refs, query).map((ref) => ref.id), ["canvas_0844b17cc1d608e8"]);
  }
});

test("every mention is @<kind>/<id>(<name>); the name is omitted when it equals the ID and stays on one line", () => {
  const refs = buildComposerMentionReferences({ plugins: [{ id: "custom", name: "", source: "installed" }],
    skills: [{ id: "notes" }], studioItems: [{ kind: "widget", id: "canvas_0844b17cc1d608e8", name: "周报\n 草稿" }],
    locale: "zh-CN", t: (key: string) => translate(key, "zh-CN"), token: "" });
  assert.deepEqual(refs.filter((ref) => ref.kind !== "action").map((ref) => ref.insertText),
    ["@plugin/custom", "@widget/canvas_0844b17cc1d608e8(周报 草稿)", "@skill/notes"]);
});

test("mention order follows the menu sections so arrow keys move through them in place", () => {
  const refs = buildComposerMentionReferences({ plugins: [feishu], skills: [{ id: "notes", name: "Notes" }],
    studioItems: [{ kind: "widget", id: "canvas_0844b17cc1d608e8", name: "天气对比" }], locale: "zh-CN", t: (key: string) => translate(key, "zh-CN"), token: "" });
  const kinds = refs.map((ref) => ref.kind).filter((kind, index, all) => kind !== all[index - 1]);
  assert.deepEqual(kinds, ["action", "plugin", "widget", "skill"]);
});


test("content capabilities remain localized plugin mentions without duplicate skill mentions", () => {
  const ids = ["artifact", "page-authoring", "sheet-authoring"];
  const plugins = ids.map(id => ({ id, name: id, source: "builtin", skills: [{ id, name: id, path: `skills/${id}/SKILL.md` }] }));
  for (const [locale, labels] of Object.entries({
    "zh-CN": ["内容库", "Page 创作", "表格创作"],
    "zh-TW": ["內容庫", "Page 創作", "表格創作"],
    en: ["Content Library", "Page Authoring", "Sheet Authoring"],
  })) {
    const t = (key: string) => translate(key, locale);
    const refs = buildComposerMentionReferences({ plugins, skills: [], locale, t, token: "" });
    assert.deepEqual(refs.filter(ref => ref.kind === "plugin").map(ref => ref.label), labels);
    assert.deepEqual(refs.filter(ref => ref.kind === "skill"), []);
    for (const [index, id] of ids.entries()) {
      assert.equal(refs.find(ref => ref.kind === "plugin" && ref.id === id).insertText, `@plugin/${id}(${labels[index]})`);
      assert.equal(pluginDisplayDescription(plugins[index], t, locale), translate(`plugins.builtin.${id === "page-authoring" ? "pageAuthoring" : id === "sheet-authoring" ? "sheetAuthoring" : "artifacts"}.desc`, locale));
    }
  }
});

test("filterComposerMentionReferences supports page, note, doc aliases and namespaces", () => {
  const pageRef = {
    id: "item1",
    kind: "page",
    label: "My Page",
    description: "Page description",
    insertText: "@page/item1(My Page)",
  };
  const sheetRef = {
    id: "item2",
    kind: "sheet",
    label: "My Sheet",
    description: "Sheet description",
    insertText: "@sheet/item2(My Sheet)",
  };
  const list = [pageRef, sheetRef];

  // Raw category filtering
  assert.deepEqual(filterComposerMentionReferences(list, "page"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "note"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "doc"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "sheet"), [sheetRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "table"), [sheetRef]);

  // Namespace filtering
  assert.deepEqual(filterComposerMentionReferences(list, "page/"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "note/"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "doc/"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "page/item"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "note/item"), [pageRef]);
  assert.deepEqual(filterComposerMentionReferences(list, "doc/item"), [pageRef]);
});

