import type { BrowserHistoryEntry, BrowserTab } from "@/api/client";

import type { BrowserWorkspacePayload } from "./types";

export const browserQueryStaleTimeMS = 1000;

// Plain words on the start page are search terms, not .com addresses.
export function browserStartAddress(value: string): string {
  const raw = value.trim();
  if (/^(?:https?:\/\/|file:|[a-z]:[\\/]|\/(?!\/)|\?\s*\S)/i.test(raw)) return browserAddressToURL(raw);
  const host = raw.split(/[/?#]/, 1)[0];
  if (/\s/.test(raw) || (!isLocalBrowserHost(host) && !isLikelyBrowserHost(host))) return "";
  return browserAddressToURL(raw);
}

// Ctrl+Enter only expands a single DNS label. Leave addresses, local paths
// and search phrases to the normal submission path of the current field.
export function browserCompletedAddress(input: string): string | undefined {
  const name = input.trim();
  if (isLocalBrowserHost(name) || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(name) || !/[a-z]/i.test(name)) return;
  return `https://www.${name}.com`;
}

export function browserAddressToURL(value: string): string {
  const raw = value.trim();
  if (!raw) {
    return "";
  }
  const searchText = raw.startsWith("?") ? raw.slice(1).trim() : "";
  if (searchText) {
    return browserSearchURL(searchText);
  }
  const windowsPath = /^[a-z]:[\\/]/i.test(raw);
  if (windowsPath || (raw.startsWith("/") && !raw.startsWith("//"))) {
    // Native paths are filenames, not URLs: #, ? and % must stay literal.
    // Query/fragment navigation uses an explicit file:// URL instead.
    const path = windowsPath ? raw.replaceAll("\\", "/") : raw;
    const parts = path.split("/").map(encodeURIComponent);
    if (windowsPath) parts[0] = raw.slice(0, 2);
    return `${windowsPath ? "file:///" : "file://"}${parts.join("/")}`;
  }
  if (hasURLScheme(raw)) {
    return raw;
  }
  if (isBrowserSearchText(raw)) {
    return browserSearchURL(raw);
  }
  if (isLocalBrowserHost(raw)) {
    return `http://${raw}`;
  }
  if (isLikelyBrowserHost(raw)) {
    return `https://${raw}`;
  }
  if (isSingleBrowserLabel(raw)) {
    return `https://${raw}.com`;
  }
  return browserSearchURL(raw);
}

export function browserTabTitle(tab: BrowserTab, fallback: string, blankFallback = fallback): string {
  return browserPageTitle(tab.title, tab.url, fallback, blankFallback);
}

export function browserPageTitle(
  rawTitle: string | undefined,
  rawURL: string | undefined,
  fallback: string,
  blankFallback = fallback,
): string {
  const title = (rawTitle || "").trim();
  const url = (rawURL || "").trim();
  if (browserURLIsBlank(url)) {
    return blankFallback;
  }
  if (title && title !== "about:blank") {
    return title;
  }
  return browserTitleFromURL(url) || url || fallback;
}

export function browserTabFaviconURL(tab: BrowserTab): string {
  return (tab.faviconURL || "").trim();
}

export function browserPageFaviconURL(rawFaviconURL: string | undefined, rawPageURL: string | undefined): string {
  const pageURL = (rawPageURL || "").trim();
  if (browserURLIsBlank(pageURL)) {
    return "";
  }
  return (rawFaviconURL || "").trim() || faviconURLForPage(pageURL);
}

export function preferredBrowserTab(tabs: BrowserTab[], payload: BrowserWorkspacePayload | null): BrowserTab | undefined {
  if (payload?.closedAt) {
    return undefined;
  }
  const availableTabs = tabs.filter((tab) => tab.id && tab.sessionID);
  if (availableTabs.length === 0) {
    return undefined;
  }
  const payloadTab = payload?.tabID ? availableTabs.find((tab) => tab.id === payload.tabID) : undefined;
  const latestTab = availableTabs.reduce((latest, tab) => (browserTabTimestamp(tab) > browserTabTimestamp(latest) ? tab : latest), availableTabs[0]!);
  if (!payloadTab) {
    return latestTab;
  }
  return browserTabTimestamp(latestTab) > browserTabTimestamp(payloadTab) ? latestTab : payloadTab;
}

export function browserTargetURL(tab: BrowserTab | undefined, payload: BrowserWorkspacePayload | null, payloadUpdatedAt?: string): string {
  const payloadURL = (payload?.url || "").trim();
  const tabURL = (tab?.url || "").trim();
  if (!payloadURL) {
    return tabURL;
  }
  if (!tabURL) {
    return payloadURL;
  }
  return browserTabIsNewerThan(tab, payloadUpdatedAt) ? tabURL : payloadURL;
}

export function browserDisplayURL(rawURL?: string): string {
  const url = (rawURL || "").trim();
  return browserURLIsBlank(url) ? "" : url;
}

export function browserCompactURL(rawURL: string): string {
  try {
    const url = new URL(rawURL);
    const host = url.host.replace(/^www\./i, "");
    const path = url.pathname === "/" ? "" : url.pathname;
    return `${host}${path}${url.search}${url.hash}`;
  } catch {
    return rawURL.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "");
  }
}

export function uniqueBrowserHistoryBySite(entries: BrowserHistoryEntry[], limit = entries.length): BrowserHistoryEntry[] {
  const seen = new Set<string>();
  const unique: BrowserHistoryEntry[] = [];
  for (const entry of entries) {
    const key = browserHistorySiteKey(entry.url);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(entry);
    if (unique.length >= limit) {
      break;
    }
  }
  return unique;
}

// 快捷访问每个站点只推荐一页，收藏则需要每个完整网址自己的访问记录。
export function browserShortcutHistory(entries: BrowserHistoryEntry[]) {
  return {
    sites: uniqueBrowserHistoryBySite(entries),
    byURL: new Map(entries.map(entry => [entry.url, entry])),
  };
}

// Address suggestions are ranked independently from the chronological history
// view. Keep the original entry/URL when collapsing display-only variants.
export const browserSuggestionLimit = 8;

export type AddressMatch = {
  id: string;
  title: string;
  url?: string;
  history?: BrowserHistoryEntry;
  keywords?: (string | undefined)[];
};

// A result's identity is its destination. Keep the original bookmark action
// even when the same page also matched a different title in history.
export function addressMatches<T extends AddressMatch>(items: T[], input: string, limit = browserSuggestionLimit): T[] {
  const query = input.trim().toLowerCase();
  if (!query) return [];
  const words = query.split(/\s+/);
  const visits = new Set(items.filter(item => item.history).map(item => item.id));
  const ranked = new Map<string, { item: T; rank: number }>();
  for (const item of items) {
    const names = [item.title, item.url, item.url && browserCompactURL(item.url)]
      .filter((v): v is string => Boolean(v)).map(value => value.trim().toLowerCase());
    const text = [...names, ...(item.keywords || [])].join(" ").toLowerCase();
    if (!visits.has(item.id) && !words.every(word => text.includes(word))) continue;
    const rank = names.includes(query) ? 0
      : names.some(name => name.startsWith(query)) ? 1
      : names.some(name => name.includes(query)) ? 2 : 3;
    const current = ranked.get(item.id);
    if (current) current.rank = Math.min(current.rank, rank);
    else ranked.set(item.id, { item, rank });
  }
  return [...ranked.values()].sort((a, b) => a.rank - b.rank).slice(0, limit).map(({ item }) => item);
}

export function browserHistorySuggestions(entries: BrowserHistoryEntry[], input: string, limit = browserSuggestionLimit): BrowserHistoryEntry[] {
  const query = browserCompactURL(input.trim()).replace(/^www\./i, "").toLowerCase();
  if (!query || limit <= 0) return [];
  const words = query.split(/\s+/);
  const domainWords = words.map(word => word.split(/[/?#]/)[0]!).filter(Boolean);
  const detailedQuery = words.length > 1 || /[/?#=].+/.test(query);
  const ranked = entries.flatMap(entry => {
    const visibleURL = browserCompactURL(entry.url).toLowerCase();
    const title = (entry.title || "").toLowerCase();
    if (!words.every(word => `${visibleURL} ${title}`.includes(word))) return [];
    let url: URL;
    try {
      url = new URL(entry.url);
    } catch {
      return [{ entry, exact: title.trim() === query, rank: 5, site: browserHistorySiteKey(entry.url), page: entry.url, specific: false }];
    }
    const host = url.host.toLowerCase().replace(/^www\./, "");
    const path = url.pathname.toLowerCase();
    const exact = visibleURL === query || title.trim() === query;
    const rank = domainWords.some(word => host === word) ? 0
      : domainWords.some(word => host.startsWith(word)) ? 1
      : domainWords.some(word => host.includes(word)) ? 2
      : words.every(word => title.includes(word)) ? 3
      : words.every(word => `${host}${path}`.includes(word)) ? 4 : 5;
    const pageWords = new Set(`${title} ${path}`.split(/[^\p{L}\p{N}]+/u));
    const specific = detailedQuery
      || words.some(word => word.length >= 2 && !host.includes(word) && pageWords.has(word));
    return [{ entry, exact, rank, site: browserHistorySiteKey(entry.url), page: browserHistoryPageKey(url), specific }];
  });
  ranked.sort((a, b) => Number(b.exact) - Number(a.exact) || a.rank - b.rank || Date.parse(b.entry.visitedAt) - Date.parse(a.entry.visitedAt));
  // A broad domain query stays broad even if that domain also appears as a
  // complete word in another site's login path or redirect parameters.
  const domainSearch = !detailedQuery && ranked.some(candidate => candidate.rank <= 2);
  const pages = new Set<string>();
  const sites = new Map<string, number>();
  const suggestions: BrowserHistoryEntry[] = [];
  for (const candidate of ranked) {
    if (pages.has(candidate.page)) continue;
    pages.add(candidate.page);
    const count = sites.get(candidate.site) || 0;
    if ((domainSearch || !candidate.specific) && count >= 2) continue;
    sites.set(candidate.site, count + 1);
    suggestions.push(candidate.entry);
    if (suggestions.length === limit) break;
  }
  return suggestions;
}

export function browserSuggestionKey(rawURL: string) {
  return "web:" + (URL.canParse(rawURL) ? browserHistoryPageKey(new URL(rawURL)) : rawURL);
}

function browserHistoryPageKey(url: URL): string {
  if (url.protocol !== "http:" && url.protocol !== "https:") return url.href;
  const host = url.host.toLowerCase().replace(/^www\./, "");
  // Preserve document IDs, filters, search terms and fragments (which can be
  // SPA routes). Only locale and tracking parameters are display variants.
  for (const name of [...url.searchParams.keys()]) {
    if (/^(hl|lang|locale|gclid|dclid|fbclid|msclkid)$/i.test(name) || /^utm_/i.test(name)) {
      url.searchParams.delete(name);
    }
  }
  url.searchParams.sort();
  return `${host}${url.pathname.replace(/\/+$/, "")}${url.search}${url.hash}`;
}

export function browserURLIsBlank(rawURL?: string): boolean {
  const url = (rawURL || "").trim().toLowerCase();
  return !url || url === "about:blank";
}

export function upsertBrowserTab(tabs: BrowserTab[], tab: BrowserTab): BrowserTab[] {
  const index = tabs.findIndex((item) => item.id === tab.id);
  if (index < 0) {
    return [...tabs, tab];
  }
  const next = [...tabs];
  next[index] = { ...tab, createdAt: tabs[index]!.createdAt || tab.createdAt };
  return next;
}

export function mergeBrowserTabs<T extends { id: string; url?: string; title?: string }>(current: T[] | undefined, required: T[]) {
  const next = [...(current || [])];
  required.forEach((tab) => {
    const index = next.findIndex((entry) => entry.id === tab.id);
    if (index >= 0) {
      next[index] = tab;
    } else {
      next.push(tab);
    }
  });
  return next;
}

export function faviconURLForPage(rawURL: string): string {
  try {
    const url = new URL(rawURL);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "";
    }
    return `${url.origin}/favicon.ico`;
  } catch {
    return "";
  }
}

function browserTabIsNewerThan(tab: BrowserTab | undefined, timestamp?: string): boolean {
  if (!tab) {
    return false;
  }
  const tabTime = browserTabTimestamp(tab);
  const compareTime = browserTimestamp(timestamp);
  return Number.isFinite(tabTime) && (!Number.isFinite(compareTime) || tabTime > compareTime);
}

function browserHistorySiteKey(rawURL: string): string {
  try {
    const url = new URL(rawURL);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return `web:${url.host.toLowerCase().replace(/^www\./, "")}`;
    }
    return `url:${url.toString()}`;
  } catch {
    return `url:${rawURL.trim().toLowerCase()}`;
  }
}

function browserTabTimestamp(tab: BrowserTab): number {
  const updated = Date.parse(tab.updatedAt);
  if (Number.isFinite(updated)) {
    return updated;
  }
  const created = Date.parse(tab.createdAt);
  return Number.isFinite(created) ? created : 0;
}

function browserTimestamp(value?: string): number {
  const timestamp = Date.parse(value || "");
  return Number.isFinite(timestamp) ? timestamp : NaN;
}

function browserTitleFromURL(rawURL: string): string {
  try {
    const url = new URL(rawURL);
    return url.hostname || rawURL;
  } catch {
    return rawURL;
  }
}

export function browserSearchURL(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

function hasURLScheme(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
}

function isBrowserSearchText(value: string): boolean {
  return /\s/.test(value) || /[^\x00-\x7f]/.test(value);
}

function isLocalBrowserHost(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower === "localhost" ||
    lower.startsWith("localhost:") ||
    lower.startsWith("localhost/") ||
    lower.startsWith("127.") ||
    lower.startsWith("0.0.0.0") ||
    lower.startsWith("192.168.") ||
    lower.startsWith("10.") ||
    /^\[::1\](?::|\/|$)/.test(lower)
  );
}

function isLikelyBrowserHost(value: string): boolean {
  if (/[/?#]/.test(value) && value.includes(".")) {
    return true;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/.*)?$/.test(value)) {
    return true;
  }
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\:\d+)?(?:[/?#].*)?$/i.test(value);
}

function isSingleBrowserLabel(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,62}$/i.test(value);
}
