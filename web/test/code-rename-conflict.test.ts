import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { CodeToolDetails } = await server.ssrLoadModule("/src/components/transcript/CodeToolDetails.tsx");
const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");

for (const [locale, expected] of [
  ["zh-CN", "文件已变化，重命名已停止。已保留你的修改"],
  ["zh-TW", "檔案已變更，重新命名已停止。已保留你的修改"],
  ["en", "Files changed, so the rename was stopped. Your changes were preserved."],
]) {
  test(`${locale}: a rename conflict explains that saved code was preserved`, () => {
    setLocale(locale);
    const html = renderToStaticMarkup(createElement(CodeToolDetails, {
      name: "builtin_code_rename", args: { new_name: "Renamed" },
      result: { ok: false, reason: "rename_conflict", detail: "internal path and conflict details" },
    }));
    assert.ok(html.includes(expected), html);
    assert.ok(!html.includes("internal path and conflict details"));
    assert.ok(!html.includes("rename_conflict"));
  });
}
