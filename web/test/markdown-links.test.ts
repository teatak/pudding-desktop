import assert from "node:assert/strict";
import { test } from "node:test";
import { extractFilePathFromHref, localFileBrowserURL, markdownLinkHref, resolveMarkdownLink } from "../src/lib/markdownLinks.ts";

const source = "/work/front/docs/README.md";
const documentBase = { kind: "file" as const, path: source };
const file = (absolutePath: string, anchor?: string) => ({ kind: "file", absolutePath, anchor });

test("session links preserve the exact conversation ID for application navigation", () => {
  for (const href of ["session://sess_qp3761syjmgv", " SESSION://sess_Mixed-Case_1 "]) {
    const sessionID = href.trim().slice("session://".length);
    assert.deepEqual(resolveMarkdownLink(href), { kind: "session", sessionID });
    assert.deepEqual(resolveMarkdownLink(href, documentBase), { kind: "session", sessionID });
    assert.equal(markdownLinkHref(href), undefined, "internal links never launch an operating-system protocol handler");
    assert.equal(extractFilePathFromHref(href), undefined);
  }
  for (const href of ["session://", "session:sess_id", "session:///sess_id", "session://sess_id/extra", "session://sess_id?x=1", "session://sess_id#part", "session://user@sess_id", "session://sess id", "session://sess_%2Fid", "conversation://sess_id"]) {
    assert.equal(resolveMarkdownLink(href, documentBase).kind, "invalid", href);
    assert.equal(markdownLinkHref(href), undefined, href);
  }
});

test("browser tab links identify one existing tab without exposing a native URL", () => {
  const href = "browser-tab://tab_aB3-9";
  assert.deepEqual(resolveMarkdownLink(href), { kind: "browser-tab", tabID: "tab_aB3-9" });
  assert.equal(markdownLinkHref(href), undefined);
  assert.equal(extractFilePathFromHref(href), undefined);
  for (const target of ["", "tab_", "other/tab_1", "tab_1/extra", "tab_a?session=other", "tab_a#fragment", "tab_a%2Fb", "user@tab_a"]) {
    assert.equal(resolveMarkdownLink("browser-tab://" + target, documentBase).kind, "invalid", target);
  }
});

test("source-relative and native absolute paths identify a single file", () => {
  for (const [href, path] of [
    ["guide.md", "/work/front/docs/guide.md"],
    ["./guide.md", "/work/front/docs/guide.md"],
    ["../../back/schema.md", "/work/back/schema.md"],
    ["/etc/hosts", "/etc/hosts"],
    ["/work/front/../back/schema.md", "/work/back/schema.md"],
    ["../", "/work/front"],
  ]) assert.deepEqual(resolveMarkdownLink(href, documentBase), file(path));
});

test("Codex file:line references resolve to the same source line as a fragment", () => {
  for (const [href, expectedPath] of [
    ["main.ts:19", "/work/front/docs/main.ts"],
    ["./src/main.ts:19", "/work/front/docs/src/main.ts"],
    ["/work/src/main.ts:19", "/work/src/main.ts"],
    ["./LICENSE:19", "/work/front/docs/LICENSE"],
    ["Dockerfile:19", "/work/front/docs/Dockerfile"],
    ["C:/work/main.ts:19", "C:/work/main.ts"],
    ["C:\\work\\main.ts:19", "C:/work/main.ts"],
    ["C:%5Cwork%5Cmain.ts:19", "C:/work/main.ts"],
  ]) {
    assert.deepEqual(resolveMarkdownLink(href, documentBase), file(expectedPath, "L19"), href);
  }
  assert.deepEqual(resolveMarkdownLink("/work/report%3A19"), file("/work/report:19"));
  assert.deepEqual(resolveMarkdownLink("/work/report:19#heading"), file("/work/report:19", "heading"));
  assert.deepEqual(resolveMarkdownLink("/work/source.ts?version=tag:19"), file("/work/source.ts"));
  assert.deepEqual(resolveMarkdownLink("https://example.com:8443"), { kind: "web", url: "https://example.com:8443/" });
  assert.equal(resolveMarkdownLink("tel:123", documentBase).kind, "invalid");
});

test("file URLs and plain paths keep distinct resolution types", () => {
  assert.deepEqual(resolveMarkdownLink("/work/front/docs/README.md?raw=1#使用", documentBase), file(source, "使用"));
  for (const href of ["file:///work/front/docs/README.md?raw=1#使用", "file://localhost/work/front/docs/README.md?raw=1#使用"]) {
    assert.deepEqual(resolveMarkdownLink(href, documentBase), { kind: "browser-file", url: "file:///work/front/docs/README.md?raw=1#%E4%BD%BF%E7%94%A8" });
  }
  assert.deepEqual(resolveMarkdownLink("#安装", documentBase), file(source, "安装"));
  assert.deepEqual(resolveMarkdownLink("#", documentBase), file(source, ""));
  assert.deepEqual(resolveMarkdownLink("code.ts#L12-L20", documentBase), file("/work/front/docs/code.ts", "L12-L20"));
});

test("local browser URLs preserve filename punctuation and page anchors", () => {
  assert.equal(localFileBrowserURL("/work/中文 #?%.html", "段落 #1"), "file:///work/%E4%B8%AD%E6%96%87%20%23%3F%25.html#%E6%AE%B5%E8%90%BD%20%231");
  assert.equal(localFileBrowserURL("C:\\work\\page.html"), "file:///C:/work/page.html");
});

test("decode once and do not reinterpret encoded filename punctuation", () => {
  for (const prefix of ["", "/work/front/docs/"]) {
    assert.deepEqual(resolveMarkdownLink(prefix + "%E4%B8%AD%E6%96%87%20(guide)%23%3F%25.md#%E5%AE%89%E8%A3%85", documentBase), file("/work/front/docs/中文 (guide)#?%.md", "安装"));
    assert.deepEqual(resolveMarkdownLink(prefix + "%252e%252e.md", documentBase), file("/work/front/docs/%2e%2e.md"));
  }
  assert.deepEqual(resolveMarkdownLink("next.md", { kind: "file", path: "/work/%E4%23/README.md" }), file("/work/%E4%23/next.md"), "native source filenames must not be decoded");
});

test("an explicit directory base resolves paths but cannot supply a source file for fragments", () => {
  for (const path of ["/work/%E4%23", "/work/%E4%23/"]) {
    const base = { kind: "directory" as const, path };
    assert.deepEqual(resolveMarkdownLink("./guide.md#安装", base), file("/work/%E4%23/guide.md", "安装"));
    assert.deepEqual(resolveMarkdownLink("../main.ts", base), file("/work/main.ts"));
    assert.deepEqual(resolveMarkdownLink("#安装", base), { kind: "invalid", reason: "missing_source" });
    assert.deepEqual(resolveMarkdownLink("?raw=1", base), { kind: "invalid", reason: "missing_source" });
  }
  assert.deepEqual(resolveMarkdownLink("file.md", { kind: "directory", path: "/" }), file("/file.md"));
  assert.deepEqual(resolveMarkdownLink("file.md", { kind: "directory", path: "C:\\work\\docs" }), file("C:/work/docs/file.md"));
});

test("chat absolute links work without a source, relative links never use the application origin", () => {
  assert.deepEqual(resolveMarkdownLink(source), file(source));
  assert.deepEqual(resolveMarkdownLink(`file://${source}`), { kind: "browser-file", url: `file://${source}` });
  for (const href of ["docs/guide.md", "#section", "../README.md"]) {
    assert.deepEqual(resolveMarkdownLink(href), { kind: "invalid", reason: "missing_source" });
  }
  assert.deepEqual(resolveMarkdownLink("http://127.0.0.1:4321/page?q=1#part"), { kind: "web", url: "http://127.0.0.1:4321/page?q=1#part" });
  assert.deepEqual(resolveMarkdownLink("//example.com/docs"), { kind: "web", url: "https://example.com/docs" });
});

test("untrusted hrefs cannot become executable links or empty application links", () => {
  for (const href of ["", "javascript:alert(1)", "data:text/html,test", "file:relative.md", "file:/work/file.md", "file://remote/work/file.md", "file:////remote/file.md", "bad%ZZ.md", "bad%00.md", "../bad\\name", "doc.md#%00", "java\nscript:alert(1)"]) {
    assert.equal(resolveMarkdownLink(href, documentBase).kind, "invalid", href);
    assert.equal(markdownLinkHref(href), undefined, href);
  }
  assert.equal(markdownLinkHref("guide.md"), undefined);
  assert.equal(markdownLinkHref("file:///work/file.md"), "file:///work/file.md");
  assert.equal(markdownLinkHref("https://example.com/"), "https://example.com/");
});

test("Windows drive paths and file URLs identify the same file", () => {
  assert.deepEqual(resolveMarkdownLink("file:///C:/work/docs/guide.md"), { kind: "browser-file", url: "file:///C:/work/docs/guide.md" });
  assert.deepEqual(resolveMarkdownLink("C:\\work\\docs\\guide.md"), file("C:/work/docs/guide.md"));
  assert.deepEqual(resolveMarkdownLink("../guide.md", { kind: "file", path: "C:/work/docs/README.md" }), file("C:/work/guide.md"));
});

test("extractFilePathFromHref extracts file paths and ignores non-file hrefs", () => {
  assert.equal(extractFilePathFromHref("file:///work/src/main.ts#L10-L20"), "/work/src/main.ts");
  assert.equal(extractFilePathFromHref("src/components/project/useMarkdownLink.ts"), "src/components/project/useMarkdownLink.ts");
  assert.equal(extractFilePathFromHref("README.md#features"), "README.md");
  assert.equal(extractFilePathFromHref("src/main.ts:19"), "src/main.ts");
  assert.equal(extractFilePathFromHref("Dockerfile"), "Dockerfile");
  assert.equal(extractFilePathFromHref("https://github.com/project/repo.ts"), undefined);
  assert.equal(extractFilePathFromHref("#heading"), undefined);
  assert.equal(extractFilePathFromHref("mailto:user@example.com"), undefined);
  assert.equal(extractFilePathFromHref(""), undefined);
  assert.equal(extractFilePathFromHref("docs/folder"), undefined);
});
