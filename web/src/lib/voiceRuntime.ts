import type { AudioRuntimeStatus } from "@/api/client";

// Both draft and saved sessions must distinguish missing platform support from
// a user-disabled ASR setting. The daemon's runtime status is the authority.
export function voiceRuntimeBlockMessageKey(status?: Pick<AudioRuntimeStatus, "state" | "disabled">) {
  if (status?.state === "unsupported") return "voice.platformUnsupported";
  if (status?.disabled) return "voice.runtimeDisabled";
  return undefined;
}
