import type { TurnOutlineEntry } from "@/api/client";
import type { TranscriptTurnVM } from "./types";

export type NavigationTurn = TurnOutlineEntry & { key: string; aliases: string[] };
export type NavigationPage = { start: number; end: number; topicTitle?: string };
export type NavigationMarker = { start: number; end: number; kind: "turn" | "page" };
export type NavigationLayout = {
  start: number;
  end: number;
  count: number;
  height: number;
  anchorPage: number;
  pages: NavigationPage[];
  markers: NavigationMarker[];
  offset: number;
};

export const NAVIGATION_STEP = 16;
export const NAVIGATION_FADE_SIZE = 16;
const DOT_STEP = 10;
export const NAVIGATION_PAGE_SIZE = 10;

export function navigationMarkerHeight(marker: NavigationMarker) {
  return marker.kind === "page" ? NAVIGATION_STEP : DOT_STEP;
}

export function navigationMarkerOffset(markers: NavigationMarker[], index: number) {
  return markers.slice(0, index).reduce((height, marker) => height + navigationMarkerHeight(marker), 0);
}

// Retry attempts share the original input's identity and position, just as in
// the transcript. Uncommitted inputs do not create extra navigation stops.
export function navigationTurns(outline: TurnOutlineEntry[], turns: TranscriptTurnVM[]): NavigationTurn[] {
  const result: NavigationTurn[] = [];
  const byID = new Map<string, NavigationTurn>();
  for (const entry of outline) {
    const parent = entry.retryOfTurnID ? byID.get(entry.retryOfTurnID) : undefined;
    if (parent) {
      parent.id = entry.id;
      parent.answer = entry.answer;
      if (entry.topicTitle) parent.topicTitle = entry.topicTitle;
      parent.aliases.push(entry.id);
      byID.set(entry.id, parent);
    } else {
      const item = { ...entry, key: entry.id, aliases: [entry.id] };
      result.push(item);
      byID.set(entry.id, item);
    }
  }
  for (const turn of turns) {
    if (!turn.turnID) continue;
    const existing = byID.get(turn.turnID) || (turn.anchorID ? byID.get(turn.anchorID) : undefined);
    if (existing) {
      if (!existing.aliases.includes(turn.turnID)) existing.aliases.push(turn.turnID);
      // A cached root attempt must not overwrite a newer canonical retry.
      if (turn.anchorID || existing.id === turn.turnID) existing.id = turn.turnID;
      if (!existing.prompt) existing.prompt = turn.user?.text.slice(0, 512) || "";
      continue;
    }
    const key = turn.anchorID || turn.turnID;
    const item = {
      id: turn.turnID, key, aliases: [key, turn.turnID],
      createdAt: turn.user?.createdAt || turn.header?.startedAt || "",
      prompt: turn.user?.text.slice(0, 512) || "", answer: "",
    };
    result.push(item);
    byID.set(turn.turnID, item);
  }
  return result;
}

export function markerForTurn(markers: NavigationMarker[], index: number) {
  return markers.findIndex(marker => marker.start <= index && index < marker.end);
}

// Align the whole expanded window, including clearance for the edge masks.
// On very small panes, prefer the current group, then the current dot.
export function navigationScrollOffset(layout: NavigationLayout, focus: number, scrollTop: number, viewportHeight: number) {
  const current = markerForTurn(layout.markers, focus);
  // A new outline can select a turn before the matching layout is committed.
  if (current < 0) return scrollTop;
  const contentHeight = layout.offset * 2 + navigationMarkerOffset(layout.markers, layout.markers.length);
  const clamp = (offset: number) => Math.max(0, Math.min(offset, contentHeight - viewportHeight));
  const bounds = (start: number, end: number) => ({
    top: Math.max(0, layout.offset + navigationMarkerOffset(layout.markers, markerForTurn(layout.markers, start)) - NAVIGATION_FADE_SIZE),
    bottom: Math.min(contentHeight, layout.offset + navigationMarkerOffset(layout.markers, markerForTurn(layout.markers, end - 1) + 1) + NAVIGATION_FADE_SIZE),
  });
  const group = layout.pages.find(page => page.start <= focus && focus < page.end)!;
  let range = focus >= layout.start && focus < layout.end ? bounds(layout.start, layout.end) : bounds(group.start, group.end);
  if (range.bottom - range.top > viewportHeight) range = bounds(group.start, group.end);
  if (range.bottom - range.top > viewportHeight) {
    const center = layout.offset + navigationMarkerOffset(layout.markers, current) + navigationMarkerHeight(layout.markers[current]) / 2;
    return clamp(center - viewportHeight / 2);
  }
  return clamp(Math.min(range.top, Math.max(scrollTop, range.bottom - viewportHeight)));
}

// Explicit topic markers restart the ten-turn groups. No marker means ordinary
// ten-turn groups; a long topic produces several bars with the same title.
export function navigationPages(entries: Pick<NavigationTurn, "topicTitle">[]): NavigationPage[] {
  const pages: NavigationPage[] = [];
  let page: NavigationPage | undefined;
  let topicTitle: string | undefined;
  entries.forEach((entry, index) => {
    if (entry.topicTitle) topicTitle = entry.topicTitle;
    if (!page || entry.topicTitle || page.end - page.start === NAVIGATION_PAGE_SIZE) {
      page = { start: index, end: index, ...(topicTitle ? { topicTitle } : {}) };
      pages.push(page);
    }
    page.end = index + 1;
  });
  return pages;
}

// Use dots whenever they fit, otherwise expand whole neighboring groups. Keep
// that window until reading leaves it; the independently scrollable rail keeps
// every other group reachable without moving the transcript.
export function navigationLayout(pages: NavigationPage[], focus: number, height: number, previous?: NavigationLayout): NavigationLayout {
  const count = pages.at(-1)!.end;
  const budget = Math.max(0, height - 2 * NAVIGATION_STEP);
  const sameGroup = (group: NavigationPage, index: number) => {
    const old = previous?.pages[index];
    return old && group.start === old.start && group.end === old.end && group.topicTitle === old.topicTitle;
  };
  const withinWindow = previous && focus >= previous.start && focus < previous.end;
  if (withinWindow && previous.height === height && pages.length === previous.pages.length && pages.every(sameGroup)) return previous;

  // Appending new turns should not recenter an existing reading window.
  const keepAnchor = withinWindow && previous.height === height && pages[previous.anchorPage] &&
    pages.slice(0, previous.anchorPage + 1).every(sameGroup);
  const anchorPage = keepAnchor ? previous.anchorPage : pages.findIndex(group => group.start <= focus && focus < group.end);
  let first = anchorPage, last = anchorPage + 1;
  let used = (pages.length - 1) * NAVIGATION_STEP + (pages[first].end - pages[first].start) * DOT_STEP;
  if (count * DOT_STEP <= budget) {
    first = 0;
    last = pages.length;
    used = count * DOT_STEP;
  } else {
    while (true) {
      const neighbors = [first - 1, last].filter(index => index >= 0 && index < pages.length)
        .sort((a, b) => Math.abs(a - anchorPage) - Math.abs(b - anchorPage));
      const next = neighbors.find(index => used + (pages[index].end - pages[index].start) * DOT_STEP - NAVIGATION_STEP <= budget);
      if (next === undefined) break;
      used += (pages[next].end - pages[next].start) * DOT_STEP - NAVIGATION_STEP;
      if (next < first) first = next;
      else last = next + 1;
    }
  }
  if (focus < pages[first].start || focus >= pages[last - 1].end) return navigationLayout(pages, focus, height);
  const markers: NavigationMarker[] = [];
  pages.forEach((group, index) => {
    if (index >= first && index < last) {
      for (let turn = group.start; turn < group.end; turn++) markers.push({ start: turn, end: turn + 1, kind: "turn" });
    } else {
      markers.push({ start: group.start, end: group.end, kind: "page" });
    }
  });
  return { start: pages[first].start, end: pages[last - 1].end, count, height, anchorPage, pages, markers, offset: Math.max(0, (budget - used) / 2) };
}
