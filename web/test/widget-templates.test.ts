import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { widgetTemplateFiles, widgetTemplateIDs, isNewWidgetDraftTarget, newWidgetDraftTarget } from "../src/studio/templates.ts";

const require = createRequire(import.meta.url);
const { compileWidget } = require("../../electron/widget-build.cjs") as {
  compileWidget: (request: { files: Record<string, string>; revisionHash: string }) => Promise<{ ok: boolean; diagnostics: { message: string }[] }>;
};

test("widget starters compile in the actual runtime without fabricated business data", async () => {
  for (const template of widgetTemplateIDs) {
    const files = widgetTemplateFiles(template);
    const manifest = JSON.parse(files["widget.json"]);
    assert.deepEqual(manifest.sources, {});
    assert.deepEqual(manifest.operations, {});
    const result = await compileWidget({ files, revisionHash: "a".repeat(64) });
    assert.equal(result.ok, true, `${template}: ${JSON.stringify(result.diagnostics)}`);
  }
});

test("each starter has an isolated unsent widget draft target", () => {
  for (const template of widgetTemplateIDs) {
    assert.equal(isNewWidgetDraftTarget(newWidgetDraftTarget(template)), true);
  }
  assert.equal(isNewWidgetDraftTarget(newWidgetDraftTarget()), true);
  assert.equal(isNewWidgetDraftTarget("widget_existing"), false);
});
