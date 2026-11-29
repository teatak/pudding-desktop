import { Slice } from "@milkdown/kit/prose/model";
import { Selection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { MarkdownSource } from "./markdownSource";

// A move is one transaction, so an AI lease can reject the whole operation.
export function dropSelection(view: EditorView, source: MarkdownSource, position: number, copy: boolean) {
  const dragging = view.dragging;
  if (!dragging) return false;
  const { selection } = view.state;
  const { from, to } = selection;
  if (copy ? position > from && position < to : position >= from && position <= to) return true;
  const $target = view.state.doc.resolve(position);
  const literal = $target.parent.type.spec.code || $target.marks().some((mark) => mark.type.name === "inlineCode");
  const codeSource = selection.$from.parent.type.spec.code
    || selection.$from.marksAcross(selection.$to)?.some((mark) => mark.type.name === "inlineCode");
  const slice = dragging.slice;
  let start = from, end = to;
  if (selection.$from.depth === 1 && selection.$to.depth === 1
    && selection.$from.parentOffset === 0 && selection.$to.parentOffset === selection.$to.parent.content.size) {
    start = selection.$from.before(); end = selection.$to.after();
  }
  const tr = view.state.tr;
  if (!copy) tr.delete(start, end);
  let destination = position;
  const fullBlocks = !literal && slice.content.childCount > 1;
  if (fullBlocks && $target.depth) destination = $target.parentOffset === 0 ? $target.before(1) : $target.after(1);
  destination = tr.mapping.map(destination);
  if (literal) {
    const text = codeSource ? view.state.doc.textBetween(from, to, "\n")
      : [...Array(slice.content.childCount)].map((_, index) => source.serializeBlock(slice.content.child(index))).join("\n\n");
    if (!text) return true;
    tr.insertText(text, destination);
  } else tr.replaceRange(destination, destination, fullBlocks ? new Slice(slice.content, 0, 0) : slice);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(destination, tr.doc.content.size))));
  view.dispatch(tr.setMeta("uiEvent", "drop").scrollIntoView());
  return true;
}
