import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { supportedLocales, detectLocale, normalizeLocale } = await server.ssrLoadModule('/src/i18n/locales.ts');
const dictionaries: Record<string, Record<string, string>> = {};
for (const locale of supportedLocales) {
  dictionaries[locale] = (await server.ssrLoadModule(`/src/i18n/locales/${locale}/index.ts`)).default;
}
const placeholders = (text: string) => [...text.matchAll(/\{[A-Za-z][A-Za-z0-9_]*\}/g)].map(match => match[0]).sort();

test('voice messages distinguish unsupported platforms from disabled ASR', () => {
  for (const locale of supportedLocales) {
    assert.notEqual(dictionaries[locale]['voice.platformUnsupported'], dictionaries[locale]['voice.runtimeDisabled'], locale);
  }
});

test('all registered languages have complete keys and matching interpolation variables', () => {
  const keys = Object.keys(dictionaries.en).sort();
  for (const locale of supportedLocales) {
    assert.deepEqual(Object.keys(dictionaries[locale]).sort(), keys, `${locale}: translation keys`);
    for (const key of keys) {
      const value = dictionaries[locale][key];
      assert.ok(value.trim(), `${locale}/${key}: empty translation`);
      assert.doesNotMatch(value, /⁇|<unk>|\ufffd/, `${locale}/${key}: invalid translation token`);
      assert.deepEqual(placeholders(value), placeholders(dictionaries.en[key]), `${locale}/${key}: variables`);
    }
  }
});

test('auto-compaction settings identify each provider and keep the AGY examples', () => {
  for (const locale of supportedLocales) {
    const messages = dictionaries[locale];
    assert.match(messages['settings.general.autoThreshold'], /API/, locale);
    assert.match(messages['settings.general.agyAutoThreshold'], /Antigravity/, locale);
    assert.match(messages['settings.general.agyAutoThresholdDesc'], /\{examples\}/, locale);
  }
});

test('translations preserve executable examples, paths and technical identifiers', () => {
  // These fragments must remain usable when copied or sent to the model.
  // Ordinary prose and localized labels are deliberately not compared.
  const literalPattern = /https?:\/\/[^\s"<>]+|file:\/\/\/|<home>\/[^\s，。]+|\b[a-z]+(?:_[a-z]+)+\b|\b(?:mcpServers|plugin\.yaml|pudding-relay|KEY=value|Header-Name=value|YYYY-MM-DD)\b|winget install --id Microsoft\.PowerShell --source winget/g;
  for (const [key, source] of Object.entries(dictionaries.en)) {
    const literals = [...source.matchAll(literalPattern)].map(match => match[0].replace(/[.,;:]$/, ''));
    for (const locale of supportedLocales) {
      for (const literal of literals) {
        assert.ok(dictionaries[locale][key].includes(literal), `${locale}/${key}: missing literal ${literal}`);
      }
    }
  }
});

test('language detection handles regions, scripts and unsupported languages consistently', () => {
  for (const [input, expected] of [['ja-JP', 'ja'], ['ko_KR', 'ko'], ['en-GB', 'en'], ['zh-Hant-HK', 'zh-TW'], ['zh-MO', 'zh-TW'], ['zh-SG', 'zh-CN'], ['es-MX', 'es'], ['es-419', 'es'], ['de-AT', 'de'], ['fr-CA', 'fr'], ['it-IT', 'en']]) {
    assert.equal(detectLocale(input), expected);
  }
  assert.equal(normalizeLocale('ja'), 'ja');
  assert.equal(normalizeLocale('ko'), 'ko');
  assert.equal(normalizeLocale('system'), null);
  assert.equal(normalizeLocale('toString'), null);
});
