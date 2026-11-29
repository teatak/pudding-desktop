import assert from "node:assert/strict";
import { test } from "node:test";
import { assistantTaskPreview } from "../src/lib/assistantTaskPreview.ts";

test("task preview removes Markdown while preserving readable weather and table values", () => {
  assert.equal(assistantTaskPreview(`## 珠海天气简报

**当前**
- 气温 **27.6°C**，体感 30.2°C
- 天气：大部晴朗

| 日期 | 天气 | 降水概率 |
| --- | :---: | ---: |
| 今天 | 晴 | 2% |

> 建议：注意防晒。`), "珠海天气简报 当前 气温 27.6°C，体感 30.2°C 天气：大部晴朗 日期 · 天气 · 降水概率 今天 · 晴 · 2% 建议：注意防晒。");
});

test("task preview keeps labels and inline code without exposing destinations or reference definitions", () => {
  assert.equal(assistantTaskPreview("[报告](https://example.com/report) ![图表](https://example.com/chart.png) `file_name.ts` ~~旧结论~~ [来源][ref]\n\n[ref]: https://example.com/source"), "报告 图表 file_name.ts 旧结论 来源");
});

test("task preview preserves literal punctuation and does not render HTML", () => {
  assert.equal(assistantTaskPreview("<b>完成</b> &amp; 2 * 3 = 6，a_b，\\*字面星号\\*\n\n<script>alert('bad')</script>"), "完成 & 2 * 3 = 6，a_b，*字面星号*");
  assert.equal(assistantTaskPreview("- [x] 已完成\n- [ ] 待处理\n\n```txt\ncode_value\n```"), "已完成 待处理 code_value");
});

test("task previews stay short across languages without splitting emoji or altering the source", () => {
  const source = "**" + "晴🌤".repeat(100) + "**";
  const result = assistantTaskPreview(source);
  assert.equal(Array.from(result).length, 120);
  assert.equal(result, Array.from("晴🌤".repeat(100)).slice(0, 119).join("") + "…");
  assert.equal(source, "**" + "晴🌤".repeat(100) + "**");
  assert.equal(assistantTaskPreview("a".repeat(120)), "a".repeat(120));
});

test("empty or formatting-only results do not produce an empty preview row", () => {
  for (const source of ["", "  \n\n", "---", "<!-- comment -->"]) assert.equal(assistantTaskPreview(source), "");
});
