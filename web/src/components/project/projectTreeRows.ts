import { listProjectBrowserRoots, listProjectTree, type ProjectBrowserRoot, type ProjectTreeEntry, type ProjectTreeResponse } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { projectParentPath } from "./projectPaths";

type DirectoryListing = { data?: ProjectTreeResponse; error?: unknown };

export function projectRootsQuery(token: string, sessionID: string) {
  return {
    queryKey: queryKeys.projectBrowserRoots(sessionID),
    queryFn: () => listProjectBrowserRoots(token, sessionID),
    staleTime: 10_000,
  };
}

export function projectDirectoryQuery(token: string, sessionID: string, rootID: string, path: string) {
  return {
    queryKey: queryKeys.projectTree(sessionID, rootID, path),
    queryFn: () => listProjectTree(token, sessionID, rootID, path),
    staleTime: 5_000,
  };
}

export function hasDirectoryRows(listing?: DirectoryListing) {
  return Boolean(listing?.error || listing?.data?.entries.length || listing?.data?.truncated);
}

export function singleChildDirectory(listing?: DirectoryListing): ProjectTreeEntry | null {
  if (listing?.error || listing?.data?.truncated) return null;
  const entries = listing?.data?.entries;
  if (!entries || entries.length !== 1 || entries[0].type !== "dir") return null;
  return entries[0];
}

type RowBase = { key: string; depth: number; guides: number[] };
export type ProjectTreeRow = RowBase & (
  | { kind: "entry"; root: ProjectBrowserRoot; entry: ProjectTreeEntry; displayName?: string; compactPaths?: string[] }
  | { kind: "error"; error: unknown }
  | { kind: "newFile" }
  | { kind: "truncated" }
);

// Descendants of a collapsed directory stay in the saved expansion state, but
// must not keep querying until that branch is visible again.
export function projectTreeDirectories(roots: ProjectBrowserRoot[], expanded: ReadonlySet<string>) {
  const directories: { root: ProjectBrowserRoot; path: string }[] = [];
  for (const root of roots) {
    const hiddenRoot = roots.length === 1 && root.temporary;
    const expandedRoot = hiddenRoot || expanded.has(`${root.id}:.`);
    // Inspect temporary roots even while collapsed so empty ones can disappear
    // and become visible again when a file watcher refreshes their contents.
    if (!root.temporary && !expandedRoot) continue;
    directories.push({ root, path: "." });
    if (!expandedRoot) continue;
    const prefix = `${root.id}:`;
    for (const key of expanded) {
      if (!key.startsWith(prefix)) continue;
      const path = key.slice(prefix.length);
      if (path === ".") continue;
      let parent = projectParentPath(path);
      while (parent !== "." && expanded.has(`${prefix}${parent}`)) parent = projectParentPath(parent);
      if (parent === ".") directories.push({ root, path });
    }
  }
  return directories;
}

export function projectTreeRows(roots: ProjectBrowserRoot[], expanded: ReadonlySet<string>, listings: ReadonlyMap<string, DirectoryListing>, creatingUnder?: string) {
  const rows: ProjectTreeRow[] = [];
  const children = (root: ProjectBrowserRoot, path: string, depth: number, guides: number[]) => {
    const key = `${root.id}:${path}`;
    const listing = listings.get(key);
    let insertFile = key === creatingUnder;
    const addInput = () => rows.push({ kind: "newFile", key, depth, guides });
    if (listing?.error) {
      if (insertFile) addInput();
      rows.push({ kind: "error", key: `${key}:error`, error: listing.error, depth, guides });
      return;
    }
    for (const entry of listing?.data?.entries || []) {
      if (entry.type !== "dir") {
        if (insertFile) {
          addInput();
          insertFile = false;
        }
        rows.push({ kind: "entry", key: `${root.id}:${entry.path}`, entry, root, depth, guides });
        continue;
      }
      let currentEntry = entry;
      let currentKey = `${root.id}:${currentEntry.path}`;
      const segments = [currentEntry.name];
      const compactPaths = [currentEntry.path];
      while (expanded.has(currentKey) && currentKey !== creatingUnder) {
        const onlyChild = singleChildDirectory(listings.get(currentKey));
        if (!onlyChild) break;
        currentEntry = onlyChild;
        currentKey = `${root.id}:${currentEntry.path}`;
        segments.push(currentEntry.name);
        compactPaths.push(currentEntry.path);
      }
      const compacted = segments.length > 1;
      rows.push({
        kind: "entry",
        key: currentKey,
        entry: currentEntry,
        displayName: compacted ? segments.join("/") : undefined,
        compactPaths: compacted ? compactPaths : undefined,
        root,
        depth,
        guides,
      });
      if (expanded.has(currentKey)) children(root, currentEntry.path, depth + 1, [...guides, depth]);
    }
    if (insertFile) addInput();
    if (listing?.data?.truncated) rows.push({ kind: "truncated", key: `${key}:truncated`, depth, guides });
  };
  for (const root of roots) {
    const hiddenRoot = roots.length === 1 && root.temporary;
    const key = `${root.id}:.`;
    const listing = listings.get(key);
    if (root.temporary && !hasDirectoryRows(listing)) continue;
    if (!hiddenRoot) rows.push({ kind: "entry", key, root, entry: { name: root.name, path: ".", type: "dir" }, depth: 0, guides: [] });
    if (hiddenRoot || expanded.has(key)) children(root, ".", hiddenRoot ? 0 : 1, []);
  }
  return rows;
}
