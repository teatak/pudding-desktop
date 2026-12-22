import type { BrowserHistoryEntry, LibraryEntry } from "@/contracts/api";
import type { WidgetVisit } from "@/state/studioTabsStore";

// Stored kinds are protocol identifiers; labels use product vocabulary.
const kindKey = (kind: string | undefined) => `workspace.kind.${kind === "doc" || kind === "note" ? "page" : kind}`;

export function recentLibraryShortcuts(
  sites: BrowserHistoryEntry[],
  entries: LibraryEntry[],
  visits: WidgetVisit[],
  limit: number,
) {
  const widgets = new Map(entries
    .filter(entry => entry.kind === "studio" && entry.itemKind === "widget" && entry.available)
    .map(entry => [entry.savedItemID, entry]));
  return [
    ...sites.map(entry => ({ entry, openedAt: Date.parse(entry.visitedAt) })),
    ...visits.flatMap(({ id, openedAt }) => {
      const entry = widgets.get(id);
      return entry ? [{ entry, openedAt }] : [];
    }),
  ].sort((a, b) => b.openedAt - a.openedAt).slice(0, limit).map(({ entry }) => entry);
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
