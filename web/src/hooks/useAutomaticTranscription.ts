import { useEffect } from "react";
import { useIsMutating } from "@tanstack/react-query";
import type { AudioBindings } from "@/api/client";
import { audioInputMutationKey } from "@/lib/audioInput";

import { reconcileAutomaticTranscription, useAutomaticTranscriptionStore } from "@/state/audioInputStore";

export function useAutomaticTranscription({ sessionID, bindings, audioInputSupported, onSwitch }: {
  sessionID?: string;
  bindings?: AudioBindings;
  audioInputSupported?: boolean;
  onSwitch: () => void;
}) {
  const attemptedOwner = useAutomaticTranscriptionStore(state => state.attemptedOwner);
  const pending = useIsMutating({ mutationKey: audioInputMutationKey }) > 0;
  const incompatible = Boolean(sessionID && bindings?.inputOwner === sessionID && bindings.inputMode === "raw" && audioInputSupported === false);
  useEffect(() => {
    const attempted = useAutomaticTranscriptionStore.getState().attemptedOwner;
    if (bindings) reconcileAutomaticTranscription(bindings);
    if (attempted && attempted === sessionID && audioInputSupported === true) {
      useAutomaticTranscriptionStore.setState({ attemptedOwner: undefined });
    }
    if (!incompatible || pending || useAutomaticTranscriptionStore.getState().attemptedOwner === sessionID) return;
    // Claim synchronously before mutate: multiple controls may share one owner.
    useAutomaticTranscriptionStore.setState({ attemptedOwner: sessionID });
    onSwitch();
  }, [audioInputSupported, bindings?.inputOwner, bindings?.inputMode, incompatible, onSwitch, pending, sessionID]);
  return { pending, needsRecovery: incompatible && attemptedOwner === sessionID && !pending };
}
