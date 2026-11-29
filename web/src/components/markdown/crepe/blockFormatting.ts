import { lift, setBlockType, wrapIn } from "@milkdown/kit/prose/commands";
import { liftListItem, wrapInList } from "@milkdown/kit/prose/schema-list";
import { EditorState, Selection, TextSelection, type Command, type Transaction } from "@milkdown/kit/prose/state";
import type { ResolvedPos } from "@milkdown/kit/prose/model";

export const blockFormats = ["paragraph", "h1", "h2", "h3", "h4", "h5", "h6", "bulletList", "orderedList", "taskList", "blockquote", "codeBlock"] as const;
export type BlockFormat = typeof blockFormats[number];

function hasAncestor(pos: ResolvedPos, name: string) {
  for (let depth = pos.depth; depth > 0; depth--) if (pos.node(depth).type.name === name) return true;
  return false;
}

function formatAt(pos: ResolvedPos): BlockFormat | undefined {
  if (pos.parent.type.name === "heading") return `h${pos.parent.attrs.level}` as BlockFormat;
  if (pos.parent.type.name === "code_block") return "codeBlock";
  if (pos.parent.type.name !== "paragraph") return;
  for (let depth = pos.depth - 1; depth > 0; depth--) {
    const node = pos.node(depth);
    if (node.type.name === "list_item" && node.attrs.checked != null) return "taskList";
    if (node.type.name === "bullet_list") return "bulletList";
    if (node.type.name === "ordered_list") return "orderedList";
    if (node.type.name === "blockquote") return "blockquote";
  }
  return "paragraph";
}

/** Mixed selections have no single active type. Never infer the type from just
 * the selection's first paragraph, or rewrite unrelated list items. */
export function currentBlockFormat(state: EditorState): BlockFormat | undefined {
  if (!(state.selection instanceof TextSelection)) return;
  const { from, to, empty, $from } = state.selection;
  if (empty) return formatAt($from);
  const formats = new Set<BlockFormat | undefined>();
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return;
    if (pos + 1 < to && pos + node.nodeSize - 1 > from) formats.add(formatAt(state.doc.resolve(pos + 1)));
    return false;
  });
  return formats.size === 1 ? formats.values().next().value : undefined;
}

export function blockFormatLabel(format: BlockFormat | undefined, t: (key: string) => string) {
  return format?.startsWith("h") && /^h[1-6]$/.test(format)
    ? `${t("editor.heading")} ${format.slice(1)}`
    : t(`editor.${format ?? "blockType"}`);
}

/** Build one transaction without touching the live view. All intermediate
 * lifting/wrapping is staged so an AI lease can reject the entire conversion,
 * and one undo restores the original structure, marks, and images. */
export function blockFormatTransaction(state: EditorState, format: BlockFormat): Transaction | undefined {
  const { selection, schema } = state;
  if (!(selection instanceof TextSelection)) return;
  let supported = true;
  state.doc.nodesBetween(selection.from, selection.to, (node) => {
    if (node.isTextblock) {
      if (!["paragraph", "heading", "code_block"].includes(node.type.name)) supported = false;
      // setBlockType(code) would silently drop inline images/atoms, including
      // ones outside a partial text selection. Do not offer that conversion.
      if (format === "codeBlock") node.forEach((child) => { if (!child.isText) supported = false; });
    }
  });
  if (!supported || !["paragraph", "heading", "code_block"].includes(selection.$from.parent.type.name)) return;
  if (currentBlockFormat(state) === format) return state.tr;

  const tr = state.tr;
  const working = () => EditorState.create({ doc: tr.doc, selection: tr.selection, storedMarks: tr.storedMarks });
  const stage = (command: Command) => command(working(), (part) => {
    for (const step of part.steps) tr.step(step);
    tr.setSelection(Selection.fromJSON(tr.doc, part.selection.toJSON()));
    if (part.storedMarksSet) tr.setStoredMarks(part.storedMarks);
  });
  const selectedInside = (type: string) => hasAncestor(tr.selection.$from, type) || hasAncestor(tr.selection.$to, type);

  // Turn the selected items into standalone blocks first. ProseMirror splits
  // lists/quotes at the selection rather than changing an entire containing list.
  let remaining = state.doc.content.size;
  while (selectedInside("list_item") || selectedInside("blockquote")) {
    if (--remaining <= 0) return;
    const previous = tr.steps.length;
    const command = selectedInside("list_item") && schema.nodes.list_item
      ? liftListItem(schema.nodes.list_item) : lift;
    if (!stage(command) || previous === tr.steps.length) return;
  }

  const heading = /^h([1-6])$/.exec(format);
  if (heading) {
    if (!schema.nodes.heading || !stage(setBlockType(schema.nodes.heading, { level: Number(heading[1]) }))) return;
  } else if (format === "codeBlock") {
    if (!schema.nodes.code_block || !stage(setBlockType(schema.nodes.code_block))) return;
  } else {
    if (!schema.nodes.paragraph) return;
    // A paragraph already has the desired type; setBlockType returns false for
    // that no-op, so it cannot be used as a required step in a command chain.
    stage(setBlockType(schema.nodes.paragraph));
    if (format === "blockquote") {
      if (!schema.nodes.blockquote || !stage(wrapIn(schema.nodes.blockquote))) return;
    } else if (format === "bulletList" || format === "orderedList" || format === "taskList") {
      const type = format === "orderedList" ? schema.nodes.ordered_list : schema.nodes.bullet_list;
      if (!type || !stage(wrapInList(type))) return;
      if (format === "taskList") {
        const items: number[] = [];
        tr.doc.nodesBetween(tr.selection.from, tr.selection.to, (node, pos) => {
          if (node.type === schema.nodes.list_item) items.push(pos);
        });
        for (const pos of items) {
          const node = tr.doc.nodeAt(pos)!;
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: node.attrs.checked ?? false });
        }
      }
    }
  }
  return tr.scrollIntoView();
}
