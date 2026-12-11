import assert from "node:assert/strict";
import { test } from "node:test";
import { createJSONStorage } from "zustand/middleware";
import { HALLOWEEN_APPEARANCE, CHRISTMAS_APPEARANCE, SPRING_FESTIVAL_APPEARANCE, assistantSeason, composerSeason, wearsSeasonalOutfit } from "../src/lib/assistantSeasonal.ts";

test("seasonal reminders follow local dates, expire after the holiday and renew each year", () => {
  for (const date of [new Date(2026,9,25,23,59,59),new Date(2026,10,1),new Date(2026,11,19,23,59,59),new Date(2026,11,26)]) assert.equal(assistantSeason(date),null);
  for (const date of [new Date(2026,9,26),new Date(2026,9,31,23,59,59)]) assert.deepEqual(assistantSeason(date),{holiday:"halloween",year:2026});
  for (const date of [new Date(2026,11,20),new Date(2026,11,25,23,59,59)]) assert.deepEqual(assistantSeason(date),{holiday:"christmas",year:2026});
  assert.deepEqual(assistantSeason(new Date(2027,11,20)),{holiday:"christmas",year:2027});
});

test("only a complete matching outfit suppresses that holiday suggestion", () => {
  assert.equal(wearsSeasonalOutfit(SPRING_FESTIVAL_APPEARANCE,"springFestival"),true);
  assert.equal(wearsSeasonalOutfit({...SPRING_FESTIVAL_APPEARANCE,arms:"classic"},"springFestival"),false);
  assert.equal(wearsSeasonalOutfit(CHRISTMAS_APPEARANCE,"springFestival"),false);
  assert.equal(wearsSeasonalOutfit(HALLOWEEN_APPEARANCE,"halloween"),true);
  assert.equal(wearsSeasonalOutfit(CHRISTMAS_APPEARANCE,"christmas"),true);
  assert.equal(wearsSeasonalOutfit(CHRISTMAS_APPEARANCE,"halloween"),false);
  assert.equal(wearsSeasonalOutfit({...CHRISTMAS_APPEARANCE,headwear:"none"},"christmas"),false);
});

test("Halloween pairs the hexagon body with wings as backwear and separate claws", () => {
  assert.equal(HALLOWEEN_APPEARANCE.body, "hexagon");
  assert.equal(HALLOWEEN_APPEARANCE.backwear, "wings");
  assert.equal(HALLOWEEN_APPEARANCE.arms, "claw");
  assert.equal(wearsSeasonalOutfit({ ...HALLOWEEN_APPEARANCE, backwear: "none" }, "halloween"), false);
  assert.equal(wearsSeasonalOutfit({ ...HALLOWEEN_APPEARANCE, body: "pudding", arms: "wings" }, "halloween"), false);
});

test("existing Halloween dismissals migrate; Christmas decisions persist independently", async () => {
  const values=new Map([["pudding-assistant-halloween",JSON.stringify({state:{dismissedYearBySession:{assistant:2026}},version:0})]]);
  Object.defineProperty(globalThis,"window",{configurable:true,value:{localStorage:{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)}}});
  try {
    const {useAssistantSeasonalStore:store}=await import("../src/state/assistantSeasonalStore.ts");
    store.persist.setOptions({ storage: createJSONStorage(() => window.localStorage) });
    await store.persist.rehydrate();
    assert.equal(store.getState().dismissedYears.halloween.assistant,2026);
    assert.equal(store.getState().dismissedYears.christmas.assistant,undefined);
    store.getState().dismiss("christmas","assistant",2026);
    store.getState().dismiss("halloween","assistant",2027);
    await store.persist.rehydrate();
    assert.equal(store.getState().dismissedYears.halloween.assistant,2027);
    assert.equal(store.getState().dismissedYears.christmas.assistant,2026);
  } finally { Reflect.deleteProperty(globalThis,"window"); }
});

// Hong Kong Observatory Gregorian–Lunar conversion tables:
// https://www.hko.gov.hk/en/gts/time/calendar/pdf/files/2026e.pdf
// https://www.hko.gov.hk/en/gts/time/calendar/pdf/files/2027e.pdf
// 2027 catches the one-day drift in some system Intl Chinese calendars.
test("Spring Festival runs from five days before Eve through lunar day five", () => {
  for (const [year, month, day] of [[2025,1,29],[2026,2,17],[2027,2,6],[2028,1,26]]) {
    assert.equal(assistantSeason(new Date(year,month-1,day-7,23,59,59)),null);
    for(let offset=-6;offset<=4;offset++) {
      for (const hour of [0,12,23]) assert.deepEqual(assistantSeason(new Date(year,month-1,day+offset,hour)),{holiday:"springFestival",year});
    }
    assert.equal(assistantSeason(new Date(year,month-1,day+5)),null);
  }
  assert.equal(assistantSeason(new Date(2026,5,17)),null);
});

test("version 1 holiday dismissals survive Spring Festival migration and remain independent", async () => {
  const values=new Map([["pudding-assistant-halloween",JSON.stringify({state:{dismissedYears:{halloween:{assistant:2026},christmas:{assistant:2026}}},version:1})]]);
  Object.defineProperty(globalThis,"window",{configurable:true,value:{localStorage:{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)}}});
  try {
    const {useAssistantSeasonalStore:store}=await import("../src/state/assistantSeasonalStore.ts");
    store.persist.setOptions({ storage: createJSONStorage(() => window.localStorage) });
    await store.persist.rehydrate();
    assert.deepEqual(store.getState().dismissedYears,{halloween:{assistant:2026},christmas:{assistant:2026},springFestival:{}});
    store.getState().dismiss("springFestival","assistant",2027);
    await store.persist.rehydrate();
    assert.deepEqual(store.getState().dismissedYears,{halloween:{assistant:2026},christmas:{assistant:2026},springFestival:{assistant:2027}});
  } finally { Reflect.deleteProperty(globalThis,"window"); }
});

test("Christmas composer decor activates only during the Christmas window", () => {
  for (const date of [new Date(2026, 10, 30, 23, 59, 59), new Date(2026, 9, 31), new Date(2026, 1, 17)]) {
    assert.equal(composerSeason(date), null);
  }
  for (const date of [new Date(2026, 11, 1), new Date(2026, 11, 11, 12), new Date(2026, 11, 25, 23, 59, 59)]) {
    assert.deepEqual(composerSeason(date), { holiday: "christmas", year: 2026 });
  }
});

test("the composer displays the incoming year from December 26 through January 3", () => {
  for (const year of [2027, 2028]) {
    const newYear = { holiday: "newYear", year };
    assert.deepEqual(composerSeason(new Date(year - 1, 11, 26)), newYear);
    assert.deepEqual(composerSeason(new Date(year - 1, 11, 31, 23, 59, 59)), newYear);
    assert.deepEqual(composerSeason(new Date(year, 0, 1)), newYear);
    assert.deepEqual(composerSeason(new Date(year, 0, 3, 23, 59, 59)), newYear);
    assert.equal(composerSeason(new Date(year, 0, 4)), null);
  }
});

test("seasonal decor preference defaults to enabled and persists toggling off and back on", async () => {
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    },
  });
  try {
    const { useSeasonalDecorStore: store } = await import("../src/state/seasonalDecorStore.ts");
    store.persist.setOptions({ storage: createJSONStorage(() => window.localStorage) });
    await store.persist.rehydrate();
    assert.equal(store.getState().enabled, true);

    store.getState().setEnabled(false);
    await store.persist.rehydrate();
    assert.equal(store.getState().enabled, false);

    store.getState().setEnabled(true);
    await store.persist.rehydrate();
    assert.equal(store.getState().enabled, true);
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
});
