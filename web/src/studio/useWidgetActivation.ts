import { useEffect, useRef, useState } from "react";
import type { StudioItem } from "@/contracts/studio";
import { activateWidget, getStudioItem } from "./client";
import { selectWidgetPage } from "./widgetPageClient";

export type WidgetActivationIntent = {
  itemID: string;
  scope: string;
  revisionHash: string;
  expectedRevision: number;
};

export class WidgetActivationConflict extends Error {
  constructor() { super("The widget changed. Review the current version before activating again."); }
}

// Keep the original comparison version across uncertain retries. Refreshing
// metadata must never silently authorize overwriting someone else's activation.
export async function recoverWidgetActivation(
  token: string,
  intent: WidgetActivationIntent,
  observe: (item: StudioItem) => void,
  isCurrent: () => boolean,
) {
  const read = async () => {
    const item = await getStudioItem(token, intent.itemID);
    observe(item);
    return item;
  };
  let item = await read();
  if (!isCurrent()) return;
  if (item.activeRevision !== intent.revisionHash) {
    if (item.revision !== intent.expectedRevision) throw new WidgetActivationConflict();
    try {
      item = await activateWidget(token, intent.itemID, intent.expectedRevision, intent.revisionHash);
      observe(item);
    } catch (error) {
      // The server may have committed before the response disappeared.
      item = await read();
      if (item.activeRevision !== intent.revisionHash) {
        if (item.revision !== intent.expectedRevision) throw new WidgetActivationConflict();
        throw error;
      }
    }
  }
  if (!isCurrent()) return;
  try {
    // Core checks that the requested source is still active. Repeating this
    // selection is safe, including when the first selection reply was lost.
    const selection = await selectWidgetPage(token, intent.itemID, intent.scope, intent.revisionHash);
    return isCurrent() ? selection : undefined;
  } catch (error) {
    // Activation and page selection are separate commits. Preserve the intent
    // and expose current metadata even when only the second step failed.
    const current = await read();
    if (current.activeRevision !== intent.revisionHash) throw new WidgetActivationConflict();
    throw error;
  }
}

type View = { key: string; active: boolean; running: boolean };
type State = { view: View; intent: WidgetActivationIntent; pending: boolean; error?: string; conflict?: boolean };

export function useWidgetActivation({ token, scope, viewKey, enabled, onItem, onSelected }: {
  token: string;
  scope: string;
  viewKey: string;
  enabled: boolean;
  onItem: (item: StudioItem) => void;
  onSelected: (selection: { revisionHash: string }) => void;
}) {
  const key = JSON.stringify([token, scope, viewKey, enabled]);
  const current = useRef<View | undefined>(undefined);
  if (current.current?.key !== key) current.current = { key, active: true, running: false };
  const view = current.current;
  const [snapshot, setSnapshot] = useState<State>();
  const state = snapshot?.view === view ? snapshot : undefined;
  useEffect(() => {
    view.active = true;
    return () => { view.active = false; };
  }, [view]);
  const isCurrent = () => enabled && view.active && current.current === view;
  const run = async (intent: WidgetActivationIntent) => {
    if (!isCurrent() || view.running) return;
    view.running = true;
    setSnapshot({ view, intent, pending: true });
    try {
      const selection = await recoverWidgetActivation(token, intent, onItem, isCurrent);
      if (selection && isCurrent()) {
        setSnapshot(undefined);
        onSelected(selection);
      }
    } catch (error) {
      if (isCurrent()) setSnapshot({ view, intent, pending: false,
        error: error instanceof Error ? error.message : String(error),
        conflict: error instanceof WidgetActivationConflict });
    } finally {
      view.running = false;
    }
  };
  return {
    pending: state?.pending ?? false,
    error: state?.error,
    conflict: state?.conflict ?? false,
    start: (item: StudioItem, revisionHash: string) => run({ itemID: item.id, scope, revisionHash, expectedRevision: item.revision }),
    retry: () => state && !state.conflict ? run(state.intent) : undefined,
    dismiss: () => { if (!view.running) setSnapshot(undefined); },
  };
}
