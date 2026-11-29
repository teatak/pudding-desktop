import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema, type Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { EditorState, Plugin, TextSelection } from "@milkdown/kit/prose/state";
import { history, undo } from "@milkdown/kit/prose/history";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { blockFormatTransaction, currentBlockFormat, blockFormatLabel } = await server.ssrLoadModule("/src/components/markdown/crepe/blockFormatting.ts");

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*", attrs: { level: { default: 1 } } },
    blockquote: { group: "block", content: "block+" },
    bullet_list: { group: "block", content: "list_item+" },
    ordered_list: { group: "block", content: "list_item+", attrs: { order: { default: 1 } } },
    list_item: { content: "paragraph block*", attrs: { checked: { default: null } } },
    code_block: { group: "block", content: "text*", marks: "", code: true },
    image: { group: "inline", inline: true, atom: true, attrs: { src: {}, alt: { default: "" } } },
    text: { group: "inline" },
  },
  marks: { strong: {}, emphasis: {} },
});
const paragraph = (text: string) => schema.nodes.paragraph.create(null, schema.text(text));
function stateWith(blocks: ProseMirrorNode[], selected = "AAA") {
  const doc = schema.nodes.doc.create(null, blocks);
  let from = -1;
  doc.descendants((node, pos) => {
    if (from < 0 && node.isText && node.text!.includes(selected)) from = pos + node.text!.indexOf(selected);
  });
  assert.ok(from >= 0);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, from + selected.length), plugins: [history()] });
}

test("paragraph type dropdown converts existing text, not an empty newly inserted block", () => {
  let state = stateWith([paragraph("AAA 中文🙂")]);
  const original = state.doc.textContent;
  for (const format of ["h1", "h3", "h6", "paragraph", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock", "paragraph"]) {
    const tr = blockFormatTransaction(state, format);
    assert.ok(tr, format);
    state = state.apply(tr);
    state.doc.check();
    assert.equal(currentBlockFormat(state), format);
    assert.equal(state.doc.textContent, original);
  }
});

test("heading conversion retains adjacent inline images and marks; undo is one action", () => {
  const image = schema.nodes.image.create({ src: "assets/example.png", alt: "Original alt" });
  const first = schema.nodes.paragraph.create(null, [schema.text("AAA", [schema.marks.strong.create()]), image, schema.text(" tail")]);
  let state = stateWith([first, paragraph("Unchanged")]);
  const original = state.doc;
  const tr = blockFormatTransaction(state, "h2");
  assert.ok(tr?.docChanged);
  state = state.apply(tr);
  assert.equal(state.doc.child(0).firstChild!.marks[0].type.name, "strong");
  assert.equal(state.doc.child(0).child(1).attrs.alt, "Original alt");
  assert.ok(state.doc.child(1).eq(original.child(1)));
  assert.ok(undo(state, (next) => { state = state.apply(next); }));
  assert.ok(state.doc.eq(original));
});

test("code conversion cannot delete an image outside a partial text selection", () => {
  const first = schema.nodes.paragraph.create(null, [schema.text("AAA"), schema.nodes.image.create({ src: "assets/a.png" })]);
  const state = stateWith([first]);
  assert.equal(blockFormatTransaction(state, "codeBlock"), undefined);
  assert.equal(state.doc.child(0).childCount, 2);
});

test("selecting one list item does not convert its unselected sibling", () => {
  const item = (text: string) => schema.nodes.list_item.create(null, paragraph(text));
  const state = stateWith([schema.nodes.bullet_list.create(null, [item("AAA"), item("Unchanged")])]);
  const next = state.apply(blockFormatTransaction(state, "h2"));
  assert.equal(next.doc.child(0).type.name, "heading");
  assert.equal(next.doc.child(0).textContent, "AAA");
  assert.equal(next.doc.child(1).type.name, "bullet_list");
  assert.equal(next.doc.child(1).textContent, "Unchanged");
});

test("selecting the current task type does not clear a completed checkbox", () => {
  const item = schema.nodes.list_item.create({ checked: true }, paragraph("AAA"));
  const state = stateWith([schema.nodes.bullet_list.create(null, item)]);
  const tr = blockFormatTransaction(state, "taskList");
  assert.ok(tr);
  assert.equal(tr.docChanged, false);
  assert.equal(tr.doc.child(0).firstChild!.attrs.checked, true);
});

test("the first heading can become a paragraph or list", () => {
  const state = stateWith([schema.nodes.heading.create({level:1},schema.text("AAA"))]);
  assert.equal(currentBlockFormat(state),"h1");
  for (const kind of ["paragraph","bulletList"]) assert.ok(blockFormatTransaction(state,kind));
});

test("a rejected final transaction leaves no partially lifted list behind", () => {
  const item = schema.nodes.list_item.create(null, paragraph("AAA"));
  const initial = stateWith([schema.nodes.bullet_list.create(null, item)]);
  const state = initial.reconfigure({ plugins: [new Plugin({ filterTransaction: (tr) => !tr.docChanged })] });
  const tr = blockFormatTransaction(state, "h2");
  assert.ok(tr?.docChanged);
  const result = state.applyTransaction(tr);
  assert.equal(result.transactions.length, 0);
  assert.ok(result.state.doc.eq(state.doc));
});

test("dropdown labels use the existing translation keys", () => {
  const labels: Record<string, string> = { "editor.heading": "标题", "editor.paragraph": "正文", "editor.blockType": "段落类型" };
  const t = (key: string) => labels[key] ?? key;
  assert.equal(blockFormatLabel("h2", t), "标题 2");
  assert.equal(blockFormatLabel("paragraph", t), "正文");
  assert.equal(blockFormatLabel(undefined, t), "段落类型");
});
