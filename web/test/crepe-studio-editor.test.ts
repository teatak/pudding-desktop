import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "HTMLDivElement", "SVGElement", "DocumentFragment", "DOMParser", "CustomEvent", "MutationObserver", "getComputedStyle", "ShadowRoot", "FileReader"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key] });
}
for (const key of ["requestAnimationFrame", "cancelAnimationFrame", "addEventListener", "removeEventListener", "dispatchEvent"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key].bind(dom.window) });
for (const key of ["IntersectionObserver", "ResizeObserver"])
  Object.defineProperty(globalThis, key, { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
dom.window.Range.prototype.getClientRects = () => [] as any;
dom.window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
const server = await createTestViteServer();
const { StudioEditor } = await server.ssrLoadModule("/src/components/markdown/crepe/studioEditor.ts");
const { dropSelection } = await server.ssrLoadModule("/src/components/markdown/crepe/dropSelection.ts");
const { findMatches, studioFindKey } = await server.ssrLoadModule("/src/components/markdown/crepe/find.ts");
const { selectedText } = await server.ssrLoadModule("/src/lib/selectionComment.ts");
const { AllSelection, NodeSelection, TextSelection } = await import("@milkdown/kit/prose/state");
const { Fragment } = await import("@milkdown/kit/prose/model");
const { closeHistory } = await import("@milkdown/kit/prose/history");
const { EditorView: CodeView } = await import("@codemirror/view");
const { wrapIn } = await import("@milkdown/kit/prose/commands");
const { commandsCtx, editorViewCtx, EditorViewReady } = await import("@milkdown/kit/core");
const { toggleStrongCommand } = await import("@milkdown/kit/preset/commonmark");
after(() => dom.window.close());

async function fixture(t: TestContext, value: string, documentTitle = "Title") {
  const root = document.body.appendChild(document.createElement("div"));
  const changes: { value: string; title: string }[] = [], saves: { value: string; title: string }[] = [];
  const references: any[] = [], errors: unknown[] = [], notifications: string[] = [];
  const matchReports: number[] = [];
  const props = {
    visible: true, path: "note.md", value, documentTitle,
    onChange(value: string, title: string) { changes.push({ value, title }); props.value = value; if (title !== undefined) props.documentTitle = title; },
    onSave() { saves.push({ value: props.value, title: props.documentTitle }); },
    onReferenceSelection(range: any) { references.push(range); },
    onOpenLink() {},
    pageControls: { reportMatches(count: number) { matchReports.push(count); } },
  };
  const studio = new StudioEditor({ root, props: () => props, t: (key: string) => key, changed() {},
    failed(error: unknown) { errors.push(error); }, notify(message: string) { notifications.push(message); }, pickImages() {} });
  t.after(async () => { await studio.destroy(); root.remove(); assert.deepEqual(errors, []); });
  await studio.create();
  studio.view.setProps({ handleScrollToSelection: () => true });
  const select = (from: number, to = from) => {
    studio.view.dispatch(studio.view.state.tr.setSelection(TextSelection.create(studio.view.state.doc, from, to)));
  };
  const block = (text: string) => studio.source.segments(studio.view.state.doc).find((part: any) => part.node.textContent === text);
  const clipboard = (kind: "copy" | "cut" | "paste", text = "") => {
    const data = new Map([["text/plain", text]]);
    const event = new dom.window.Event(kind, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: {
      types: ["text/plain"], files: [], getData: (type: string) => data.get(type) ?? "", setData: (type: string, value: string) => data.set(type, value),
      clearData: () => data.clear(),
    } });
    studio.view.dom.dispatchEvent(event);
    return { text: data.get("text/plain"), prevented: event.defaultPrevented };
  };
  return { studio, root, props, changes, saves, references, notifications, matchReports, select, block, clipboard };
}

test("Studio's complete Crepe Builder opens source without changes or undo items, including native trailing blocks", async (t) => {
  for (const source of ["", "# Heading", "```js\nconst value = 1;\n```\n", "---\r\ntitle: File\r\n---\r\n\r\n| A | B |\r\n| - | - |\r\n| 1 | 2 |\r\n\r\n"]) {
    const { studio, changes } = await fixture(t, source);
    assert.equal(studio.source.serialize(studio.view.state.doc), source);
    assert.deepEqual(changes, []);
    assert.equal(studio.canHistory("undo"), false);
    assert.equal(studio.view.state.schema.nodes.documentTitle, undefined);
    assert.equal(studio.source.serialize(studio.view.state.doc), source);
  }
});

test("Studio renders a streamed heading before typing catches up without writing the preview", async (t) => {
  const { studio, props, changes } = await fixture(t, "");
  const originalDoc = studio.view.state.doc;
  const heading = "A streaming heading with enough words to observe its gradual appearance";
  (props as any).editing = {
    body: "", operations: [{ operationID: "heading", state: "active", from: 0, to: 0 }],
    previews: { heading: [`# ${heading}\n\nA paragraph that follows the heading and stays in the same streamed edit.`] },
  };
  studio.refresh();
  let partial: Element | null = null;
  const deadline = performance.now() + 2000;
  while (performance.now() < deadline) {
    const element = studio.view.dom.querySelector('[data-ai-phase="typing"] h1');
    const text = element?.textContent ?? "";
    if (text && heading.startsWith(text) && text.length < heading.length) { partial = element; break; }
    await new Promise(resolve => setTimeout(resolve, 15));
  }
  assert.ok(partial, "the first characters already use heading markup while the rest is still buffered");
  assert.ok(partial.querySelector(".pudding-ai-caret"), "the typing caret stays on the heading line");
  assert.equal(studio.view.state.doc, originalDoc);
  assert.equal(props.value, "");
  assert.deepEqual(changes, []);
  assert.equal(studio.canHistory("undo"), false);
});

test("Studio publishes edits synchronously before save and references exact body coordinates", async (t) => {
  const { studio, root, props, changes, saves, references, select, block } = await fixture(t, "Before.\r\n\r\nTarget🙂.\r\n", "Metadata");
  const target = block("Target🙂.");
  studio.view.dispatch(studio.view.state.tr.insertText("New ", target.pos + 1));
  assert.equal(changes.at(-1)?.value, "Before.\r\n\r\nNew Target🙂.\r\n");
  const save = new dom.window.KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true });
  root.dispatchEvent(save);
  assert.equal(save.defaultPrevented, true);
  assert.deepEqual(saves, [{ value: props.value, title: "Metadata" }]);
  select(target.pos + 1 + "New ".length, target.pos + 1 + "New Target🙂".length);
  studio.referenceSelection();
  assert.equal(selectedText(props.value, references[0]), "Target🙂");
});

test("Studio external minimal updates keep untouched nodes, selection and local undo history", async (t) => {
  const { studio, props, changes, select, block } = await fixture(t, "First.\n\nEditable.\n\nLast.\n");
  const middle = block("Editable.");
  select(middle.pos + 1 + "Editable".length);
  studio.insert("!");
  const kept = block("Editable!.").node;
  const previousChanges = changes.length;
  props.value = props.value.replace("First.", "Remote first.");
  props.documentTitle = "Remote longer metadata";
  studio.sync();
  assert.equal(changes.length, previousChanges);
  assert.equal(studio.source.serialize(studio.view.state.doc), props.value);
  assert.strictEqual(block("Editable!.").node, kept);
  assert.equal(studio.view.state.selection.$from.parent.textContent, "Editable!.");
  assert.equal(studio.view.state.selection.$from.parentOffset, "Editable!".length);
  assert.equal(studio.canHistory("undo"), true);
  studio.history("undo");
  assert.equal(props.value, "Remote first.\n\nEditable.\n\nLast.\n");
  assert.equal(props.documentTitle, "Remote longer metadata");
});

test("Studio whole-body paste creates native headings, images, code and literal HTML without changing metadata", async (t) => {
  const { studio, props, select, clipboard } = await fixture(t, "Old body.\n", "Metadata");
  select(1, studio.view.state.doc.content.size - 1);
  const pasted = '# New heading\n\n![Alt 中文](assets/paste.png "Caption")\n\n```html\n<div>🙂</div>\n```\n\n<img src="https://invalid.test/literal">\n';
  assert.equal(clipboard("paste", pasted).prevented, true);
  assert.equal(props.documentTitle, "Metadata");
  const blocks = studio.source.segments(studio.view.state.doc);
  assert.deepEqual(blocks.map((part: any) => part.node.type.name), ["heading", "paragraph", "code_block", "markdownSource"]);
  assert.equal(blocks[1].node.firstChild.attrs.alt, "Alt 中文");
  assert.equal(blocks[1].node.firstChild.attrs.title, "Caption");
  assert.equal(blocks[2].node.textContent, "<div>🙂</div>");
  assert.equal(blocks[3].node.textContent, '<img src="https://invalid.test/literal">');
  assert.match(props.value, /!\[Alt 中文\]\(assets\/paste\.png "Caption"\)/);
  assert.equal(studio.view.dom.querySelector('img[src="https://invalid.test/literal"]'), null);
});

test("Studio pastes text literally inside fenced code and raw source", async (t) => {
  const { studio, props, select, block, clipboard } = await fixture(t, "```txt\ncode\n```\n\n<!-- source -->\n");
  const code = block("code");
  select(code.pos + 1, code.pos + 5);
  studio.insert("![literal](asset.png)\n**text**");
  assert.equal(studio.view.state.doc.child(0).type.name, "code_block");
  assert.equal(studio.view.state.doc.child(0).textContent, "![literal](asset.png)\n**text**");
  const raw = block("<!-- source -->");
  select(raw.pos + 1, raw.pos + 1 + raw.node.content.size);
  studio.insert("<details>\n\nraw\n\n</details>");
  assert.equal(block("<details>\n\nraw\n\n</details>").node.type.name, "markdownSource");
  assert.ok(props.value.includes("<details>\n\nraw\n\n</details>"));
});

test("Studio inline paste retains trailing spaces, unselected text and each mark boundary", async (t) => {
  for (const [value, plain, strong] of [
    ["Recovered ", "Recovered ", ["kept", "end"]],
    ["**bold** ", "bold ", ["kept", "bold", "end"]],
    [" ", " ", ["kept", "end"]],
  ] as const) await t.test(JSON.stringify(value), async (t) => {
    const source = "Prefix **kept** TARGETSuffix **end**.\n\nUntouched **block**.\n";
    const { studio, props, select, block, clipboard } = await fixture(t, source, "Metadata");
    const paragraph = studio.source.segments(studio.view.state.doc)[0];
    const untouched = block("Untouched block.").node;
    const start = paragraph.pos + 1 + "Prefix kept ".length;
    select(start, start + "TARGET".length);
    assert.equal(clipboard("paste", value).prevented, true);
    assert.equal(props.value, source.replace("TARGET", value));
    assert.equal(props.documentTitle, "Metadata");
    const pasted = studio.view.state.doc.child(0);
    assert.equal(pasted.textContent, `Prefix kept ${plain}Suffix end.`);
    const strongText: string[] = [];
    pasted.descendants((node: any) => {
      if (node.isText && node.marks.some((mark: any) => mark.type.name === "strong")) strongText.push(node.text);
    });
    assert.deepEqual(strongText, strong, "Trailing whitespace must remain outside the pasted bold mark");
    assert.equal(block("Untouched block.").node, untouched);
    studio.history("undo");
    assert.equal(props.value, source);
  });
});

test("inline code paste preserves literal text for full, partial and reversed selections", async (t) => {
  for (const [start, end] of [[0, 3], [0, 2], [1, 3], [1, 2], [3, 0], [3, 1]]) {
    for (const value of ["<div>**literal**</div>", "**bold**", "`tick` and ``ticks``", "中文🙂"]) {
      await t.test(`${start}:${end} ${value}`, async (t) => {
        const source = "Use `old` here.\n\nUntouched **block**.\n";
        const { studio, props, select, clipboard, block } = await fixture(t, source);
        const untouched = block("Untouched block.").node;
        select(5 + start, 5 + end);
        assert.equal(clipboard("paste", value).prevented, true);
        const expected = "old".slice(0, Math.min(start, end)) + value + "old".slice(Math.max(start, end));
        const paragraph = studio.view.state.doc.firstChild;
        assert.equal(paragraph.textContent, `Use ${expected} here.`);
        const code = paragraph.child(1);
        assert.equal(code.text, expected);
        assert.deepEqual(code.marks.map((mark: any) => mark.type.name), ["inlineCode"]);
        assert.equal(block("Untouched block.").node, untouched);
        const reloaded = studio.source.parse(props.value).firstChild;
        assert.equal(reloaded.child(1).text, expected, "saved Markdown retains literal backticks and Unicode");
        assert.equal(reloaded.child(1).marks[0].type.name, "inlineCode");
        studio.history("undo");
        assert.equal(props.value, source, "one undo restores the original body");
      });
    }
  }
});

test("inline code caret and mixed-range paste respect the code span's closed boundaries", async (t) => {
  for (const [from, to, coded] of [[6, 6, true], [5, 5, false], [8, 8, false], [4, 8, false], [5, 9, false]]) {
    await t.test(`${from}:${to}`, async (t) => {
      const source = "Use `old` here.\n";
      const { studio, props, select, clipboard } = await fixture(t, source);
      select(from, to);
      clipboard("paste", "**bold**");
      const marks: string[][] = [];
      studio.view.state.doc.descendants((node: any) => {
        if (node.isText && node.text.includes("bold")) marks.push(node.marks.map((mark: any) => mark.type.name));
      });
      assert.deepEqual(marks, [[coded ? "inlineCode" : "strong"]]);
      studio.history("undo");
      assert.equal(props.value, source);
    });
  }
  const { studio, select, clipboard } = await fixture(t, "`left` middle `right`\n");
  select(2, studio.view.state.doc.firstChild.content.size);
  clipboard("paste", "**bold**");
  assert.equal(studio.view.state.doc.firstChild.child(1).marks[0].type.name, "strong", "two code ends do not make the whole selected range code");
});

test("replacing a code span at a paragraph boundary preserves its mark and a fresh read", async (t) => {
  for (const source of ["`old`\n", "At end `old`\n", "`old` at start\n"]) await t.test(source.trim(), async (t) => {
    const { studio, props, select, clipboard } = await fixture(t, source);
    let start = 0;
    studio.view.state.doc.descendants((node: any, pos: number) => { if (node.isText && node.text === "old") start = pos; });
    select(start, start + 3);
    clipboard("paste", "**literal**");
    assert.equal(props.value, source.replace("old", "**literal**"));
    assert.equal(studio.source.parse(props.value).textContent, source.trim().replace("`old`", "**literal**"));
    studio.history("undo");
    assert.equal(props.value, source);
  });
});

test("explicit code mark removal permits Markdown paste inside the former span", async (t) => {
  const { studio, select, clipboard } = await fixture(t, "Use `old` here.\n");
  select(6);
  studio.view.dispatch(studio.view.state.tr.setStoredMarks([]));
  clipboard("paste", "**bold**");
  const bold = studio.view.state.doc.firstChild.child(2);
  assert.equal(bold.text, "bold");
  assert.deepEqual(bold.marks.map((mark: any) => mark.type.name), ["strong"]);
});

test("image paste over a complete code span inserts literal asset syntax with the code mark", async (t) => {
  const source = "Use `old` here.\n";
  const { studio, props, select } = await fixture(t, source);
  (props as any).onUploadImages = async () => ["assets/image.png"];
  select(5, 8);
  await studio.uploadImages([new dom.window.File(["fixture"], "image.png", { type: "image/png" })]);
  assert.equal(props.value, "Use `![image](assets/image.png)` here.\n");
  assert.equal(studio.view.state.doc.firstChild.child(1).type.name, "text");
  studio.history("undo");
  assert.equal(props.value, source);
});

test("uploaded images leave a collapsed caret after all inserted content and preserve typing and history", async (t) => {
  for (const { source, collapsed = false, multiple = false, backwards = false } of [
    { source: "Before selected after.\n" },
    { source: "Before **selected** after.\n" },
    { source: "Before `selected` after.\n" },
    { source: "```text\nBefore selected after.\n```\n" },
    { source: "- Before selected after.\n" },
    { source: "> Before selected after.\n" },
    { source: "Before selected after.\n", collapsed: true },
    { source: "Before selected after.\n", multiple: true, backwards: true },
    { source: "Before **selected** after.\n", multiple: true },
    { source: "", multiple: true },
  ]) await t.test(JSON.stringify({ source, collapsed, multiple, backwards }), async (t) => {
    const { studio, props, select } = await fixture(t, source);
    const paths = multiple ? ["assets/one.png", "assets/two.png"] : ["assets/one.png"];
    (props as any).onUploadImages = async () => paths;
    let from = 1;
    studio.view.state.doc.descendants((node: any, pos: number) => {
      if (node.isText && node.text.includes("selected")) from = pos + node.text.indexOf("selected");
    });
    const to = collapsed || !source ? from : from + "selected".length;
    select(backwards ? to : from, backwards ? from : to);
    const inserted = paths.map(src => `![image](${src})`).join("");
    const expected = (text: string) => source ? source.replace(/^- /, "* ").replace("selected", text + (collapsed ? "selected" : "")) : text;
    await studio.uploadImages([new dom.window.File(["fixture"], "image.png", { type: "image/png" })]);
    const saved = props.value;
    assert.equal(saved, expected(inserted));
    assert.equal(studio.view.state.selection.empty, true, "typing must not replace the upload");
    assert.equal(studio.view.state.selection.$from.parent.inlineContent, true);
    studio.view.dispatch(closeHistory(studio.view.state.tr).insertText("NEXT"));
    assert.equal(props.value, expected(inserted + "NEXT"));
    studio.history("undo");
    assert.equal(props.value, saved);
    studio.history("undo");
    assert.equal(props.value, source);
    studio.history("redo");
    assert.equal(props.value, saved);
    assert.equal(studio.view.state.selection.empty, true);
    studio.view.dispatch(closeHistory(studio.view.state.tr).insertText("NEW"));
    assert.ok(props.value.includes(inserted), "typing after redo also keeps every image");
    assert.equal(studio.canHistory("redo"), false);
    studio.view.state.doc.check();
  });
});

test("uploaded images use the fitted insertion end for whole-document and cross-block replacements", async (t) => {
  for (const whole of [true, false]) await t.test(whole ? "whole document" : "cross block", async (t) => {
    const source = "First selected\n\nLast remaining.\n";
    const { studio, props, select, block } = await fixture(t, source);
    (props as any).onUploadImages = async () => ["assets/one.png", "assets/two.png"];
    if (whole) studio.view.dispatch(studio.view.state.tr.setSelection(new AllSelection(studio.view.state.doc)));
    else select(7, block("Last remaining.").pos + 6);
    await studio.uploadImages([new dom.window.File(["fixture"], "image.png", { type: "image/png" })]);
    const inserted = "![image](assets/one.png)![image](assets/two.png)";
    const expected = (text: string) => whole ? text + "\n" : "First " + text + "remaining.\n";
    assert.equal(props.value, expected(inserted));
    assert.equal(studio.view.state.selection.empty, true);
    studio.view.dispatch(studio.view.state.tr.insertText("NEXT"));
    assert.equal(props.value, expected(inserted + "NEXT"));
    studio.view.state.doc.check();
  });
});

test("delayed uploads retain picker and drop targets without focusing another editor", async (t) => {
  for (const picker of [true, false]) await t.test(picker ? "picker" : "drop", async (t) => {
    const { studio, props, select } = await fixture(t, "Before selected after.\n");
    const other = await fixture(t, "Other document.\n");
    let complete!: (paths: string[]) => void;
    (props as any).onUploadImages = () => new Promise<string[]>(resolve => { complete = resolve; });
    select(8, 16);
    if (picker) { studio.pickImages(); select(1); }
    const pending = studio.uploadImages([new dom.window.File(["fixture"], "image.png", { type: "image/png" })], picker ? undefined : 8, picker);
    select(2);
    props.visible = false;
    other.studio.view.focus();
    const otherSelection = other.studio.view.state.selection;
    complete(["assets/one.png", "assets/two.png"]);
    await pending;
    assert.equal(props.value, "Before ![image](assets/one.png)![image](assets/two.png)" + (picker ? "" : "selected") + " after.\n");
    assert.equal(studio.view.state.selection.empty, true);
    assert.equal(studio.view.state.selection.from, 10);
    assert.equal(other.props.value, "Other document.\n");
    assert.ok(other.studio.view.state.selection.eq(otherSelection));
    assert.equal(document.activeElement, other.studio.view.dom);
  });
});

test("image uploads synchronize a mounted CodeMirror caret without stealing another editor's focus", async (t) => {
  for (const background of [false, true]) await t.test(background ? "background" : "focused", async (t) => {
    const { studio, props, select } = await fixture(t, "```text\nBefore selected after.\n```\n");
    select(8, 16);
    studio.view.focus();
    const element = studio.view.dom.querySelector(".cm-editor");
    assert.ok(element, "the code block is mounted");
    const code = CodeView.findFromDOM(element)!;
    code.dispatch({ selection: { anchor: 7, head: 15 } });
    let complete!: (paths: string[]) => void;
    (props as any).onUploadImages = () => new Promise<string[]>(resolve => { complete = resolve; });
    const pending = studio.uploadImages([new dom.window.File(["fixture"], "image.png", { type: "image/png" })]);
    const other = background ? await fixture(t, "Other document.\n") : undefined;
    if (other) { props.visible = false; other.studio.view.focus(); }
    const focused = document.activeElement;
    complete(["assets/image.png"]);
    await pending;
    const inserted = "![image](assets/image.png)";
    assert.equal(code.state.selection.main.empty, true);
    assert.equal(code.state.selection.main.head, 7 + inserted.length);
    assert.equal(document.activeElement, focused);
    if (other) assert.equal(other.props.value, "Other document.\n");
    else {
      code.dispatch(code.state.replaceSelection("NEXT"));
      assert.equal(props.value, "```text\nBefore " + inserted + "NEXT after.\n```\n");
    }
  });
});

test("changed or destroyed upload targets cancel insertion without changing newer content", async (t) => {
  for (const action of ["typing", "destroy", "picker change"] as const) await t.test(action, async (t) => {
    const { studio, props, select, notifications } = await fixture(t, "Before selected after.\n");
    let complete!: (paths: string[]) => void;
    let calls = 0;
    (props as any).onUploadImages = () => { calls++; return new Promise<string[]>(resolve => { complete = resolve; }); };
    select(8, 16);
    if (action === "picker change") { studio.pickImages(); studio.view.dispatch(studio.view.state.tr.insertText("NEW")); }
    const pending = studio.uploadImages([new dom.window.File(["fixture"], "image.png", { type: "image/png" })], undefined, action === "picker change");
    if (action === "typing") studio.view.dispatch(studio.view.state.tr.insertText("NEW"));
    if (action === "destroy") await studio.destroy();
    const current = props.value;
    if (calls) complete(["assets/image.png"]);
    await pending;
    assert.equal(props.value, current);
    assert.deepEqual(notifications, ["editor.insertCanceled"]);
    assert.equal(calls, action === "picker change" ? 0 : 1);
  });
});

test("Studio copy and cut retain every selected Unicode character and complete body bytes", async (t) => {
  const source = "First.\r\n\r\nTarget🙂.\r\n";
  const { studio, props, select, block, clipboard } = await fixture(t, source);
  const target = block("Target🙂.");
  select(target.pos + 1, target.pos + 2);
  assert.equal(clipboard("copy").text, "T");
  select(target.pos + 1, target.pos + 1 + "Target🙂".length);
  assert.equal(clipboard("copy").text, "Target🙂");
  select(1, studio.view.state.doc.content.size - 1);
  assert.equal(clipboard("copy").text, source);
  select(target.pos + 1, target.pos + 1 + "Target🙂".length);
  assert.equal(clipboard("cut").text, "Target🙂");
  assert.equal(props.value, "First.\r\n\r\n.\r\n");
  studio.history("undo");
  assert.equal(props.value, source);
});

test("Studio cross-block paste and full replacement keep every line in the body", async (t) => {
  const { studio, props, select, block } = await fixture(t, "# Heading\n\nFirst.\n\nLast.\n", "Metadata");
  select(5, block("First.").pos + 6);
  studio.insert("replacement\n\n![image](assets/test.png)\n\n```js\ncode\n```\n");
  studio.view.state.doc.check();
  assert.equal(studio.view.state.schema.nodes.documentTitle, undefined);
  assert.equal(props.value.includes("Last."), true);
  studio.view.dispatch(studio.view.state.tr.setSelection(new AllSelection(studio.view.state.doc)));
  studio.insert("Replacement body.\n\nSecond.");
  assert.equal(studio.view.state.doc.firstChild.type.name, "paragraph");
  assert.equal(props.value, "Replacement body.\n\nSecond.\n");
});

test("Studio drag-copy followed by an external update does not conflate repeated source identities", async (t) => {
  const { studio, props, block } = await fixture(t, "Keep.\n\n\tAlpha\n\nOther.\n");
  const alpha = block("\tAlpha");
  studio.view.dispatch(studio.view.state.tr.setSelection(NodeSelection.create(studio.view.state.doc, alpha.pos)));
  studio.view.dragging = { slice: studio.view.state.selection.content(), move: false };
  dropSelection(studio.view, studio.source, 0, true);
  studio.view.dragging = null;
  const duplicates = studio.source.segments(studio.view.state.doc).filter((part: any) => part.node.textContent === "\tAlpha");
  assert.equal(duplicates.length, 2);
  assert.notEqual(duplicates[0].node.attrs.sourceID, duplicates[1].node.attrs.sourceID);
  assert.equal(duplicates[1].node.attrs.sourceID, alpha.node.attrs.sourceID);
  assert.equal(props.value, "\tAlpha\n\nKeep.\n\n\tAlpha\n\nOther.\n");
  props.value = "\tAlpha\n\n\nRemote.\n\n\tAlpha\n\nOther.\n";
  studio.sync();
  assert.equal(studio.source.serialize(studio.view.state.doc), props.value);
  studio.flush();
  assert.equal(props.value, "\tAlpha\n\n\nRemote.\n\n\tAlpha\n\nOther.\n");
});

test("Studio assigns distinct identities to new and split paragraphs before retaining remote source", async (t) => {
  const { studio, props, references, select, block } = await fixture(t, "Old.\n");
  const { state } = studio.view;
  const first = state.schema.nodes.paragraph.create(null, state.schema.text("LeftRight"));
  const second = state.schema.nodes.paragraph.create(null, state.schema.text("New🙂"));
  studio.view.dispatch(state.tr.insert(state.doc.content.size, Fragment.fromArray([first, second])));
  const left = block("LeftRight");
  studio.view.dispatch(studio.view.state.tr.split(left.pos + 1 + "Left".length));
  const blocks = studio.source.segments(studio.view.state.doc);
  const ids = blocks.map((part: any) => part.node.attrs.sourceID);
  assert.equal(ids.every(Boolean), true);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(blocks.map((part: any) => part.node.textContent), ["Old.", "Left", "Right", "New🙂"]);
  props.value = "Remote.\n\nLeft\n\n\nRight\n\nNew🙂\n\n";
  studio.sync();
  assert.equal(studio.source.serialize(studio.view.state.doc), props.value);
  const right = block("Right");
  select(right.pos + 1, right.pos + 1 + "Right".length);
  studio.referenceSelection();
  assert.equal(selectedText(props.value, references.at(-1)), "Right");
  studio.flush();
  assert.equal(props.value, "Remote.\n\nLeft\n\n\nRight\n\nNew🙂\n\n");
});

test("Studio allows adjacent drag copies while adjacent moves remain source-neutral", async (t) => {
  const { studio, props, block } = await fixture(t, "Before.\n\nCopied🙂.\n\nAfter.\n");
  const copied = block("Copied🙂.");
  const setDragging = (copy: boolean) => {
    studio.view.dispatch(studio.view.state.tr.setSelection(NodeSelection.create(studio.view.state.doc, copied.pos)));
    studio.view.dragging = { slice: studio.view.state.selection.content(), move: !copy };
  };
  setDragging(false);
  dropSelection(studio.view, studio.source, studio.view.state.selection.to, false);
  assert.equal(props.value, "Before.\n\nCopied🙂.\n\nAfter.\n");
  setDragging(true);
  dropSelection(studio.view, studio.source, studio.view.state.selection.to, true);
  studio.view.dragging = null;
  assert.equal(props.value, "Before.\n\nCopied🙂.\n\nCopied🙂.\n\nAfter.\n");
  const ids = studio.source.segments(studio.view.state.doc).map((part: any) => part.node.attrs.sourceID);
  assert.equal(new Set(ids).size, ids.length);
  studio.history("undo");
  assert.equal(props.value, "Before.\n\nCopied🙂.\n\nAfter.\n");
});

test("Studio keeps a locally wrapped block and its selection during an unrelated remote edit", async (t) => {
  const { studio, props, select, block } = await fixture(t, "Before.\n\nWrapped.\n\nAfter.\n");
  const wrapped = block("Wrapped.");
  select(wrapped.pos + 1 + "Wrap".length);
  wrapIn(studio.view.state.schema.nodes.blockquote)(studio.view.state, studio.view.dispatch);
  const kept = block("Wrapped.").node;
  assert.equal(kept.type.name, "blockquote");
  props.value = props.value.replace("Before.", "Remote before.");
  studio.sync();
  assert.equal(block("Wrapped.").node === kept, true, "unmodified blockquote must retain its original node");
  assert.equal(studio.view.state.selection.$from.parent.textContent, "Wrapped.");
  assert.equal(studio.view.state.selection.$from.parentOffset, "Wrap".length);
  studio.history("undo");
  assert.equal(props.value, "Remote before.\n\nWrapped.\n\nAfter.\n");
});

test("Studio model find spans text marks, counts offscreen long code and rejects cross-block or cross-cell matches", async (t) => {
  const lines = Array.from({ length: 3000 }, (_, index) => [0, 1499, 2999].includes(index) ? `needle ${index}` : `line ${index}`);
  const source = "nee**dle** and literal .*\n\nneedle\n\nCross\n\nBoundary\n\n| Left | Right |\n| --- | --- |\n| nee | dle |\n\nnee![image](assets/inline.png)dle\n\n```txt\n" + lines.join("\n") + "\n```\n";
  const { studio, root } = await fixture(t, source);
  const matches = findMatches(studio.view.state.doc, "NEEDLE");
  assert.equal(matches.length, 5);
  assert.equal(matches.filter((match: any) => match.code).length, 3);
  assert.equal(matches.every((match: any) => studio.view.state.doc.textBetween(match.from, match.to).toLowerCase() === "needle"), true);
  assert.equal(findMatches(studio.view.state.doc, "CrossBoundary").length, 0);
  assert.equal(findMatches(studio.view.state.doc, "LeftRight").length, 0);
  assert.equal(findMatches(studio.view.state.doc, ".*").length, 1);
  assert.equal(findMatches(studio.view.state.doc, "").length, 0);
  assert.ok(root.querySelectorAll(".cm-line").length < 3000);
});

test("Studio find navigation updates model highlights without changing source, focus, selection or undo", async (t) => {
  const { studio, root, props, changes, matchReports, select, block } = await fixture(t, "needle **needle**\n\n```txt\nneedle\n```\n");
  const first = block("needle needle");
  select(first.pos + 1);
  studio.insert("Local ");
  const selection = studio.view.state.selection;
  const source = props.value, changeCount = changes.length;
  const input = document.body.appendChild(document.createElement("input"));
  t.after(() => input.remove());
  input.focus();
  studio.find("needle", 2, root);
  assert.equal(studioFindKey.getState(studio.view.state).matches.length, 3);
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  assert.equal(matchReports.at(-1), 3);
  assert.equal(document.activeElement, input);
  assert.equal(studio.view.state.selection.eq(selection), true);
  assert.equal(studio.source.serialize(studio.view.state.doc), source);
  assert.equal(changes.length, changeCount);
  studio.find("needle", 0, root);
  studio.find("", 0, root);
  assert.equal(studioFindKey.getState(studio.view.state).matches.length, 0);
  assert.equal(studio.view.state.selection.eq(selection), true);
  assert.equal(studio.canHistory("undo"), true);
  studio.history("undo");
  assert.equal(props.value, "needle **needle**\n\n```txt\nneedle\n```\n");
});

test("Studio heading and body copy/cut include Markdown source and share undo", async (t) => {
  const source = "# Heading\n\nFirst🙂.\n\nLast.\n";
  const { studio, props, select, block, clipboard } = await fixture(t, source, "Metadata");
  select(1, block("First🙂.").pos + 1 + "First🙂".length);
  const copied = clipboard("copy").text!;
  assert.match(copied, /Heading/);
  assert.equal(copied.endsWith("First🙂"), true);
  assert.equal(clipboard("cut").text, copied);
  studio.history("undo");
  assert.equal(props.value, source);
  studio.view.dispatch(studio.view.state.tr.setSelection(new AllSelection(studio.view.state.doc)));
  assert.equal(clipboard("copy").text, source);
});

test("Studio print uses model tasks and code, embeds resolved assets and keeps raw HTML inert", async (t) => {
  const source = '# Metadata\n\n- [ ] pending\n- [x] complete\n- plain\n\n![Asset alt](assets/print.png "Asset title")\n\n```txt\nliteral <tag> & **markup**\nlast line\n```\n\n<img src="https://invalid.test/print">\n';
  const { studio, props, changes } = await fixture(t, source, "Metadata");
  const paths: string[] = [], revoked: string[] = [];
  Object.assign(props, { imageSource: async (path: string) => { paths.push(path); return "blob:pudding-print-fixture"; } });
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(url, "blob:pudding-print-fixture");
    return { blob: async () => new dom.window.Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }) } as any;
  });
  t.mock.method(URL, "revokeObjectURL", (url: string) => { revoked.push(url); });
  const article = await studio.print();
  assert.equal(article.querySelectorAll("h1").length, 1);
  assert.deepEqual([...article.querySelectorAll('input[type="checkbox"]')].map((node: any) => node.checked), [false, true]);
  assert.equal(article.querySelector('pre[data-language="txt"] > code')?.textContent, "literal <tag> & **markup**\nlast line");
  assert.deepEqual(paths, ["assets/print.png"]);
  assert.deepEqual(revoked, ["blob:pudding-print-fixture"]);
  assert.equal(article.querySelectorAll("img").length, 1);
  const image = article.querySelector("img")!;
  assert.equal(image.getAttribute("src"), "data:image/png;base64,AQID");
  assert.equal(image.getAttribute("alt"), "Asset alt");
  assert.equal(image.getAttribute("title"), "Asset title");
  assert.equal(article.querySelector("[data-markdown-source]")?.textContent, '<img src="https://invalid.test/print">');
  assert.equal(article.querySelector("[data-page-title],[sourceid],.cm-content,[contenteditable]"), null);
  assert.equal(props.value, source);
  assert.deepEqual(changes, []);
});

test("Studio simultaneous creation and early disposal isolate each Page's plugins and DOM", async (t) => {
  const mounts: HTMLElement[] = [], studios: any[] = [];
  const failures: unknown[] = [];
  const make = (name: string) => {
    const root = document.body.appendChild(document.createElement("div")); mounts.push(root);
    let changes = 0;
    const props = { path: `studio/${name}`, value: `${name} body.\n\n- first\n- second\n`, documentTitle: `${name} title`,
      onChange(value: string, title: string) { props.value = value; if (title !== undefined) props.documentTitle = title; changes++; }, onSave() {}, onOpenLink() {} };
    const studio = new StudioEditor({ root, props: () => props, t: (key: string) => key, changed() {},
      failed: (error: unknown) => failures.push(error), notify() {}, pickImages() {} }); studios.push(studio);
    return { root, props, studio, changes: () => changes };
  };
  t.after(async () => { await Promise.all(studios.map((studio) => studio.destroy())); mounts.forEach((root) => root.remove()); });
  const first = make("Disposed"), second = make("Second"), third = make("Third");
  const creating = first.studio.create();
  const disposing = first.studio.destroy();
  await Promise.all([creating, disposing, second.studio.create(), third.studio.create()]);
  assert.equal(first.root.querySelector("[contenteditable]"), null);
  assert.ok(second.root.contains(second.studio.view.dom));
  assert.ok(third.root.contains(third.studio.view.dom));
  assert.equal(first.changes(), 0);
  assert.equal(second.changes(), 0);
  assert.equal(third.changes(), 0);
  const edit = (page: typeof second, text: string) => {
    const view = page.studio.view;
    view.setProps({ handleScrollToSelection: () => true });
    const start = 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start, start + text.length)));
    page.studio.crepe.editor.action((ctx: any) => ctx.get(commandsCtx).call(toggleStrongCommand.key));
  };
  edit(second, "Second");
  assert.equal(second.props.value, "**Second** body.\n\n- first\n- second\n");
  assert.equal(third.props.value, "Third body.\n\n- first\n- second\n");
  await second.studio.destroy();
  edit(third, "Third");
  assert.equal(third.props.value, "**Third** body.\n\n- first\n- second\n");
  assert.equal(third.studio.view.isDestroyed, false);
  assert.deepEqual(failures, []);
});

test("Studio disposes the native view after a late initialization rejection and permits an isolated retry", async (t) => {
  const root = document.body.appendChild(document.createElement("div"));
  const props = { path: "studio/failed", value: "Unchanged body.\n", documentTitle: "Title",
    onChange() { assert.fail("Failed initialization must not publish a document"); }, onSave() {}, onOpenLink() {} };
  const studio = new StudioEditor({ root, props: () => props, t: (key: string) => key,
    changed() {}, failed() {}, notify() {}, pickImages() {} });
  const failure = new Error("late plugin initialization fixture");
  let nativeView: any;
  studio.crepe.editor.use((ctx: any) => async () => {
    await ctx.wait(EditorViewReady);
    nativeView = ctx.get(editorViewCtx);
    throw failure;
  });
  try {
    await assert.rejects(studio.create(), (error: unknown) => error === failure);
    assert.equal(studio.crepe.editor.status, "OnCreate", "Pinned Milkdown leaves a rejected create in OnCreate");
    assert.ok(root.contains(nativeView.dom), "The late failure happens after a real native view is mounted");
    assert.equal(nativeView.isDestroyed, false);
    const setTimeout = globalThis.setTimeout;
    let polls = 0;
    // Bound a regression to Milkdown's perpetual OnCreate destroy retry. Do not
    // leave a live recursive timer behind if this assertion fails in the future.
    const timerMock = t.mock.method(globalThis, "setTimeout", ((callback: (...args: any[]) => void, delay?: number, ...args: any[]) => {
      if (delay === 50 && String(callback).includes("this.destroy")) { polls++; return 0 as any; }
      return setTimeout(callback, delay, ...args);
    }) as typeof globalThis.setTimeout);
    let deadline: ReturnType<typeof globalThis.setTimeout> | undefined;
    let settled: boolean;
    try {
      settled = await Promise.race([
        studio.destroy().then(() => true),
        new Promise<boolean>((resolve) => { deadline = setTimeout(() => resolve(false), 200); }),
      ]);
    } finally {
      clearTimeout(deadline);
      timerMock.mock.restore();
    }
    assert.equal(settled, true, "Failed initialization cleanup must settle without polling OnCreate forever");
    assert.equal(polls, 0, "The failed native create must bypass Milkdown's destroy retry");
    assert.equal(nativeView.isDestroyed, true);
    assert.equal(root.querySelector("[contenteditable]"), null);
  } finally {
    if (nativeView && !nativeView.isDestroyed) nativeView.destroy();
    root.remove();
  }
  const retry = await fixture(t, "Retry body.\n", "Retry title");
  retry.select(1);
  retry.studio.view.dispatch(retry.studio.view.state.tr.insertText("Recovered "));
  assert.equal(retry.props.value, "Recovered Retry body.\n");
  assert.equal(retry.props.documentTitle, "Retry title");
  assert.equal(retry.studio.view.isDestroyed, false);
});

test("Studio opens directly on body without a synthetic title", async (t) => {
  const { studio, props, changes } = await fixture(t, "111/\n", "未命名 Page");
  assert.equal(studio.view.dom.firstElementChild?.tagName.toLowerCase(), "p");
  assert.equal(studio.view.dom.querySelector("[data-page-title]"), null);
  const doc = studio.view.state.doc;
  props.documentTitle = "Renamed elsewhere";
  studio.sync();
  assert.strictEqual(studio.view.state.doc, doc);
  assert.deepEqual(changes, []);
});

test("Empty-page paste keeps its first line and heading in the body", async (t) => {
  const f = await fixture(t, "", "旧名称");
  f.select(1);
  f.studio.insert("# 新页面标题\n\n正文第一段\n\n正文第二段");
  assert.equal(f.props.documentTitle, "旧名称");
  assert.equal(f.props.value, "# 新页面标题\n\n正文第一段\n\n正文第二段");
  assert.equal(f.studio.view.state.doc.firstChild.type.name, "heading");
  assert.equal(f.studio.source.identities(f.studio.view.state.doc).length, 3);
});

test("Select-all includes the heading; cut leaves one empty paragraph and paste restores content", async (t) => {
  const source = "# Title\n\n正文内容 111/\n\n第二段内容";
  const f = await fixture(t, source, "Independent name");
  const mod = /mac/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  f.select(3);
  f.studio.view.dom.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true, ...mod }));
  assert.equal(f.clipboard("cut").text, source);
  assert.equal(f.props.value, "");
  assert.equal(f.studio.view.state.doc.firstChild.type.name, "paragraph");
  f.clipboard("paste", source);
  assert.equal(f.props.value, source);
  assert.equal(f.props.documentTitle, "Independent name");
});

test("Studio persistent block IDs survive save acknowledgement, edits, split and reopen without entering Markdown", async (t) => {
  const {studio,props,select,block,changes}=await fixture(t,"Same🙂\r\n\r\nSame🙂\r\n\r\nEnd");
  const canonical=studio.source.identities(studio.view.state.doc).map((h:any,i:number)=>({...h,id:`block_persistent${i}`}));
  (props as any).blockHints=canonical;
  const second=studio.source.segments(studio.view.state.doc)[1];select(second.pos+2);
  const selection=studio.view.state.selection.from;
  studio.sync();
  assert.equal(studio.view.state.selection.from,selection);
  assert.equal(studio.canHistory("undo"),false);
  assert.deepEqual(changes,[]);
  assert.equal(studio.source.identities(studio.view.state.doc)[1].id,"block_persistent1");
  let captured:any;
  const onChange=props.onChange;
  props.onChange=(value,title,hints?:any)=>{captured=hints;onChange(value,title);(props as any).blockHints=hints;};
  studio.view.dispatch(studio.view.state.tr.insertText("Edited ",second.pos+1));
  assert.equal(captured[1].id,"block_persistent1");
  assert.equal(captured[0].id,"block_persistent0");
  assert.ok(!props.value.includes("block_"));
  studio.view.dispatch(studio.view.state.tr.split(block("Edited Same🙂").pos+1+"Edited ".length));
  assert.equal(new Set(captured.map((h:any)=>h.id)).size,captured.length);
  assert.equal(captured[1].id,"block_persistent1");
  const parsed=studio.source.parse(props.value,captured);
  assert.deepEqual(studio.source.identities(parsed),captured);
});


test("a canonical identity acknowledgement never reverts an edited block's original source",async(t)=>{
  const {studio,props,block,changes}=await fixture(t,"Old text\n\nKeep");
  studio.view.dispatch(studio.view.state.tr.insertText("New ",block("Old text").pos+1));
  const saved=props.value,history=changes.length;
  (props as any).blockHints=studio.source.identities(studio.view.state.doc).map((h:any,i:number)=>({...h,id:`block_savedack${i}`}));
  studio.sync();
  assert.equal(studio.source.serialize(studio.view.state.doc),saved);
  assert.equal(changes.length,history);
  studio.history("undo");
  assert.equal(studio.source.serialize(studio.view.state.doc),"Old text\n\nKeep");
});

test("moving identical paragraphs publishes identity changes even when Markdown is unchanged",async(t)=>{
  const {studio,props,changes}=await fixture(t,"Same\n\nSame");
  let savedHints:any;
  const onChange=props.onChange;
  props.onChange=(value,title,hints?:any)=>{savedHints=hints;onChange(value,title);};
  const initial=studio.source.identities(studio.view.state.doc);
  const doc=studio.view.state.doc;
  studio.view.dispatch(studio.view.state.tr.replaceWith(0,doc.content.size,Fragment.fromArray([doc.child(1),doc.child(0)])));
  assert.equal(props.value,"Same\n\nSame");
  assert.equal(changes.length,1);
  assert.deepEqual(savedHints.map((h:any)=>h.id),[initial[1].id,initial[0].id]);
});

test("identity permutations preserve the distinct original Markdown syntax of equivalent blocks",async(t)=>{
  const source="_same_\n\n*same*";
  const {studio,props}=await fixture(t,source);
  const hints=studio.source.identities(studio.view.state.doc);
  (props as any).blockHints=hints.map((h:any,i:number)=>({...h,id:hints[1-i].id}));
  studio.sync();
  assert.equal(studio.source.serialize(studio.view.state.doc),source);
});

test("Link preview popover clicks prevent browser navigation and route raw href through onOpenLink", async (t) => {
  const { studio, root, props } = await fixture(t, "[DevTools](guest-devtools.md)");
  const opened: string[] = [];
  props.onOpenLink = (href: string) => { opened.push(href); };

  Object.assign(studio.view, {
    hasFocus: () => true,
    posAtCoords: () => ({ pos: 1, inside: 0 }),
  });
  studio.view.dom.dispatchEvent(new dom.window.MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 10 }));
  await new Promise((resolve) => setTimeout(resolve, 80));

  const preview = root.querySelector<HTMLElement>(".milkdown-link-preview");
  const anchor = root.querySelector<HTMLAnchorElement>(".milkdown-link-preview a.link-display");
  assert.ok(preview && anchor, "expected Crepe link preview popover to mount");
  assert.equal(preview.dataset.show, "true");
  assert.equal(anchor.getAttribute("href"), "guest-devtools.md");

  const leftClick = new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  anchor.dispatchEvent(leftClick);
  assert.equal(leftClick.defaultPrevented, true);
  assert.deepEqual(opened, ["guest-devtools.md"]);
  assert.equal(preview.dataset.show, "false");

  preview.dataset.show = "true";
  const middleClick = new dom.window.MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
  anchor.dispatchEvent(middleClick);
  assert.equal(middleClick.defaultPrevented, true);
  assert.deepEqual(opened, ["guest-devtools.md", "guest-devtools.md"]);
  assert.equal(preview.dataset.show, "false");

  const rightClick = new dom.window.MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2 });
  anchor.dispatchEvent(rightClick);
  assert.equal(rightClick.defaultPrevented, false);
  assert.deepEqual(opened, ["guest-devtools.md", "guest-devtools.md"]);
});
