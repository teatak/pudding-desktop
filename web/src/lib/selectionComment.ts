import type { ProjectEditorSelection } from "@/components/project/ProjectEditor";
import type { StudioReferenceInput } from "@/lib/studioReferences";

export type SelectionComment = {
  body: string;
  range: ProjectEditorSelection;
  text: string;
};

// Editor coordinates are one-based UTF-16 columns, with an inclusive end.
export function selectedText(body: string, range: ProjectEditorSelection) {
  const starts = [0];
  for (const match of body.matchAll(/\n/g)) starts.push(match.index + 1);
  const start = starts[range.startLine - 1] + range.startColumn - 1;
  let end = starts[range.endLine - 1] + range.endColumn;
  if (body[end - 1] === "\r" && body[end] === "\n") end++;
  return body.slice(start, end);
}

export function captureSelection(
  body: string,
  range: ProjectEditorSelection,
): SelectionComment {
  return { body, range, text: selectedText(body, range) };
}

export function pageSelectionReference(
  selection: SelectionComment,
  source: {
    body: string;
    revision?: string;
    itemID: string;
    name: string;
  },
): StudioReferenceInput {
  // Never silently move the selection when edits arrive while the popover is open.
  if (source.body !== selection.body)
    throw new Error("selectionComment.changed");
  const { body: _body, ...identity } = source;
  return {
    kind: "page",
    ...identity,
    ...selection.range,
    coordinates: "1-based lines and UTF-16 columns, inclusive end",
    selectedText: selection.text,
  };
}
