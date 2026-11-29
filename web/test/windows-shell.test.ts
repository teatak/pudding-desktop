import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const shell = await server.ssrLoadModule("/src/state/shell.ts");
after(() => server.close());

test("Windows shell persists across navigation without changing Mac or browser mode", () => {
  const prior = ["window", "document", "sessionStorage"].map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  const storage = new Map<string, string>();
  const root = { dataset: {} as Record<string, string> };
  const browser = { location: new URL("http://localhost/?shell=electron-windows"),
    history: { state: {}, replaceState: (_state: unknown, _title: string, url: string) => {
      browser.location = new URL(url, browser.location);
    } } };
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: root } });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } });
  try {
    shell.initShellMode();
    assert.equal(shell.isWindowsShell(), true);
    assert.equal(shell.isElectronShell(), true);
    assert.equal(browser.location.search, "");
    shell.initShellMode();
    assert.equal(root.dataset.shell, "electron-windows");
    root.dataset.shell = "electron-mac";
    assert.equal(shell.isWindowsShell(), false);
    assert.equal(shell.isElectronShell(), true);
    delete root.dataset.shell;
    assert.equal(shell.isWindowsShell(), false);
    assert.equal(shell.isElectronShell(), false);
  } finally {
    ["window", "document", "sessionStorage"].forEach((key, index) => {
      if (prior[index]) Object.defineProperty(globalThis, key, prior[index]!);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
});
