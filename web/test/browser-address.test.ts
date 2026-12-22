import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { browserAddressToURL, browserCompletedAddress, browserStartAddress } from "../src/browser/helpers.ts";

test("the workspace only navigates for explicit addresses or a requested web search", () => {
  for (const value of ["report", "项目周报", "find example.org", "src/web/index.ts", "javascript:alert(1)", ""]) {
    assert.equal(browserStartAddress(value), "");
  }
  for (const value of ["localhost:9000/a", "127.0.0.1:8000", "example.org/a", "https://example.org/中文", "/tmp/test file", "?find me"]) {
    assert.equal(browserStartAddress(value), browserAddressToURL(value));
  }
});

test("address bar treats native absolute paths as local files, not hosts or searches", () => {
  for (const path of [
    "/Users/developer/Desktop/workspace/pelican-bicycle.html",
    "/tmp/中文 页面 (demo).html",
    "/tmp/literal #?%20.html",
    "/tmp/no-extension",
  ]) {
    assert.equal(browserAddressToURL(path), pathToFileURL(path, { windows: false }).href);
  }
  assert.equal(browserAddressToURL("  /tmp/page.html  "), "file:///tmp/page.html");
  assert.equal(browserAddressToURL("C:\\work\\中文 页面.html"), "file:///C:/work/%E4%B8%AD%E6%96%87%20%E9%A1%B5%E9%9D%A2.html");
  assert.equal(browserAddressToURL("C:/work/page.html"), "file:///C:/work/page.html");
});

test("explicit file URLs retain URL query and fragment semantics", () => {
  for (const url of ["file:///tmp/page.html?q=1#intro", "file://localhost/tmp/a%23b.html", "FILE:///tmp/page.html"]) {
    assert.equal(browserAddressToURL(url), url);
  }
});

test("ordinary web navigation and explicit searches remain unchanged", () => {
  for (const [input, expected] of [
    ["", ""],
    ["https://example.com/a?q=1#b", "https://example.com/a?q=1#b"],
    ["example.com/demo.html", "https://example.com/demo.html"],
    ["localhost:5173/demo.html", "http://localhost:5173/demo.html"],
    ["127.0.0.1:8080", "http://127.0.0.1:8080"],
    ["github", "https://github.com"],
    ["hello world", "https://www.google.com/search?q=hello%20world"],
    ["? /tmp/page.html", "https://www.google.com/search?q=%2Ftmp%2Fpage.html"],
  ]) assert.equal(browserAddressToURL(input), expected);
});

test("live browser snapshots replace cached URLs, including committed blank navigation", async () => {
  const { mergeBrowserTabs } = await import("../src/browser/helpers.ts");
  const old = { id: "tab", url: "https://example.com/", title: "Old page" };
  const blank = { id: "tab", url: "about:blank", title: "" };
  assert.deepEqual(mergeBrowserTabs([old], [blank]), [blank]);
  const pending = { id: "tab", url: "https://target.example/", title: "Target", targetID: "pending:request" };
  assert.deepEqual(mergeBrowserTabs([blank], [pending]), [pending]);
});

test("Ctrl+Enter expands only bare DNS names, leaving existing addresses and searches alone", () => {
  assert.equal(browserCompletedAddress("google"), "https://www.google.com");
  assert.equal(browserCompletedAddress("  my-site2  "), "https://www.my-site2.com");
  for (const value of ["", "localhost", "LOCALHOST", "localhost:3000", "127.0.0.1", "192.168.1.10:1234",
    "[::1]:9000", "example.com", "www.google.com", "https://example.com/path", "file:///tmp/file.html",
    "hello world", "搜索", "?test", "site/path", "123", "a_b", "-bad", "bad-"]) {
    assert.equal(browserCompletedAddress(value), undefined, value);
  }
});
