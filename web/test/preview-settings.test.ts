import test from "node:test";
import assert from "node:assert/strict";
import {
  SETTINGS_KEYS,
  boolSetting,
  settingsWithDefaults,
  editorTypographySettings,
} from "../src/lib/appSettings.ts";

test("editor line height follows font size and ignores retired fixed-height settings", () => {
  assert.equal(editorTypographySettings().resolvedLineHeight, 18);
  for (const fontSize of [10, 12, 14, 16, 20, 24]) {
    for (const legacyHeight of ["0", "20", "40"]) {
      const typography = editorTypographySettings({ editor_font_size: String(fontSize), editor_line_height: legacyHeight });
      assert.equal(typography.resolvedLineHeight, Math.round(fontSize * 1.5));
    }
  }
  assert.equal(editorTypographySettings({ editor_font_size: "invalid" }).resolvedLineHeight, 18);
});

test("developer approval diagnostics require explicit opt-in", () => {
  const key = SETTINGS_KEYS.developerApprovalDiagnostics;
  assert.equal(boolSetting(undefined, key), false);
  assert.equal(boolSetting({ [key]: "true" }, key), true);
  assert.equal(boolSetting({ [key]: "false" }, key), false);
});

test("catalog preview settings use canonical independent keys and default to stable only", () => {
  assert.equal(
    SETTINGS_KEYS.showPluginPreviewVersions,
    "show_plugin_preview_versions",
  );
  assert.equal(
    SETTINGS_KEYS.showWidgetPreviewVersions,
    "show_widget_preview_versions",
  );
  for (const key of [
    SETTINGS_KEYS.showPluginPreviewVersions,
    SETTINGS_KEYS.showWidgetPreviewVersions,
  ]) {
    assert.equal(boolSetting(undefined, key), false);
    assert.equal(boolSetting({ [key]: "true" }, key), true);
    assert.equal(boolSetting({ [key]: "false" }, key), false);
  }
  const settings = settingsWithDefaults({
    show_plugin_preview_versions: "true",
  });
  assert.equal(
    boolSetting(settings, SETTINGS_KEYS.showWidgetPreviewVersions),
    false,
  );
  assert.equal(
    boolSetting(settings, SETTINGS_KEYS.showPluginPreviewVersions),
    true,
  );
});

test("tool result text defaults on while honoring an explicit opt-out", () => {
  const key = SETTINGS_KEYS.toolOutputTextEnabled;
  assert.equal(boolSetting(undefined, key), true);
  assert.equal(boolSetting({ [key]: "false" }, key), false);
  assert.equal(boolSetting({ [key]: "true" }, key), true);
});
