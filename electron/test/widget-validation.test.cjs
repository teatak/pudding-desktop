const test = require('node:test');
const assert = require('node:assert/strict');
const { z, toJSONSchema } = require('../../web/node_modules/zod');
const { formatWidgetValidationError } = require('../widget-validation.cjs');

const pitch = z.number().min(20).max(10000).nullable();
const pattern = z.object({
  action: z.literal('setTrackPattern'),
  pitches: z.array(pitch).length(16),
  durations: z.array(z.number().int().min(1).max(32).nullable()).length(16).optional(),
}).strict();
const schema = z.object({ actions: z.array(z.discriminatedUnion('action', [
  pattern, z.object({ action: z.literal('setBpm'), bpm: z.number().int().min(60).max(180) }).strict(),
])) }).strict();
const describe = (definition, input, locale = 'en') => {
  const result = definition.safeParse(input);
  assert.equal(result.success, false);
  return formatWidgetValidationError(result.error, toJSONSchema(definition, { io: 'input' }), input, locale);
};

test('sixteen low and high pitches merge into one field with the complete allowed range', () => {
  const input = { actions: [{ action: 'setTrackPattern', pitches: Array.from({ length: 16 }, (_, i) => i % 2 ? -440 : 20000) }] };
  for (const locale of ['en', 'zh-CN', 'zh-TW']) {
    const message = describe(schema, input, locale);
    assert.match(message, /actions\[0\]\.pitches\[0–15\]/);
    assert.match(message, /16 /);
    assert.match(message, /20–10000/);
    assert.equal((message.match(/pitches/g) || []).length, 1);
    assert.doesNotMatch(message, /too_small|too_big|"code"|"path"|-440|20000/);
    assert.ok(message.length < 150);
  }
});

test('sparse element indices remain exact and different actions and constraints stay separate', () => {
  const pitches = Array(16).fill(440);
  for (const index of [0, 2, 8, 9, 10]) pitches[index] = -440;
  const message = describe(schema, { actions: [
    { action: 'setTrackPattern', pitches, durations: Array(16).fill(33) },
    { action: 'setTrackPattern', pitches: Array(16).fill(10001) },
  ] });
  assert.match(message, /actions\[0\]\.pitches\[0,2,8–10\] \(5 invalid items\)/);
  assert.match(message, /actions\[0\]\.durations\[0–15\].*integer \(1–32\)/);
  assert.match(message, /actions\[1\]\.pitches\[0–15\]/);
});

test('wrong array lengths, types, unknown keys and discriminators have readable constraints', () => {
  assert.match(describe(schema, { actions: [{ action: 'setTrackPattern', pitches: [440] }] }), /pitches: array \(length exactly 16\)/);
  assert.match(describe(z.object({ enabled: z.boolean() }), { enabled: 'yes' }), /enabled: boolean true\/false/);
  assert.match(describe(schema, { actions: [], forged: 'private value' }), /unsupported fields: forged/);
  const union = describe(schema, { actions: [{ action: 'unknown' }] });
  assert.match(union, /actions\[0\]\.action.*setTrackPattern.*setBpm/);
  assert.doesNotMatch(union, /invalid_union|No matching discriminator/);
});

test('missing required values and nonfinite numbers show field constraints without raw values', () => {
  const number = z.object({ pitch: z.number().min(20).max(10000) });
  for (const input of [{}, { pitch: NaN }, { pitch: Infinity }, { pitch: 'private value' }]) {
    const message = describe(number, input);
    assert.match(message, /pitch: finite number \(20–10000\)/);
    assert.doesNotMatch(message, /private value|NaN|Infinity|"code"/);
  }
});

test('local references, open bounds and record paths retain their schema constraints', () => {
  const definition = { type: 'object', properties: { values: { type: 'array', items: { $ref: '#/$defs/pitch' } } }, $defs: { pitch: { type: 'number', minimum: 20, maximum: 10000 } } };
  const message = formatWidgetValidationError({ issues: [{ code: 'too_small', path: ['values', 0], message: 'wrong' }] }, definition, { values: [-1] });
  assert.match(message, /values\[0\].*20–10000/);
  assert.match(describe(z.object({ ratio: z.number().gt(0).lt(1) }), { ratio: 2 }), /ratio: finite number \(> 0, < 1\)/);
  assert.match(describe(z.record(z.string(), z.number().min(1).max(5)), { 'track.with.dot': 0 }), /\["track.with.dot"\].*1–5/);
});

test('large error sets have explicit omissions and bounded output', () => {
  const fields = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['field_' + i, z.number().min(1).max(5)]));
  const input = Object.fromEntries(Object.keys(fields).map(key => [key, 0]));
  const message = describe(z.object(fields), input);
  assert.ok(message.length <= 1600);
  assert.match(message, /94 more error groups/);
  assert.match(message, /field_0.*1–5/);
  assert.doesNotMatch(message, /field_99/);
});

test('custom validation messages stay concise and ordinary business failures are not rewritten', () => {
  assert.equal(formatWidgetValidationError(new Error('Storage conflict'), undefined, {}), null);
  assert.equal(formatWidgetValidationError({ issues: [] }, undefined, {}), null);
  const custom = describe(z.object({ name: z.string().refine(() => false, 'Choose a unique name') }), { name: 'same' });
  assert.match(custom, /name: Choose a unique name/);
});

test('formatting retains string patterns, formats and numeric divisibility constraints', () => {
  assert.match(describe(z.object({ code: z.string().regex(/^[A-Z]{3}$/) }), { code: 'invalid' }), /code: string.*pattern=\^\[A-Z\]\{3\}\$/);
  assert.match(describe(z.object({ email: z.email() }), { email: 'invalid' }), /email: string.*format=email/);
  assert.match(describe(z.object({ count: z.number().multipleOf(4) }), { count: 3 }), /count: finite number.*multipleOf=4/);
});

test('Japanese and Korean validation errors retain published constraints', () => {
  const input = { actions: [{ action: 'setBpm', bpm: 30 }] };
  for (const [locale, title] of [['ja', '無効なパラメーター'], ['ko', '잘못된 매개변수'], ['es', 'Parámetros no válidos'], ['de', 'Ungültige Parameter'], ['fr', 'Paramètres non valides']]) {
    const message = describe(schema, input, locale);
    assert.ok(message.startsWith(title));
    assert.match(message, /actions\[0\]\.bpm/);
    assert.match(message, /60–180/);
  }
});
