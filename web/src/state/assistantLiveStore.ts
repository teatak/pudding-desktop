import { create } from "zustand";
import { APIError } from "@/api/client";
import { callOptions, controlLive, liveProvider, streamLive, type CallAction, type CallOptions, type LiveProvider, type LiveState } from "@/api/assistantLive";
import { requestDesktopPermission } from "@/lib/desktopBridge";
import { isWindowsShell } from "@/state/shell";
import { LiveDesktopAudio } from "@/lib/liveDesktopAudio";
import { LiveVideo, type VideoState } from "@/lib/liveVideo";
import { supportsLiveRTC } from "@/lib/liveRTC";
import type { Locale } from "@/i18n";

export type AssistantCall = {
  sessionID: string;
  options: CallOptions;
  voice: string;
  controller: AbortController;
  video: LiveVideo;
  audio?: LiveDesktopAudio;
  state: LiveState;
};
type Store = {
  call?: AssistantCall;
  view: VideoState;
  compact: boolean;
  captions: boolean;
  setup: { mode: "dial" | "settings"; options?: CallOptions } | null;
};

export const useAssistantLive = create<Store>(() => ({ compact: false, captions: true, setup: null, view: {} }));
const { getState, setState } = useAssistantLive;
const key = (sessionID: string) => "pudding.live." + sessionID;

function readOptions(storageKey: string): CallOptions | undefined {
  try { return callOptions.safeParse(JSON.parse(localStorage.getItem(storageKey) ?? "null")).data; }
  catch { return undefined; }
}

export function savedCallOptions(sessionID: string, provider?: LiveProvider): CallOptions | undefined {
  const active = readOptions(key(sessionID));
  if (!provider || (active && liveProvider(active.model) === provider)) return active;
  return readOptions(key(sessionID) + "." + provider);
}

function storedOptions(options: CallOptions) {
  if (liveProvider(options.model) === "google") return JSON.stringify(options);
  const { thinkingLevel, ...profile } = options;
  return JSON.stringify({ ...profile, delegationEffort: thinkingLevel });
}

export function saveCallOptions(sessionID: string, options: CallOptions) {
  // Keep the existing key for redial. Archive the previous provider only when switching.
  const active = savedCallOptions(sessionID);
  if (active && liveProvider(active.model) !== liveProvider(options.model)) {
    localStorage.setItem(key(sessionID) + "." + liveProvider(active.model), storedOptions(active));
  }
  localStorage.setItem(key(sessionID), storedOptions(options));
}

export function liveThinkingKey(level: CallOptions["thinkingLevel"]) {
  return level === "minimal" ? "live.fast" : `provider.reasoningEffort.${level}`;
}

export function liveErrorKey(code?: string, fallback = "live.live_connection") {
  if (code === "credential_storage_unavailable") return "plugins.credentialStorageUnavailable";
  if (code && ["live_permission", "live_device", "live_vad", "live_busy", "live_quota", "live_record", "live_credentials", "live_protocol"].includes(code)) {
    return `live.${code}`;
  }
  return fallback;
}

export function callDuration(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}

export function useCallOwnsAudio() {
  return useAssistantLive(s => !!s.call && !["failed", "ended", "summarizing"].includes(s.call.state.phase));
}

export function closeAssistantCall() {
  getState().call?.controller.abort();
  setState({ call: undefined, setup: null, view: {} });
}

export async function sendCallAction(token: string, action: CallAction) {
  const call = getState().call;
  if (!call) return;
  if (action === "end") call.video.stop();
  if (action === "mute" || action === "end") call.audio?.setMuted(true);
  if (!call.state.id || call.state.phase === "failed" || call.state.phase === "ended") {
    if (action === "end") closeAssistantCall();
    return;
  }
  try {
    await controlLive(token, call.state.id, action);
    if (action === "unmute") call.audio?.setMuted(false);
  } catch {
    // Never leave the microphone streaming if we couldn't deliver mute/end.
    if (getState().call?.controller === call.controller) closeAssistantCall();
  }
}

export async function startAssistantCall(token: string, sessionID: string, options: CallOptions, voice: string, language: Locale, replaceOwner?: string) {
  if (getState().call && getState().call?.state.phase !== "failed") return;
  const controller = new AbortController();
  // Keep the empty follow-appearance preference on disk and use the resolved voice for this call only.
  const video = new LiveVideo(token, view => {
    if (getState().call?.controller === controller) setState({ view });
  });
  controller.signal.addEventListener("abort", video.close, { once: true });
  const audio = isWindowsShell() ? new LiveDesktopAudio() : undefined;
  if (audio) controller.signal.addEventListener("abort", audio.close, { once: true });
  const call = { sessionID, options, voice, controller, video, audio };
  const initial: LiveState = {
    id: "", phase: "connecting", seconds: 0, muted: false, speaking: false, level: 0, user: "", answer: "", receipt: "",
  };
  const update = (state: LiveState) => {
    if (getState().call?.controller !== controller) return;
    setState({ call: { ...call, state }, ...(state.phase === "summarizing" && { compact: true }) });
  };
  setState({ call: { ...call, state: initial }, compact: false, captions: true, setup: null, view: {} });
  try {
    const permission = audio ? await audio.open() : await requestDesktopPermission("microphone");
    if (controller.signal.aborted) return;
    if (permission?.supported && !permission.microphone) {
      update({ ...initial, phase: "failed", error: "live_permission" });
      return;
    }
    let remembered = false;
    const webRTC = (!audio && liveProvider(options.model) === "openai" && supportsLiveRTC()) || undefined;
    await streamLive(token, { sessionID, ...options, voice, language, replaceOwner, webRTC }, controller.signal, state => {
      if (controller.signal.aborted) return;
      if (state.phase === "connecting") audio?.connect(token, state.id);
      if (state.phase === "connected" && !remembered) {
        remembered = true;
        try { saveCallOptions(sessionID, options); } catch { /* Session-only when storage is unavailable. */ }
      }
      update(video.update(state));
    });
  } catch (error) {
    if (!controller.signal.aborted) {
      controller.abort();
      update({ ...initial, phase: "failed", error: error instanceof APIError ? error.code : "live_connection" });
    }
  } finally {
    audio?.close();
    video.close();
  }
}
