import { diffChars } from "diff";

export type TextChange = { from: number; to: number; text: string };
// UTF-16 source coordinates in the UI. Only the wire boundary uses UTF-8 bytes.
export function textChanges(before: string, after: string): TextChange[] | undefined {
  const parts = diffChars(before, after, { timeout: 100 });
  if (!parts) return;
  const changes: TextChange[] = [];
  let offset = 0, pending: TextChange | undefined;
  for (const part of parts) {
    if (part.added || part.removed) {
      pending ??= { from: offset, to: offset, text: "" };
      if (part.added) pending.text += part.value;
      else { offset += part.value.length; pending.to = offset; }
    } else {
      if (pending) changes.push(pending);
      pending = undefined;
      offset += part.value.length;
    }
  }
  if (pending) changes.push(pending);
  return changes;
}

export function mapSourceRange(before: string, after: string, from: number, to: number, changes = textChanges(before, after)) {
  if (!changes || from < 0 || to < from || to > before.length) return;
  let shift = 0;
  for (const change of changes) {
    if (change.from <= to && change.to >= from) return;
    if (change.to < from) shift += change.text.length - (change.to - change.from);
  }
  return { from: from + shift, to: to + shift };
}

export function mergeMarkdownDraft(base: string, local: string, remote: string) {
  if (base === remote) return local;
  if (local === remote || local === base) return remote;
  const changes = textChanges(base, local);
  if (!changes) return;
  const mapped: TextChange[] = [];
  for (const change of changes) {
    const range = mapSourceRange(base, remote, change.from, change.to);
    if (!range) return;
    mapped.push({ ...range, text: change.text });
  }
  let result = remote;
  for (const change of mapped.reverse()) result = result.slice(0, change.from) + change.text + result.slice(change.to);
  return result;
}

export function byteRangeToSource(body: string, from: number, to: number) {
  const bytes = new TextEncoder().encode(body);
  if (from < 0 || to < from || to > bytes.length) return;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return { from: decoder.decode(bytes.slice(0, from)).length, to: decoder.decode(bytes.slice(0, to)).length };
  } catch { return; }
}
