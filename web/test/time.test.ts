import assert from "node:assert/strict";
import { test } from "node:test";

import { formatMessageTime, formatRelative } from "../src/lib/time.ts";

const now = new Date(2026, 9, 3, 12);
const localTime = (year: number, month: number, day: number, hour = 9, minute = 20) =>
  new Date(year, month - 1, day, hour, minute).toISOString();

test("message timestamps show only time today, including midnight", () => {
  assert.equal(formatMessageTime(localTime(2026, 10, 3), "zh-CN", now), "09:20");
  assert.equal(formatMessageTime(localTime(2026, 10, 3, 0, 0), "zh-CN", now), "00:00");
});

test("yesterday follows calendar dates rather than elapsed hours", () => {
  assert.equal(formatMessageTime(localTime(2026, 10, 2, 23, 59), "zh-CN", new Date(2026, 9, 3, 0, 1)), "昨天 23:59");
  assert.equal(formatMessageTime(localTime(2026, 10, 2, 0, 1), "zh-CN", new Date(2026, 9, 3, 23, 59)), "昨天 00:01");
});

test("two through six days ago use weekdays, including across calendar weeks", () => {
  assert.equal(formatMessageTime(localTime(2026, 10, 1), "zh-CN", now), "周四 09:20");
  assert.equal(formatMessageTime(localTime(2026, 9, 27), "zh-CN", now), "周日 09:20");
});

test("seven days ago and older messages in the same year include month and day", () => {
  assert.equal(formatMessageTime(localTime(2026, 9, 26), "zh-CN", now), "9月26日 09:20");
  assert.equal(formatMessageTime(localTime(2026, 9, 12), "zh-CN", now), "9月12日 09:20");
  assert.equal(formatMessageTime(localTime(2026, 1, 1), "zh-CN", now), "1月1日 09:20");
});

test("older messages from another year include the year before 365 days elapse", () => {
  assert.equal(formatMessageTime(localTime(2025, 12, 31), "zh-CN", new Date(2026, 0, 7, 12)), "2025年12月31日 09:20");
  assert.equal(formatMessageTime(localTime(2024, 10, 3), "zh-CN", now), "2024年10月3日 09:20");
});

test("recent calendar dates retain yesterday and weekday labels across New Year", () => {
  const january = new Date(2026, 0, 1, 12);
  assert.equal(formatMessageTime(localTime(2025, 12, 31), "zh-CN", january), "昨天 09:20");
  assert.equal(formatMessageTime(localTime(2025, 12, 30), "zh-CN", january), "周二 09:20");
});

test("date labels use the app locale and retain 24-hour time", () => {
  assert.equal(formatMessageTime(localTime(2026, 10, 1), "zh-TW", now), "週四 09:20");
  assert.equal(formatMessageTime(localTime(2026, 10, 2), "en", now), "yesterday 09:20");
  assert.equal(formatMessageTime(localTime(2026, 10, 1), "en", now), "Thu 09:20");
  assert.equal(formatMessageTime(localTime(2026, 9, 12), "en", now), "Sep 12 09:20");
  assert.equal(formatMessageTime(localTime(2025, 12, 31), "en", now), "Dec 31, 2025 09:20");
});

test("invalid timestamps stay empty and future dates do not appear as past weekdays", () => {
  assert.equal(formatMessageTime("not-a-date", "zh-CN", now), "");
  assert.equal(formatMessageTime("", "zh-CN", now), "");
  assert.equal(formatMessageTime(localTime(2026, 10, 4), "zh-CN", now), "10月4日 09:20");
  assert.equal(formatMessageTime(localTime(2027, 1, 1), "zh-CN", now), "2027年1月1日 09:20");
});

test("the default reference date is the current clock", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: now.valueOf() });
  assert.equal(formatMessageTime(localTime(2026, 10, 2), "zh-CN"), "昨天 09:20");
});

test("UTC timestamps are categorized using the local timezone", (t) => {
  const previous = process.env.TZ;
  t.after(() => { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; });
  process.env.TZ = "Asia/Singapore";
  assert.equal(formatMessageTime("2026-10-02T17:20:00Z", "zh-CN", new Date("2026-10-02T18:00:00Z")), "01:20");
  assert.equal(formatMessageTime("2026-10-02T15:59:00Z", "zh-CN", new Date("2026-10-02T16:01:00Z")), "昨天 23:59");
});

test("spring and fall daylight-saving transitions do not change calendar-day boundaries", (t) => {
  const previous = process.env.TZ;
  t.after(() => { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; });
  process.env.TZ = "America/New_York";
  assert.equal(formatMessageTime("2026-03-07T23:50:00-05:00", "en", new Date("2026-03-09T00:10:00-04:00")), "Sat 23:50");
  assert.equal(formatMessageTime("2026-11-01T00:05:00-04:00", "en", new Date("2026-11-02T00:10:00-05:00")), "yesterday 00:05");
  assert.equal(formatMessageTime("2026-10-27T23:50:00-04:00", "en", new Date("2026-11-03T00:10:00-05:00")), "Oct 27 23:50");
});

test("sidebar relative timestamps keep their existing compact format", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: now.valueOf() });
  assert.equal(formatRelative(new Date(now.valueOf() - 3_600_000).toISOString(), "zh-CN"), "1时");
  assert.equal(formatRelative(new Date(now.valueOf() - 86_400_000).toISOString(), "zh-CN"), "1天");
});

test("Japanese and Korean conversation timestamps use localized compact units", () => {
  const originalNow = Date.now;
  Date.now = () => now.valueOf();
  try {
    for (const [locale, hour, day] of [["ja", "1時間", "1日"], ["ko", "1시간", "1일"]]) {
      assert.equal(formatRelative(new Date(now.valueOf() - 3_600_000).toISOString(), locale), hour);
      assert.equal(formatRelative(new Date(now.valueOf() - 86_400_000).toISOString(), locale), day);
    }
  } finally {
    Date.now = originalNow;
  }
});

test("Spanish, German and French compact timestamps use localized units", () => {
  const originalNow = Date.now;
  Date.now = () => now.valueOf();
  try {
    for (const [locale, current, minute, day] of [["es", "ahora", "1 min", "7 d"], ["de", "jetzt", "1 Min.", "7 T."], ["fr", "maint.", "1 min", "7 j"]]) {
      assert.equal(formatRelative(now.toISOString(), locale), current);
      assert.equal(formatRelative(new Date(now.valueOf() - 60_000).toISOString(), locale), minute);
      assert.equal(formatRelative(new Date(now.valueOf() - 7 * 86_400_000).toISOString(), locale), day);
    }
  } finally {
    Date.now = originalNow;
  }
});
