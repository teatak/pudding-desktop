import { studioReferenceMessage } from "./studioReferences";
import type { DraftSubmission } from "../state/sessionDraftStore";
import type { UIContextPart } from "../state/uiContextStore";

// The same immutable submission keeps its exact context across retry, surface,
// and session switches. Entries disappear when the snapshot is released.
const prepared = new WeakMap<DraftSubmission, Promise<string>>();
const contexts = new WeakMap<DraftSubmission, Promise<UIContextPart | undefined>>();

// Once prepared, an unchanged retry keeps the same context (including an
// explicitly disabled one), just like its text and idempotency key.
export function prepareDraftUIContext(snapshot: DraftSubmission, context: UIContextPart | undefined,
  prepare: (context: UIContextPart) => Promise<UIContextPart>): Promise<UIContextPart | undefined> {
  const previous = contexts.get(snapshot);
  if (previous) return previous;
  const result = Promise.resolve().then(() => context ? prepare(context) : undefined);
  contexts.set(snapshot, result);
  void result.catch(() => { if (contexts.get(snapshot) === result) contexts.delete(snapshot); });
  return result;
}

export function prepareDraftText(snapshot: DraftSubmission, prepare?: (snapshot: DraftSubmission) => Promise<{ text: string }>): Promise<string> {
  const previous = prepared.get(snapshot);
  if (previous) return previous;
  const result = Promise.resolve().then(async () => prepare
    ? (await prepare(snapshot)).text
    : studioReferenceMessage(snapshot.text.trim(), snapshot.studioReferences));
  prepared.set(snapshot, result);
  void result.catch(() => { if (prepared.get(snapshot) === result) prepared.delete(snapshot); });
  return result;
}
