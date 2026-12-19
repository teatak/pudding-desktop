import { z } from "zod";
import { fetchAPI, request } from "./client";

export const liveModels = { "gemini-live-1": "Gemini Live 1", "gemini-4-live": "Gemini 4 Live" } as const;
export const callOptions = z.object({ model: z.enum(["gemini-live-1", "gemini-4-live"]), profileID: z.string().min(1), history: z.boolean(), voice: z.string(), keepNotes: z.boolean() });
export type CallOptions = z.infer<typeof callOptions>;
export type CallAction = "mute" | "unmute" | "interrupt" | "end";

const liveState = z.object({
  id: z.string(),
  phase: z.enum(["connecting", "connected", "reconnecting", "summarizing", "failed", "ended"]),
  seconds: z.number(),
  muted: z.boolean(),
  deviceChanged: z.boolean().optional(),
  speaking: z.boolean(),
  level: z.number(),
  user: z.string(),
  answer: z.string(),
  receipt: z.string(),
  turnIDs: z.array(z.string()).optional(),
  error: z.string().optional(),
});
export type LiveState = z.infer<typeof liveState>;

const voiceGroup = z.object({ id: z.string(), names: z.array(z.string()) });
export type VoiceGroup = z.infer<typeof voiceGroup>;

export function previewVoice(token: string, values: Pick<CallOptions, "model" | "voice" | "profileID"> & { language: string }, signal: AbortSignal) {
  return request(token, "/assistant/live/preview", z.object({ pcm: z.string().min(1) }), {
    method: "POST", body: JSON.stringify(values), signal,
  });
}

export function liveProfiles(token: string) {
  return request(token, "/assistant/live", z.object({ voices: z.array(voiceGroup), profiles: z.array(z.object({ id: z.string(), name: z.string() })) }));
}

export function controlLive(token: string, id: string, action: CallAction) {
  return request(token, "/assistant/live/control", z.null(), {
    method: "POST", body: JSON.stringify({ id, action }), signal: AbortSignal.timeout(2500),
  });
}

// Keep PCM and Google credentials in the daemon. A read may split a character
// or contain several updates, including the final receipt.
export async function streamLive(token: string, input: CallOptions & { sessionID: string; replaceOwner?: string },
  signal: AbortSignal, onState: (state: LiveState) => void) {
  const response = await fetchAPI(token, "/assistant/live", {
    method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  if (!response.body) throw new Error("live_connection");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let tail = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("live_connection");
      const lines = (tail + chunk.value).split("\n");
      tail = lines.pop()!;
      for (const line of lines) {
        const state = liveState.parse(JSON.parse(line));
        onState(state);
        if (state.phase === "ended" || state.phase === "failed") return;
      }
    }
  } finally {
    await reader.cancel();
  }
}
