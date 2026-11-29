import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorView as ProseView } from "@milkdown/kit/prose/view";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "MutationObserver", "getComputedStyle"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key] });
}
after(() => dom.window.close());

const { Schema } = await import("@milkdown/kit/prose/model");
const { EditorState, TextSelection, NodeSelection } = await import("@milkdown/kit/prose/state");
const { EditorView } = await import("@milkdown/kit/prose/view");
const { tableNodes } = await import("@milkdown/kit/prose/tables");
const { createCrepeKeyboard } = await import("../src/components/markdown/crepe/keyboard.ts");

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*", toDOM: () => ["p", 0] },
    heading: { group: "block", content: "text*", toDOM: () => ["h1", 0] },
    code_block: { group: "block", content: "text*", marks: "", code: true, attrs: { language: { default: "" } }, toDOM: () => ["pre", ["code", 0]] },
    bullet_list: { group: "block", content: "list_item+", toDOM: () => ["ul", 0] },
    list_item: { content: "paragraph block*", attrs: { checked: { default: null } }, toDOM: () => ["li", 0] },
    text: { group: "inline" },
    image: { group: "inline", inline: true, attrs: { src: {}, alt: { default: null } }, toDOM: (node) => ["img", node.attrs] },
    hardbreak: { group: "inline", inline: true, selectable: false, linebreakReplacement: true, toDOM: () => ["br"] },
    ...tableNodes({ tableGroup: "block", cellContent: "block+", cellAttributes: {} }),
  },
  marks: {
    strong: { toDOM: () => ["strong", 0] },
    link: { attrs: { href: {} }, toDOM: (mark) => ["a", mark.attrs, 0] },
  },
});
const p = (...content: (string | ProseNode)[]) => schema.nodes.paragraph!.create(null, content.map((node) => typeof node === "string" ? schema.text(node) : node));
const image = () => schema.nodes.image!.create({ src: "assets/image.png", alt: "图片" }, null, [schema.marks.strong!.create()]);

function editor(t: TestContext, doc: ProseNode, anchor: number, head = anchor): ProseView {
  const mount = document.body.appendChild(document.createElement("div"));
  const view = new EditorView(mount, {
    state: EditorState.create({ doc, selection: TextSelection.create(doc, anchor, head), plugins: [createCrepeKeyboard()] }),
    handleScrollToSelection: () => true,
  });
  t.after(() => { view.destroy(); mount.remove(); });
  return view;
}

function key(view: ProseView, name: string, options: KeyboardEventInit = {}, target: HTMLElement = view.dom): boolean {
  const event = new dom.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

test("Tab/Shift-Tab preserve images, marks, hard breaks and a backward rich selection", (t) => {
  const paragraph = p(image(), schema.text("中文🙂", [schema.marks.strong!.create()]), schema.nodes.hardbreak!.create(),
    schema.text("linked", [schema.marks.link!.create({ href: "https://example.test" })]), image());
  const doc = schema.nodes.doc!.create(null, paragraph);
  const anchor = 1 + paragraph.content.size;
  const head = 2;
  const view = editor(t, doc, anchor, head);
  assert.equal(key(view, "Tab"), true);
  let imageCount = 0;
  view.state.doc.descendants((node) => { if (node.type.name === "image") { imageCount++; assert.deepEqual(node.toJSON(), image().toJSON()); } });
  assert.equal(imageCount, 2);
  assert.equal(view.state.selection.anchor > view.state.selection.head, true);
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.deepEqual(view.state.doc.toJSON(), doc.toJSON());
  assert.equal(view.state.selection.anchor, anchor);
  assert.equal(view.state.selection.head, head);
});

test("Shift-Tab beside an image removes only adjacent indentation", (t) => {
  const doc = schema.nodes.doc!.create(null, p(image(), schema.text("\tHello", [schema.marks.strong!.create()])));
  const view = editor(t, doc, 3);
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.deepEqual(view.state.doc.toJSON(), schema.nodes.doc!.create(null, p(image(), schema.text("Hello", [schema.marks.strong!.create()]))).toJSON());
  assert.equal(view.state.selection.from, 2);
});

test("indentation spans paragraphs but excludes a line at the selection's end", (t) => {
  const first = p("First", schema.nodes.hardbreak!.create(), "untouched");
  const doc = schema.nodes.doc!.create(null, [first, p(schema.text("Second", [schema.marks.strong!.create()]))]);
  const view = editor(t, doc, 2, 7);
  assert.equal(key(view, "Tab"), true);
  assert.equal(view.state.doc.firstChild!.textContent, "\tFirstuntouched");
  assert.equal(view.state.doc.firstChild!.child(2).text, "untouched");
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.ok(view.state.doc.eq(doc));
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2, doc.content.size - 1)));
  assert.equal(key(view, "Tab"), true);
  assert.equal(view.state.doc.firstChild!.textContent, "\tFirst\tuntouched");
  assert.equal(view.state.doc.lastChild!.textContent, "\tSecond");
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.ok(view.state.doc.eq(doc));
});

test("code indentation preserves literal code and Mod-A remains scoped to its block", (t) => {
  const code = "<div>🙂</div>\n**literal**\nlast";
  const block = schema.nodes.code_block!.create({ language: "ts" }, schema.text(code));
  const doc = schema.nodes.doc!.create(null, [p("Before"), block, p("After")]);
  const start = doc.firstChild!.nodeSize + 1;
  const view = editor(t, doc, start + 2, start + code.indexOf("last"));
  assert.equal(key(view, "Tab"), true);
  assert.equal(view.state.doc.child(1).textContent, "  <div>🙂</div>\n  **literal**\nlast");
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.ok(view.state.doc.eq(doc));
  const mod = /mac/i.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };
  assert.equal(key(view, "a", mod), true);
  assert.equal(key(view, "a", mod), true);
  assert.equal(view.state.selection.from, start);
  assert.equal(view.state.selection.to, start + code.length);
  const changeLanguage = view.state.tr.setNodeMarkup(start - 1, undefined, { language: "go" });
  view.dispatch(changeLanguage.setSelection(TextSelection.create(changeLanguage.doc, start)));
  assert.equal(key(view, "Tab"), true);
  assert.equal(view.state.doc.child(1).textContent, "\t" + code);
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.equal(view.state.doc.child(1).textContent, code);
});

test("list Tab sinks and Shift-Tab lifts without changing task state or rich contents", (t) => {
  const first = schema.nodes.list_item!.create(null, p("first"));
  const second = schema.nodes.list_item!.create({ checked: true }, p(image(), schema.text("second", [schema.marks.strong!.create()])));
  const doc = schema.nodes.doc!.create(null, schema.nodes.bullet_list!.create(null, [first, second]));
  const view = editor(t, doc, 3);
  assert.equal(key(view, "Tab"), true);
  assert.ok(view.state.doc.eq(doc));
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, first.nodeSize + 3)));
  assert.equal(key(view, "Tab"), true);
  assert.equal(view.state.doc.firstChild!.childCount, 1);
  assert.deepEqual(view.state.doc.firstChild!.firstChild!.lastChild!.firstChild!.toJSON(), second.toJSON());
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.ok(view.state.doc.eq(doc));
});

test("table Tab navigates cells including rich contents without escaping at edges", (t) => {
  const cell = (...content: ProseNode[]) => schema.nodes.table_cell!.create(null, content);
  const doc = schema.nodes.doc!.create(null, schema.nodes.table!.create(null, schema.nodes.table_row!.create(null, [cell(p(image(), "a")), cell(p("b"))])));
  const view = editor(t, doc, 4);
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.equal(view.state.selection.from, 4);
  assert.equal(key(view, "Tab"), true);
  assert.equal(view.state.selection.$from.parent.textContent, "b");
  assert.equal(key(view, "Tab"), true);
  assert.equal(view.state.selection.$from.parent.textContent, "b");
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  assert.equal(view.state.selection.$from.parent.textContent, "a");
  assert.ok(view.state.doc.eq(doc));
});

test("heading indentation works while image selections, controls, CodeMirror and IME keep their own handlers", (t) => {
  const titleDoc = schema.nodes.doc!.create(null, [schema.nodes.heading!.create(null, schema.text("Title")), p(image(), "Body")]);
  const view = editor(t, titleDoc, 1);
  assert.equal(key(view, "Tab"), true);
  assert.equal(key(view, "Tab", { shiftKey: true }), true);
  const bodyStart = titleDoc.firstChild!.nodeSize + 1;
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, bodyStart)));
  assert.equal(key(view, "Tab"), false);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, bodyStart + 1)));
  assert.equal(key(view, "Tab", { isComposing: true }), false);
  const input = view.dom.appendChild(document.createElement("input"));
  assert.equal(key(view, "Tab", {}, input), false);
  input.remove();
  const cm = view.dom.appendChild(document.createElement("div"));
  cm.className = "cm-editor";
  assert.equal(key(view, "Tab", {}, cm), false);
  cm.remove();
  const outside = document.body.appendChild(document.createElement("input"));
  assert.equal(key(view, "Tab", {}, outside), false);
  outside.remove();
  view.setProps({ editable: () => false });
  assert.equal(key(view, "Tab"), false);
  assert.ok(view.state.doc.eq(titleDoc));
});

test("ordinary headings leave select-all to the native editor keymap", (t) => {
  const doc = schema.nodes.doc!.create(null,[schema.nodes.heading!.create(null,schema.text("Title")),p("Body")]);
  const view = editor(t,doc,2);
  const mod = /mac/i.test(navigator.platform) ? {metaKey:true} : {ctrlKey:true};
  assert.equal(key(view,"a",mod),false);
});
