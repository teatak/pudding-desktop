import { textChanges, type TextChange } from "../../components/markdown/sourceRanges";
import type { PageDocument, PageBlockHint, PageContent } from "@/contracts/studio";

const cached = new WeakMap<PageDocument, PageBlockHint[]>();
export function storedPageBlockHints(structure?: PageDocument) {
  if (!structure) return;
  let hints = cached.get(structure);
  if (hints) return hints;
  const encoder = new TextEncoder();
  let at = encoder.encode(structure.prefix).length;
  hints = structure.blocks.map(block => {
    const from = at;
    at += encoder.encode(block.markdown).length;
    return { id: block.id, from, to: at };
  });
  cached.set(structure, hints);
  return hints;
}

// These are half-open identity spans, not the inclusive editing locks. Interior
// changes may resize a span, but crossing a boundary cannot identify a block.
function mapBlockRange(before: string, from: number, to: number, changes: TextChange[], interior: boolean) {
  let shift = 0, size = 0;
  for (const change of changes) {
    const insertion = change.from === change.to;
    const touches = insertion
      ? change.from >= from && (change.from < to || (to === before.length && change.from === to))
      : change.from < to && change.to > from;
    const delta = change.text.length - (change.to - change.from);
    if (touches) {
      if (!interior || change.from < from || change.to > to) return;
      size += delta;
    } else if (change.to <= from) shift += delta;
  }
  const end = to + shift + size;
  return end > from + shift ? { from: from + shift, to: end } : undefined;
}

function mapHints(before: string, after: string, hints: PageBlockHint[] | undefined, interior: boolean) {
  if (!hints || before === after) return hints;
  const changes = textChanges(before, after);
  if (!changes) return;
  const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true });
  const bytes = encoder.encode(before), source = new Map<number, number>();
  let previous = 0, at = 0;
  for (const offset of [...new Set(hints.flatMap(h => [h.from, h.to]))].sort((a, b) => a - b)) {
    if (offset < 0 || offset > bytes.length) return;
    at += decoder.decode(bytes.subarray(previous, offset)).length;
    source.set(offset, at);
    previous = offset;
  }
  const mapped = hints.flatMap(h => {
    const range = mapBlockRange(before, source.get(h.from)!, source.get(h.to)!, changes, interior);
    return range ? [{ id: h.id, ...range }] : [];
  });
  const target = new Map<number, number>();
  previous = 0; at = 0;
  for (const offset of [...new Set(mapped.flatMap(h => [h.from, h.to]))].sort((a, b) => a - b)) {
    at += encoder.encode(after.slice(previous, offset)).length;
    target.set(offset, at);
    previous = offset;
  }
  return mapped.map(h => ({ id: h.id, from: target.get(h.from)!, to: target.get(h.to)! }));
}

// Public unchanged-span mapping remains conservative. A resized span is used
// below only when both independently parsed snapshots agree on its boundaries.
export function remapPageBlockHints(before: string, after: string, hints?: PageBlockHint[]) {
  return mapHints(before, after, hints, false);
}

const span = (hint: PageBlockHint) => `${hint.from}:${hint.to}`;

// Three-way identity reconciliation, separate from the already-merged body.
// null means conflicting identities: retain the draft instead of silently
// changing ownership. undefined means neither side supplied block metadata.
export function mergePageBlockHints(
  localBody: string,
  mergedBody: string,
  localHints: PageBlockHint[] | undefined,
  latest: PageContent,
  base: PageContent = latest,
): PageBlockHint[] | undefined | null {
  const remoteHints = storedPageBlockHints(latest.structure);
  const local = remapPageBlockHints(localBody, mergedBody, localHints);
  const remote = remapPageBlockHints(latest.body, mergedBody, remoteHints);
  if ((localHints && !local) || (remoteHints && !remote)) return null;
  if (!local) return remote;
  if (!remote) return local;

  const localSpans = new Map(local.map(h => [span(h), h]));
  const remoteSpans = new Map(remote.map(h => [span(h), h]));
  const resizedLocal = mapHints(localBody, mergedBody, localHints, true) ?? [];
  const resizedRemote = new Map((mapHints(latest.body, mergedBody, remoteHints, true) ?? []).map(h => [span(h), h]));
  for (const hint of resizedLocal) {
    const other = resizedRemote.get(span(hint));
    if (!other) continue;
    // Both sides still describe this exact block, even if each edited a
    // different part of it. A split/merge cannot fabricate a matching span.
    localSpans.set(span(hint), hint);
    remoteSpans.set(span(hint), other);
  }
  const baseline = new Map((mapHints(base.body, mergedBody, storedPageBlockHints(base.structure), true) ?? []).map(h => [span(h), h]));
  const originalText = new Map(base.structure?.blocks.map(b => [b.id, b.markdown.replace(/[\r\n]+$/, "")]));
  const localBytes = new TextEncoder().encode(localBody);
  const localText = new Map(localHints?.map(h => [h.id,
    new TextDecoder().decode(localBytes.subarray(h.from, h.to)).replace(/[\r\n]+$/, ""),
  ]));
  const remoteText = new Map(latest.structure?.blocks.map(b => [b.id, b.markdown.replace(/[\r\n]+$/, "")]));
  const result: PageBlockHint[] = [];
  for (const key of new Set([...localSpans.keys(), ...remoteSpans.keys()])) {
    const ours = localSpans.get(key), theirs = remoteSpans.get(key), old = baseline.get(key);
    let chosen = ours ?? theirs!;
    if (ours && theirs && ours.id !== theirs.id) {
      if (old?.id === ours.id) {
        // A remote move must not attach a concurrent local edit to a different
        // block just because their old text happened to be identical.
        if (localText.get(ours.id) !== originalText.get(ours.id)) return null;
        chosen = theirs;
      } else if (old?.id === theirs.id) {
        if (remoteText.get(theirs.id) !== originalText.get(theirs.id)) return null;
      } else return null;
    }
    result.push({ ...chosen });
  }
  result.sort((a, b) => a.from - b.from);
  const used = new Set<string>();
  const mergedBytes = new TextEncoder().encode(mergedBody), decoder = new TextDecoder();
  for (let i = 0; i < result.length; i++) {
    const hint = result[i];
    if (used.has(hint.id) || (i > 0 && result[i - 1].to > hint.from)) return null;
    used.add(hint.id);
    // Deleting a neighboring block can leave its separators behind. They now
    // belong to the preceding block; never extend a hint across real content.
    const end = result[i + 1]?.from ?? mergedBytes.length;
    if (hint.to < end && /^[ \t\r\n]*$/.test(decoder.decode(mergedBytes.subarray(hint.to, end)))) hint.to = end;
  }
  // A common surviving identity which cannot be placed consistently is a
  // structural conflict (for example, concurrent split/merge), not a new ID.
  const remoteIDs = new Set(remoteHints?.map(h => h.id));
  if (localHints?.some(h => remoteIDs.has(h.id) && !used.has(h.id))) return null;
  return result;
}

export function pageBlockHintsChanged(structure: PageDocument | undefined, hints: PageBlockHint[] | undefined) {
  if (!structure || !hints) return false;
  const saved = new Map(storedPageBlockHints(structure)!.map(h => [h.from, h]));
  return hints.some(h => {
    const old = saved.get(h.from);
    return old?.to === h.to && old.id !== h.id;
  });
}
