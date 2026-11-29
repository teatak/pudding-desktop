import { EditAnimation } from "./editAnimation";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { editRanges } from "../../../studio/page/editPreview";
import type { EditorEditState } from "../MarkdownEditor";
import { byteRangeToSource, mapSourceRange, textChanges } from "../sourceRanges";
import { selectionOffset, type MarkdownSource, type SourceSegment } from "./markdownSource";

export type { EditorEditState } from "../MarkdownEditor";
export const externalDocumentUpdate = new PluginKey("crepeExternalDocumentUpdate");
export const documentEditDecorations = new PluginKey("crepeDocumentEditDecorations");
type EditingContext = {
  source?: Pick<MarkdownSource, "serialize" | "segments" | "selection">;
  edits?: EditorEditState;
  blocked: () => void;
  renderPreview?: (text: string) => DocumentFragment;
  visible?: boolean;
  reducedMotion?: boolean;
};

// Map partial text against source markers, rather than searching repeated words.
// Only touched text nodes are visited, and only when anchors/documents change.
function inlinePositions(source: NonNullable<EditingContext["source"]>, doc: ProseMirrorNode, body: string, part: SourceSegment, from: number, to: number) {
  const positions: { from: number; to: number }[] = [];
  part.node.descendants((node, offset) => {
    if (!node.isText) return;
    const start = part.pos + offset + 1, end = start + node.nodeSize;
    const character = (pos: number) => {
      const range = source.selection(doc, pos, Math.min(pos + (/[\uD800-\uDBFF]/.test(node.text![pos - start]) ? 2 : 1), end));
      return range && { from: selectionOffset(body, range), to: selectionOffset(body, range, true) + 1 };
    };
    const boundary = (target: number, ending: boolean) => {
      let low = start, high = end;
      while (low < high) {
        const mid = Math.floor((low + high) / 2), range = character(mid);
        if (!range) return undefined;
        if (ending ? range.from < target : range.to <= target) low = mid + 1; else high = mid;
      }
      return low;
    };
    const a = boundary(from, false), b = boundary(to, true);
    if (a !== undefined && b !== undefined && b > a) positions.push({ from: a, to: b });
  });
  return positions;
}

// Insertion points do not own existing text. Block boundaries and the empty
// body's paragraph have explicit anchors; inline points use source markers.
function insertionPoint(source: NonNullable<EditingContext["source"]>, doc: ProseMirrorNode, body: string, parts: SourceSegment[], offset: number) {
  if (!parts.length) return { at: 0, block: true };
  for (const part of parts) {
    if (offset <= part.from) return { at: part.pos, block: true };
    if (offset >= part.to) continue;
    const tail = part.raw.match(/\s*$/)?.[0].length ?? 0;
    if (offset > part.to - tail) return { at: part.pos + part.node.nodeSize, block: true };
    const next = inlinePositions(source, doc, body, part, offset, part.to)[0];
    if (next) return { at: next.from, block: false };
    if (offset === part.to - tail && part.node.isTextblock) return { at: part.pos + part.node.nodeSize - 1, block: false };
    return;
  }
  const last = parts.at(-1)!;
  return { at: last.pos + last.node.nodeSize, block: true };
}

type Widget = {
  dom: HTMLElement; content: HTMLElement; caret: HTMLElement; animation: EditAnimation;
  block: boolean; painted: string; phase?: string;
  sessionID?: string;
  started: boolean;
};

// Keep the locating/erasing caret outside the fading content, but align it to
// the actual first text line (including heading margins and nested blocks).
function positionOriginalCaret({ dom, content, caret, animation }: Widget) {
  if (!dom.isConnected || (animation.phase !== "locating" && animation.phase !== "fading")) return;
  const walker = document.createTreeWalker(content, 4 /* SHOW_TEXT */);
  let text = walker.nextNode();
  while (text && !text.textContent?.trim()) text = walker.nextNode();
  const element = text?.parentElement ?? content.firstElementChild ?? content;
  let rect: DOMRect | undefined;
  if (text) {
    const range = document.createRange();
    range.setStart(text, 0); range.setEnd(text, 1);
    rect = Array.from(range.getClientRects()).find(r => r.height > 0);
  }
  rect ??= element.getBoundingClientRect();
  if (!rect.height) return;
  const origin = dom.getBoundingClientRect(), style = getComputedStyle(element), zoom = dom.currentCSSZoom || 1;
  caret.style.insetInlineStart = `${(style.direction === "rtl" ? origin.right - rect.right : rect.left - origin.left) / zoom - 4}px`;
  caret.style.top = `${(rect.top - origin.top) / zoom}px`;
  caret.style.height = `${rect.height / zoom}px`;
  caret.style.fontSize = style.fontSize;
}

export function createEditingOperationsPlugin(get: () => EditingContext) {
  let cached: { doc: ProseMirrorNode; source: EditingContext["source"]; body: string; operations: EditorEditState["operations"]; decorations: DecorationSet } | undefined;
  const widgets = new Map<string, Widget>();
  let view: EditorView | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  const now = () => performance.now();
  const paint = () => {
    clearTimeout(timer); timer = undefined;
    if (!view || get().visible === false) return;
    let delay: number | undefined, ended = false;
    const active = [...widgets.values()].find(w => w.animation.phase !== "waiting" && w.animation.phase !== "done");
    if (active && !active.started) { active.started = true; active.animation.start(now()); ended = true; }
    for (const widget of widgets.values()) {
      const { animation: a, dom, content, caret } = widget;
      const name = widget.sessionID && get().edits?.authorNames?.[widget.sessionID];
      const badge = caret.firstElementChild as HTMLElement;
      if (badge.textContent !== (name || "")) badge.textContent = name || "";
      badge.hidden = !name;
      const before = a.phase, next = widget.started ? a.advance(now()) : undefined;
      if (next !== undefined) delay = Math.min(delay ?? Infinity, next);
      ended ||= before !== a.phase && (a.phase === "done" || a.phase === "waiting");
      caret.hidden = widget !== active || a.phase === "waiting" || a.phase === "done";
      const original = a.phase === "locating" || a.phase === "fading";
      const text = original ? a.original : a.text;
      if (widget.painted !== text) {
        widget.painted = text;
        const render = get().renderPreview;
        // Render only this edit's visible prefix, including while the typing
        // clock trails incoming chunks. Headings must not appear as source
        // text and switch size only after the animation catches up.
        if (widget.block && render && text) {
          try { content.replaceChildren(render(text)); } catch { content.textContent = text; }
        } else if (widget.block) {
          // Keep a real paragraph through the erased/empty typing phase. Its
          // line box and spacing must not disappear before the first token.
          // Source separators are paragraph boundaries, not two visible blank
          // lines. This also keeps an EOF insertion's leading newlines from
          // pushing the caret down and jumping back when Markdown is rendered.
          const paragraphs = text.replace(/^(?:[ \t]*\r?\n)+/, "").split(/\r?\n(?:[ \t]*\r?\n)+/).map(part => {
            const paragraph = document.createElement("p");
            paragraph.textContent = part;
            return paragraph;
          });
          content.replaceChildren(...paragraphs);
        } else content.textContent = text;
        if (widget.block && !content.hasChildNodes()) content.append(document.createElement("p"));
      }
      if (widget.phase !== a.phase) {
        widget.phase = a.phase; dom.dataset.aiPhase = a.phase;
        content.classList.toggle("pudding-ai-fading", a.phase === "fading");
        dom.classList.toggle("pudding-ai-locating", original);
        if (original) dom.prepend(caret);
        else caret.removeAttribute("style");
      }
      if (original) {
        positionOriginalCaret(widget);
        delete dom.dataset.aiPreview;
      } else {
        if (widget.block && content.lastElementChild?.matches("p,h1,h2,h3,h4,h5,h6")) content.lastElementChild.lastChild !== caret && content.lastElementChild.append(caret);
        else if (content.lastChild !== caret) content.append(caret);
        dom.dataset.aiPreview = dom.dataset.aiEdit;
      }
    }
    if (ended) {
      cached = undefined;
      // Only completion changes decorations. Typewriter ticks mutate widgets,
      // never the document, selection, or ProseMirror history.
      view.dispatch(view.state.tr.setMeta(documentEditDecorations, true).setMeta("addToHistory", false));
    } else if (delay !== undefined) timer = setTimeout(paint, delay);
  };
  return new Plugin({
    key: documentEditDecorations,
    view(editor) {
      view = editor; paint();
      const resize = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
        if (get().visible !== false) widgets.forEach(positionOriginalCaret);
      }) : undefined;
      resize?.observe(editor.dom);
      // Studio reconfigures plugins once during initialization. PM reuses keyed
      // widget DOM across that reconfiguration, so keep the matching instances.
      // The plugin/map are garbage collected with the editor on real unmount.
      return { update() { paint(); }, destroy() { resize?.disconnect(); clearTimeout(timer); view = undefined; cached = undefined; } };
    },
    filterTransaction(transaction, state) {
      if (!transaction.docChanged || transaction.getMeta(externalDocumentUpdate)) return true;
      const { source, edits, blocked } = get();
      const active = edits?.operations.filter(op => op.state === "active") ?? [];
      if (!source || !edits || !active.length) return true;
      const before = source.serialize(state.doc), after = source.serialize(transaction.doc);
      if (before === after) return true;
      const baseChanges = edits.body === before ? [] : textChanges(edits.body, before);
      const changes = textChanges(before, after);
      if (!baseChanges || !changes) { blocked(); return false; }
      for (const op of active) for (const r of editRanges(op)) {
        const original = byteRangeToSource(edits.body, r.from, r.to);
        const range = original && (before === edits.body ? original : mapSourceRange(edits.body, before, original.from, original.to, baseChanges));
        if (!range || !mapSourceRange(before, after, range.from, range.to, changes)) { blocked(); return false; }
      }
      return true;
    },
    props: {
      decorations(state) {
        const { source, edits, reducedMotion } = get();
        if (!source || !edits?.operations.length) { cached = undefined; widgets.clear(); return null; }
        const same = cached?.doc === state.doc && cached.source === source && cached.body === edits.body && cached.operations === edits.operations;
        const decorations: Decoration[] = [];
        const live = new Set(edits.operations.filter(op => op.state === "active" || op.state === "committed").flatMap(op => editRanges(op).map((_, i) => `${op.operationID}:${i}`)));
        for (const key of widgets.keys()) if (!live.has(key)) widgets.delete(key);
        if (!same) {
          const body = source.serialize(state.doc), segments = source.segments(state.doc);
          const changes = body === edits.body ? [] : textChanges(edits.body, body);
          for (const op of edits.operations) {
            if (op.state !== "active" && op.state !== "committed") continue;
            editRanges(op).forEach((r, index) => {
              const key = `${op.operationID}:${index}`;
              const original = byteRangeToSource(edits.body, r.from, r.to);
              const range = original && changes && (body === edits.body ? original : mapSourceRange(edits.body, body, original.from, original.to, changes));
              if (!range) return; // Never guess a preview location after a conflict.
              const parts = segments.filter(part => range.from < part.to && range.to > part.from);
              const whole = parts.length > 0 && parts.every(part => range.from <= part.from && range.to >= part.to - (part.raw.match(/\s*$/)?.[0].length ?? 0));
              let at: number | undefined, block = whole;
              const hidden: Decoration[] = [];
              for (const part of parts) {
                const full = range.from <= part.from && range.to >= part.to - (part.raw.match(/\s*$/)?.[0].length ?? 0);
                if (full) {
                  at ??= part.pos;
                  hidden.push(Decoration.node(part.pos, part.pos + part.node.nodeSize, { class: op.state === "active" ? "pudding-ai-original-hidden pudding-ai-editing" : "pudding-ai-original-hidden" }));
                } else {
                  const ranges = inlinePositions(source, state.doc, body, part, range.from, range.to);
                  for (const selected of ranges) {
                    at ??= selected.from;
                    hidden.push(Decoration.inline(selected.from, selected.to, { class: op.state === "active" ? "pudding-ai-original-hidden pudding-ai-editing" : "pudding-ai-original-hidden" }));
                  }
                }
              }
              if (range.from === range.to) {
                const point = insertionPoint(source, state.doc, body, segments, range.from);
                at = point?.at; block = point?.block ?? true;
              }
              let widget = widgets.get(key);
              if (!widget && op.state === "active" && at !== undefined) {
                const dom = document.createElement(block ? "div" : "span");
                dom.className = `pudding-ai-preview${block ? " pudding-ai-preview-block" : ""}`;
                dom.contentEditable = "false"; dom.dataset.aiEdit = key;
                const content = document.createElement(block ? "div" : "span");
                content.className = "pudding-ai-preview-content";
                const caret = document.createElement("span");
                caret.className = "pudding-ai-caret"; caret.setAttribute("aria-hidden", "true");
                const badge = document.createElement("span"); badge.className = "pudding-ai-author"; caret.append(badge);
                dom.append(content);
                const text = block ? body.slice(range.from, range.to) : parts.flatMap(part => inlinePositions(source, state.doc, body, part, range.from, range.to).map(pos => state.doc.textBetween(pos.from, pos.to))).join("");
                widget = { dom, content, caret, animation: new EditAnimation(text, now(), reducedMotion ?? globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false), block, painted: "\u0000", sessionID: op.author?.sessionID, started: false };
                widgets.set(key, widget);
              }
              if (widget && op.state === "committed") {
                widget.animation.receive(body.slice(range.from, range.to), now());
                widget.animation.committed = true;
              }
              if (widget && (widget.started || op.state === "committed") && widget.animation.phase !== "done" && at !== undefined) {
                decorations.push(...hidden, Decoration.widget(at, () => widget!.dom, { key, side: -1, ignoreSelection: true }));
              }
            });
          }
          cached = { doc: state.doc, source, body: edits.body, operations: edits.operations, decorations: DecorationSet.create(state.doc, decorations) };
        }
        for (const op of edits.operations) if (op.state === "active") edits.previews?.[op.operationID]?.forEach((text, index) => {
          const widget = widgets.get(`${op.operationID}:${index}`);
          if (widget) {
            widget.animation.receive(text, now());
            widget.animation.complete = index + 1 < edits.previews![op.operationID].length;
          }
        });
        return cached!.decorations;
      },
    },
  });
}
export const editingOperations = (get: () => EditingContext) => $prose(() => createEditingOperationsPlugin(get));
