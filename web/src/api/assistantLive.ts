import { z } from "zod";
import { fetchAPI, request } from "./client";

export const liveModels = { "gemini-live-1": "Gemini Live 1", "gemini-4-live": "Gemini 4 Live" } as const;
export const callOptions = z.object({ model: z.enum(["gemini-live-1", "gemini-4-live"]), profileID: z.string().min(1), voice: z.string() });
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

type VoicePreviewOptions = CallOptions & { language: string };

export function voicePreviewKey({ profileID, model, voice, language }: VoicePreviewOptions) {
  return JSON.stringify([profileID, model, voice, language]);
}

export async function previewVoice(token: string, values: VoicePreviewOptions, signal: AbortSignal) {
  // Only the fixed greeting belongs here. Bump the version if the greeting or PCM format changes.
  const key = "/assistant/live/preview/" + encodeURIComponent(voicePreviewKey(values));
  let cache: Cache | undefined;
  try {
    cache = await window.caches?.open("pudding-live-voice-v1");
    const hit = await cache?.match(key);
    if (hit) {
      const bytes = await hit.arrayBuffer();
      if (bytes.byteLength && bytes.byteLength % 2 === 0) return new Int16Array(bytes);
    }
  } catch {
    // Unavailable storage should not prevent a fresh preview.
  }

  signal.throwIfAborted();
  const { pcm } = await request(token, "/assistant/live/preview", z.object({ pcm: z.string().min(1) }), {
    method: "POST", body: JSON.stringify(values), signal,
  });
  signal.throwIfAborted();
  const frames = new Int16Array(Uint8Array.from(atob(pcm), ch => ch.charCodeAt(0)).buffer);
  if (cache && frames.length) {
    try {
      await cache.put(key, new Response(frames.buffer));
    } catch {
      // Still play the sample if the disk cache is full or unavailable.
    }
  }
  return frames;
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
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, history: true, keepNotes: true }),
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
