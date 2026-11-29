import assert from "node:assert/strict";
import test from "node:test";
import { studioItemDisplayName } from "../src/studio/itemDisplayName.ts";
const titles = { en: "Sticky Notes", "zh-CN": "便签", "zh-TW": "便利貼" };
const installed = { kind: "widget", name: "Sticky Notes", origin: { copy: false, titles } };
test("installed names follow all three languages without changing stored identity", () => {
  for (const locale of ["en", "zh-CN", "zh-TW"] as const) {
    assert.equal(studioItemDisplayName(installed, locale), titles[locale]);
    assert.equal(studioItemDisplayName({ ...installed, name: "便签" }, locale), titles[locale]);
    assert.equal(studioItemDisplayName({ ...installed, name: undefined, title: "Sticky Notes" }, locale), titles[locale]);
  }
  assert.equal(installed.name, "Sticky Notes");
});
test("custom names, authored widgets, copies and legacy installs keep their names", () => {
  for (const item of [
    { ...installed, name: "My notes" },
    { ...installed, origin: { ...installed.origin, copy: true } },
    { ...installed, origin: undefined },
    { ...installed, origin: { copy: false } },
    { ...installed, kind: "page" },
  ]) assert.equal(studioItemDisplayName(item, "zh-CN"), item.name);
  assert.equal(studioItemDisplayName({ ...installed, origin: { copy: false, titles: { en: 'Sticky Notes' } } }, "zh-TW"), 'Sticky Notes');
});
