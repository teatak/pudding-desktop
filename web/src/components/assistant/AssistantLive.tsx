import { useEffect, type CSSProperties, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AudioLines, Captions, ChevronDown, Info, Mic, MicOff, Phone, PhoneOff, Square } from "lucide-react";
import type { AssistantAppearance } from "@/api/assistant";
import { liveModels, type LiveState } from "@/api/assistantLive";
import { queryKeys } from "@/api/queryKeys";
import { useAssistantTasks } from "@/hooks/useAssistantTasks";
import { AppTooltip } from "@/components/AppTooltip";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { desktopBridge, openDesktopPermissionSettings } from "@/lib/desktopBridge";
import { toast } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { callDuration, closeAssistantCall, liveErrorKey, sendCallAction, useAssistantLive, type AssistantCall } from "@/state/assistantLiveStore";
import { openSettings } from "@/state/settingsDialogStore";
import { AssistantAvatar } from "./AssistantAvatar";
import { AssistantTaskList } from "./AssistantTaskCard";
import "./assistantVoiceOrb.css";

type CallProps = { token: string; appearance?: AssistantAppearance };

export function AssistantLiveLifecycle() {
  const client = useQueryClient();
  const { t } = useI18n();
  const navigate = useNavigate();
  const sessionID = useAssistantLive(s => s.call?.sessionID);
  const phase = useAssistantLive(s => s.call?.state.phase);
  const receipt = useAssistantLive(s => s.call?.state.receipt);
  useEffect(() => {
    const remove = desktopBridge()?.onMainWindowClosing?.(closeAssistantCall);
    window.addEventListener("pagehide", closeAssistantCall);
    return () => {
      remove?.();
      window.removeEventListener("pagehide", closeAssistantCall);
      closeAssistantCall();
    };
  }, []);
  useEffect(() => {
    if (!sessionID) return;
    if (receipt || phase === "ended" || phase === "failed") {
      void client.invalidateQueries({ queryKey: queryKeys.assistantTasks(sessionID) });
    }
    if (phase !== "ended" && phase !== "failed") return;
    void client.invalidateQueries({ queryKey: queryKeys.turns(sessionID) });
    void client.invalidateQueries({ queryKey: queryKeys.audioBindings() });
    if (phase === "ended") {
      if (useAssistantLive.getState().call?.state.seconds) {
        toast.success(t("live.ended"), { action: { label: t("live.review"),
          onClick: () => void navigate({ to: "/", search: { view: "assistant" } }) } });
      }
      closeAssistantCall();
    }
  }, [client, navigate, phase, sessionID, receipt, t]);
  return null;
}

export function CallBadge() {
  const { t } = useI18n();
  const active = useAssistantLive(s => s.call?.state.phase === "connected");
  return active ? <AudioLines aria-label={t("live.call")} className="size-3.5 text-success motion-safe:animate-pulse" /> : null;
}

const statusKey = (state: LiveState) => {
  if (state.phase !== "connected") return `live.${state.phase}`;
  return state.deviceChanged ? "live.micSwitched" : state.muted ? "live.muted" : state.speaking ? "live.speaking" : "live.listening";
};

const callLevel = (state: LiveState) => state.phase === "connected" ? Math.min(1, state.level * 6) : 0;

// The two ribbons share a horizon. Only their amplitude and glow respond to audio.
const voiceRibbons = (
  <svg className="size-full" viewBox="0 0 100 100" fill="none" strokeWidth=".6">
    <g stroke="#70fff3">
      {Array.from({ length: 10 }, (_, i) => <path key={i} opacity={0.9 - i * 0.075}
        d={`M-4 51 C16 51 21 ${7 + i * 4} 46 ${45 + i * 1.7} S77 ${46 + i * 1.5} 104 49`} />)}
    </g>
    <g stroke="#d3b8ff">
      {Array.from({ length: 10 }, (_, i) => <path key={i} opacity={0.9 - i * 0.075}
        d={`M-4 49 C16 ${50 + i} 25 ${96 - i * 4} 51 ${50 - i * 1.5} S76 ${46 - i} 104 51`} />)}
    </g>
  </svg>
);

function CallAvatar({ call, appearance, compact = false }: {
  call: AssistantCall; appearance?: AssistantAppearance; compact?: boolean;
}) {
  if (call.options.voice) {
    return <span aria-hidden="true" data-call-avatar="abstract"
      className={cn("assistant-voice-orb relative shrink-0 overflow-hidden rounded-full", compact ? "size-5" : "size-[clamp(76px,14vh,104px)]")}
      style={{ "--voice-level": callLevel(call.state) } as CSSProperties}>
      {voiceRibbons}
    </span>;
  }
  if (compact) return <AssistantAvatar appearance={appearance} className="size-5" />;
  const failed = call.state.phase === "failed";
  return <AssistantAvatar animated={!failed} appearance={appearance} className="size-[clamp(96px,21vh,156px)]"
    mood={failed ? "error" : call.state.phase === "connected" ? "idle" : "thinking"} />;
}

export function CompactCall({ token, appearance, standalone = false }: CallProps & { standalone?: boolean }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const call = useAssistantLive(s => s.call);
  if (!call) return null;
  const { state } = call;
  const connected = state.phase === "connected";
  if (state.phase === "summarizing") return <span role="status" className="px-2 text-xs text-muted-foreground">{t("live.summarizing")}</span>;
  const expand = () => {
    useAssistantLive.setState({ compact: false });
    void navigate({ to: "/", search: { view: "assistant" } });
  };
  const bar = <div data-compact-call className="no-drag-region flex h-8 items-center gap-0.5 rounded-full border bg-muted/60 px-1">
    <Button variant="ghost" size="sm" onClick={expand} aria-label={t("live.expand")} title={t(statusKey(state))}
      className="gap-1.5 rounded-full px-1.5 text-xs font-medium tabular-nums">
      <CallAvatar call={call} appearance={appearance} compact />
      {connected && !state.deviceChanged ? callDuration(state.seconds) : t(statusKey(state))}
    </Button>
    {connected && <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={t(state.muted ? "live.unmute" : "live.mute")}
      onClick={() => void sendCallAction(token, state.muted ? "unmute" : "mute")}>
      {state.muted ? <MicOff className="text-destructive"/> : <Mic />}
    </Button>}
    <Button variant="ghost" size="icon-sm" aria-label={t("live.end")} className="rounded-full text-destructive hover:text-destructive"
      onClick={() => void sendCallAction(token, "end")}><PhoneOff /></Button>
  </div>;
  return standalone ? <div className="flex shrink-0 justify-end border-b py-1 pr-3">{bar}</div> : bar;
}

function Wave({ level }: { level: number }) {
  return <div aria-hidden className="flex h-16 items-center gap-1 text-success">
    {[0.2, 0.45, 0.3, 0.83, 0.56, 1, 0.4].map(weight => <i key={weight}
      style={{ height: 3 + Math.round(weight * level * 53) }}
      className="w-[3px] rounded-full bg-current motion-safe:transition-[height] motion-safe:duration-100" />)}
  </div>;
}

function CallButton({ children, label, active, end, onClick }: {
  children: ReactNode; label: string; active?: boolean; end?: boolean; onClick: () => void;
}) {
  return <button type="button" aria-pressed={active} onClick={onClick}
    className="group flex min-w-0 flex-col items-center gap-2 rounded-lg text-center text-xs font-medium">
    <span className={cn("grid size-12 place-items-center rounded-full bg-muted group-hover:brightness-95 dark:group-hover:brightness-125 [&_svg]:size-5",
      active && "bg-foreground text-background", end && "bg-destructive text-white")}>{children}</span>
    <span>{label}</span>
  </button>;
}

export function LiveTasks({ token, sessionID, turnIDs }: { token: string; sessionID: string; turnIDs?: string[] }) {
  const tasks = useAssistantTasks(token, sessionID);
  const relevant = tasks.data?.tasks.filter(task => !turnIDs || turnIDs.includes(task.sourceTurnID)) ?? [];
  if (!relevant.length && !tasks.isError) return null;
  return <div className="mx-auto w-full max-w-md text-left">
    <AssistantTaskList token={token} tasks={relevant} error={tasks.isError} onRetry={() => void tasks.refetch()} />
  </div>;
}

export function AssistantLivePanel({ token, appearance }: CallProps) {
  const { t } = useI18n();
  const call = useAssistantLive(s => s.call);
  const captions = useAssistantLive(s => s.captions);
  const collapse = () => useAssistantLive.setState({ compact: true });
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"]')) collapse();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!call) return null;
  const { state, options, sessionID } = call;
  const connected = state.phase === "connected";
  const level = callLevel(state);
  const failed = state.phase === "failed";
  const error = state.error;
  const retry = (configure: boolean) => {
    closeAssistantCall();
    useAssistantLive.setState({ setup: { mode: configure ? "settings" : "dial", options } });
  };
  return <section aria-label={t("live.call")} className="absolute inset-x-0 top-(--toolbar-h) bottom-0 z-10 flex min-h-0 flex-col items-center bg-background px-4">
    <div className="flex h-10 shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <Phone className="size-3.5"/>{callDuration(state.seconds)}
      <AppTooltip content={`${liveModels[options.model]} · ${call.voice} · ${options.profileID} · ${t("live.privacy")}`}>
        <button aria-label={t("live.settings")}><Info className="size-3.5" /></button>
      </AppTooltip>
    </div>
    <div className="flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto text-center">
      <div className="my-auto grid w-full max-w-lg shrink-0 place-items-center gap-4 py-5">
        <div className="flex items-center gap-4">
          <Wave level={level} />
          <CallAvatar call={call} appearance={appearance} />
          <div className="-scale-x-100"><Wave level={level} /></div>
        </div>
        <div className="flex min-h-7 items-center justify-center gap-2">
          <span role="status" className="text-sm font-medium">{t(failed ? liveErrorKey(error) : statusKey(state))}</span>
          {connected && state.speaking && <Button size="xs" variant="outline" className="rounded-full"
            onClick={() => void sendCallAction(token, "interrupt")}><Square className="fill-current" />{t("live.stop")}</Button>}
        </div>
        {failed ? <div className="flex flex-wrap justify-center gap-2">
          {error === "live_permission" && <Button variant="outline" onClick={() => void openDesktopPermissionSettings("microphone")}>{t("settings.permissions.openSettings")}</Button>}
          {error === "live_credentials" && <Button variant="outline" onClick={() => openSettings("model")}>{t("live.configure")}</Button>}
          {error !== "live_record" && <Button onClick={() => retry(false)}>{t("common.retry")}</Button>}
          <Button variant="outline" onClick={() => retry(true)}>{t("live.settings")}</Button>
          <Button variant="ghost" onClick={closeAssistantCall}>{t("live.back")}</Button>
        </div> : <>
          <div className="grid h-28 w-full content-start gap-2 wrap-anywhere">
            {captions && <>
              <p className="flex h-10 flex-col justify-end overflow-hidden text-sm leading-5 text-muted-foreground"><span className="shrink-0">{state.user}</span></p>
              <p className="flex h-14 flex-col justify-end overflow-hidden text-lg leading-7"><span className="shrink-0">{state.answer}</span></p>
            </>}
          </div>
          {state.receipt && <p className="text-xs text-muted-foreground">{t(`live.receipt.${state.receipt}`)}</p>}
          <LiveTasks token={token} sessionID={sessionID} />
        </>}
      </div>
    </div>
    {!failed && <div className="grid w-full max-w-sm shrink-0 auto-cols-fr grid-flow-col items-start gap-1 pt-3 pb-[clamp(12px,5vh,48px)]">
      {connected && <>
        <CallButton label={t(state.muted ? "live.unmute" : "live.mute")} active={state.muted} onClick={() => void sendCallAction(token, state.muted ? "unmute" : "mute")}>
          {state.muted ? <MicOff/> : <Mic/>}
        </CallButton>
        <CallButton label={t("live.captions")} active={captions} onClick={() => useAssistantLive.setState({ captions: !captions })}><Captions /></CallButton>
      </>}
      <CallButton label={t("live.collapse")} onClick={collapse}><ChevronDown /></CallButton>
      <CallButton label={t(state.phase === "connecting" ? "common.cancel" : "live.end")} end onClick={() => void sendCallAction(token, "end")}><PhoneOff /></CallButton>
    </div>}
  </section>;
}
