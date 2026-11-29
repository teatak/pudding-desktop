const registry = require("./locales.json");
const nativeMessages = Object.fromEntries(Object.keys(registry).map(locale => [locale, require(`./locales/${locale}.json`)]));

function normalizeNativeLocale(value) {
  const locale = String(value || "").trim().replaceAll("_", "-").toLowerCase();
  return Object.keys(registry).find(key => registry[key].prefixes.some(prefix => locale === prefix || locale.startsWith(prefix + "-"))) || "en";
}

function nativeText(locale, key, values = {}) {
  const normalized = normalizeNativeLocale(locale);
  let text = nativeMessages[normalized]?.[key] || nativeMessages.en[key] || key;
  for (const [name, value] of Object.entries(values)) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

module.exports = { nativeText, normalizeNativeLocale };
