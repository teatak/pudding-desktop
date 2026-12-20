import { z } from "zod";
import { attachment, type Attachment } from "@/contracts/api";
import type { Locale } from "@/i18n";
import { fetchAPI, request } from "./client";

// Available offline on the first run. Model discovery is scoped to one profile.
export const liveModels = { "gemini-live-1": "Gemini Live 1", "gemini-4-live": "Gemini 4 Live", "gpt-live-1.2": "GPT-Live 1.2" } as const;
export const defaultLiveToolModel = "gpt-6-luna";
export const liveProviders = ["google", "openai"] as const;
export type LiveProvider = typeof liveProviders[number];
export const liveProviderNames = { google: "Gemini", openai: "OpenAI" };
export function liveProvider(model: string): LiveProvider {
  return model.startsWith("gpt-live-") ? "openai" : "google";
}
export function liveModelName(id: string) {
  if (id.startsWith("gpt-live-")) return id.replace("gpt-live-", "GPT-Live ");
  return id.split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ").replace(/^Gpt /, "GPT-");
}
export function livePrivacy(provider: LiveProvider) {
  return provider === "openai" ? "live.privacyOpenAI" : "live.privacy";
}
export function liveThinkingLabel(model: string) {
  return liveProvider(model) === "openai" ? "live.toolThinkingLevel" : "live.thinkingLevel";
}
export const liveThinkingLevels = {
  google: ["minimal", "low", "medium", "high"],
  openai: ["none", "low", "medium", "high", "xhigh"],
} as const;
export const defaultLiveThinking = { google: "medium", openai: "medium" } as const;
const callProfile = z.object({
  profileID: z.string().min(1),
  voice: z.string(),
});
const googleModel = z.string().regex(/^gemini-(?:[a-z0-9.]+-)*live(?:-[a-z0-9.]+)*$/);
const openAIModel = z.string().regex(/^gpt-live-[0-9][a-z0-9.-]*$/);
// Old OpenAI preferences contained a hidden Gemini thinkingLevel that was never sent.
export const callOptions = z.union([
  callProfile.extend({
    model: googleModel,
    thinkingLevel: z.enum(["", ...liveThinkingLevels.google]).default(defaultLiveThinking.google),
  }),
  callProfile.extend({
    model: openAIModel,
    toolModel: z.string().min(1).default(defaultLiveToolModel),
    delegationEffort: z.enum(liveThinkingLevels.openai).default(defaultLiveThinking.openai),
  }),
]).transform(o => ({
  profileID: o.profileID, voice: o.voice, model: o.model,
  ...("toolModel" in o && { toolModel: o.toolModel }),
  thinkingLevel: "delegationEffort" in o ? o.delegationEffort : o.thinkingLevel,
}));
export type CallOptions = z.infer<typeof callOptions>;
export type CallAction = "mute" | "unmute" | "interrupt" | "end";

const liveActivity = z.object({
  id: z.string(),
  sessionID: z.string(),
  title: z.string(),
  status: z.enum(["queued", "running", "approval_required", "input_required"]),
});
export type LiveActivity = z.infer<typeof liveActivity>;

const liveState = z.object({
  id: z.string(),
  phase: z.enum(["connecting", "connected", "reconnecting", "summarizing", "failed", "ended"]),
  seconds: z.number(),
  muted: z.boolean(),
  video: z.enum(["frames", "webrtc"]).optional(),
  audioDiagnostics: z.enum(["recording", "failed"]).optional(),
  speaking: z.boolean(),
  thinking: z.boolean().optional(),
  level: z.number(),
  user: z.string(),
  answer: z.string(),
  receipt: z.string(),
  turnIDs: z.array(z.string()).optional(),
  activities: z.array(liveActivity).optional(),
  newCaptures: z.array(attachment).optional(),
  error: z.string().optional(),
});
export type LiveState = Omit<z.infer<typeof liveState>, "newCaptures"> & { captures?: Attachment[] };

const voiceGroup = z.object({ id: z.string(), names: z.array(z.string()) });
export type VoiceGroup = z.infer<typeof voiceGroup>;

type VoicePreviewOptions = Pick<CallOptions, "profileID" | "model" | "voice"> & { language: string };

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
  return request(token, "/assistant/live", z.object({
    voices: z.array(voiceGroup),
    openaiVoices: z.array(voiceGroup).default([]),
    openaiToolModels: z.array(z.object({
      id: z.string().min(1),
      thinkingLevels: z.array(z.enum(liveThinkingLevels.openai)).min(1),
    })).default([]),
    profiles: z.array(z.object({ id: z.string(), name: z.string(), provider: z.enum(liveProviders).default("google") })),
  }));
}

function catalogSchema(provider: LiveProvider) {
  return z.array(z.object({
    id: provider === "google" ? googleModel : openAIModel,
    thinkingLevels: z.array(z.enum(liveThinkingLevels[provider])),
    voices: z.array(z.string()).optional(),
    video: z.boolean(),
  })).min(1);
}
export type LiveModel = z.infer<ReturnType<typeof catalogSchema>>[number];

const catalogKey = (provider: LiveProvider, profileID: string) => `pudding.live-models.v1.${provider}.${profileID}`;

export function cachedLiveModels(provider: LiveProvider, profileID: string) {
  try {
    const stored = localStorage.getItem(catalogKey(provider, profileID));
    return stored ? catalogSchema(provider).safeParse(JSON.parse(stored)).data : undefined;
  } catch { return undefined; }
}

export async function fetchLiveModels(token: string, provider: LiveProvider, profileID: string, signal: AbortSignal) {
  const { models } = await request(token, "/assistant/live/models?profileID=" + encodeURIComponent(profileID),
    z.object({ models: catalogSchema(provider) }), { signal });
  signal.throwIfAborted();
  try {
    localStorage.setItem(catalogKey(provider, profileID), JSON.stringify(models));
  } catch { /* The in-memory query still supplies this catalog. */ }
  return models;
}

export function controlLive(token: string, id: string, action: CallAction) {
  return request(token, "/assistant/live/control", z.null(), {
    method: "POST", body: JSON.stringify({ id, action }), signal: AbortSignal.timeout(2500),
  });
}

export function sendLiveFrame(token: string, id: string, jpeg: Blob, signal: AbortSignal) {
  return fetchAPI(token, "/assistant/live/frame?id=" + encodeURIComponent(id), {
    method: "POST", signal, headers: { "Content-Type": "image/jpeg" }, body: jpeg,
  });
}

// A read may split a character or contain several updates, including the final receipt.
export async function streamLive(token: string, input: CallOptions & { sessionID: string; language: Locale; replaceOwner?: string; webRTC?: boolean },
  signal: AbortSignal, onState: (state: LiveState) => void) {
  const response = await fetchAPI(token, "/assistant/live", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, history: true, keepNotes: true }),
  });
  if (!response.body) throw new Error("live_connection");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let tail = "";
  // Captures are incremental for this call. Activities are a full snapshot.
  let captures: Attachment[] = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) throw new Error("live_connection");
      const lines = (tail + chunk.value).split("\n");
      tail = lines.pop()!;
      for (const line of lines) {
        const { newCaptures, ...state } = liveState.parse(JSON.parse(line));
        if (newCaptures?.length) captures = [...captures, ...newCaptures];
        onState({ ...state, captures });
        if (state.phase === "ended" || state.phase === "failed") return;
      }
    }
  } finally {
    await reader.cancel();
  }
}
