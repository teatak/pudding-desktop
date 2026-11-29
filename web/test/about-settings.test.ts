import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { AboutSettings } = await server.ssrLoadModule("/src/components/settings/AboutSettings.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { supportedLocales } = await server.ssrLoadModule("/src/i18n/locales.ts");
const daemonInfo = { sections: [
  { id: "version", title: "Version", rows: [{ key: "daemon", value: "core-0.9.0" }] },
  { id: "asr", title: "ASR", rows: [{ key: "engine", value: "voice-runtime" }] },
] };

test("about shows the desktop App version independently of the daemon version in every language", t => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    localStorage: { setItem() {} },
    puddingElectronDesktop: { getAppVersion: async () => "1.2.3-preview.4" },
  } });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "window", prior);
    else Reflect.deleteProperty(globalThis, "window");
  });
  for (const locale of supportedLocales) {
    setLocale(locale);
    const client = new QueryClient();
    client.setQueryData(queryKeys.desktopAbout(), daemonInfo);
    client.setQueryData(queryKeys.desktopAppVersion(), "1.2.3-preview.4");
    const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AboutSettings, { token: "fixture" })));
    const dom = new JSDOM(html);
    try {
      const rows = [...dom.window.document.querySelectorAll("dt")].map(label => [label.textContent, label.nextElementSibling?.textContent]);
      assert.deepEqual(rows, [[translate("settings.about.appVersion", locale), "1.2.3-preview.4"], ["daemon", "core-0.9.0"]], `${locale}: app and daemon versions remain distinct; voice internals stay hidden`);
    }
    finally { dom.window.close(); }
    client.clear();
  }
});

test("about without the desktop bridge keeps daemon details without inventing an App version", () => {
  setLocale("en");
  const client = new QueryClient();
  client.setQueryData(queryKeys.desktopAbout(), daemonInfo);
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(AboutSettings, { token: "fixture" })));
  const dom = new JSDOM(html);
  try {
    assert.deepEqual([...dom.window.document.querySelectorAll("dd")].map(value => value.textContent), ["core-0.9.0"]);
  } finally { dom.window.close(); }
  client.clear();
});
