import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Node", "DocumentFragment", "DOMParser", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import("react-dom/client");
const server = await createTestViteServer();
after(() => dom.window.close());
const { pageImportAccept, readPageImport } = await server.ssrLoadModule("/src/studio/page/importPage.ts");
const { exportStudioPlainText } = await server.ssrLoadModule("/src/studio/page/exportPlainText.ts");
const { exportStudioMarkdown } = await server.ssrLoadModule("/src/studio/page/exportMarkdown.ts");
const { EditorFileMenu } = await server.ssrLoadModule("/src/components/editor/EditorFileMenu.tsx");
const { saveWidgetExport } = await server.ssrLoadModule("/src/lib/widgetExport.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
const { default: policy } = await server.ssrLoadModule("/contracts/studio.json");
const t = (key: string, values?: Record<string, string | number>) => translate(key, values, "en");

for (const extension of ["txt", "TXT", "md", "MD", "markdown", "MARKDOWN"]) {
  test(`note imports .${extension} without rewriting UTF-8, BOM, CRLF or Markdown-looking text`, async () => {
    const body = "\uFEFF# 标题🙂\r\n\r\n**literal** <tag> &amp;\r\n";
    const result = await readPageImport(new File([body], `中文.${extension}`, { type: "application/octet-stream" }), t);
    assert.deepEqual(result, { name: "中文", body });
  });
}

test("note picker accepts all three formats; unsupported and oversized files fail before reading", async () => {
  assert.equal(pageImportAccept, ".md,.markdown,.txt");
  for (const name of ["note.txt.exe", "note.docx", "note", "note.pdf"]) {
    await assert.rejects(() => readPageImport({ name, size: 1, arrayBuffer() { throw Error("must not read"); } }, t), /Choose an/);
  }
  await assert.rejects(() => readPageImport({ name: "large.txt", size: policy.maxDocumentBytes + 1, arrayBuffer() { throw Error("must not read"); } }, t), /must not exceed/);
  await assert.rejects(() => readPageImport({ name: "large.txt", size: 1, async arrayBuffer() { return new ArrayBuffer(policy.maxDocumentBytes + 1); } }, t), /must not exceed/);
});

test("UTF-8 errors and read failures are reported; empty TXT files retain the normal untitled fallback", async () => {
  await assert.rejects(() => readPageImport(new File([new Uint8Array([0xff, 0xfe, 0x00])], "bad.txt"), t), /UTF-8/);
  await assert.rejects(() => readPageImport({ name: "read.txt", size: 1, async arrayBuffer() { throw Error("disk read failed"); } }, t), /disk read failed/);
  assert.deepEqual(await readPageImport(new File([], ".txt"), t), { name: "Untitled page", body: "" });
});

test("Markdown export preserves every source byte without injecting the metadata name", () => {
  for (const body of ["", "正文\n", "# **文档**\r\n\r\n正文\r\n", "文档\n====\n\n正文", "---\r\ntags: [a]\r\n---\r\n\r\n正文\r\n"]) {
    assert.equal(exportStudioMarkdown("Independent *name*", body), body);
  }
});

test("plain export removes headings and formatting but retains Unicode, literal punctuation and code", () => {
  const body = "# **标题🙂**\r\n\r\n正文 **粗体**、_斜体_、~~删除~~、`a_b`。\r\n\r\n\\*literal\\* &amp; &#x4E2D;\r\n\r\n```js\r\n  const a = '**not markup**';\r\n  <tag>&amp;</tag>\r\n```\r\n";
  const text = exportStudioPlainText("标题🙂", body);
  assert.equal(text, "标题🙂\n\n正文 粗体、斜体、删除、a_b。\n\n*literal* & 中\n\n  const a = '**not markup**';\n  <tag>&amp;</tag>");
  assert.equal(exportStudioMarkdown("标题🙂", body), body, "Markdown export still preserves original source bytes");
});

test("plain export renders only body content including an existing Setext heading", () => {
  assert.equal(exportStudioPlainText("标题", "标题\n====\n\n正文"), "标题\n\n正文");
  assert.equal(exportStudioPlainText("Title *literal* [link](url) <tag> &amp;", "Body"), "Body");
  assert.equal(exportStudioPlainText("Title", ""), "");
  assert.equal(exportStudioPlainText("", ""), "");
});

test("plain export preserves link destinations and image descriptions without Markdown reference definitions", () => {
  assert.equal(exportStudioPlainText("", "[Guide][g] and ![图🙂](assets/pic.png)\n\n[g]: https://example.test/guide \"Title\"\n"), "Guide (https://example.test/guide) and 图🙂");
  assert.equal(exportStudioPlainText("", "<https://example.test>\n"), "https://example.test");
});

test("plain export decodes entities once and resolves reference links and images throughout the document", () => {
  assert.equal(exportStudioPlainText("", "&amp;amp; `&amp;` [A &amp; B][REF] ![A &amp; B][image]\n\n> Sources\n>\n> [ref]: https://example.test/?a=1&b=2\n\n[ref]: https://ignored.test\n[image]: assets/a.png\n"),
    "&amp; &amp; A & B (https://example.test/?a=1&b=2) A & B\n\nSources");
});

test("plain export retains list hierarchy and task state, including mixed lists", () => {
  assert.equal(exportStudioPlainText("", "- one\n  - child\n- two\n"), "• one\n  \n  • child\n• two");
  assert.equal(exportStudioPlainText("", "3. third\n4. fourth\n"), "3. third\n4. fourth");
  assert.equal(exportStudioPlainText("", "- regular\n- [ ] pending\n- [x] done\n"), "• regular\n☐ pending\n☑ done");
});

test("plain export preserves nested task state and zero-based numbered lists", () => {
  assert.equal(exportStudioPlainText("", "- [ ] **pending**\n- [x] done\n"), "☐ pending\n☑ done");
  assert.equal(exportStudioPlainText("", "- [ ] parent\n  - [x] child\n"), "☐ parent\n  ☑ child");
  assert.equal(exportStudioPlainText("", "0. zero\n1. one\n"), "0. zero\n1. one");
  assert.equal(exportStudioPlainText("", "- regular\n\n- [ ] **pending**\n\n- [x] done\n"), "• regular\n☐ pending\n☑ done");
});

test("plain export preserves line breaks, quotations and table columns as text", () => {
  const body = "> quoted **text**\n>\n> next\n\nFirst  \nSecond\n\n| 中文 | Two |\n| --- | --- |\n| **值** | `a_b` |\n\n---\n\nAfter";
  assert.equal(exportStudioPlainText("", body), "quoted text\n\nnext\n\nFirst\nSecond\n\n中文\tTwo\n值\ta_b\n\nAfter");
});

test("plain export retains frontmatter values and literal HTML without attaching or loading source markup", () => {
  const before = document.body.innerHTML;
  const body = '---\ntags: [one]\n---\n\n# Title\n\n<img src="https://invalid.test/leak" onerror="alert(1)">\n';
  const text = exportStudioPlainText("Title", body);
  assert.equal(text, 'tags: [one]\n\nTitle\n\n<img src="https://invalid.test/leak" onerror="alert(1)">');
  assert.equal(document.body.innerHTML, before);
});

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  test(`${locale}: TXT import, error and export labels are translated`, () => {
    for (const key of ["page.import", "page.importHint", "page.importType", "page.importTooLarge", "page.importEncoding", "page.exportPlainText"]) {
      assert.notEqual(translate(key, { size: 2 }, locale), key);
    }
    assert.match(translate("page.importType", locale), /\.txt/);
    assert.match(translate("page.exportPlainText", locale), /(?:纯文本|純文字|plain text)/i);
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
async function menu(disabled = false) {
  setLocale("en");
  const calls: string[] = [];
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(EditorFileMenu, { kind: "note", name: "Name", visible: true, disabled,
    onExport: () => calls.push("original"), onExportPlainText: () => calls.push("text"), onArchive: () => calls.push("archive") })));
  const open = async () => act(async () => {
    host.querySelector("button")!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
  });
  return { calls, open, cleanup: async () => { await act(async () => root.unmount()); host.remove(); } };
}

test("note menu offers separate working Markdown/TXT actions", async () => {
  const notes = await menu();
  try {
    await notes.open();
    assert.ok(document.querySelector(`[role="menuitem"][aria-label="${translate("page.exportMarkdown")}"]`));
    const text = document.querySelector<HTMLElement>(`[role="menuitem"][aria-label="${translate("page.exportPlainText")}"]`)!;
    assert.ok(text);
    await act(async () => { text.click(); await settle(); });
    assert.deepEqual(notes.calls, ["text"]);
    await notes.open();
    await act(async () => { document.querySelector<HTMLElement>(`[role="menuitem"][aria-label="${translate("page.exportMarkdown")}"]`)!.click(); await settle(); });
    assert.deepEqual(notes.calls, ["text", "original"]);
  } finally { await notes.cleanup(); }
});

test("busy/loading note menus cannot invoke either export action", async () => {
  const ui = await menu(true);
  try {
    await ui.open();
    for (const label of [translate("page.exportMarkdown"), translate("page.exportPlainText")]) {
      const item = document.querySelector<HTMLElement>(`[role="menuitem"][aria-label="${label}"]`)!;
      assert.equal(item.getAttribute("aria-disabled"), "true");
      await act(async () => item.click());
    }
    assert.deepEqual(ui.calls, []);
  } finally { await ui.cleanup(); }
});

test("TXT download writes UTF-8 bytes with a plain-text MIME and uses the existing native save transport", async () => {
  const originalCreate = URL.createObjectURL, originalRevoke = URL.revokeObjectURL;
  const originalClick = dom.window.HTMLAnchorElement.prototype.click;
  let blob: Blob | undefined, filename = "";
  URL.createObjectURL = (value) => { blob = value as Blob; return "blob:test"; };
  URL.revokeObjectURL = () => {};
  dom.window.HTMLAnchorElement.prototype.click = function () { filename = this.download; };
  const text = exportStudioPlainText("标题🙂", "**正文**");
  try {
    await saveWidgetExport("标题🙂.txt", new TextEncoder().encode(text), "text/plain;charset=utf-8");
    assert.equal(filename, "标题🙂.txt");
    assert.equal(blob?.type, "text/plain;charset=utf-8");
    assert.equal(await blob!.text(), "正文");
    let request: any;
    (window as any).puddingElectronDesktop = { saveExport: async (value: any) => { request = value; return { saved: false }; } };
    assert.deepEqual(await saveWidgetExport("标题🙂.txt", new TextEncoder().encode(text), "text/plain;charset=utf-8"), { saved: false });
    assert.equal(request.filename, "标题🙂.txt");
    assert.equal(Buffer.from(request.data, "base64").toString("utf8"), text);
  } finally {
    delete (window as any).puddingElectronDesktop;
    URL.createObjectURL = originalCreate; URL.revokeObjectURL = originalRevoke;
    dom.window.HTMLAnchorElement.prototype.click = originalClick;
  }
});

test("landing and note detail wire the shared import policy and both current-buffer export callbacks", () => {
  const landing = readFileSync(new URL("../src/studio/StudioPane.tsx", import.meta.url), "utf8");
  assert.match(landing, /accept=\{pageImportAccept\}/);
  assert.match(landing, /await readPageImport\(file, t\)/);
  const detail = readFileSync(new URL("../src/studio/page/PageDetail.tsx", import.meta.url), "utf8");
  assert.match(detail, /onExport=\{\(\) => exportPage\(false\)\} onExportPlainText=\{\(\) => exportPage\(true\)\}/);
  assert.match(detail, /const body = draft\?\.body \?\? content\.data\?\.body/);
});
