import { diffArrays } from "diff";
import type { ProjectEditorSelection } from "../project/ProjectEditor";

// Markdown serialization can normalize blank lines and indentation. Match the
// selected boundaries back to the source without rewriting the document.
export function sourceSelection(
  source: string,
  rendered: string,
  startOffset: number,
  endExclusiveOffset: number,
  { startOfDocument = false, endOfDocument = false }: {
    startOfDocument?: boolean;
    endOfDocument?: boolean;
  } = {},
): ProjectEditorSelection | undefined {
  // Treat each whitespace run as one token: normalizing thousands of blank
  // lines must not produce a quadratic character diff on every selection.
  const sourceTokens = source.match(/\s+|\S/gu) ?? [];
  const renderedTokens = rendered.match(/\s+|\S/gu) ?? [];
  const changes = diffArrays(sourceTokens, renderedTokens, {
    comparator: (a, b) => a === b || (/^\s+$/.test(a) && /^\s+$/.test(b)),
  });
  let sourceIndex = 0;
  let sourceOffset = 0;
  let renderedOffset = 0;
  // Full-document selection boundaries refer to the original source edges;
  // marker serialization can introduce whitespace there that has no source byte.
  let start: number | undefined = startOfDocument ? 0 : undefined;
  let end: number | undefined = endOfDocument ? source.length - 1 : undefined;
  const lastOffset = endExclusiveOffset - 1;
  for (const change of changes) {
    for (const token of change.value) {
      if (change.added) {
        renderedOffset += token.length;
        continue;
      }
      const original = sourceTokens[sourceIndex++];
      if (!change.removed) {
        const first = boundary(
          original,
          token,
          startOffset - renderedOffset,
          false,
        );
        const last = boundary(
          original,
          token,
          lastOffset - renderedOffset,
          true,
        );
        if (!startOfDocument && first !== undefined) start = sourceOffset + first;
        if (!endOfDocument && last !== undefined) end = sourceOffset + last;
        renderedOffset += token.length;
      }
      sourceOffset += original.length;
    }
  }
  if (start === undefined || end === undefined || start > end) return undefined;
  const first = position(source, start);
  const last = position(source, end);
  return {
    startLine: first.line,
    startColumn: first.column,
    endLine: last.line,
    endColumn: last.column,
  };
}

function boundary(
  source: string,
  rendered: string,
  offset: number,
  end: boolean,
) {
  if (offset < 0 || offset >= rendered.length) return undefined;
  if (source === rendered) return offset;
  // Only the edges of a normalized whitespace run have exact counterparts.
  if (!end && offset === 0) return 0;
  if (end && offset === rendered.length - 1) return source.length - 1;
  return undefined;
}

function position(source: string, offset: number) {
  const prefix = source.slice(0, offset);
  const lines = prefix.split("\n");
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}
