import { isCancelledError, type QueryClient } from "@tanstack/react-query";
import { bindAudioInput, getAudioBindings, type AudioInputMode } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { reconcileAutomaticTranscription } from "@/state/audioInputStore";

export const audioInputMutationKey = ["audio", "input-change"] as const;
export type AudioInputChange = { sessionID: string; enabled: boolean; mode: AudioInputMode; onlyIfRaw?: boolean };

async function refreshBindings(client: QueryClient, token: string, sessionID: string) {
  await client.cancelQueries({ queryKey: queryKeys.audioBindings() });
  try {
    const result = await client.fetchQuery({
      queryKey: queryKeys.audioBindings(), queryFn: () => getAudioBindings(token, sessionID), staleTime: 0, retry: false,
    });
    reconcileAutomaticTranscription(result.bindings);
    return result;
  } catch (error) {
    // A newer SSE binding cancels this read and has already published the truth.
    const current = client.getQueryData<Awaited<ReturnType<typeof getAudioBindings>>>(queryKeys.audioBindings());
    if (isCancelledError(error) && current) return current;
    throw error;
  }
}

// POST responses and optimistic rollbacks can overwrite a newer microphone
// owner. Publish only a fresh binding snapshot, including after a lost ACK.
export async function changeAudioInput(client: QueryClient, token: string, change: AudioInputChange) {
  const { sessionID, enabled, mode, onlyIfRaw } = change;
  if (onlyIfRaw) {
    await refreshBindings(client, token, sessionID);
    const current = client.getQueryData<Awaited<ReturnType<typeof getAudioBindings>>>(queryKeys.audioBindings())?.bindings;
    if (current?.inputOwner !== sessionID || current.inputMode !== "raw") return;
  }
  try {
    await bindAudioInput(token, sessionID, enabled, mode);
  } catch (error) {
    await refreshBindings(client, token, sessionID).catch(() => undefined);
    throw error;
  }
  await refreshBindings(client, token, sessionID);
}
