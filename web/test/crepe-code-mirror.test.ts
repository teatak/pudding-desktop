import assert from "node:assert/strict";
import { after, test, type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import type { EditorView as ProseView } from "@milkdown/kit/prose/view";
import type { CodeMirrorBlock as MilkdownCodeBlock } from "@milkdown/kit/component/code-block";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "SVGElement", "MutationObserver", "getComputedStyle"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key] });
}
Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: dom.window.requestAnimationFrame.bind(dom.window) });
Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: dom.window.cancelAnimationFrame.bind(dom.window) });
Object.defineProperty(globalThis, "IntersectionObserver", { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
dom.window.Range.prototype.getClientRects = () => [] as any;
dom.window.Range.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() {} });
after(() => dom.window.close());

const { Schema } = await import("@milkdown/kit/prose/model");
const { EditorState, Plugin, TextSelection } = await import("@milkdown/kit/prose/state");
const { EditorView } = await import("@milkdown/kit/prose/view");
const { CodeMirrorBlock, defaultConfig } = await import("@milkdown/kit/component/code-block");
const { EditorSelection, EditorState: CodeMirrorState } = await import("@codemirror/state");
const { keymap } = await import("@codemirror/view");
const { defaultKeymap, indentWithTab } = await import("@codemirror/commands");
const { createCodeMirrorExtensions } = await import("../src/components/markdown/crepe/codeMirror.ts");

const schema = new Schema({ nodes: {
  doc: { content: "block+" },
  paragraph: { group: "block", content: "text*", toDOM: () => ["p", 0] },
  code_block: { group: "block", content: "text*", code: true, attrs: { language: { default: "" } }, toDOM: () => ["pre", ["code", 0]] },
  text: {},
} });

function fixture(t: TestContext, body: string, language = "ts") {
  let view: ProseView | undefined;
  let block: MilkdownCodeBlock | undefined;
  let locked = false;
  let blocked = 0;
  const proposedSelections: { anchor: number; head: number }[] = [];
  const guard = new Plugin({ filterTransaction(transaction) {
    if (!transaction.docChanged || transaction.getMeta("authoritative")) return true;
    if (locked) { blocked++; return false; }
    return true;
  } });
  const extensions = createCodeMirrorExtensions({
    getProseView: () => view,
    allowChange: (transaction, state) => {
      proposedSelections.push({ anchor: transaction.selection.anchor, head: transaction.selection.head });
      return guard.spec.filterTransaction!.call(guard, transaction, state);
    },
  });
  const doc = schema.nodes.doc!.create(null, [schema.nodes.paragraph!.create(null, schema.text("Before")),
    schema.nodes.code_block!.create({ language }, body ? schema.text(body) : null), schema.nodes.paragraph!.create(null, schema.text("After"))]);
  const start = doc.firstChild!.nodeSize + 1;
  const mount = document.body.appendChild(document.createElement("div"));
  view = new EditorView(mount, {
    state: EditorState.create({ doc, plugins: [guard] }),
    handleScrollToSelection: () => true,
    nodeViews: { code_block(node, outer, getPos) {
      block = new CodeMirrorBlock(node, outer, getPos, { load: async () => undefined, getAll: () => [] } as any,
        { ...defaultConfig, extensions: [CodeMirrorState.allowMultipleSelections.of(true), keymap.of(defaultKeymap.concat(indentWithTab)), ...extensions] });
      return block;
    } },
  });
  block!.setSelection(0, 0);
  block!.cm.focus();
  t.after(() => { view!.destroy(); mount.remove(); });
  return { view, block: block!, start, proposedSelections, lock: () => { locked = true; }, blocked: () => blocked };
}

function tab(block: MilkdownCodeBlock, shiftKey = false): boolean {
  const event = new dom.window.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
  block.cm.contentDOM.dispatchEvent(event);
  return event.defaultPrevented;
}

test("real Milkdown CodeMirror uses current Go/Make language, including aliases and later changes", (t) => {
  const { view, block, start } = fixture(t, "ab", "go");
  for (const [language, unit] of [["go", "\t"], ["golang", "\t"], ["make", "\t"], ["makefile", "\t"], ["ts", "  "], ["unknown", "  "]] as const) {
    view.dispatch(view.state.tr.setNodeMarkup(start - 1, undefined, { language }));
    block.setSelection(1, 1);
    assert.equal(tab(block), true, language);
    assert.equal(block.cm.state.doc.toString(), "a" + unit + "b", language);
    assert.equal(view.state.doc.child(1).textContent, "a" + unit + "b", language);
    assert.equal(tab(block, true), true, language);
    assert.equal(block.cm.state.doc.toString(), "ab", language);
    assert.equal(view.state.doc.child(1).textContent, "ab", language);
  }
});

test("real Milkdown CodeMirror keeps literal selected lines and proposes the backward range", (t) => {
  const source = "<div>🙂</div>\n**literal**\nlast";
  const { view, block, start, proposedSelections } = fixture(t, source, "make");
  const end = source.indexOf("last");
  block.setSelection(end, 2);
  assert.equal(tab(block), true);
  assert.equal(block.cm.state.doc.toString(), "\t<div>🙂</div>\n\t**literal**\nlast");
  assert.equal(view.state.doc.child(1).textContent, block.cm.state.doc.toString());
  assert.deepEqual(proposedSelections[0], { anchor: start + end + 2, head: start + 3 });
  assert.equal(tab(block, true), true);
  assert.equal(block.cm.state.doc.toString(), source);
  assert.equal(view.state.doc.child(1).textContent, source);
});

test("AI rejection occurs before CodeMirror edits so typing, delete and Tab cannot diverge", (t) => {
  const source = "protected🙂\nnext";
  const { view, block, lock, blocked } = fixture(t, source);
  lock();
  block.cm.dispatch({ changes: { from: 0, insert: "bad" }, userEvent: "input.type" });
  block.cm.dispatch({ changes: { from: 0, to: 5 }, userEvent: "delete" });
  assert.equal(tab(block), true);
  assert.equal(blocked(), 3);
  assert.equal(block.cm.state.doc.toString(), source);
  assert.equal(view.state.doc.child(1).textContent, source);
});

test("accepted authoritative updates still enter a protected CodeMirror block", (t) => {
  const { view, block, start, lock, blocked } = fixture(t, "old");
  lock();
  const change = view.state.tr.insertText("new🙂", start, start + 3).setMeta("authoritative", true);
  view.dispatch(change.setSelection(TextSelection.create(change.doc, start + 5)));
  assert.equal(block.cm.state.doc.toString(), "new🙂");
  assert.equal(view.state.doc.child(1).textContent, "new🙂");
  assert.equal(blocked(), 0);
});

test("CodeMirror multi-cursor indentation is mapped once per selected line", (t) => {
  const { view, block } = fixture(t, "first\nsecond", "go");
  block.cm.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 2), EditorSelection.range(3, 5)]) });
  assert.equal(block.cm.state.selection.ranges.length, 2);
  assert.equal(tab(block), true);
  assert.equal(block.cm.state.doc.toString(), "\tfirst\nsecond");
  assert.equal(view.state.doc.child(1).textContent, "\tfirst\nsecond");
  assert.equal(tab(block, true), true);
  assert.equal(block.cm.state.doc.toString(), "first\nsecond");
});
