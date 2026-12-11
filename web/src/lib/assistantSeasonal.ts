import { Lunar } from "lunar-typescript";
import type { AssistantAppearance } from "@/api/assistant";

export const HALLOWEEN_APPEARANCE: AssistantAppearance = {
  version: 1,
  palette: "crimson", body: "hexagon", eyes: "mischief", mouth: "fangs",
  headwear: "horns", arms: "claw", backwear: "wings", eyewear: "domino", faceSticker: "flames",
};

export const CHRISTMAS_APPEARANCE: AssistantAppearance = {
  version: 1,
  palette: "apricot", body: "plump", eyes: "jolly", mouth: "laugh",
  headwear: "santa", arms: "santa", backwear: "none", eyewear: "halfmoon", faceSticker: "beard",
};

export const SPRING_FESTIVAL_APPEARANCE: AssistantAppearance = {
  version: 1,
  palette: "apricot", body: "classic", eyes: "curved", mouth: "grin",
  headwear: "tang", arms: "greeting", backwear: "none", eyewear: "none", faceSticker: "papercut",
};

export const SEASONAL_OUTFITS = {
  springFestival: { appearance: SPRING_FESTIVAL_APPEARANCE, emoji: "🧧" },
  halloween: { appearance: HALLOWEEN_APPEARANCE, emoji: "🎃" },
  christmas: { appearance: CHRISTMAS_APPEARANCE, emoji: "🎄" },
};
export type AssistantHoliday = keyof typeof SEASONAL_OUTFITS;
export type SeasonalEvent = { holiday: AssistantHoliday; year: number };

const springFestivalDays = new Map<number, number>();

function daysFromSpringFestival(date: Date) {
  const year = date.getFullYear();
  let firstDay = springFestivalDays.get(year);
  if (firstDay === undefined) {
    const solar = Lunar.fromYmd(year, 1, 1).getSolar();
    firstDay = Date.UTC(year, solar.getMonth() - 1, solar.getDay());
    springFestivalDays.set(year, firstDay);
  }
  // Compare local calendar dates as UTC day numbers, independent of DST or time of day.
  return (Date.UTC(year, date.getMonth(), date.getDate()) - firstDay) / 86_400_000;
}

export function assistantSeason(date: Date): SeasonalEvent | null {
  const month = date.getMonth();
  const day = date.getDate();
  const year = date.getFullYear();
  if (month <= 1) {
    const offset = daysFromSpringFestival(date);
    // Five days before New Year's Eve = six days before the first lunar day.
    if (offset >= -6 && offset <= 4) return { holiday: "springFestival", year };
  }
  if (month === 9 && day >= 26) return { holiday: "halloween", year };
  if (month === 11 && day >= 20 && day <= 25) return { holiday: "christmas", year };
  return null;
}

export function wearsSeasonalOutfit(appearance: AssistantAppearance, holiday: AssistantHoliday) {
  const outfit = SEASONAL_OUTFITS[holiday].appearance;
  return (Object.keys(outfit) as (keyof AssistantAppearance)[]).every(key => appearance[key] === outfit[key]);
}

type ComposerSeason = { holiday: "christmas" | "newYear"; year: number };

export function composerSeason(date: Date = new Date()): ComposerSeason | null {
  const month = date.getMonth();
  const day = date.getDate();
  const year = date.getFullYear();
  if (month === 0 && day <= 3) return { holiday: "newYear", year };
  if (month === 11 && day >= 26) return { holiday: "newYear", year: year + 1 };
  if (month === 11) return { holiday: "christmas", year };
  return null;
}
