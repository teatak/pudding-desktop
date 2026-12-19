import { create } from "zustand";
import { APIError } from "@/api/client";
import { callOptions, controlLive, streamLive, type CallAction, type CallOptions, type LiveState } from "@/api/assistantLive";
import { requestDesktopPermission } from "@/lib/desktopBridge";

export type AssistantCall = {
  sessionID: string;
  options: CallOptions;
  voice: string;
  controller: AbortController;
  state: LiveState;
};
type Store = {
  call?: AssistantCall;
  compact: boolean;
  captions: boolean;
  setup: { mode: "dial" | "settings"; options?: CallOptions } | null;
};

export const useAssistantLive = create<Store>(() => ({ compact: false, captions: true, setup: null }));
const { getState, setState } = useAssistantLive;
const key = (sessionID: string) => "pudding.live." + sessionID;

export function savedCallOptions(sessionID: string): CallOptions | undefined {
  try { return callOptions.safeParse(JSON.parse(localStorage.getItem(key(sessionID)) ?? "null")).data; }
  catch { return undefined; }
}

export function saveCallOptions(sessionID: string, options: CallOptions) {
  localStorage.setItem(key(sessionID), JSON.stringify(options));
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
  setState({ call: undefined, setup: null });
}

export async function sendCallAction(token: string, action: CallAction) {
  const call = getState().call;
  if (!call) return;
  if (!call.state.id || call.state.phase === "failed" || call.state.phase === "ended") {
    if (action === "end") closeAssistantCall();
    return;
  }
  try {
    await controlLive(token, call.state.id, action);
  } catch {
    // Never leave the microphone streaming if we couldn't deliver mute/end.
    if (getState().call?.controller === call.controller) closeAssistantCall();
  }
}

export async function startAssistantCall(token: string, sessionID: string, options: CallOptions, voice: string, replaceOwner?: string) {
  if (getState().call && getState().call?.state.phase !== "failed") return;
  const controller = new AbortController();
  // Keep the empty follow-appearance preference on disk and use the resolved voice for this call only.
  const call = { sessionID, options, voice, controller };
  const initial: LiveState = {
    id: "", phase: "connecting", seconds: 0, muted: false, speaking: false, level: 0, user: "", answer: "", receipt: "",
  };
  const update = (state: LiveState) => {
    if (getState().call?.controller !== controller) return;
    setState({ call: { ...call, state }, ...(state.phase === "summarizing" && { compact: true }) });
  };
  setState({ call: { ...call, state: initial }, compact: false, captions: true, setup: null });
  try {
    const permission = await requestDesktopPermission("microphone");
    if (controller.signal.aborted) return;
    if (permission?.supported && !permission.microphone) {
      update({ ...initial, phase: "failed", error: "live_permission" });
      return;
    }
    let remembered = false;
    await streamLive(token, { sessionID, ...options, voice, replaceOwner }, controller.signal, state => {
      if (state.phase === "connected" && !remembered) {
        remembered = true;
        try { saveCallOptions(sessionID, options); } catch { /* Session-only when storage is unavailable. */ }
      }
      update(state);
    });
  } catch (error) {
    if (!controller.signal.aborted) {
      controller.abort();
      update({ ...initial, phase: "failed", error: error instanceof APIError ? error.code : "live_connection" });
    }
  }
}
