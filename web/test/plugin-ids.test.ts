import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { currentPluginID, pluginMatchesID } = await server.ssrLoadModule("/src/lib/pluginIDs.ts");
const { pluginDisplayName, pluginDisplayDescription, pluginSkillDisplayName, pluginSkillDisplayDescription, BuiltinPluginIcon } = await server.ssrLoadModule("/src/components/PluginIdentity.tsx");
const { buildComposerMentionReferences } = await server.ssrLoadModule("/src/components/composerMentionData.ts");
const { filterComposerMentionReferences } = await server.ssrLoadModule("/src/components/composerMentionReferences.ts");
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const pairs = [
  ["artifacts", "artifact", "artifacts"],
  ["markdown", "page-authoring", "pageAuthoring"],
  ["note-authoring", "page-authoring", "pageAuthoring"],
  ["tables", "sheet-authoring", "sheetAuthoring"],
  ["collaboration", "subsession", "collaboration"],
  ["subagent", "subsession", "collaboration"],
  ["web", "web-search-fetch", "web"],
] as const;

for (const [old, current, translation] of pairs) {
  test(`plugin ID ${old} becomes ${current} without losing labels, icons or old mention search`, () => {
    const plugin = { id: current, name: "Source name", source: "builtin", skills: [{ id: current, name: "Default", path: `skills/${current}/SKILL.md` }] };
    assert.equal(currentPluginID(` ${old} `), current);
    assert.equal(currentPluginID(current), current);
    assert.equal(pluginMatchesID(plugin, old), true);
    assert.equal(pluginMatchesID({ ...plugin, id: old }, current), true);
    assert.equal(pluginMatchesID({ ...plugin, source: "installed" }, old), false);
    assert.equal(pluginMatchesID(plugin, undefined), false);
    const original = JSON.stringify(plugin);
    for (const locale of ["zh-CN", "zh-TW", "en"]) {
      const t = (key: string) => translate(key, locale);
      const expected = t(`plugins.builtin.${translation}.name`);
      const desc = t(`plugins.builtin.${translation}.desc`);
      for (const id of [old, current]) {
        assert.equal(pluginDisplayName({ ...plugin, id }, t, locale), expected);
        assert.equal(pluginDisplayDescription({ ...plugin, id }, t, locale), desc);
        assert.equal(pluginSkillDisplayName(id, { id: old }, t), expected);
        assert.equal(pluginSkillDisplayDescription(id, { id: old }, t), desc);
      }
      const refs = buildComposerMentionReferences({ plugins: [plugin], skills: [], locale, t, token: "" });
      const plugins = refs.filter((ref: { kind: string }) => ref.kind === "plugin");
      assert.equal(plugins.length, 1);
      assert.equal(plugins[0].insertText, `@plugin/${current}(${expected})`);
      assert.deepEqual(refs.filter((ref: { kind: string }) => ref.kind === "skill"), []);
      assert.ok(filterComposerMentionReferences(refs, `plugin/${old}`).some((ref: { id: string }) => ref.id === current));
      assert.equal(pluginDisplayName({ ...plugin, id: old, source: "installed", name: "Custom name" }, t, locale), "Custom name");
      assert.equal(pluginSkillDisplayName("custom", { id: old, name: "Custom skill" }, t), "Custom skill");
    }
    assert.equal(renderToStaticMarkup(createElement(BuiltinPluginIcon, { pluginID: old })), renderToStaticMarkup(createElement(BuiltinPluginIcon, { pluginID: current })));
    assert.equal(JSON.stringify(plugin), original, "display/search must not mutate metadata");
  });
}

test("unrelated identities and the oldest Studio alias remain well-defined", () => {
  assert.equal(currentPluginID("studio"), "artifact");
  for (const id of ["widget-authoring", "widget-interaction", "browser", "computer-use", "capture", "skill-authoring", "plugin-authoring", "custom", "constructor", "toString"]) assert.equal(currentPluginID(id), id);
});
