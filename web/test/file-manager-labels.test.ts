import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { fileManagerLabels } = await server.ssrLoadModule("/src/lib/fileManager.ts");
const document = { documentElement: { dataset: { shell: "" } } };
Object.defineProperty(globalThis, "document", { value: document, configurable: true });
for (const [locale, windows, other] of [["zh-CN", "文件资源管理器", "文件管理器"], ["zh-TW", "檔案總管", "檔案管理員"], ["en", "File Explorer", "file manager"]]) {
  for (const [shell, expected] of [["electron-windows", windows], ["electron-mac", "Finder"], ["electron", other]]) {
    test(`${locale}: ${shell} uses the platform file manager in menus and errors`, () => {
      document.documentElement.dataset.shell = shell;
      const labels = fileManagerLabels((key: string, values?: Record<string, string | number>) => translate(key, values, locale));
      for (const label of Object.values(labels) as string[]) {
        assert.ok(label.includes(expected), label);
        assert.ok(!label.includes("{"), "all translation parameters resolved");
        if (shell !== "electron-mac") assert.ok(!label.includes("Finder"), label);
      }
    });
  }
}
