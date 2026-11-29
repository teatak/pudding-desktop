import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();

test("system language updates immediately, respects manual overrides, and ignores stale native responses", async () => {
  const dom = new JSDOM("", { url: "http://localhost/?locale=zh-CN" });
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "window", { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  let systemLocale = "zh-TW";
  const nativeLocales: string[] = [];
  const bridge = {
    getSystemLocale: () => Promise.resolve(systemLocale),
    setLocale: async (locale: string) => { nativeLocales.push(locale); return locale; },
  };
  Object.assign(dom.window, { puddingElectronDesktop: bridge });
  dom.window.localStorage.setItem("pudding.locale", "en");
  const flush = () => new Promise(resolve => setImmediate(resolve));
  try {
    const { setLocale, startLocaleSync, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
    startLocaleSync();
    await flush();
    assert.equal(translate("language.label"), translate("language.label", "en"), "stored manual preference wins over launch/system");
    setLocale("system");
    await flush();
    assert.equal(translate("language.system"), translate("language.system", "zh-TW"));
    assert.equal(nativeLocales.at(-1), "zh-TW");
    assert.equal(dom.window.localStorage.getItem("pudding.locale"), "system");
    systemLocale = "zh-CN";
    dom.window.dispatchEvent(new dom.window.Event("focus"));
    await flush();
    assert.equal(translate("language.system"), translate("language.system", "zh-CN"));
    setLocale("en");
    dom.window.dispatchEvent(new dom.window.Event("languagechange"));
    await flush();
    assert.equal(translate("language.label"), translate("language.label", "en"), "manual language survives system changes");
    for (const language of ["ja", "ko", "es", "de", "fr"]) {
      systemLocale = language;
      setLocale("system");
      await flush();
      assert.equal(translate("language.label"), translate("language.label", language));
      assert.equal(nativeLocales.at(-1), language);
    }
    let resolveLocale!: (locale: string) => void;
    bridge.getSystemLocale = () => new Promise(resolve => { resolveLocale = resolve; });
    setLocale("system");
    setLocale("en");
    resolveLocale("zh-TW");
    await flush();
    assert.equal(translate("language.label"), translate("language.label", "en"), "pending system read cannot overwrite manual choice");
    Object.assign(dom.window, { puddingElectronDesktop: undefined });
    Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: "zh-MO" });
    setLocale("system");
    await flush();
    assert.equal(translate("language.system"), translate("language.system", "zh-TW"), "remote UI follows browser language");
    Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: "it-IT" });
    dom.window.dispatchEvent(new dom.window.Event("languagechange"));
    await flush();
    assert.equal(translate("language.label"), translate("language.label", "en"), "unsupported language falls back to English");
  } finally {
    dom.window.close();
    for (const [key, descriptor] of [["window", originalWindow], ["navigator", originalNavigator]] as const) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
