import { keydownHandler } from "@milkdown/kit/prose/keymap";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import { liftListItem, sinkListItem } from "@milkdown/kit/prose/schema-list";
import { Plugin, TextSelection, type Command, type EditorState } from "@milkdown/kit/prose/state";
import { goToNextCell, isInTable } from "@milkdown/kit/prose/tables";
import type { EditorView } from "@milkdown/kit/prose/view";

const TAB_LANGUAGES = new Set(["go", "golang", "make", "makefile"]);

function indentFor(node: ProseNode): string {
  if (!node.type.spec.code) return "\t";
  return TAB_LANGUAGES.has(String(node.attrs.language ?? "").trim().toLowerCase()) ? "\t" : "  ";
}

// Keep document positions: textContent omits images and hard breaks and cannot
// safely be used as an offset map or as replacement content for a rich block.
function lineStarts(node: ProseNode, start: number): number[] {
  const starts = [start];
  node.forEach((child, offset) => {
    if (child.isText) {
      const text = child.text!;
      for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
        starts.push(start + offset + index + 1);
      }
    } else if (child.type.name === "hardbreak" || child.type.spec.linebreakReplacement) {
      starts.push(start + offset + child.nodeSize);
    }
  });
  return starts;
}

function selectedLines(state: EditorState): { pos: number; end: number; indent: string }[] {
  const { from, to } = state.selection;
  const lines: { pos: number; end: number; indent: string }[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const start = pos + 1;
    const end = start + node.content.size;
    // A selection ending at the next paragraph's start excludes that paragraph.
    if (from !== to && to <= start) return false;
    const starts = lineStarts(node, start);
    const rangeFrom = Math.max(from, start);
    const rangeTo = Math.min(to, end);
    let first = 0;
    while (first + 1 < starts.length && starts[first + 1]! <= rangeFrom) first++;
    for (let index = first; index < starts.length; index++) {
      const line = starts[index]!;
      // Likewise, do not indent the line just after a selected hard break.
      if (index > first && line >= rangeTo) break;
      lines.push({ pos: line, end: starts[index + 1] ?? end, indent: indentFor(node) });
    }
    return false;
  });
  return lines;
}

const indentSelection: Command = (state, dispatch) => {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return false;
  if (selection.empty) {
    if (!selection.$from.parent.isTextblock) return false;
    dispatch?.(state.tr.insertText(indentFor(selection.$from.parent)).scrollIntoView());
    return true;
  }
  const lines = selectedLines(state);
  if (!lines.length) return false;
  if (dispatch) {
    const tr = state.tr;
    // Insert only whitespace, from the end backwards, leaving every existing
    // inline node and mark intact. Mapping also preserves backward selections.
    for (const line of lines.reverse()) tr.insertText(line.indent, line.pos);
    dispatch(tr.setSelection(selection.map(tr.doc, tr.mapping)).scrollIntoView());
  }
  return true;
};

const outdentSelection: Command = (state, dispatch) => {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return false;
  if (selection.empty) {
    if (!selection.$from.parent.isTextblock) return false;
    const from = selection.from;
    const before = state.doc.textBetween(Math.max(selection.$from.start(), from - 2), from, "", "\ufffc");
    const count = before.match(/(?:\t| {1,2})$/)?.[0].length ?? 0;
    if (count) {
      dispatch?.(state.tr.delete(from - count, from).scrollIntoView());
      return true;
    }
  }
  const lines = selectedLines(state);
  if (!lines.length) return false;
  if (dispatch) {
    const tr = state.tr;
    for (const line of lines.reverse()) {
      const prefix = state.doc.textBetween(line.pos, Math.min(line.pos + 2, line.end), "", "\ufffc");
      const count = prefix.match(/^(?:\t| {1,2})/)?.[0].length ?? 0;
      if (count) tr.delete(line.pos, line.pos + count);
    }
    if (tr.docChanged) dispatch(tr.setSelection(selection.map(tr.doc, tr.mapping)).scrollIntoView());
  }
  return true;
};

function tabCommand(direction: 1 | -1): Command {
  return (state, dispatch, view) => {
    if (state.selection.$from.parent.type.spec.code && state.selection.$from.sameParent(state.selection.$to)) {
      return (direction === 1 ? indentSelection : outdentSelection)(state, dispatch, view);
    }
    if (isInTable(state)) {
      goToNextCell(direction)(state, dispatch);
      return true;
    }
    const { $from } = state.selection;
    for (let depth = $from.depth; depth > 0; depth--) {
      const type = $from.node(depth).type;
      if (type.name === "list_item") {
        (direction === 1 ? sinkListItem(type) : liftListItem(type))(state, dispatch);
        // A first list item cannot sink; keep the caret in the editor.
        return true;
      }
    }
    return (direction === 1 ? indentSelection : outdentSelection)(state, dispatch, view);
  };
}

const selectCodeBlock: Command = (state, dispatch) => {
  const { $from, $to } = state.selection;
  if (!$from.parent.type.spec.code || !$from.sameParent($to)) return false;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $from.start(), $from.end())));
  return true;
};

function ownsKeyEvent(view: EditorView, event: KeyboardEvent): boolean {
  if (!view.editable || view.composing || event.isComposing || event.defaultPrevented) return false;
  const NodeType = view.dom.ownerDocument.defaultView?.Node;
  if (!NodeType || !(event.target instanceof NodeType) || !view.dom.contains(event.target)) return false;
  let element = event.target.nodeType === 1 ? event.target as Element : event.target.parentElement;
  for (; element && element !== view.dom; element = element.parentElement) {
    // Crepe menus, image inputs and embedded CodeMirror own their keyboard UI.
    if (element.matches('input, textarea, select, button, [contenteditable="false"], .cm-editor')) return false;
  }
  return true;
}

/** Register before Crepe/commonmark keymaps. */
export function createCrepeKeyboard(): Plugin {
  const handleKeyDown = keydownHandler({
    Tab: tabCommand(1),
    "Shift-Tab": tabCommand(-1),
    "Mod-a": selectCodeBlock,
    "Mod-A": selectCodeBlock,
  });
  return new Plugin({
    props: {
      handleKeyDown(view, event) {
        return ownsKeyEvent(view, event) && handleKeyDown(view, event);
      },
    },
  });
}
