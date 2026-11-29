import { newClientID } from "../../../lib/id";
import type { PageBlockHint } from "@/contracts/studio";
import { nodesCtx, remarkStringifyOptionsCtx, schemaTimerCtx } from "@milkdown/kit/core";
import { createTimer, type MilkdownPlugin } from "@milkdown/kit/ctx";
import { Fragment, type Node as ProseMirrorNode, type Schema } from "@milkdown/kit/prose/model";
import { EditorState, Plugin } from "@milkdown/kit/prose/state";
import { Mapping } from "@milkdown/kit/prose/transform";
import { ParserState, type RemarkParser, type Serializer } from "@milkdown/kit/transformer";
import { $node, $prose, $remark } from "@milkdown/kit/utils";
import type { ProjectEditorSelection } from "../../project/ProjectEditor";
import { sourceSelection } from "../markdownSelection";

// Unsupported Markdown stays editable text. It is never mounted as HTML.
export const MarkdownSourceBlock = $node("markdownSource", () => ({
  group: "block", content: "text*", marks: "", code: true,
  defining: true, isolating: true,
  attrs: { sourceID: { default: null } },
  parseDOM: [{ tag: "pre[data-markdown-source]", preserveWhitespace: "full" }],
  toDOM: () => ["pre", { "data-markdown-source": "" }, ["code", {}, 0]],
  parseMarkdown: {
    match: (node) => node.type === "puddingMarkdownSource",
    runner: (state, node, type) => state.addNode(type, undefined,
      node.value ? [state.schema.text(String(node.value))] : undefined),
  },
  toMarkdown: {
    match: (node) => node.type.name === "markdownSource",
    runner: (state, node) => state.addNode("html", undefined, node.textContent),
  },
}));

// Runtime identities never enter the Markdown. Wait for every schema provider
// (including Crepe features) before adding them, then let Milkdown build Schema.
const SourceIdentityReady = createTimer("PuddingSourceIdentityReady");
export const sourceIdentity: MilkdownPlugin = (ctx) => {
  ctx.update(remarkStringifyOptionsCtx, (options) => {
    const textHandler = options.handlers?.text;
    return { ...options, handlers: { ...options.handlers, text(node, parent, state, info) {
      // The source parser explicitly supports literal Tab indentation. Keep
      // other escaping rules, including #/list markers after indentation.
      const unsafe = state.unsafe;
      if (node.value.includes("\t")) state.unsafe = unsafe.filter((rule) => rule.character !== "\t");
      try { return textHandler ? textHandler(node, parent, state, info) : state.safe(node.value, info); }
      finally { state.unsafe = unsafe; }
    } } };
  });
  ctx.record(SourceIdentityReady);
  ctx.update(schemaTimerCtx, (timers) => [...timers, SourceIdentityReady]);
  return async () => {
    await Promise.all(ctx.get(schemaTimerCtx)
      .filter((timer) => timer !== SourceIdentityReady).map((timer) => ctx.wait(timer)));
    ctx.update(nodesCtx, (nodes) => nodes.map(([name, spec]) => [name,
      !["doc", "text"].includes(name)
        ? { ...spec, attrs: { ...spec.attrs, sourceID: { default: null } } }
        : spec,
    ]));
    ctx.done(SourceIdentityReady);
  };
};

// Pudding uses Tab for literal paragraph indentation. Fenced code still parses
// as code; an indented paragraph must not become a code block after reopening.
const literalIndentation = $remark("pudding-literal-indentation", () => function (this: { data(): unknown }) {
  const data = this.data() as unknown as { micromarkExtensions?: unknown[] };
  data.micromarkExtensions = [
    ...(data.micromarkExtensions ?? []), { disable: { null: ["codeIndented"] } },
  ];
});

type OriginalBlock = { node: ProseMirrorNode; raw: string; suffix: string; index: number };
export type SourceSegment = { node: ProseMirrorNode; pos: number; from: number; to: number; raw: string };
type MarkdownAST = {
  type: string;
  children?: MarkdownAST[];
  position?: { start: { offset?: number }; end: { offset?: number } };
};
type SourceBlock = { ast: MarkdownAST; from: number; end: number; to: number };
const newSourceID = () => `block_${newClientID().replaceAll("-", "")}`;
const copyOrigins = new WeakMap<Schema, Map<string, string>>();

// Copying or splitting a ProseMirror block can duplicate its attributes. Every
// editable body block needs a unique identity before a later remote retain.
const uniqueSourceIdentities = $prose(() => new Plugin({
  appendTransaction(transactions, previous, state) {
    if (!transactions.some((transaction) => transaction.docChanged)) return;
    const body: { node: ProseMirrorNode; pos: number }[] = [];
    const keepAt = new Map<string, number>();
    state.doc.forEach((node, pos) => {
      if (node.type.name === "paragraph" && !node.attrs.sourceID && !node.content.size && pos + node.nodeSize === state.doc.content.size) return;
      body.push({ node, pos });
      if (node.attrs.sourceID && !keepAt.has(node.attrs.sourceID)) keepAt.set(node.attrs.sourceID, pos);
    });
    const mapping = new Mapping();
    transactions.forEach((transaction) => mapping.appendMapping(transaction.mapping));
    previous.doc.forEach((node, pos) => {
      if (!node.attrs.sourceID) return;
      const mapped = mapping.mapResult(pos, 1);
      if (!mapped.deleted && state.doc.nodeAt(mapped.pos)?.attrs.sourceID === node.attrs.sourceID)
        keepAt.set(node.attrs.sourceID, mapped.pos);
    });
    let origins = copyOrigins.get(state.schema);
    if (!origins) copyOrigins.set(state.schema, origins = new Map());
    const transaction = state.tr;
    for (const { node, pos } of body) {
      const oldID = node.attrs.sourceID as string | null;
      if (oldID && keepAt.get(oldID) === pos) continue;
      const sourceID = newSourceID();
      if (oldID) origins.set(sourceID, oldID);
      transaction.setNodeMarkup(pos, undefined, { ...node.attrs, sourceID });
    }
    return transaction.docChanged ? transaction.setMeta("addToHistory", false) : undefined;
  },
}));

export const markdownSourcePlugins: MilkdownPlugin[] = [
  MarkdownSourceBlock, literalIndentation, sourceIdentity, uniqueSourceIdentities,
].flat();

function sameSourceContent(a: ProseMirrorNode, b: ProseMirrorNode) {
  return a === b || (a.type === b.type && a.type.create({ ...a.attrs, sourceID: null }, a.content, a.marks)
    .eq(b.type.create({ ...b.attrs, sourceID: null }, b.content, b.marks)));
}

const supportedNodes = new Set([
  "root", "paragraph", "text", "heading", "emphasis", "strong", "delete",
  "inlineCode", "code", "blockquote", "list", "listItem", "thematicBreak",
  "break", "link", "linkReference", "image", "imageReference", "table",
  "tableRow", "tableCell", "definition", "math", "inlineMath",
]);
function requiresSource(node: MarkdownAST): boolean {
  return !supportedNodes.has(node.type) || !!node.children?.some(requiresSource);
}

function mapText(node: ProseMirrorNode, transform: (text: string) => string): ProseMirrorNode {
  if (node.isText) {
    const text = transform(node.text!);
    return text === node.text ? node : node.type.schema.text(text, node.marks);
  }
  const children: ProseMirrorNode[] = [];
  let changed = false;
  node.forEach((child) => {
    const next = mapText(child, transform);
    changed ||= next !== child;
    children.push(next);
  });
  return changed ? node.copy(Fragment.fromArray(children)) : node;
}

export class MarkdownSource {
  schema: Schema;
  private readonly serializer: Serializer;
  private readonly remark: RemarkParser;
  private originals = new Map<string, OriginalBlock>();
  private prefix = "";
  private eol = "\n";
  private finalNewline = false;
  private finalSuffix = "";
  private originalBlockCount = 0;
  private segmentCache = new WeakMap<ProseMirrorNode, SourceSegment[]>();
  private identityCache = new WeakMap<ProseMirrorNode, PageBlockHint[]>();
  private byteLengths = new WeakMap<ProseMirrorNode, {raw:string;size:number}>();
  private aligned = new WeakMap<ProseMirrorNode, PageBlockHint[]>();
  private blockCache = new WeakMap<ProseMirrorNode, string>();

  constructor(schema: Schema, serializer: Serializer, remark: RemarkParser) {
    this.schema = schema;
    this.serializer = serializer;
    this.remark = remark;
  }

  bind(doc: ProseMirrorNode) {
    this.segmentCache = new WeakMap();this.identityCache=new WeakMap();
    this.schema = doc.type.schema;
    doc.forEach((node) => {
      const original = this.originals.get(node.attrs.sourceID);
      if (original) original.node = node;
    });
  }

  parse(source: string, hints: PageBlockHint[] = []): ProseMirrorNode {
    this.segmentCache = new WeakMap(); this.blockCache = new WeakMap();this.identityCache=new WeakMap();
    this.originals.clear(); this.prefix = "";
    this.eol = source.includes("\r\n") ? "\r\n" : "\n";
    this.finalNewline = /\n$/.test(source);
    this.finalSuffix = source.match(/(?:\r?\n)*$/)?.[0] ?? "";

    const frontmatter = source.match(/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$)/)?.[0] ?? "";
    // remark's offsets refer to the input UTF-16 string, including CRLF. Use
    // those offsets before running transforms that rewrite the Markdown AST.
    const ast = this.remark.parse(source.slice(frontmatter.length)) as MarkdownAST;
    const parts: SourceBlock[] = [];
    if (frontmatter) parts.push({ ast: { type: "frontmatter" }, from: 0, end: frontmatter.length, to: 0 });
    for (const node of ast.children ?? []) {
      const start = node.position?.start.offset, end = node.position?.end.offset;
      if (start === undefined || end === undefined || end < start) throw new Error("Markdown source boundaries are unavailable");
      let from = frontmatter.length + start;
      const lineStart = source.lastIndexOf("\n", from - 1) + 1;
      // Markdown parsers skip leading indentation in their start position.
      // It belongs to this block, not the separator after the preceding block.
      if (/^[\t ]*$/.test(source.slice(lineStart, from))) from = lineStart;
      parts.push({ ast: node, from, end: frontmatter.length + end, to: 0 });
    }
    parts.forEach((part, index) => { part.to = parts[index + 1]?.from ?? source.length; });
    this.prefix = source.slice(0, parts[0]?.from ?? source.length);
    const definitions = parts.filter((part) => part.ast.type === "definition")
      .map((part) => source.slice(part.from, part.end)).join("\n\n");
    const blocks: ProseMirrorNode[] = [];

    const identities = new Map(hints.map(h => [h.from, h]));
    let byteAt = new TextEncoder().encode(this.prefix).length;
    for (const part of parts) {
      const raw = source.slice(part.from, part.to);
      let node: ProseMirrorNode | undefined;
      if (part.ast.type !== "definition" && !requiresSource(part.ast)) {
        try {
          let input = source.slice(part.from, part.end);
          const indents = new Map<string, string>();
          if (part.ast.type === "paragraph") {
            // CommonMark drops indentation from paragraph text. Protect it
            // while parsing, then restore it into the native text nodes.
            let serial = 0;
            input = input.replace(/(^|\r?\n)([\t ]+)/g, (_, newline: string, indent: string) => {
              let marker: string;
              do { marker = `PUDDINGPARAGRAPHINDENT${serial++}QZX`; } while (source.includes(marker));
              indents.set(marker, indent);
              return newline + marker;
            });
          }
          // The native parser keeps mutable stack state. Isolate each block so
          // a rejected extension cannot corrupt the live editor's parserCtx.
          const parse = ParserState.create(this.schema, this.remark);
          const parsed = parse(input + (definitions ? `\n\n${definitions}` : ""));
          const children: ProseMirrorNode[] = [];
          parsed.forEach((child) => children.push(child));
          // Link definitions only supply context. Any synthetic empty tail is
          // unrelated to this source block.
          if (definitions) while (children.length > 1 && children.at(-1)?.type.name === "paragraph" && !children.at(-1)?.content.size) children.pop();
          if (children.length === 1) {
            node = children[0];
            if (indents.size) node = mapText(node, (text) => {
              for (const [marker, indent] of indents) text = text.replaceAll(marker, indent);
              return text;
            });
          }
          // Crepe's default image-block overloads alt with a resize ratio.
          // Never silently accept that schema for an existing Markdown image.
          if (node?.type.name === "image-block") node = undefined;
        } catch {
          // Unknown parser extensions have a recoverable, editable raw form.
        }
      }
      const endByte = byteAt + new TextEncoder().encode(raw).length;
      const hint = identities.get(byteAt);
      const id = hint?.to === endByte ? hint.id : newSourceID();
      byteAt = endByte;
      if (!node) {
        const text = raw.replace(/(?:\r?\n)+$/, "");
        node = this.schema.nodes.markdownSource.create({ sourceID: id }, text ? this.schema.text(text) : undefined);
      } else {
        if (!Object.hasOwn(node.type.spec.attrs ?? {}, "sourceID")) throw new Error(`Markdown source identity missing for ${node.type.name}`);
        node = node.type.create({ ...node.attrs, sourceID: id }, node.content, node.marks);
      }
      node.check();
      this.originals.set(id, { node, raw, suffix: raw.match(/(?:\r?\n)*$/)?.[0] ?? "", index: blocks.length });
      blocks.push(node);
    }
    if (!blocks.length) {
      const node = this.schema.nodes.paragraph.create({ sourceID: newSourceID() });
      this.originals.set(node.attrs.sourceID, { node, raw: "", suffix: this.finalNewline ? this.eol : "", index: 0 });
      blocks.push(node);
    }
    this.originalBlockCount = blocks.length;
    const doc = this.schema.nodes.doc.create(null, blocks);
    doc.check();
    return doc;
  }

  serializeBlock(node: ProseMirrorNode): string {
    if (node.type.name === "markdownSource") return node.textContent;
    let value = this.blockCache.get(node);
    if (value === undefined) {
      const doc = this.schema.nodes.doc.create(null, [node]);
      value = this.serializer(doc).replace(/^\n+|\n+$/g, "");
      this.blockCache.set(node, value);
    }
    return value;
  }

  retain(next: ProseMirrorNode, previous: ProseMirrorNode) {
    this.segmentCache = new WeakMap();
    const original = this.originals.get(next.attrs.sourceID);
    if (original) this.originals.set(previous.attrs.sourceID, { ...original, node: previous });
    return previous;
  }

  private original(node: ProseMirrorNode) {
    const origins = copyOrigins.get(this.schema);
    for (let id = node.attrs.sourceID as string | undefined; id; id = origins?.get(id)) {
      const original = this.originals.get(id);
      if (original) return original;
    }
  }

  segments(doc: ProseMirrorNode): SourceSegment[] {
    const cached = this.segmentCache.get(doc);
    if (cached) return cached;
    const result: SourceSegment[] = [];
    let offset = this.prefix.length;
    const body: { node: ProseMirrorNode; pos: number }[] = [];
    doc.forEach((node, pos) => body.push({ node, pos }));
    const last = body.at(-1)?.node;
    // Crepe adds an empty paragraph after terminal blocks for keyboard access.
    // It is an editing affordance until text is entered, not a source edit.
    if (last?.type.name === "paragraph" && !last.attrs.sourceID && !last.content.size) body.pop();
    body.forEach(({ node, pos }, index) => {
      const original = this.original(node);
      let raw = original && sameSourceContent(original.node, node) ? original.raw
        : this.serializeBlock(node).replace(/\r?\n/g, this.eol)
          + (original?.suffix ?? (index < body.length - 1 ? this.eol + this.eol : this.finalNewline ? this.eol : ""));
      if (index === body.length - 1 && original && original.index !== this.originalBlockCount - 1) raw = raw.replace(/(?:\r?\n)*$/, this.finalSuffix);
      const previous = result.at(-1);
      if (previous) {
        const before = this.original(previous.node);
        const adjacent = original && before && original.index === before.index + 1;
        if (!adjacent) {
          const count = previous.raw.match(/(?:\r?\n)*$/)?.[0].split("\n").length ?? 1;
          const padding = this.eol.repeat(Math.max(0, 3 - count));
          previous.raw += padding; previous.to += padding.length; offset += padding.length;
        }
      }
      result.push({ node, pos, from: offset, to: offset + raw.length, raw });
      offset += raw.length;
    });
    this.segmentCache.set(doc, result);
    return result;
  }

  identities(doc: ProseMirrorNode): PageBlockHint[] {
    const cached=this.identityCache.get(doc);if(cached)return cached;
    let at = new TextEncoder().encode(this.prefix).length;
    const hints=this.segments(doc).flatMap(segment => {
      let bytes=this.byteLengths.get(segment.node);
      if(bytes?.raw!==segment.raw){bytes={raw:segment.raw,size:new TextEncoder().encode(segment.raw).length};this.byteLengths.set(segment.node,bytes);}
      const from=at; at+=bytes.size;
      return segment.node.attrs.sourceID ? [{id:segment.node.attrs.sourceID,from,to:at}] : [];
    });
    this.identityCache.set(doc,hints);return hints;
  }

  // A save acknowledgement may carry canonical identities without new text.
  // Apply attributes only: keep selection, undo and live edit mappings intact.
  alignIdentities(state: EditorState, hints: PageBlockHint[]) {
    if(this.aligned.get(state.doc)===hints) return;
    this.aligned.set(state.doc,hints);
    const ids = new Map(hints.map(h => [h.from,h]));
    const current = this.identities(state.doc), segments = this.segments(state.doc);
    const originals=new Map(segments.map(segment=>[segment.node,this.original(segment.node)]));
    const tr=state.tr;
    segments.forEach((segment,i) => {
      const previous=current[i], hint=previous && ids.get(previous.from);
      if(!hint || hint.to!==previous.to || hint.id===segment.node.attrs.sourceID) return;
      const node=segment.node.type.create({...segment.node.attrs,sourceID:hint.id},segment.node.content,segment.node.marks);
      const original=originals.get(segment.node);
      if(original) this.originals.set(hint.id,{...original,node:original.node.type.create({...original.node.attrs,sourceID:hint.id},original.node.content,original.node.marks)});
      tr.setNodeMarkup(segment.pos,undefined,node.attrs);
    });
    if(tr.docChanged) {this.aligned.set(tr.doc,hints);this.segmentCache=new WeakMap();return tr.setMeta("addToHistory",false);}
  }

  serialize(doc: ProseMirrorNode): string {
    return this.prefix + this.segments(doc).map((segment) => segment.raw).join("");
  }

  selection(doc: ProseMirrorNode, from: number, to: number): ProjectEditorSelection | undefined {
    from = Math.max(0, Math.min(from, doc.content.size));
    to = Math.min(to, doc.content.size);
    if (from >= to) return;
    const segments = this.segments(doc);
    const source = this.serialize(doc);
    const last = segments.at(-1);
    const reachesDocumentEnd = to >= doc.content.size - 1 && last
      && (from < last.pos || to >= last.pos + last.node.nodeSize);
    if (from <= 1 && to >= doc.content.size - 1) return offsetsToSelection(source, 0, source.length);
    if (doc.resolve(to).parentOffset === 0) {
      let lastTextEnd: number | undefined;
      doc.nodesBetween(from, to, (node, pos) => { if (node.isText && pos + node.nodeSize <= to) lastTextEnd = pos + node.nodeSize; });
      if (lastTextEnd !== undefined && lastTextEnd > from) to = lastTextEnd;
    }
    const boundary = (pos: number, end: boolean) => {
      const segment = segments.find((part) => pos >= part.pos && pos <= part.pos + part.node.nodeSize);
      if (!segment) return undefined;
      const local = pos - segment.pos;
      if (local <= 0) return segment.from;
      if (local >= segment.node.nodeSize) return segment.to;
      if (segment.node.type.name === "markdownSource") return segment.from + local - 1;
      // Temporary marker serialization maps a ProseMirror position to this
      // block's Markdown, never by searching for selected text in the document.
      const marker = "PUDDINGSELECTIONBOUNDARYQZX";
      if (segment.raw.includes(marker)) return undefined;
      const single = this.schema.nodes.doc.create(null, [segment.node]);
      const insertAt = local;
      const resolved = single.resolve(insertAt);
      // At a mark boundary, inherit from the selected side. Inserting an
      // unmarked marker before **text** would map the start to its delimiter.
      const marks = (end ? resolved.nodeBefore : resolved.nodeAfter)?.marks ?? resolved.marks();
      const marked = EditorState.create({ doc: single }).tr.replaceWith(insertAt, insertAt, this.schema.text(marker, marks)).doc;
      const serialized = this.serializeBlock(marked.lastChild!);
      const markerAt = serialized.indexOf(marker);
      if (markerAt < 0 || serialized.indexOf(marker, markerAt + marker.length) >= 0) return undefined;
      const clean = serialized.replace(marker, "");
      const start = end ? markerAt - 1 : markerAt;
      if (start < 0) return segment.from;
      if (start >= clean.length) return segment.from + segment.raw.replace(/(?:\r?\n)+$/, "").length;
      const range = sourceSelection(segment.raw, clean, start, start + 1);
      if (!range) return undefined;
      return segment.from + selectionOffset(segment.raw, range, end) + (end ? 1 : 0);
    };
    // A cross-block selection reaching the document end owns closing marks and
    // final whitespace. A word selection within the last paragraph stays exact.
    const start = boundary(from, false), end = reachesDocumentEnd ? source.length : boundary(to, true);
    if (start === undefined || end === undefined || end <= start) return;
    return offsetsToSelection(source, start, end);
  }
}

export function selectionOffset(source: string, range: ProjectEditorSelection, end = false) {
  const line = end ? range.endLine : range.startLine;
  const column = end ? range.endColumn : range.startColumn;
  let offset = 0;
  for (let i = 1; i < line; i++) {
    const next = source.indexOf("\n", offset);
    if (next < 0) return source.length;
    offset = next + 1;
  }
  return Math.min(source.length, offset + column - 1);
}

export function offsetsToSelection(source: string, from: number, to: number): ProjectEditorSelection | undefined {
  if (to <= from) return;
  const position = (offset: number) => {
    const lines = source.slice(0, offset).split("\n");
    return { line: lines.length, column: lines.at(-1)!.length + 1 };
  };
  const start = position(from), end = position(to - 1);
  return { startLine: start.line, startColumn: start.column, endLine: end.line, endColumn: end.column };
}
