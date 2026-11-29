import { create } from "zustand";
import type { AudioBindings } from "@/api/client";

// Only retry bookkeeping lives here. Binding facts stay in the Query cache.
export const useAutomaticTranscriptionStore = create<{ attemptedOwner?: string }>(() => ({}));

export function reconcileAutomaticTranscription(bindings: Pick<AudioBindings, "inputOwner" | "inputMode">) {
  const owner = useAutomaticTranscriptionStore.getState().attemptedOwner;
  if (owner && (bindings.inputOwner !== owner || bindings.inputMode !== "raw")) {
    useAutomaticTranscriptionStore.setState({ attemptedOwner: undefined });
  }
}
