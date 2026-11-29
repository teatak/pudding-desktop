import { StateEffect, StateField } from "@codemirror/state";
import { Decoration as CodeDecoration, EditorView as CodeView, type DecorationSet as CodeDecorations } from "@codemirror/view";
import type { NativePageContent } from "@/studio/NativePageControls";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";

type Match = { from: number; to: number; block: number; code: boolean };
type FindState = { query: string; index: number; version: number; matches: Match[] };
export const studioFindKey = new PluginKey<FindState>("puddingStudioFind");

// Search the document model: CodeMirror renders only its visible lines, and
// Crepe unmounts offscreen code editors. Neither changes the match count.
export function findMatches(doc: ProseMirrorNode, query: string): Match[] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const matches: Match[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = "";
    node.forEach((child) => { text += child.isText ? child.text : child.type.name === "hardbreak" ? "\n" : "\uFFFC".repeat(child.nodeSize); });
    for (const match of text.matchAll(pattern)) matches.push({
      from: pos + 1 + match.index, to: pos + 1 + match.index + match[0].length,
      block: pos, code: node.type.name === "code_block",
    });
    return false;
  });
  return matches;
}

export function createFindPlugin() {
  return new Plugin<FindState>({
    key: studioFindKey,
    state: {
      init: () => ({ query: "", index: 0, version: 0, matches: [] }),
      apply: (tr, previous) => {
        const next = tr.getMeta(studioFindKey) as { query: string; index: number } | undefined;
        const query = next?.query ?? previous.query, index = next?.index ?? previous.index;
        if (!tr.docChanged && query === previous.query && index === previous.index) return previous;
        return { query, index, version: previous.version + 1,
          matches: tr.docChanged || query !== previous.query ? findMatches(tr.doc, query) : previous.matches };
      },
    },
    props: {
      decorations: (state) => {
        const find = studioFindKey.getState(state)!;
        return DecorationSet.create(state.doc, find.matches.filter((match) => !match.code).map((match) =>
          Decoration.inline(match.from, match.to, { class: `pudding-find-match${match === find.matches[find.index] ? " pudding-find-active" : ""}` })));
      },
    },
  });
}

const updateCodeFind = StateEffect.define<{ key: string; matches: { from: number; to: number; active: boolean }[] }>();
const codeFind = StateField.define<{ key: string; decorations: CodeDecorations }>({
  create: () => ({ key: "", decorations: CodeDecoration.none }),
  update: (value, tr) => {
    for (const effect of tr.effects) if (effect.is(updateCodeFind)) {
      if (value.key === effect.value.key) return value;
      return { key: effect.value.key, decorations: CodeDecoration.set(effect.value.matches.map((match) =>
        CodeDecoration.mark({ class: `pudding-find-match${match.active ? " pudding-find-active" : ""}` }).range(match.from, match.to))) };
    }
    return tr.docChanged ? { key: "", decorations: value.decorations.map(tr.changes) } : value;
  },
  provide: (field) => CodeView.decorations.from(field, (value) => value.decorations),
});
export const codeFindExtension = codeFind;

let findSerial = 0;

/** Synchronize highlights and reveal a match without changing editor focus,
 * document selection, content, or the undo stack. */
export class StudioFind {
  private frame = 0;
  private observer: MutationObserver;
  private viewport?: HTMLElement;
  private reported = -1;
  private navigate = false;
  private highlightKey = `pudding-code-find-${++findSerial}`;
  private activeKey = `${this.highlightKey}-active`;
  private style = document.createElement("style");

  constructor(private view: EditorView, private controls: () => NativePageContent | undefined) {
    this.style.textContent = `::highlight(${this.highlightKey}) { background: #fde68a; color: #171717; } ::highlight(${this.activeKey}) { background: #fb923c; color: #171717; }`;
    document.head.append(this.style);
    this.observer = new MutationObserver(() => this.update());
    this.observer.observe(view.dom, { childList: true, subtree: true, characterData: true });
  }

  set(query: string, index: number, viewport: HTMLElement) {
    this.viewport = viewport;
    const previous = studioFindKey.getState(this.view.state)!;
    if (query !== previous.query || index !== previous.index) {
      this.navigate = !!query;
      this.view.dispatch(this.view.state.tr.setMeta(studioFindKey, { query, index }).setMeta("addToHistory", false));
    }
    this.update();
  }

  update() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.render());
  }

  private render() {
    const find = studioFindKey.getState(this.view.state)!;
    if (this.reported !== find.matches.length) {
      this.reported = find.matches.length;
      this.controls()?.reportMatches(find.matches.length);
    }
    const active = find.matches[find.index];
    const ranges: Range[] = [], activeRanges: Range[] = [];
    this.view.state.doc.descendants((node, pos) => {
      if (node.type.name !== "code_block") return true;
      const host = this.view.nodeDOM(pos);
      if (!(host instanceof HTMLElement)) return false;
      const matches = find.matches.filter((match) => match.block === pos);
      const cmDOM = host.querySelector<HTMLElement>(".cm-editor");
      const cm = cmDOM ? CodeView.findFromDOM(cmDOM) : undefined;
      if (cm && cm.state.field(codeFind, false)) {
        const key = `${find.version}/${pos}`;
        if (cm.state.field(codeFind).key !== key) cm.dispatch({ effects: updateCodeFind.of({ key,
          matches: matches.map((match) => ({ from: match.from - pos - 1, to: match.to - pos - 1, active: match === active })),
        }) });
        if (this.navigate && active?.block === pos) {
          cm.dispatch({ effects: CodeView.scrollIntoView(active.from - pos - 1, { y: "center", x: "nearest" }) });
          this.navigate = false;
        }
      } else {
        const text = host.querySelector(".milkdown-code-block-placeholder code")?.firstChild;
        if (text?.nodeType === Node.TEXT_NODE) for (const match of matches) {
          const range = document.createRange();
          range.setStart(text, match.from - pos - 1); range.setEnd(text, match.to - pos - 1);
          ranges.push(range);
          if (match === active) {
            activeRanges.push(range);
            if (this.navigate) this.scroll(range.getBoundingClientRect());
          }
        }
      }
      return false;
    });
    if (typeof Highlight !== "undefined" && typeof CSS !== "undefined" && CSS.highlights) {
      CSS.highlights.set(this.highlightKey, new Highlight(...ranges));
      CSS.highlights.set(this.activeKey, new Highlight(...activeRanges));
    }
    if (this.navigate && active && !active.code) {
      this.scroll(this.view.coordsAtPos(active.from));
      this.navigate = false;
    }
  }

  private scroll(rect: { top: number; bottom: number; left: number; right: number }) {
    if (!this.viewport) return;
    const bounds = this.viewport.getBoundingClientRect();
    if (rect.top < bounds.top || rect.bottom > bounds.bottom) this.viewport.scrollTop += rect.top - bounds.top - bounds.height / 2;
    if (rect.left < bounds.left || rect.right > bounds.right) this.viewport.scrollLeft += rect.left - bounds.left - bounds.width / 2;
  }

  destroy() {
    this.observer.disconnect(); cancelAnimationFrame(this.frame); this.style.remove();
    if (typeof CSS !== "undefined" && CSS.highlights) { CSS.highlights.delete(this.highlightKey); CSS.highlights.delete(this.activeKey); }
  }
}
