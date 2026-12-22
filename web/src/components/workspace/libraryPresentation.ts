import type { browserShortcutHistory } from "@/browser/helpers";
import type { LibraryEntry } from "@/contracts/api";
import type { WidgetVisit } from "@/state/studioTabsStore";

export const libraryGridGap = 8;

export function libraryGridColumns(width: number) {
  const fit = (minWidth: number) => Math.floor((width + libraryGridGap) / (minWidth + libraryGridGap));
  // 快捷入口按对增减，最宽时两个入口和一张 Studio 卡片对齐。
  const pairs = Math.floor(fit(104) / 2);
  return {
    shortcuts: Math.max(2, Math.min(8, pairs * 2)),
    studio: Math.max(1, Math.min(4, fit(160))),
  };
}

// Stored kinds are protocol identifiers; labels use product vocabulary.
const kindKey = (kind: string | undefined) => `workspace.kind.${kind === "doc" || kind === "note" ? "page" : kind}`;

export type LibraryTile = LibraryEntry & { openedAt?: number; faviconURL?: string };

export function libraryShortcuts(
  history: ReturnType<typeof browserShortcutHistory>,
  entries: LibraryEntry[],
  visits: WidgetVisit[],
  limit: number,
) {
  const openedWidgets = new Map(visits.map(visit => [visit.id, visit.openedAt]));
  const bookmarkedURLs = new Set<string>();
  const favorites: LibraryTile[] = entries.filter(entry => entry.favoriteID).map(entry => {
    if (entry.kind === "web" && entry.url) {
      bookmarkedURLs.add(entry.url);
      const visit = history.byURL.get(entry.url);
      return visit ? { ...entry, openedAt: Date.parse(visit.visitedAt), faviconURL: visit.faviconURL } : entry;
    }
    const openedAt = entry.savedItemID && openedWidgets.get(entry.savedItemID);
    return typeof openedAt === "number" ? { ...entry, openedAt } : entry;
  });
  const recent = [
    ...history.sites.filter(entry => !bookmarkedURLs.has(entry.url))
      .map(entry => ({ entry, openedAt: Date.parse(entry.visitedAt) })),
    ...entries.flatMap(entry => {
      if (entry.favoriteID || entry.kind !== "studio" || entry.itemKind !== "widget" || !entry.available || !entry.savedItemID) return [];
      const openedAt = openedWidgets.get(entry.savedItemID);
      return openedAt === undefined ? [] : [{ entry, openedAt }];
    }),
  ].sort((a, b) => b.openedAt - a.openedAt);
  return { favorites, recent: recent.slice(0, limit) };
}

export function formatShortcutAge(elapsedMs: number, relative: Intl.RelativeTimeFormat, justNow: string) {
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 1) return justNow;
  if (minutes < 60) return relative.format(-minutes, "minute");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, "hour");
  return relative.format(-Math.floor(hours / 24), "day");
}

export function libraryMatches(
  entry: LibraryEntry,
  query: string,
  t: (key: string) => string,
) {
  const source =
    entry.kind === "studio"
      ? [entry.sourceSessionTitle, entry.sourceProjectName]
      : [];
  return [
    entry.title,
    entry.url,
    t(kindKey(entry.itemKind || entry.kind)),
    ...source,
  ]
    .join(" ")
    .toLocaleLowerCase()
    .includes(query.toLocaleLowerCase());
}

export function libraryDescription(
  entry: LibraryEntry,
  t: (key: string) => string,
) {
  const web = entry.kind === "web";
  const source = web
    ? t("workspace.library.global")
    : [entry.sourceProjectName, entry.sourceSessionTitle]
        .filter(Boolean)
        .join(" · ");
  const version = entry.savedItemID
    ? t("workspace.savedVersion").replace("{revision}", String(entry.revision))
    : "";
  return {
    title: entry.title || entry.url || t("studio.untitled"),
    kind: t(kindKey(entry.itemKind || entry.kind)),
    source,
    version,
    location: entry.url || "",
    description:
      web && entry.url
        ? new URL(entry.url).host
        : [t(kindKey(entry.itemKind)), version, source]
            .filter(Boolean)
            .join(" · "),
  };
}
