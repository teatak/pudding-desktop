import { EditorSelection, EditorState as CodeMirrorState, Prec, type Extension, type Transaction as CodeMirrorTransaction } from "@codemirror/state";
import { keymap, ViewPlugin, type EditorView as CodeMirrorView } from "@codemirror/view";
import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

type Options = {
  getProseView: () => EditorView | undefined;
  allowChange: (transaction: Transaction, state: EditorState) => boolean;
};

const TAB_LANGUAGES = new Set(["go", "golang", "make", "makefile"]);

export function outerCodeBlock(view: CodeMirrorView, getProseView: Options["getProseView"]) {
  const outer = getProseView();
  const host = view.dom.closest(".milkdown-code-block");
  if (!outer || !host || !outer.dom.contains(host)) return undefined;
  const $pos = outer.state.doc.resolve(outer.posAtDOM(host, 0));
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.spec.code) return { outer, node, start: $pos.start(depth) };
  }
  if ($pos.nodeAfter?.type.spec.code) return { outer, node: $pos.nodeAfter, start: $pos.pos + 1 };
  return undefined;
}

function indent(view: CodeMirrorView, getProseView: Options["getProseView"], direction: 1 | -1): boolean {
  const { state } = view;
  if (state.readOnly) return false;
  const block = outerCodeBlock(view, getProseView);
  const language = String(block?.node.attrs.language ?? "").trim().toLowerCase();
  const unit = TAB_LANGUAGES.has(language) ? "\t" : "  ";
  const insertions = new Map<number, string>();
  const removals: { from: number; to: number }[] = [];
  const selectedLines = new Set<number>();
  for (const range of state.selection.ranges) {
    if (range.empty) {
      if (direction === 1) {
        insertions.set(range.head, unit);
        continue;
      }
      const before = state.sliceDoc(Math.max(state.doc.lineAt(range.head).from, range.head - 2), range.head);
      const count = before.match(/(?:\t| {1,2})$/)?.[0].length ?? 0;
      if (count) {
        removals.push({ from: range.head - count, to: range.head });
        continue;
      }
    }
    for (let pos = range.from; pos <= range.to;) {
      const line = state.doc.lineAt(pos);
      if (range.empty || range.to > line.from) selectedLines.add(line.from);
      pos = line.to + 1;
    }
  }
  for (const pos of selectedLines) {
    if (direction === 1) insertions.set(pos, unit);
    else {
      const count = state.doc.lineAt(pos).text.match(/^(?:\t| {1,2})/)?.[0].length ?? 0;
      if (count) removals.push({ from: pos, to: pos + count });
    }
  }
  // Several CodeMirror cursors can touch the same indentation. Remove it once.
  const merged: { from: number; to: number }[] = [];
  for (const change of removals.sort((a, b) => a.from - b.from)) {
    const previous = merged.at(-1);
    if (previous && change.from <= previous.to) previous.to = Math.max(previous.to, change.to);
    else merged.push(change);
  }
  const changes = state.changes(direction === 1
    ? [...insertions].sort(([a], [b]) => a - b).map(([from, insert]) => ({ from, insert }))
    : merged);
  if (!changes.empty) {
    const selection = EditorSelection.create(state.selection.ranges.map((range) => EditorSelection.range(
      changes.mapPos(range.anchor, 1), changes.mapPos(range.head, 1),
    )), state.selection.mainIndex);
    view.dispatch({ changes, selection, scrollIntoView: true, userEvent: direction === 1 ? "input.indent" : "delete.dedent" });
  }
  return true;
}

function allowedCodeChange(transaction: CodeMirrorTransaction, view: CodeMirrorView, options: Options): boolean {
  const block = outerCodeBlock(view, options.getProseView);
  if (!block) return true; // The node view can initialize before it is mounted.
  const { outer, node, start } = block;
  const original = node.textContent;
  // Milkdown also dispatches into CodeMirror to reflect already accepted
  // ProseMirror changes. Accept that exact authoritative content, including AI.
  if (transaction.newDoc.toString() === original) return true;
  if (!outer.editable || transaction.startState.doc.toString() !== original) return false;
  const candidate = outer.state.tr;
  let offset = start;
  transaction.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (inserted.length) candidate.replaceWith(offset + fromA, offset + toA, outer.state.schema.text(inserted.toString()));
    else candidate.delete(offset + fromA, offset + toA);
    offset += toB - fromB - (toA - fromA);
  });
  const selection = transaction.newSelection.main;
  candidate.setSelection(TextSelection.create(candidate.doc, start + selection.anchor, start + selection.head));
  return options.allowChange(candidate, outer.state);
}

/** CodeBlockConfig extensions shared by all Crepe code blocks in one editor. */
export function createCodeMirrorExtensions(options: Options): Extension[] {
  // CodeMirror's changeFilter receives state, not its owning DOM view. Keep a
  // weak association per view/state so multiple code blocks never share focus
  // or language guesses, and no stale document remains retained by this map.
  const views = new WeakMap<CodeMirrorState, CodeMirrorView>();
  return [
    ViewPlugin.define((view) => {
      views.set(view.state, view);
      return {
        update(update) { views.set(update.state, view); },
        destroy() { views.delete(view.state); },
      };
    }),
    CodeMirrorState.changeFilter.of((transaction) => {
      if (!transaction.docChanged) return true;
      const view = views.get(transaction.startState);
      return !view || allowedCodeChange(transaction, view, options);
    }),
    Prec.highest(keymap.of([
      { key: "Tab", run: (view) => indent(view, options.getProseView, 1) },
      { key: "Shift-Tab", run: (view) => indent(view, options.getProseView, -1) },
    ])),
  ];
}
