import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "DocumentFragment", "DOMParser", "CustomEvent", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key] ?? ((cb: any) => setTimeout(cb, 0)) });
for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key].bind(dom.window) });
const server = await createTestViteServer({ configFile: false });
const { MarkdownSource, markdownSourcePlugins } = await server.ssrLoadModule("/src/components/markdown/crepe/markdownSource.ts");
const { Editor, rootCtx, schemaCtx, serializerCtx, remarkCtx, editorViewCtx } = await import("@milkdown/kit/core");
const { commonmark } = await import("@milkdown/kit/preset/commonmark");
const { gfm } = await import("@milkdown/kit/preset/gfm");
const { trailing } = await import("@milkdown/kit/plugin/trailing");
const { EditorState, TextSelection } = await import("@milkdown/kit/prose/state");
const { DOMSerializer } = await import("@milkdown/kit/prose/model");
const { selectedText } = await server.ssrLoadModule("/src/lib/selectionComment.ts");

const editor = await Editor.make().config((ctx) => ctx.set(rootCtx, document.createElement("div")))
  .use(commonmark).use(gfm).use(markdownSourcePlugins).create();
const titleEditor = await Editor.make().config((ctx) => ctx.set(rootCtx, document.createElement("div")))
  .use(commonmark).use(gfm).use(markdownSourcePlugins).create();
const trailingEditor = await Editor.make().config((ctx) => ctx.set(rootCtx, document.createElement("div")))
  .use(commonmark).use(gfm).use(trailing).use(markdownSourcePlugins).create();
after(async () => { await Promise.all([editor.destroy(), titleEditor.destroy(), trailingEditor.destroy()]); dom.window.close(); });

const codec = (withTitle = false) => (withTitle ? titleEditor : editor).action((ctx) =>
  new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx)));

test("Crepe opens Markdown without rewriting untouched blocks, line endings or unsupported syntax", () => {
  const samples = [
    "", "\n\n", "# 标题\n\n正文 **粗体**、_斜体_和 `code`。\n",
    "---\ntitle: Example\ntags: [one, two]\n---\n\n# Title\n",
    "---\r\ntitle: Example\r\n...\r\n\r\nBody.\r\n",
    "See [guide][g].\n\n[g]: ./guide.md \"Guide\"\n",
    "<!-- keep this comment -->\n\nVisible.\n",
    "<details>\n<summary>Details</summary>\n\ninside **bold**\n\n</details>\n",
    "![Alt](assets/abcd.png \"Caption\")\n",
    "- first\n- second\n  - child\n\n1. one\n1. two\n",
    "- [ ] first\n- [x] second\n", "- regular\n- [ ] task\n",
    "| h | i |\n| - | - |\n| v | w |\n",
    "```mermaid\ngraph TD\n  A --> B\n```\n",
    "# Title\r\n\r\n中文🙂\r\n", "\n\n# Title\n\n\n\nOne.\n\n\nTwo.\n",
    "one <img src=\"https://invalid.test/leak\"> two\n",
    "A[^note].\n\n[^note]: Keep this.\n", ":::unknown\ncustom syntax\n:::\n",
    "\tIndented paragraph\n", "\uFEFF# Title\n\nBody.", "First.\r\n\r\nSecond.\n",
  ];
  for (const source of samples) {
    const sourceCodec = codec();
    const doc = sourceCodec.parse(source);
    assert.equal(sourceCodec.serialize(doc), source, JSON.stringify(source));
    assert.equal(sourceCodec.serialize(sourceCodec.schema.nodeFromJSON(doc.toJSON())), source);
  }
});

test("Crepe edits preserve unrelated source and the original document restores exact bytes", () => {
  const source = "---\r\ntitle: Example\r\n---\r\n\r\n# Title\r\n\r\n\r\nTarget.\r\n\r\n- unchanged\r\n- list\r\n\r\n<!-- comment -->\r\n";
  const sourceCodec = codec();
  const doc = sourceCodec.parse(source);
  const target = sourceCodec.segments(doc).find((segment: any) => segment.node.textContent === "Target.");
  const changed = EditorState.create({ doc }).tr.insertText("New ", target.pos + 1).doc;
  assert.equal(sourceCodec.serialize(changed), source.replace("Target.", "New Target."));
  assert.equal(sourceCodec.serialize(doc), source);
  assert.doesNotMatch(sourceCodec.serialize(changed), /source-\d+/);
});

test("Crepe selection maps repeated paragraphs to their exact source occurrence", () => {
  const source = "Target.\n\n\n\nTarget.\n";
  const sourceCodec = codec();
  const doc = sourceCodec.parse(source);
  const second = sourceCodec.segments(doc)[1];
  assert.deepEqual(sourceCodec.selection(doc, second.pos + 1, second.pos + 8), {
    startLine: 5, startColumn: 1, endLine: 5, endColumn: 7,
  });
});

test("Crepe selection preserves emoji, Chinese, formatting and CRLF source coordinates", () => {
  const source = "# Title\r\n\r\n中文🙂 **Target** end.\r\n";
  const sourceCodec = codec();
  const doc = sourceCodec.parse(source);
  const paragraph = sourceCodec.segments(doc)[1];
  const from = paragraph.pos + 1 + "中文".length;
  assert.equal(selectedText(source, sourceCodec.selection(doc, from, from + "🙂".length)), "🙂");
  const target = paragraph.pos + 1 + "中文🙂 ".length;
  assert.equal(selectedText(source, sourceCodec.selection(doc, target, target + "Target".length)), "Target");
  assert.equal(selectedText(source, sourceCodec.selection(doc, 0, doc.content.size)), source);
});

test("Crepe H1 is a normal addressable body block with source coordinates", () => {
  const source = "# 文档标题\n\n正文🙂 **Target**\r\n";
  const sourceCodec = codec();
  const doc = sourceCodec.parse(source);
  assert.equal(doc.firstChild.type.name, "heading");
  const id = doc.firstChild.attrs.sourceID;
  const changed = EditorState.create({ doc }).tr.insertText("新", 1).doc;
  assert.equal(sourceCodec.serialize(changed), source.replace("文档标题", "新文档标题"));
  assert.equal(changed.firstChild.attrs.sourceID, id);
  assert.equal(sourceCodec.segments(changed)[0].from, 0);
});

test("Crepe empty body contains just one ordinary paragraph", () => {
  const sourceCodec = codec();
  const doc = sourceCodec.parse("");
  assert.equal(doc.childCount, 1);
  assert.equal(doc.firstChild.type.name, "paragraph");
  assert.equal(sourceCodec.serialize(doc), "");
  const changed = EditorState.create({ doc }).tr.insertText("First line", 1).doc;
  assert.equal(sourceCodec.serialize(changed), "First line");
});

test("Crepe native trailing paragraphs do not dirty body source on selection changes", () => {
  const samples = ["# Heading", "```js\nconst a = 1;\n```\n", "| A | B |\r\n| - | - |\r\n| 1 | 2 |\r\n\r\n"];
  for (const source of samples) trailingEditor.action((ctx) => {
    const sourceCodec = new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx));
    const view = ctx.get(editorViewCtx);
    const doc = sourceCodec.parse(source);
    view.updateState(EditorState.create({ doc, plugins: view.state.plugins }));
    sourceCodec.bind(view.state.doc);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    assert.equal(sourceCodec.serialize(view.state.doc), source);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    assert.equal(sourceCodec.serialize(view.state.doc), source);
    // The native default skips headings; code and tables get a keyboard tail.
    if (doc.lastChild!.type.name === "heading") {
      assert.equal(view.state.doc.childCount, doc.childCount);
      return;
    }
    assert.equal(view.state.doc.lastChild!.type.name, "paragraph");
    assert.equal(view.state.doc.lastChild!.attrs.sourceID, null);
    if (doc.lastChild!.type.name === "code_block") {
      const code = sourceCodec.segments(view.state.doc)[0];
      assert.equal(selectedText(source, sourceCodec.selection(view.state.doc, code.pos + 1 + "const ".length, view.state.doc.content.size - 1)), source.slice(source.indexOf("a = 1")));
    }
    const end = view.state.doc.content.size - view.state.doc.lastChild!.nodeSize;
    view.dispatch(view.state.tr.insertText("Body🙂", end + 1));
    assert.match(sourceCodec.serialize(view.state.doc), /Body🙂(?:\r?\n)?$/);
    assert.ok(sourceCodec.serialize(view.state.doc).startsWith(source));
  });
});

test("Crepe maps a cross-block selection and a table cell to the original Markdown", () => {
  const source = "# Header\r\n\r\nOne **shared** end.\r\n\r\n- Alpha\r\n- Beta🙂\r\n\r\n| Key | Value |\r\n| --- | --- |\r\n| 😀 | target |\r\n";
  const sourceCodec = codec(true);
  const doc = sourceCodec.parse(source);
  let shared = -1, beta = -1, target = -1;
  doc.descendants((node: any, pos: number) => {
    if (node.isText && node.text === "shared") shared = pos;
    if (node.isText && node.text === "Beta🙂") beta = pos;
    if (node.isText && node.text === "target") target = pos;
  });
  assert.ok(shared > 0 && beta > shared && target > beta);
  assert.equal(selectedText(source, sourceCodec.selection(doc, shared, beta + "Beta🙂".length)),
    "shared** end.\r\n\r\n- Alpha\r\n- Beta🙂");
  assert.equal(selectedText(source, sourceCodec.selection(doc, target, target + "target".length)), "target");
});

test("Crepe selection ending at the next paragraph start excludes unselected separators", () => {
  const source = "First.\n\nSecond.\n";
  const sourceCodec = codec();
  const doc = sourceCodec.parse(source);
  const second = sourceCodec.segments(doc)[1];
  assert.equal(selectedText(source, sourceCodec.selection(doc, 1, second.pos + 1)), "First.");
});

test("Crepe selection from the middle to document end includes closing marks and the complete raw suffix", () => {
  for (const eol of ["\n", "\r\n"]) for (const suffix of ["", eol + eol, eol + eol + "  " + eol]) {
    const source = ["开始段。", "人影 **落在** 河面。", "最后 **静默**"].join(eol + eol) + suffix;
    const sourceCodec = codec(true);
    const doc = sourceCodec.parse(source);
    const middle = sourceCodec.segments(doc)[1];
    assert.equal(selectedText(source, sourceCodec.selection(doc, middle.pos + 1, doc.content.size - 1)), source.slice(source.indexOf("人影")));
  }
});

test("Crepe keeps untrusted HTML in a literal source node without creating an image DOM", () => {
  const source = '<img src="https://invalid.test/leak" onerror="alert(1)">\n\nVisible.\n';
  const sourceCodec = codec();
  const doc = sourceCodec.parse(source);
  assert.equal(doc.firstChild.type.name, "markdownSource");
  const fragment = DOMSerializer.fromSchema(sourceCodec.schema).serializeFragment(doc.content);
  assert.equal(fragment.querySelector("img"), null);
  assert.equal(fragment.querySelector("pre[data-markdown-source]")?.textContent, source.split("\n")[0]);
  const changed = EditorState.create({ doc }).tr.insertText("<!-- literal -->", 1).doc;
  assert.equal(sourceCodec.serialize(changed), "<!-- literal -->" + source);
});

test("Crepe's native image schema preserves alt, title and asset paths after an image edit", () => {
  const source = '![Alt 中文](assets/file.png "Caption")\n\nUnchanged.\n';
  const sourceCodec = codec();
  const doc = sourceCodec.parse(source);
  const image = doc.firstChild.firstChild;
  assert.equal(image.type.name, "image");
  assert.equal(image.attrs.alt, "Alt 中文");
  assert.equal(image.attrs.title, "Caption");
  const changed = EditorState.create({ doc }).tr.setNodeMarkup(1, undefined, { ...image.attrs, src: "assets/new.png" }).doc;
  const output = sourceCodec.serialize(changed);
  assert.equal(output, source.replace("assets/file.png", "assets/new.png"));
  assert.doesNotMatch(output, /!\[1\.00\]/);
});

test("Crepe inline images share formatting with adjacent text", () => {
  const source = codec();
  const doc = source.parse("Before **old** after\n");
  const image = doc.type.schema.nodes.image.create({ src: "assets/image.png", alt: "image" }, null, [doc.type.schema.marks.strong.create()]);
  const changed = EditorState.create({ doc }).tr.replaceWith(8, 11, image).insertText("NEXT", 9).doc;
  assert.equal(source.serialize(changed), "Before **![image](assets/image.png)NEXT** after\n");
});

test("Crepe renders supported headings, lists, tables and fenced code with native Milkdown nodes", () => {
  const sourceCodec = codec();
  const doc = sourceCodec.parse("# 标题\n\n- one\n- two\n\n```bash\necho ok\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n");
  const types: string[] = [];
  doc.forEach((node: any) => types.push(node.type.name));
  assert.deepEqual(types, ["heading", "bullet_list", "code_block", "table"]);
  for (const segment of sourceCodec.segments(doc)) assert.ok(segment.node.attrs.sourceID);
});

test("Crepe resolves reference links without turning other blocks into raw source", () => {
  const body = "# Title\n\n[Direct](./direct.md)\n\n[Reference][guide]\n\n[guide]: ./guide.md\n\nText.\n";
  const sourceCodec = codec();
  const doc = sourceCodec.parse(body);
  assert.equal(doc.child(0).type.name, "heading");
  assert.equal(doc.child(1).firstChild.marks[0].attrs.href, "./direct.md");
  assert.equal(doc.child(2).firstChild.marks[0].attrs.href, "./guide.md");
  assert.equal(doc.child(3).type.name, "markdownSource");
  assert.equal(doc.lastChild.type.name, "paragraph");
  const changed = EditorState.create({ doc }).tr.insertText("New ", sourceCodec.segments(doc)[4].pos + 1).doc;
  assert.equal(sourceCodec.serialize(changed), body.replace("Text.", "New Text."));
});

test("Crepe preserves literal code, nested fences and code source selections after edits", () => {
  const sourceCodec = codec();
  const doc = sourceCodec.parse("~~~html\nold\n~~~\n\nUnchanged.\n");
  const code = "<div>Hello</div>\n**literal**\n```\n";
  const changed = EditorState.create({ doc }).tr.insertText(code, 4).doc;
  const output = sourceCodec.serialize(changed);
  assert.equal(codec().parse(output).firstChild.textContent, "old" + code);
  assert.ok(output.endsWith("\n\nUnchanged.\n"));
  assert.equal(selectedText(output, sourceCodec.selection(changed, 4, 4 + "<div>Hello</div>".length)), "<div>Hello</div>");
});

test("Crepe keeps Tab indentation in a paragraph after saving and reopening", () => {
  const sourceCodec = codec();
  const doc = sourceCodec.parse("First paragraph\n");
  const changed = EditorState.create({ doc }).tr.insertText("\t", 1).doc;
  const output = sourceCodec.serialize(changed);
  assert.equal(output, "\tFirst paragraph\n");
  const reloaded = codec().parse(output);
  assert.equal(reloaded.firstChild.type.name, "paragraph");
  assert.equal(reloaded.firstChild.textContent, "\tFirst paragraph");
});

test("Crepe Tab escaping keeps Markdown-like paragraph text literal", () => {
  for (const text of ["# literal heading", "- literal list", "> literal quote", "&#x9; literal entity", "\\literal"] ) {
    const sourceCodec = codec();
    const doc = sourceCodec.parse("Old\n");
    const changed = EditorState.create({ doc }).tr.insertText("\t" + text, 1, 4).doc;
    const output = sourceCodec.serialize(changed);
    const reloaded = codec().parse(output);
    assert.equal(reloaded.firstChild.type.name, "paragraph", output);
    assert.equal(reloaded.firstChild.textContent, "\t" + text, output);
  }
});

test("Crepe source retention reuses an unchanged node without losing the new remote snapshot", () => {
  const oldCodec = codec(), nextCodec = codec();
  const oldDoc = oldCodec.parse("Kept.\n\nBefore.\n");
  const nextSource = "Kept.\n\n\nAfter.\n";
  const nextDoc = nextCodec.parse(nextSource);
  const kept = nextCodec.retain(nextDoc.firstChild, oldDoc.firstChild);
  const merged = nextCodec.schema.nodes.doc.create(null, [kept, nextDoc.lastChild]);
  assert.strictEqual(merged.firstChild, oldDoc.firstChild);
  assert.equal(nextCodec.serialize(merged), nextSource);
  assert.deepEqual(nextCodec.segments(merged).map((segment: any) => [segment.from, segment.to]), [[0, 8], [8, nextSource.length]]);
});

test("Crepe block moves keep safe Markdown separators and the original final newline policy", () => {
  const sourceCodec = codec();
  const doc = sourceCodec.parse("One.\n\nTwo.");
  const moved = sourceCodec.schema.nodes.doc.create(null, [doc.lastChild, doc.firstChild]);
  assert.equal(sourceCodec.serialize(moved), "Two.\n\nOne.");
  const last = sourceCodec.segments(moved)[1];
  assert.equal(selectedText(sourceCodec.serialize(moved), sourceCodec.selection(moved, last.pos + 1, last.pos + 5)), "One.");
});

test("block identities remain attached to a local edit after an unrelated remote draft merge",async()=>{
  const {storedPageBlockHints,remapPageBlockHints}=await server.ssrLoadModule("/src/studio/page/structure.ts");
  const structure={schemaVersion:1,generation:1,prefix:"",blocks:[
    {id:"block_first111",type:"paragraph",version:1,markdown:"第一🙂段\n\n"},
    {id:"block_second22",type:"paragraph",version:1,markdown:"本地修改\n\n"},
    {id:"block_last3333",type:"paragraph",version:1,markdown:"末尾"},
  ]};
  const before=structure.blocks.map(b=>b.markdown).join("");
  const after=before.replace("第一🙂段","外部添加的第一🙂段");
  const hints=remapPageBlockHints(before,after,storedPageBlockHints(structure));
  assert.equal(hints.find((h:any)=>h.id==="block_second22").from,new TextEncoder().encode("外部添加的第一🙂段\n\n").length);
  const source=codec();const parsed=source.parse(after,hints);
  assert.equal(source.identities(parsed)[1].id,"block_second22");
  assert.equal(source.serialize(parsed),after);
});
