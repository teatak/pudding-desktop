import assert from "node:assert/strict";
import { test } from "node:test";
import type { LibraryEntry } from "../contracts/api.ts";
import { addressMatches, browserShortcutHistory } from "../src/browser/helpers.ts";
import {
  formatShortcutAge,
  libraryDescription,
  libraryGridColumns,
  librarySearchTerms,
  libraryShortcuts,
} from "../src/components/workspace/libraryPresentation.ts";

function libraryMatches(entry: LibraryEntry, query: string, t: (key: string) => string) {
  return addressMatches([{ ...entry, title: entry.title ?? "", keywords: librarySearchTerms(entry, t) }], query).length === 1;
}

const web: LibraryEntry = {
  id: "bookmark",
  kind: "web",
  url: "https://example.com/docs?query=1",
  title: "Guide",
  favoriteID: "favorite",
  sourceSessionID: "source",
  sourceSessionTitle: "Old conversation",
  sourceProjectName: "Old project",
  sourceSessionAvailable: true,
  available: true,
  createdAt: "2026-09-05T10:00:00Z",
  updatedAt: "2026-09-05T10:00:00Z",
};
const t = (key: string) => key;

test("shortcuts, Studio and the shared activity grid size their columns to the content width", () => {
  for (const [width, shortcuts, studio, activity] of [
    [300, 2, 1, 1], [439, 2, 2, 1], [440, 4, 2, 1], [463, 4, 2, 1], [464, 4, 2, 2],
    [496, 4, 3, 2], [656, 4, 3, 2], [663, 4, 3, 2], [664, 6, 4, 2], [784, 6, 4, 2],
    [887, 6, 4, 2], [888, 8, 4, 2], [1200, 8, 4, 2],
  ]) {
    assert.deepEqual(libraryGridColumns(width), { shortcuts, studio, activity }, `${width}px content`);
  }
});

test("new-tab shortcuts mix sites and available widgets by visit time, independent of edits", () => {
  const site = {
    id: "site", url: "https://example.com/", visitedAt: web.createdAt,
    createdAt: web.createdAt, updatedAt: web.updatedAt,
  };
  const time = Date.parse(site.visitedAt);
  const widget: LibraryEntry = {
    ...web, id: "studio:a", kind: "studio", itemKind: "widget", savedItemID: "a",
    title: "Renamed widget", url: undefined, favoriteID: undefined, updatedAt: "2025-01-01T00:00:00Z",
  };
  const older = { ...widget, id: "studio:b", savedItemID: "b", favoriteID: undefined, updatedAt: "2027-01-01T00:00:00Z" };
  const entries = [
    older, widget, web,
    { ...widget, id: "studio:c", savedItemID: "c", available: false },
    { ...widget, id: "studio:d", savedItemID: "d" },
  ];
  const visits = [
    { id: "missing", openedAt: time + 3 }, { id: "c", openedAt: time + 2 },
    { id: "a", openedAt: time + 1 }, { id: "b", openedAt: time - 1 },
  ];
  const latest = { entry: widget, openedAt: time + 1 };
  const page = { entry: site, openedAt: time };
  const earliest = { entry: older, openedAt: time - 1 };
  const history = browserShortcutHistory([site]);
  assert.deepEqual(libraryShortcuts(history, entries, visits, 16).recent, [latest, page, earliest]);
  assert.deepEqual(libraryShortcuts(history, entries, visits, 2).recent, [latest, page]);
  assert.deepEqual(libraryShortcuts(browserShortcutHistory([]), entries, visits, 16).recent, [latest, earliest]);
  assert.deepEqual(libraryShortcuts(history, entries, [], 16).recent, [page]);
});

test("favorite pages and widgets keep their actions and visit times without using recent slots twice", () => {
  const widget: LibraryEntry = {
    ...web, id: "studio:a", kind: "studio", itemKind: "widget", savedItemID: "a",
    favoriteID: "widget-favorite", title: "Widget", url: undefined,
  };
  const otherPage = { ...web, id: "second", favoriteID: "second", url: "https://example.com/other" };
  const site = {
    id: "history", url: web.url!, title: "Page title", faviconURL: "https://example.com/icon.png",
    visitedAt: web.createdAt, createdAt: web.createdAt, updatedAt: web.updatedAt,
  };
  const time = Date.parse(site.visitedAt);
  const next = { ...site, id: "another-site", url: "https://other.example/", visitedAt: new Date(time - 1).toISOString() };
  const visits = [{ id: "a", openedAt: time + 1 }];
  const merged = libraryShortcuts(browserShortcutHistory([site, next]), [web, otherPage, widget], visits, 1);
  assert.deepEqual(merged.favorites.map(entry => [entry.favoriteID, entry.title, entry.openedAt]), [
    ["favorite", "Guide", time], ["second", "Guide", undefined], ["widget-favorite", "Widget", time + 1],
  ]);
  assert.equal(merged.favorites[0].faviconURL, site.faviconURL);
  assert.deepEqual(merged.recent, [{ entry: next, openedAt: time - 1 }]);
  const unstarred = { ...widget, favoriteID: undefined };
  const after = libraryShortcuts(browserShortcutHistory([site]), [otherPage, unstarred], visits, 16);
  assert.deepEqual(after.favorites, [otherPage]);
  assert.deepEqual(after.recent, [{ entry: unstarred, openedAt: time + 1 }, { entry: site, openedAt: time }]);
});

test("an older bookmark keeps its own visit time and icon when the latest visit is another page on the same site", () => {
  const earlier = {
    id: "guide", url: web.url!, faviconURL: "https://example.com/guide.png", visitedAt: web.createdAt,
    createdAt: web.createdAt, updatedAt: web.updatedAt,
  };
  const latest = {
    ...earlier, id: "news", url: "https://example.com/news", faviconURL: "https://example.com/news.png",
    visitedAt: "2026-09-06T10:00:00Z",
  };
  const history = browserShortcutHistory([latest, earlier]);
  const { favorites, recent } = libraryShortcuts(history, [web], [], 16);
  assert.deepEqual(favorites, [{ ...web, openedAt: Date.parse(earlier.visitedAt), faviconURL: earlier.faviconURL }]);
  assert.deepEqual(recent, [{ entry: latest, openedAt: Date.parse(latest.visitedAt) }]);
  assert.deepEqual(libraryShortcuts(history, [], [], 16).recent, recent, "only the latest page represents the site");
  assert.deepEqual(libraryShortcuts(browserShortcutHistory([]), [web], [], 16).favorites, [web]);
});

test("new-tab opening times switch units at whole minutes, hours and days", () => {
  const relative = new Intl.RelativeTimeFormat("en");
  const age = (ms: number) => formatShortcutAge(ms, relative, "Just now");
  assert.equal(age(59_999), "Just now");
  assert.equal(age(60_000), "1 minute ago");
  assert.equal(age(3_599_999), "59 minutes ago");
  assert.equal(age(3_600_000), "1 hour ago");
  assert.equal(age(86_399_999), "23 hours ago");
  assert.equal(age(86_400_000), "1 day ago");
});

test("global bookmarks search title and URL without implying conversation ownership", () => {
  assert.equal(libraryMatches(web, "GUIDE", t), true);
  assert.equal(libraryMatches(web, "example.com/docs", t), true);
  assert.equal(libraryMatches(web, "Old conversation", t), false);
  assert.equal(libraryMatches(web, "Old project", t), false);
  const display = libraryDescription(web, t);
  assert.equal(display.description, "example.com");
  assert.equal(display.source, "workspace.library.global");
  assert.equal(display.location, web.url);
});

test("saved canvas remains searchable by source after unfavorite and source deletion", () => {
  const saved: LibraryEntry = {
    ...web,
    kind: "studio",
    url: undefined,
    favoriteID: undefined,
    title: "Reusable table",
    savedItemID: "saved",
    itemKind: "sheet",
    revision: 3,
    sourceSessionAvailable: false,
  };
  assert.equal(libraryMatches(saved, "Old conversation", t), true);
  assert.equal(libraryMatches(saved, "Reusable table", t), true);
  const display = libraryDescription(saved, (key) =>
    key === "workspace.savedVersion" ? "Saved version {revision}" : key,
  );
  assert.match(display.description, /workspace\.kind\.sheet/);
  assert.match(display.description, /Saved version 3/);
  assert.match(display.description, /Old conversation/);
});

test("saved page entry formats kind as workspace.kind.page for page, note and doc", () => {
  for (const itemKind of ["page", "note", "doc"]) {
    const pageEntry: LibraryEntry = {
      ...web,
      kind: "studio",
      title: "My Page",
      itemKind,
    };
    const display = libraryDescription(pageEntry, t);
    assert.equal(display.kind, "workspace.kind.page");
  }
});
