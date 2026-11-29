import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserHistoryEntry } from "../src/api/client.ts";
import { browserHistorySuggestions } from "../src/browser/helpers.ts";

function visit(id: string, url: string, title = id, day = 1): BrowserHistoryEntry {
  const time = `2026-10-${String(day).padStart(2,"0")}T00:00:00Z`;
  return {id,url,title,visitedAt:time,createdAt:time,updatedAt:time};
}
const ids = (entries: BrowserHistoryEntry[]) => entries.map(entry => entry.id);

test("domain matches outrank newer title, path and query-only matches", () => {
  const entries = [
    visit("query", "https://other.example/auth?provider=google", "Sign in", 26),
    visit("path", "https://cloudflare.com/login/google", "Cloudflare", 25),
    visit("title", "https://docs.example/", "Google documentation", 24),
    visit("subdomain", "https://search.google.com/", "Search Console", 23),
    visit("prefix", "https://google.com/", "Search", 1),
  ];
  assert.deepEqual(ids(browserHistorySuggestions(entries,"GOOGLE")), ["prefix","subdomain","title","path","query"]);
  assert.deepEqual(ids(browserHistorySuggestions(entries,"https://www.google.com/")), ["prefix","subdomain"]);
  assert.deepEqual(ids(browserHistorySuggestions(entries,"www.goog")), ["prefix","subdomain","title","path","query"]);
});

test("domain priority also applies when page keywords accompany the domain", () => {
  const entries = [
    visit("other","https://other.example/","Google documentation",26),
    visit("google","https://google.com/docs","Documentation",1),
  ];
  assert.deepEqual(ids(browserHistorySuggestions(entries,"google documentation")),["google","other"]);
  assert.deepEqual(ids(browserHistorySuggestions(entries,"documentation google")),["google","other"]);
});

test("same-site quota is applied after ranking, without starving an older different site", () => {
  const entries = Array.from({length:15},(_,i) => visit(`console-${i}`,`https://search.google.com/report/${i}`,"Page indexing",26-i));
  entries.push(visit("google", "https://google.com/", "Google",1));
  assert.deepEqual(ids(browserHistorySuggestions(entries,"goog")), ["google","console-0","console-1"]);
  const sameSite = [
    visit("secure", "https://www.example.com/a", "A",4),
    visit("plain", "http://example.com/b", "B",3),
    visit("third", "https://example.com/c", "C",2),
  ];
  assert.deepEqual(ids(browserHistorySuggestions(sameSite,"example")), ["secure","plain"]);
});

test("a domain query does not relax unrelated login-page quotas just because its whole name appears in the path", () => {
  const entries = Array.from({length:5},(_,i) => visit(`login-${i}`,`https://cloudflare.com/login/google?attempt=${i}`,"Sign in",20-i));
  entries.push(visit("google","https://google.com/","Google",1));
  assert.deepEqual(ids(browserHistorySuggestions(entries,"google")),["google","login-0","login-1"]);
});

test("near duplicates merge locale, tracking, parameter order and URL spelling", () => {
  const entries = [
    visit("latest","https://www.example.com/index/?resource_id=a&hl=fr&item_key=x&utm_source=mail","Page indexing",10),
    visit("plain","http://example.com/index?item_key=x&resource_id=a&hl=en","Page indexing",9),
    visit("different-project","https://example.com/index?resource_id=b&item_key=x","Page indexing",7),
    visit("different-item","https://example.com/index?resource_id=a&item_key=y","Page indexing",6),
    visit("different-path","https://example.com/index/drilldown?resource_id=a&item_key=x","Page indexing",5),
  ];
  const snapshot = structuredClone(entries);
  const suggestions = browserHistorySuggestions(entries,"Page indexing");
  assert.deepEqual(ids(suggestions), ["latest","different-project","different-item","different-path"]);
  assert.equal(suggestions[0],entries[0],"navigation uses the original URL, not the deduplication key");
  assert.deepEqual(entries,snapshot,"ranking must not mutate the cached history");
});

test("hash routes, meaningful query parameters and local files remain distinct", () => {
  const entries = [
    visit("route-a","https://example.com/#/reports","Report"),
    visit("route-b","https://example.com/#/settings","Report"),
    visit("mail-inbox","https://mail.example.com/#inbox","Report"),
    visit("mail-sent","https://mail.example.com/#sent","Report"),
    visit("query-a","https://example.com/search?q=a","Report"),
    visit("query-b","https://example.com/search?q=b","Report"),
    visit("language-go","https://example.com/search?language=go","Report"),
    visit("language-python","https://example.com/search?language=python","Report"),
    visit("file-a","file:///tmp/a.html","Report"),
    visit("file-b","file:///tmp/b.html","Report"),
  ];
  assert.deepEqual(ids(browserHistorySuggestions(entries,"report")),ids(entries));
});

test("paths, multiple words and full page keywords relax the quota, broad domain input does not", () => {
  const entries = Array.from({length:6},(_,i) => visit(`report-${i}`,`https://example.com/reports/${i}?project=a`,`Sales report ${i}`,10-i));
  for (const query of ["example.com", "https://example.com/", "rep", "repor"]) {
    assert.equal(browserHistorySuggestions(entries,query).length,2,query);
  }
  for (const query of ["example.com/reports", "https://example.com/reports", "sales report", "report", "example report", "project=a"]) {
    assert.equal(browserHistorySuggestions(entries,query).length,6,query);
  }
  assert.deepEqual(ids(browserHistorySuggestions(entries,"example.com/reports/5")),["report-5"]);
});

test("empty input, unmatched input and the overall suggestion limit", () => {
  const entries = Array.from({length:20},(_,i) => visit(`site-${i}`,`https://site-${i}.example/`));
  assert.equal(browserHistorySuggestions(entries,"site").length,10);
  assert.equal(browserHistorySuggestions(entries,"site",3).length,3);
  assert.deepEqual(browserHistorySuggestions(entries,"site",0),[]);
  assert.deepEqual(browserHistorySuggestions(entries,""),[]);
  assert.deepEqual(browserHistorySuggestions(entries,"unmatched"),[]);
});
