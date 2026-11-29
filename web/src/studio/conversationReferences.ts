import { readStudioReferenceMessage, studioReferenceMessage, type StudioReference } from "../lib/studioReferences";

export type PrepareConversation = (instruction: string, references: StudioReference[]) => Promise<{ text: string }>;
// A reference can outlive its editor or move with a session draft to another
// canvas. Keep its source validator with the draft object, never on the wire.
const sources = new WeakMap<StudioReference, PrepareConversation>();
export function captureConversationReference(reference: StudioReference, prepare: PrepareConversation) {
  sources.set(reference, prepare);
}
export async function prepareConversationReferences(references: StudioReference[]) {
  const groups = new Map<PrepareConversation, StudioReference[]>();
  for (const reference of references) {
    const prepare = sources.get(reference);
    if (prepare) groups.set(prepare, [...(groups.get(prepare) || []), reference]);
  }
  const prepared = new Map<string, StudioReference>();
  for (const [prepare, group] of groups) {
    const result = readStudioReferenceMessage((await prepare("", group)).text);
    for (const reference of result.references) prepared.set(reference.id, reference);
  }
  return references.map((reference) => prepared.get(reference.id) || reference);
}

// A stable identity groups all references from one canvas, while the current
// editor callback supplies fresh draft/selection state on submission.
export function createConversationSource(current: { current: PrepareConversation }): PrepareConversation {
  return (instruction, references) => current.current(instruction, references);
}

// Only explicit quotes belong in message text. The shared Composer captures
// the current window separately as ui_context, honoring its inclusion toggle.
export async function prepareConversationSubmission(instruction: string, references: StudioReference[]) {
  return { text: studioReferenceMessage(instruction, await prepareConversationReferences(references)) };
}

export function createConversationReferenceTransfers() {
  const destinations = new Map<string, Set<string>>();
  return {
    pending(key: string, references: StudioReference[]) {
      return references.filter((reference) => !destinations.get(key)?.has(reference.id));
    },
    mark(key: string, references: StudioReference[]) {
      const ids = destinations.get(key) || new Set<string>();
      references.forEach((reference) => ids.add(reference.id));
      destinations.set(key, ids);
    },
    forget(id: string) { destinations.forEach((ids) => ids.delete(id)); },
    retain(references: StudioReference[]) {
      const incoming = new Set(references.map((reference) => reference.id));
      for (const [key, ids] of destinations) {
        for (const id of ids) if (!incoming.has(id)) ids.delete(id);
        if (!ids.size) destinations.delete(key);
      }
    },
  };
}
