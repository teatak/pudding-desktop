import assert from "node:assert/strict";
import { test, after } from "node:test";
import { JSDOM } from "jsdom";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "DocumentFragment", "DOMParser", "MutationObserver", "CustomEvent", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key] });
for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key].bind(dom.window) });
dom.window.Range.prototype.getClientRects = () => [] as any;
after(() => dom.window.close());
const server = await createTestViteServer({ configFile: false });
const { MarkdownSource, markdownSourcePlugins } = await server.ssrLoadModule("/src/components/markdown/crepe/markdownSource.ts");
const { editingOperations, externalDocumentUpdate, documentEditDecorations } = await server.ssrLoadModule("/src/components/markdown/crepe/editOperations.ts");
const { Editor, rootCtx, editorViewCtx, schemaCtx, serializerCtx, remarkCtx } = await import("@milkdown/kit/core");
const { commonmark } = await import("@milkdown/kit/preset/commonmark");
const { gfm } = await import("@milkdown/kit/preset/gfm");
const { history } = await import("@milkdown/kit/plugin/history");
const { undo, redo, closeHistory } = await import("@milkdown/kit/prose/history");
const { AllSelection, TextSelection, Plugin, EditorState } = await import("@milkdown/kit/prose/state");
const { setBlockType, toggleMark } = await import("@milkdown/kit/prose/commands");

async function createPage(body: string, title = "Title", editState?: { body: string; operations: any[]; previews?: Record<string, string[]>; authorNames?: Record<string,string> }, reducedMotion = true) {
  const host = document.body.appendChild(document.createElement("div"));
  let source: any;
  let blocked = 0;
  const editing = { current: editState };
  const editor = await Editor.make()
    .config((ctx) => { ctx.set(rootCtx, host); })
    .use(commonmark).use(gfm).use(history)
    .use([...markdownSourcePlugins,
      editingOperations(() => ({ source, edits: editing.current, reducedMotion, blocked: () => blocked++ })),
    ])
    .create();
  const { view, serialize } = editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    source = new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx));
    const parsed = source.parse(body);
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, parsed.content)
      .setMeta(externalDocumentUpdate, true).setMeta("addToHistory", false));
    source.bind(view.state.doc);
    return { view, serialize: ctx.get(serializerCtx) };
  });
  return {
    view, source, serialize, editing, blocked: () => blocked,
    async destroy() { await editor.destroy(); host.remove(); },
    key(key: string, shiftKey = false) {
      const event = new dom.window.KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
      view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    },
  };
}

test("Crepe heading edits have ordinary formatting and shared undo", async () => {
  const body = "# Heading\n\nBody\n";
  const note = await createPage(body);
  try {
    const { view, source } = note;
    view.dispatch(view.state.tr.insertText("New ", 1));
    assert.equal(source.serialize(view.state.doc), "# New Heading\n\nBody\n");
    assert.equal(undo(view.state, view.dispatch), true);
    assert.equal(source.serialize(view.state.doc), body);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 4)));
    assert.equal(setBlockType(view.state.schema.nodes.heading, {level:2})(view.state,view.dispatch),true);
    toggleMark(view.state.schema.marks.strong)(view.state, view.dispatch);
    assert.equal(view.state.doc.firstChild.firstChild.marks[0].type.name, "strong");
  } finally { await note.destroy(); }
});

test("Crepe heading Enter, Backspace and deletion use normal block behavior", async () => {
  const note = await createPage("# Heading\n\nBody\n");
  try {
    const { view } = note;
    const end = view.state.doc.firstChild.nodeSize - 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    assert.equal(note.key("Enter"), true);
    assert.equal(view.state.selection.$from.parent.type.name, "paragraph");
    assert.equal(note.key("Backspace"), true);
    assert.equal(view.state.doc.firstChild.textContent,"Heading");
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)).deleteSelection());
    assert.equal(view.state.doc.childCount,1);
    assert.equal(view.state.doc.firstChild.type.name,"paragraph");
    assert.equal(note.source.serialize(view.state.doc).trim(),"");
  } finally { await note.destroy(); }
});

test("Crepe protects UTF-8 AI ranges across typing, deletion, replacement, formatting and title edits", async () => {
  const body = "Human paragraph.\n\nProtected **Chinese中文🙂**.\n\n```go\ncode\n```\n";
  const from = new TextEncoder().encode("Human paragraph.\n\n").length;
  const to = from + new TextEncoder().encode("Protected **Chinese中文🙂**.").length;
  const operation = { operationID: "one", state: "active", from, to };
  const note = await createPage(body, "Title", { body, operations: [operation] });
  try {
    const { view, source } = note;
    const protectedPart = source.segments(view.state.doc)[1];
    assert.equal(view.dom.querySelectorAll(".pudding-ai-editing").length, 1);
    assert.equal(view.dom.querySelector("[data-page-title]"), null);
    view.dispatch(view.state.tr.insertText("bad", protectedPart.pos + 2));
    view.dispatch(view.state.tr.delete(0 + 1, protectedPart.pos + 3));
    view.dispatch(view.state.tr.replaceWith(protectedPart.pos + 1, protectedPart.pos + 5, view.state.schema.text("paste")));
    view.dispatch(view.state.tr.addMark(protectedPart.pos + 1, protectedPart.pos + 6, view.state.schema.marks.strong.create()));
    assert.equal(note.blocked(), 4);
    assert.equal(source.serialize(view.state.doc), body);

    const humanPart = source.segments(view.state.doc)[0];
    view.dispatch(view.state.tr.insertText("New ", humanPart.pos + 1));
    assert.equal(source.serialize(view.state.doc), body.replace("Human", "New Human"));
    const moved = source.segments(view.state.doc)[1];
    view.dispatch(view.state.tr.insertText("bad", moved.pos + 2));
    assert.equal(note.blocked(), 5);

    // Only a synchronization transaction carrying our own key may bypass a lease.
    view.dispatch(view.state.tr.insertText("AI ", moved.pos + 1)
      .setMeta(externalDocumentUpdate, true).setMeta("addToHistory", false));
    assert.equal(note.blocked(), 5);
    assert.match(source.serialize(view.state.doc), /AI Protected/);

    const currentBody = source.serialize(view.state.doc);
    note.editing.current = { body: currentBody, operations: [{ ...operation, state: "committed", from: 0, to: new TextEncoder().encode(currentBody).length }] };
    view.dispatch(view.state.tr.setMeta(documentEditDecorations, true));
    assert.equal(view.dom.querySelectorAll(".pudding-ai-editing").length, 0);
    assert.equal(view.dom.querySelector(".pudding-ai-completed"), null);
    view.dispatch(view.state.tr.insertText("after ", source.segments(view.state.doc)[1].pos + 1));
    assert.equal(note.blocked(), 5);
  } finally { await note.destroy(); }
});

test("Crepe range locks reject undo and uncertain byte mappings while permitting metadata changes", async () => {
  const body = "中文🙂 target.\n";
  const note = await createPage(body);
  try {
    const { view, source } = note;
    view.dispatch(view.state.tr.insertText("new ", source.segments(view.state.doc)[0].pos + 1));
    const edited = source.serialize(view.state.doc);
    note.editing.current = { body: edited, operations: [{ operationID: "undo", state: "active", from: 0, to: new TextEncoder().encode(edited).length }] };
    assert.equal(undo(view.state, view.dispatch), true);
    assert.equal(source.serialize(view.state.doc), edited);
    assert.equal(note.blocked(), 1);
    note.editing.current = undefined;
    assert.equal(undo(view.state, view.dispatch), true);
    assert.equal(source.serialize(view.state.doc), body);

    // A byte inside a Chinese code point is not a usable source anchor.
    note.editing.current = { body, operations: [{ operationID: "invalid", state: "active", from: 1, to: 4 }] };
    view.dispatch(view.state.tr.insertText("bad", source.segments(view.state.doc)[0].pos + 1));
    assert.equal(note.blocked(), 2);
    assert.equal(source.serialize(view.state.doc), body);
  } finally { await note.destroy(); }
});

test("streamed multi-range previews leave document/history untouched and cancel without losing edits in the gap", async () => {
  const body = "First old.\n\nEditable middle.\n\nSecond old.\n";
  const ranges = [{ from: 0, to: 10 }, { from: body.indexOf("Second"), to: body.indexOf("Second") + 11 }];
  const op = { operationID: "batch", state: "active", from: 0, to: body.length, ranges };
  const editing = { body, operations: [op], previews: { batch: ["First new"] } };
  const note = await createPage(body, "Title", editing);
  try {
    const { view, source } = note;
    const originalDoc = view.state.doc;
    assert.equal(view.dom.querySelectorAll("[data-ai-preview]").length, 1);
    assert.equal(view.dom.querySelectorAll(".pudding-ai-original-hidden").length, 1);
    assert.equal(source.serialize(view.state.doc), body);
    const previewNode = view.dom.querySelector("[data-ai-preview]");
    let serialized = 0;
    const serialize = source.serialize.bind(source);
    source.serialize = (...args: unknown[]) => { serialized++; return serialize(...args); };
    for (let i = 1; i <= 40; i++) {
      note.editing.current = { ...editing, previews: { batch: ["First new " + i] } };
      view.dispatch(view.state.tr.setMeta(documentEditDecorations, true).setMeta("addToHistory", false));
    }
    assert.equal(view.state.doc, originalDoc);
    assert.equal(view.dom.querySelector("[data-ai-preview]"), previewNode);
    assert.equal(serialized, 0, "tokens must not reserialize the whole note");
    assert.equal(undo(view.state, view.dispatch), false, "preview never enters native undo");
    const middle = source.segments(view.state.doc)[1];
    view.dispatch(closeHistory(view.state.tr).insertText("Human ", middle.pos + 1));
    assert.equal(source.serialize(view.state.doc), body.replace("Editable", "Human Editable"));
    note.editing.current = { ...editing, previews: { batch: ["First new\n\nNew paragraph", "Second new"] } };
    view.dispatch(view.state.tr.setMeta(documentEditDecorations, true));
    assert.equal(view.dom.querySelectorAll("[data-ai-preview]").length, 2);
    note.editing.current = undefined;
    view.dispatch(view.state.tr.setMeta(documentEditDecorations, true));
    assert.equal(view.dom.querySelectorAll("[data-ai-preview],.pudding-ai-original-hidden").length, 0);
    assert.equal(source.serialize(view.state.doc), body.replace("Editable", "Human Editable"));
    assert.equal(undo(view.state, view.dispatch), true);
    assert.equal(source.serialize(view.state.doc), body);
  } finally { await note.destroy(); }
});

test("partial streamed replacement maps repeated marked text and preserves the user's caret outside it", async () => {
  const body = "Before **target** and target and 中文🙂 after.\n";
  const from = body.lastIndexOf("target"), to = from + 6;
  const op = { operationID: "partial", state: "active", from, to };
  const note = await createPage(body, "Title", { body, operations: [op], previews: { partial: ["replacement"] } });
  try {
    const { view, source } = note;
    assert.equal(view.dom.querySelector(".pudding-ai-original-hidden")?.textContent, "target");
    assert.equal(view.dom.querySelector("strong")?.textContent, "target");
    const part = source.segments(view.state.doc)[0];
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, part.pos + 2)));
    const before = view.state.selection.from;
    view.dispatch(view.state.tr.setMeta(documentEditDecorations, true));
    assert.equal(view.state.selection.from, before);
    view.dispatch(view.state.tr.insertText("Human ", part.pos + 1));
    assert.equal(source.serialize(view.state.doc), "Human " + body);
    assert.equal(note.blocked(), 0);
    assert.equal(view.dom.querySelector("[data-ai-preview]")?.textContent, "replacement");
  } finally { await note.destroy(); }
});

test("partial previews preserve Unicode boundaries inside marked and repeated text", async () => {
  for (const target of ["中文🙂", "🙂", "target", "a_b"]) {
    const body = `Before **${target}** and ${target} after.\r\n`;
    const start = body.lastIndexOf(target);
    const from = new TextEncoder().encode(body.slice(0,start)).length;
    const to = from + new TextEncoder().encode(target).length;
    const note = await createPage(body,"Title",{body,operations:[{operationID:"unicode",state:"active",from,to}],previews:{unicode:["新内容"]}});
    try {
      assert.equal(note.view.dom.querySelector(".pudding-ai-original-hidden")?.textContent,target,target);
      assert.equal(note.source.serialize(note.view.state.doc),body);
    } finally { await note.destroy(); }
  }
});

test("insertion carets anchor in an empty note, inline, between paragraphs and at the end", async () => {
  for (const [body, offset, block] of [["", 0, true], ["Hello world.\n\nEnd.\n", 6, false], ["Hello world.\n\nEnd.\n", 14, true], ["Hello world.\n", 13, true]] as const) {
    const op = { operationID: "insert", state: "active", from: offset, to: offset };
    const note = await createPage(body, "Title", { body, operations: [op] });
    try {
      const { view, source } = note;
      const dom = view.dom.querySelector('[data-ai-edit="insert:0"]');
      assert.ok(dom, `missing insertion caret at ${offset} of ${JSON.stringify(body)}`);
      assert.equal(dom.classList.contains("pudding-ai-preview-block"), block);
      assert.equal(dom.getAttribute("data-ai-phase"), "locating");
      assert.equal(view.dom.querySelectorAll(".pudding-ai-original-hidden").length, 0);
      note.editing.current = { body, operations: [op], previews: { insert: ["New text"] } };
      view.dispatch(view.state.tr.setMeta(documentEditDecorations, true));
      assert.equal(view.dom.querySelector("[data-ai-preview]")?.textContent, "New text");
      assert.equal(source.serialize(view.state.doc), body);
      assert.equal(undo(view.state, view.dispatch), false);
      note.editing.current = undefined;
      view.dispatch(view.state.tr.setMeta(documentEditDecorations, true));
      assert.equal(view.dom.querySelector("[data-ai-edit]"), null);
    } finally { await note.destroy(); }
  }
});

test("a committed buffered edit finishes its visual typing without delaying the saved document", async () => {
  const body = "Old paragraph.\n\nHuman paragraph.\n";
  const op = { operationID: "fast", state: "active", from: 0, to: 14 };
  const note = await createPage(body, "Title", { body, operations: [op] }, false);
  try {
    const { view, source } = note;
    assert.equal(view.dom.querySelector("[data-ai-phase=locating]")?.textContent, "Old paragraph.");
    const replacement = "The new paragraph arrives in one large packet.";
    note.editing.current = { body, operations: [op], previews: { fast: [replacement] } };
    view.dispatch(view.state.tr.setMeta(documentEditDecorations, true));
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.ok(view.dom.querySelector("[data-ai-phase=fading]"));
    const saved = replacement + "\n\nHuman paragraph.\n";
    note.editing.current = { body: saved, operations: [{ ...op, state: "committed", to: replacement.length }] };
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, source.parse(saved).content)
      .setMeta(externalDocumentUpdate, true).setMeta("addToHistory", false));
    source.bind(view.state.doc);
    assert.equal(source.serialize(view.state.doc), saved);
    await new Promise(resolve => setTimeout(resolve, 300));
    const visible = view.dom.querySelector("[data-ai-preview]")?.textContent ?? "";
    assert.ok(visible.length > 0 && visible.length < replacement.length, visible);
    const human = source.segments(view.state.doc)[1];
    view.dispatch(view.state.tr.insertText("Typed ", human.pos + 1));
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.equal(view.dom.querySelector("[data-ai-edit]"), null);
    assert.equal(source.serialize(view.state.doc), saved.replace("Human", "Typed Human"));
  } finally { await note.destroy(); }
});


test("a mounted empty editor retains the insertion caret after Studio initializes its plugins", async () => {
  const op = { operationID: "empty", state: "active", from: 0, to: 0 };
  const note = await createPage("", "Title", {body:"", operations:[op]});
  try {
    const {view}=note;
    view.updateState(EditorState.create({doc:view.state.doc,plugins:[new Plugin({}), ...view.state.plugins]}));
    view.dispatch(view.state.tr.setMeta(documentEditDecorations,true));
    assert.ok(view.dom.querySelector("[data-ai-phase=locating]"));
    note.editing.current = {body:"",operations:[op],previews:{empty:["First words"]}};
    view.dispatch(view.state.tr.setMeta(documentEditDecorations,true));
    assert.equal(view.dom.querySelector("[data-ai-preview]")?.textContent,"First words");
  } finally {await note.destroy();}
});


test("a multi-passage edit uses one named caret and no completed paragraph highlight", async () => {
  const body="First.\n\nHuman.\n\nSecond.\n";
  const op={operationID:"serial",state:"active",from:0,to:body.length,ranges:[{from:0,to:6},{from:16,to:23}],author:{sessionID:"session"}};
  const editing={body,operations:[op],authorNames:{session:"Writing session"},previews:{serial:["Rewritten first.","Rewritten second."]}};
  const note=await createPage(body,"Title",editing,false);
  try {
    const {view}=note;
    assert.equal(view.dom.querySelectorAll(".pudding-ai-caret:not([hidden])").length,1);
    assert.equal(view.dom.querySelector(".pudding-ai-author")?.textContent,"Writing session");
    assert.equal(view.dom.querySelector('[data-ai-edit="serial:1"]'),null,"pending range remains untouched");
    await new Promise(resolve=>setTimeout(resolve,800));
    assert.equal(view.dom.querySelectorAll(".pudding-ai-caret:not([hidden])").length,1);
    assert.ok(view.dom.querySelector('[data-ai-edit="serial:1"] .pudding-ai-caret:not([hidden])'));
    assert.equal(view.dom.querySelector(".pudding-ai-completed"),null);
    assert.equal(note.source.serialize(view.state.doc),body);
  } finally {await note.destroy();}
});
