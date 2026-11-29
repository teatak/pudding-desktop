const assert = require("node:assert/strict");
const test = require("node:test");

const { nativeText, normalizeNativeLocale } = require("../native-i18n.cjs");

test("normalizes supported native locales", () => {
  assert.equal(normalizeNativeLocale("zh-CN"), "zh-CN");
  assert.equal(normalizeNativeLocale("zh_Hant_HK"), "zh-TW");
  assert.equal(normalizeNativeLocale("en-US"), "en");
  assert.equal(normalizeNativeLocale("ja-JP"), "ja");
  assert.equal(normalizeNativeLocale("ko_KR"), "ko");
  assert.equal(normalizeNativeLocale("es-MX"), "es");
  assert.equal(normalizeNativeLocale("de-AT"), "de");
  assert.equal(normalizeNativeLocale("fr-CA"), "fr");
  assert.equal(normalizeNativeLocale("it-IT"), "en");
});

test("translates and interpolates native menu labels", () => {
  assert.equal(nativeText("zh-CN", "appName"), "Pudding");
  assert.equal(nativeText("zh-CN", "openApp", { app: nativeText("zh-CN", "appName") }), "打开 Pudding");
  assert.equal(nativeText("en", "openApp", { app: "Pudding" }), "Open Pudding");
  assert.equal(nativeText("zh-TW", "quitApp", { app: nativeText("zh-TW", "appName") }), "結束 Pudding");
  assert.equal(nativeText("en", "about", { app: "Pudding" }), "About Pudding");
  assert.equal(nativeText("zh-CN", "restartToUpdate"), "重新启动以更新");
  assert.equal(nativeText("en", "downloadLatest"), "Download Latest Version…");
});

test("unconfigured installers explain manual updates in every supported locale", () => {
  assert.match(nativeText("zh-CN", "updatesUnavailableMessage"), /手动安装/);
  assert.match(nativeText("zh-TW", "updatesUnavailableMessage"), /手動安裝/);
  assert.match(nativeText("en", "updatesUnavailableMessage"), /manually/);
  assert.match(nativeText("zh-CN", "updatesStoreMessage"), /Microsoft Store/);
  assert.match(nativeText("zh-TW", "updatesStoreTitle"), /Microsoft Store/);
  assert.match(nativeText("en", "updatesStoreMessage"), /Microsoft Store/);
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    assert.notEqual(nativeText(locale, "updatesUnavailableTitle"), "updatesUnavailableTitle");
  }
});


test("native languages have complete keys and matching placeholders", () => {
  const registry = require("../locales.json");
  const en = require("../locales/en.json");
  const variables = text => [...text.matchAll(/\{[A-Za-z][A-Za-z0-9_]*\}/g)].map(m => m[0]).sort();
  for (const locale of Object.keys(registry)) {
    const messages = require(`../locales/${locale}.json`);
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(en).sort(), locale);
    for (const key of Object.keys(en)) {
      assert.ok(messages[key].trim(), `${locale}/${key}`);
      assert.deepEqual(variables(messages[key]), variables(en[key]), `${locale}/${key}`);
    }
  }
});
