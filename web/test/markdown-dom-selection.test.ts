import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { createTestViteServer } from "./vite-test-server.ts";
import { after } from "node:test";
const dom = new JSDOM("<!doctype html><body></body>");
for (const key of ["window", "document", "navigator", "Node", "NodeFilter", "Element", "HTMLElement", "DocumentFragment", "DOMParser", "CustomEvent", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key] ?? ((cb: any) => setTimeout(cb, 0)) });
for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key].bind(dom.window) });
const server = await createTestViteServer({ configFile: false });
const { selectedText } = await server.ssrLoadModule("/src/lib/selectionComment.ts");
const { MarkdownSource, markdownSourcePlugins } = await server.ssrLoadModule("/src/components/markdown/crepe/markdownSource.ts");
const { Editor, rootCtx, schemaCtx, serializerCtx, remarkCtx } = await import("@milkdown/kit/core");
const { commonmark } = await import("@milkdown/kit/preset/commonmark");
const { gfm } = await import("@milkdown/kit/preset/gfm");
const { EditorState } = await import("@milkdown/kit/prose/state");
const { EditorView } = await import("@milkdown/kit/prose/view");
const schemaEditor = await Editor.make().config((ctx) => ctx.set(rootCtx, document.createElement("div")))
  .use(commonmark).use(gfm).use(markdownSourcePlugins).create();
after(async () => { await schemaEditor.destroy(); dom.window.close(); });

type Boundary =
  | { text: string; offset: number; occurrence?: number }
  | { selector: string; offset: number }
  | { rootEdge: "start" | "end" };

function boundaryNode(root: Element, boundary: Boundary): [Node, number] {
  if ("rootEdge" in boundary) {
    return [root, boundary.rootEdge === "start" ? 0 : root.childNodes.length];
  }
  if ("selector" in boundary) {
    const element = root.querySelector(boundary.selector);
    assert.ok(element, `no element ${boundary.selector}`);
    return [element, boundary.offset];
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let occurrence = 0;
  while (node) {
    if (node.textContent === boundary.text && occurrence++ === (boundary.occurrence ?? 0)) {
      return [node, boundary.offset];
    }
    node = walker.nextNode();
  }
  throw new Error(`no text node ${JSON.stringify(boundary.text)}`);
}

// The source range a rendered selection is quoted as, or undefined when no action can be offered.
function selectionText(
  markdown: string,
  from: Boundary,
  to: Boundary,
  prepare?: (root: Element) => void,
): string | undefined {
  const source = schemaEditor.action((ctx) => new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx)));
  const doc = source.parse(markdown);
  const view = new EditorView(document.createElement("div"), { state: EditorState.create({ doc }) });
  source.bind(view.state.doc);
  const root = view.dom;
  document.body.replaceChildren(root);
  try {
    prepare?.(root);
    const [startNode, startOffset] = boundaryNode(root, from);
    const [endNode, endOffset] = boundaryNode(root, to);
    const selection = source.selection(view.state.doc, view.posAtDOM(startNode,startOffset), view.posAtDOM(endNode,endOffset));
    return selection ? selectedText(markdown, selection) : undefined;
  } finally { view.destroy(); }

}

test("a triple-clicked paragraph keeps its own text and no separator", () => {
  assert.equal(
    selectionText("First para.\n\nSecond.\n", { text: "First para.", offset: 0 }, { text: "Second.", offset: 0 }),
    "First para.",
  );
  assert.equal(
    selectionText("First.\n\nLast paragraph.", { text: "Last paragraph.", offset: 0 }, {
      text: "Last paragraph.",
      offset: 15,
    }),
    "Last paragraph.",
  );
});

test("a triple-clicked block keeps its text without the marker the serializer regenerates", () => {
  assert.equal(
    selectionText("## Title\n\nbody\n", { text: "Title", offset: 0 }, { text: "body", offset: 0 }),
    "Title",
  );
  assert.equal(selectionText("* a\n* b\n", { text: "a", offset: 0 }, { text: "b", offset: 0 }), "a");
  assert.equal(selectionText("* a\n\n* b\n", { text: "a", offset: 0 }, { text: "b", offset: 0 }), "a");
  assert.equal(selectionText("- a\n  - b\n", { text: "a", offset: 0 }, { text: "b", offset: 0 }), "a");
  assert.equal(selectionText("> a\n>\n> b\n", { text: "a", offset: 0 }, { text: "b", offset: 0 }), "a");
  assert.equal(
    selectionText("| h | i |\n| - | - |\n| v | w |\n", { text: "h", offset: 0 }, { text: "i", offset: 0 }),
    "h",
  );
});

test("a selection across a line break keeps the break and the following line apart", () => {
  assert.equal(
    selectionText("first  \nsecond\n", { text: "first", offset: 0 }, { text: "second", offset: 0 }),
    "first  \n",
  );
  assert.equal(
    selectionText("first  \nsecond\n\nnext\n", { text: "second", offset: 0 }, { text: "next", offset: 0 }),
    "second",
  );
});

test("a selection next to an image keeps the image source", () => {
  assert.equal(
    selectionText("x ![alt](x.png) tail\n", { text: "x ", offset: 2 }, { text: " tail", offset: 5 }),
    "![alt](x.png) tail",
  );
});

test("a selection reaching into a code block keeps the block content", () => {
  assert.equal(
    selectionText("```js\nx\n```\n\nafter\n", { text: "x", offset: 0 }, { text: "after", offset: 0 }),
    "x",
  );

});

test("selections reaching the editor edge keep the source edges and trailing blank lines", () => {
  const source = "first\n\n**last**\n\n";
  assert.equal(
    selectionText(source, { rootEdge: "start" }, { rootEdge: "end" }),
    source,
  );
});
