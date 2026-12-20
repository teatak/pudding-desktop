import { useEffect, useRef, type CSSProperties, type ReactNode, type Ref } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AudioLines, Captions, ChevronDown, Info, LoaderCircle, Mic, MicOff, MonitorUp, Phone, PhoneOff, ScreenShareOff, Square, Video, VideoOff } from "lucide-react";
import type { AssistantAppearance } from "@/api/assistant";
import { liveModels, livePrivacy, liveProvider, type LiveState } from "@/api/assistantLive";
import { queryKeys } from "@/api/queryKeys";
import { useAssistantTasks } from "@/hooks/useAssistantTasks";
import { AppTooltip } from "@/components/AppTooltip";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { desktopBridge, openDesktopPermissionSettings } from "@/lib/desktopBridge";
import { toast } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { callDuration, closeAssistantCall, liveErrorKey, liveThinkingKey, sendCallAction, useAssistantLive, type AssistantCall } from "@/state/assistantLiveStore";
import { openSettings } from "@/state/settingsDialogStore";
import { AssistantAvatar } from "./AssistantAvatar";
import { AssistantLiveActivity } from "./AssistantLiveActivity";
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
  const recordingFailed = useAssistantLive(s => s.call?.state.audioDiagnostics === "failed");
  const videoError = useAssistantLive(s => s.view.error);
  useEffect(() => {
    if (videoError) toast.error(t(videoError === "camera" ? "live.cameraError" : "live.screenError"), {
      action: {
        label: t("settings.permissions.openSettings"),
        onClick: () => void openDesktopPermissionSettings(videoError === "camera" ? "camera" : "screenRecording"),
      },
    });
  }, [videoError, t]);
  useEffect(() => {
    if (recordingFailed) toast.error(t("live.recordingFailed"));
  }, [recordingFailed, t]);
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
        toast.success(t("live.ended"), {
          className: "pudding-live-ended-toast",
          action: {
            label: t("live.review"),
            onClick: () => void navigate({ to: "/", search: { view: "assistant" } }),
          },
        });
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
  if (state.muted) return "live.muted";
  if (state.speaking) return "live.speaking";
  return state.thinking ? "transcript.thinking" : "live.listening";
};

const callLevel = (state: LiveState) => state.phase === "connected" ? Math.min(1, state.level * 6) : 0;

function ribbon(color: string, curve: (offset: number) => string) {
  return <g stroke={color}>
    <path d={curve(5)} strokeWidth={11} opacity={0.7} style={{ filter: "blur(5px)" }} />
    <path d={curve(3)} strokeWidth={3.5} opacity={0.6} style={{ filter: "blur(2px)" }} />
    {Array.from({ length: 10 }, (_, i) => (
      <path key={i} d={curve(i)} strokeWidth={1.2 - i * 0.07} opacity={0.78 - i * 0.072} />
    ))}
  </g>;
}

// The ribbons drift independently. Only the glass sphere responds to audio levels.
const voiceAurora = <svg viewBox="0 0 100 100" className="size-full" fill="none">
  {ribbon("#38ffe0", i => `M -16 ${88 + i} C ${10 + i} ${56 + i} ${23 - i} ${10 + i} ${60 - i} ${35 + i} S ${91 - i} ${54 - i * 2} 117 ${-16 + i}`)}
  {ribbon("#c35af9", i => `M ${36 + i} -19 C ${-27 + i * 3} ${65 - i * 3} ${112 - i * 2} ${24 + i} ${80 - i * 2} ${65 + i} S ${22 + i * 2} ${54 + i * 3} 12 124`)}
  {ribbon("#7badff", i => `M -16 ${25 + i} C ${51 - i} ${8 + i} ${i} ${106 - i * 3} ${45 + i} ${72 - i} S ${82 - i} ${26 + i * 2} 119 ${76 - i * 2}`)}
  <g fill="white" opacity={0.65}>
    {Array.from({ length: 33 }, (_, i) => (
      <circle key={i} cx={i * 29 % 101} cy={(11 + 7 * i * i) % 97} opacity={0.24 + i % 3 * 0.32} r={0.26 + i % 4 * 0.09} />
    ))}
  </g>
</svg>;

function CallAvatar({ call, appearance, compact = false }: {
  call: AssistantCall; appearance?: AssistantAppearance; compact?: boolean;
}) {
  if (call.options.voice) {
    const live = !compact && call.state.phase === "connected" && (!call.state.muted || call.state.speaking);
    return <span aria-hidden="true" data-call-avatar="abstract"
      data-live={live || undefined}
      className={cn("assistant-voice-orb relative shrink-0 overflow-hidden rounded-full", compact ? "size-5" : "size-[clamp(76px,14vh,104px)]")}
      style={{ "--voice-level": Math.sqrt(callLevel(call.state)) } as CSSProperties}>
      {voiceAurora}
      <span className="assistant-voice-glass" />
    </span>;
  }
  if (compact) return <AssistantAvatar appearance={appearance} className="size-5" />;
  const failed = call.state.phase === "failed";
  const thinking = call.state.phase !== "connected" || (call.state.thinking && !call.state.speaking && !call.state.muted);
  return <AssistantAvatar animated={!failed} appearance={appearance} className="size-full"
    mood={failed ? "error" : thinking ? "thinking" : "idle"} />;
}

export function CompactCall({ token, appearance }: CallProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const call = useAssistantLive(s => s.call);
  const source = useAssistantLive(s => s.view.source);
  if (!call) return null;
  const { state } = call;
  const connected = state.phase === "connected";
  if (state.phase === "summarizing") return <span role="status" className="px-2 text-xs text-muted-foreground">{t("live.summarizing")}</span>;
  const expand = () => {
    useAssistantLive.setState({ compact: false });
    void navigate({ to: "/", search: { view: "assistant" } });
  };
  return <div data-compact-call className="no-drag-region flex h-8 shrink-0 items-center gap-0.5 rounded-full border bg-muted/60 px-1">
    <Button variant="ghost" size="sm" onClick={expand} aria-label={t("live.expand")} title={t(statusKey(state))}
      className="gap-1.5 rounded-full px-1.5 text-xs font-medium tabular-nums">
      <CallAvatar call={call} appearance={appearance} compact />
      {state.audioDiagnostics === "recording" && <span role="img" aria-label={t("live.diagnosticRecording")} title={t("live.diagnosticRecording")} className="size-2 rounded-full bg-destructive" />}
      {connected ? callDuration(state.seconds) : t(statusKey(state))}
    </Button>
    {source && <Button variant="ghost" size="icon-sm" className="rounded-full text-success" aria-label={t("live.stopSharing")}
      title={t("live.stopSharing")} onClick={() => call.video.stop()}>
      {source === "camera" ? <VideoOff /> : <ScreenShareOff />}
    </Button>}
    {connected && <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label={t(state.muted ? "live.unmute" : "live.mute")}
      onClick={() => void sendCallAction(token, state.muted ? "unmute" : "mute")}>
      {state.muted ? <MicOff className="text-destructive"/> : <Mic />}
    </Button>}
    <Button variant="ghost" size="icon-sm" aria-label={t("live.end")} className="rounded-full text-destructive hover:text-destructive"
      onClick={() => void sendCallAction(token, "end")}><PhoneOff /></Button>
  </div>;
}

function Wave({ level }: { level: number }) {
  return <div aria-hidden className="flex h-16 items-center gap-1 text-success">
    {[0.2, 0.45, 0.3, 0.83, 0.56, 1, 0.4].map(weight => <i key={weight}
      style={{ height: 3 + Math.round(weight * level * 53) }}
      className="w-[3px] rounded-full bg-current motion-safe:transition-[height] motion-safe:duration-100" />)}
  </div>;
}

function CallButton({ children, label, active, end, onClick, disabled }: {
  children: ReactNode; label: string; active?: boolean; end?: boolean; onClick: () => void; disabled?: boolean;
}) {
  return <button type="button" aria-pressed={active} onClick={onClick} disabled={disabled}
    className="group flex min-w-0 flex-col items-center gap-2 rounded-lg text-center text-xs font-medium wrap-anywhere disabled:opacity-50">
    <span className={cn("grid size-12 place-items-center rounded-full bg-muted group-hover:brightness-95 dark:group-hover:brightness-125 [&_svg]:size-5",
      active && "bg-foreground text-background", end && "bg-destructive text-white")}>{children}</span>
    <span>{label}</span>
  </button>;
}

function SharedView({ call }: { call: AssistantCall }) {
  const { t } = useI18n();
  const { stream, source } = useAssistantLive(s => s.view);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const player = ref.current;
    if (!player || !stream) return;
    player.srcObject = stream;
    return () => { player.srcObject = null; };
  }, [stream]);
  if (!stream) return null;
  return <div className="relative mb-2 aspect-video h-[clamp(88px,21vh,176px)] max-w-full shrink-0 overflow-hidden rounded-2xl border bg-black shadow-sm">
    <video ref={ref} aria-label={t(source === "camera" ? "live.camera" : "live.shareScreen")} autoPlay playsInline muted
      className={cn("size-full object-contain", source === "camera" && "-scale-x-100")} />
    <button type="button" className="absolute right-2 bottom-2 flex h-6 items-center gap-1.5 rounded-full bg-black/70 px-2.5 text-xs font-medium text-white hover:bg-black/90"
      onClick={() => call.video.stop()}><Square className="size-2.5 fill-current" />{t("live.stopSharing")}</button>
  </div>;
}

function VideoControls({ call }: { call: AssistantCall }) {
  const { t } = useI18n();
  const { source, pending } = useAssistantLive(s => s.view);
  return <>{(["camera", "screen"] as const).map(kind =>
    <CallButton key={kind} label={t(kind === "camera" ? "live.camera" : "live.shareScreen")}
      active={source === kind} disabled={!!pending && source !== kind && pending !== kind}
      onClick={() => void call.video.toggle(kind, call.state)}>
      {pending === kind ? <LoaderCircle className="animate-spin" /> : kind === "camera" ? <Video /> : <MonitorUp />}
    </CallButton>)}</>;
}

export function LiveTasks({ token, sessionID, turnIDs }: { token: string; sessionID: string; turnIDs: string[] }) {
  const tasks = useAssistantTasks(token, sessionID);
  const relevant = tasks.data?.tasks.filter(task => turnIDs.includes(task.sourceTurnID)) ?? [];
  if (!relevant.length && !tasks.isError) return null;
  return <div className="mx-auto w-full max-w-md text-left">
    <AssistantTaskList token={token} tasks={relevant} error={tasks.isError} onRetry={() => void tasks.refetch()} />
  </div>;
}

export function AssistantLivePanel({ token, appearance, previewRef }: CallProps & { previewRef?: Ref<HTMLDivElement> }) {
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
    {connected && <div ref={previewRef} data-live-preview={sessionID}
      className="pointer-events-none absolute top-4 right-4 bottom-4 flex w-[calc(var(--pudding-activity-rail-wide-width)-1rem)] flex-col gap-3" />}
    <div className="flex h-10 shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
      <Phone className="size-3.5"/>{callDuration(state.seconds)}
      {state.audioDiagnostics === "recording" && <span className="flex items-center gap-1.5 text-destructive">
        <span className="size-2 rounded-full bg-current" />{t("live.diagnosticRecording")}
      </span>}
      <AppTooltip content={[liveModels[options.model], liveProvider(options.model) === "google" && `${t("live.thinkingLevel")} ${t(liveThinkingKey(options.thinkingLevel))}`, call.voice, options.profileID, t(livePrivacy(options.model))].filter(Boolean).join(" · ")}>
        <button aria-label={t("live.settings")}><Info className="size-3.5" /></button>
      </AppTooltip>
    </div>
    <div className="flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto text-center">
      <div className="my-auto grid w-full max-w-lg shrink-0 grid-cols-1 place-items-center gap-4 py-5 [@media(max-height:640px)]:gap-1 [@media(max-height:640px)]:py-0">
        <div className="flex items-center gap-4">
          <Wave level={level} />
          <div className="flex size-[clamp(96px,21vh,156px)] shrink-0 items-center justify-center">
            <CallAvatar call={call} appearance={appearance} />
          </div>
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
          <div className="selectable-text grid h-28 w-full content-start gap-2 wrap-anywhere [@media(max-height:580px)]:h-14">
            {captions && <>
              <p className="flex h-10 flex-col justify-end overflow-hidden text-sm leading-5 text-muted-foreground [@media(max-height:580px)]:h-5"><span className="shrink-0">{state.user}</span></p>
              <p className="flex h-14 flex-col justify-end overflow-hidden text-lg leading-7 [@media(max-height:580px)]:h-7"><span className="shrink-0">{state.answer}</span></p>
            </>}
          </div>
          <AssistantLiveActivity key={state.id} token={token} sessionID={sessionID} state={state} />
        </>}
      </div>
    </div>
    {connected && state.video && <SharedView call={call} />}
    {!failed && <div className={cn("grid w-full shrink-0 auto-cols-fr grid-flow-col items-start gap-1 pt-3 pb-[clamp(12px,5vh,48px)]",
      connected && state.video ? "max-w-lg" : "max-w-sm")}>
      {connected && <>
        <CallButton label={t(state.muted ? "live.unmute" : "live.mute")} active={state.muted} onClick={() => void sendCallAction(token, state.muted ? "unmute" : "mute")}>
          {state.muted ? <MicOff/> : <Mic/>}
        </CallButton>
        {state.video && <VideoControls call={call} />}
        <CallButton label={t("live.captions")} active={captions} onClick={() => useAssistantLive.setState({ captions: !captions })}><Captions /></CallButton>
      </>}
      <CallButton label={t("live.collapse")} onClick={collapse}><ChevronDown /></CallButton>
      <CallButton label={t(state.phase === "connecting" ? "common.cancel" : "live.end")} end onClick={() => void sendCallAction(token, "end")}><PhoneOff /></CallButton>
    </div>}
  </section>;
}
