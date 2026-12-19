import { useEffect, useState } from "react";
import { AssistantLiveVoice } from "./AssistantLiveVoice";
import { Phone } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { liveModels, liveProfiles, type CallOptions } from "@/api/assistantLive";
import { APIError, getAudioBindings, getAudioRuntime } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Dialog, DialogCancelButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { AppSelectContent, AppSelectItem } from "@/components/AppSelectContent";
import { AudioRuntimeInstallDialog } from "@/components/SessionAudioControls";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { desktopBridge } from "@/lib/desktopBridge";
import { openSettings, useSettingsDialogStore } from "@/state/settingsDialogStore";
import { liveErrorKey, saveCallOptions, savedCallOptions, startAssistantCall, useAssistantLive } from "@/state/assistantLiveStore";

export function useCanCall() {
  const capabilities = useClientCapabilities();
  return capabilities.voice && capabilities.nativeActions && Boolean(desktopBridge()) && /^Mac/.test(navigator.platform);
}

export function AssistantLiveEntry({ token, sessionID }: { token: string; sessionID: string }) {
  const { t } = useI18n();
  const enabled = useCanCall();
  const active = useAssistantLive(s => !!s.call);
  const setup = useAssistantLive(s => s.setup);
  if (!enabled || active) return null;
  const dial = () => useAssistantLive.setState({ setup: { mode: "dial" } });
  return <>
    <Button className="no-drag-region gap-1.5 px-2 text-xs" size="sm" variant="ghost" aria-label={t("live.call")} onClick={dial}>
      <Phone className="size-4" /><span className="hidden @[480px]:inline">{t("live.call")}</span>
    </Button>
    {setup && <CallSetup key={sessionID} token={token} sessionID={sessionID} direct={setup.mode === "dial"} options={setup.options} />}
  </>;
}

function CallSetup({ token, sessionID, direct, options }: {
  token: string; sessionID: string; direct: boolean; options?: CallOptions;
}) {
  const { t } = useI18n();
  // Retry the choices made for this call without replacing saved preferences before connection.
  const [saved] = useState(() => options ?? (sessionID ? savedCallOptions(sessionID) : undefined));
  const [model, setModel] = useState<CallOptions["model"]>(saved?.model ?? "gemini-live-1");
  const [history, setHistory] = useState(saved?.history ?? true);
  const [voice, setVoice] = useState(saved?.voice ?? "");
  const [keepNotes, setKeepNotes] = useState(saved?.keepNotes ?? true);
  const [choice, setChoice] = useState(saved?.profileID ?? "");
  const settings = useSettingsDialogStore(s => s.open);
  const [saveError, setSaveError] = useState(false);
  const [auto, setAuto] = useState(direct && !!saved);
  const [install, setInstall] = useState<{ options: CallOptions; replaceOwner?: string }>();
  const profilesQuery = useQuery({
    queryKey: queryKeys.liveProfiles(), queryFn: () => liveProfiles(token), enabled: !settings,
    staleTime: 0, refetchOnWindowFocus: false, retry: false,
  });
  const audio = useQuery({
    queryKey: queryKeys.audioBindings(), queryFn: () => getAudioBindings(token, sessionID),
    enabled: !!sessionID && !settings, staleTime: 0, retry: false,
  });
  const profiles = profilesQuery.data?.profiles ?? [];
  const selected = profiles.find(profile => profile.id === choice);
  const profileID = selected?.id ?? (!choice ? profiles[0]?.id : undefined);
  const checkVAD = direct && !!profileID && !!sessionID && !settings;
  const vad = useQuery({
    queryKey: queryKeys.audioRuntime("live"), queryFn: () => getAudioRuntime(token, "live"),
    enabled: checkVAD, staleTime: 0, refetchOnWindowFocus: false, retry: false,
  });
  const replaceOwner = audio.data?.bindings.inputOwner;
  const needsSetup = !profiles.length || !sessionID;
  const pending = profilesQuery.isFetching || (!!sessionID && audio.isFetching) || (checkVAD && vad.isFetching);
  const error = profilesQuery.error ?? (sessionID ? audio.error : null) ?? (checkVAD ? vad.error : null);
  const close = () => useAssistantLive.setState({ setup: null });
  useEffect(() => {
    if (!auto || settings || pending) return;
    setAuto(false);
    if (sessionID && saved && selected && !error && !replaceOwner) {
      if (vad.data?.installed) void startAssistantCall(token, sessionID, saved);
      else setInstall({ options: saved });
    }
  }, [auto, settings, pending, error, saved, selected, replaceOwner, sessionID, token, vad.data?.installed]);

  if (install) return <AudioRuntimeInstallDialog
    open={!settings} token={token} profile="live"
    onOpenChange={open => { if (!open) close(); }}
    onInstalled={() => void startAssistantCall(token, sessionID, install.options, install.replaceOwner)}
  />;

  return <Dialog open={!settings} onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t(direct ? "live.call" : "live.settings")}</DialogTitle>
        <DialogDescription>{t("live.privacy")}</DialogDescription>
      </DialogHeader>
      {error ? <p role="alert">{t(liveErrorKey(error instanceof APIError ? error.code : undefined))}</p> : pending || auto ? <Spinner /> : needsSetup ?
        <p className="text-sm">{t(!profiles.length ? "live.noProfile" : "composer.noModel")}</p> : <>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{t("live.profile")}</span>
            <Select value={profileID ?? ""} onValueChange={setChoice}>
              <SelectTrigger className="max-w-56" aria-label="Google"><SelectValue placeholder={t("live.profile")} /></SelectTrigger>
              <AppSelectContent>{profiles.map(profile => <AppSelectItem key={profile.id} value={profile.id}>
                {profile.name || profile.id}
              </AppSelectItem>)}</AppSelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{t("live.model")}</span>
            <Select value={model} onValueChange={id => setModel(id as CallOptions["model"])}>
              <SelectTrigger aria-label={t("live.model")}><SelectValue /></SelectTrigger>
              <AppSelectContent>{Object.entries(liveModels).map(([id,name]) =>
                <AppSelectItem key={id} value={id}>{name}</AppSelectItem>)}</AppSelectContent>
            </Select>
          </div>
          <AssistantLiveVoice token={token} profileID={profileID ?? ""} model={model} groups={profilesQuery.data?.voices ?? []}
            voice={voice} onChange={setVoice} />
          <div className="flex items-center justify-between gap-3 border-t pt-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">{t("live.history")}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("live.historyHint")}</p>
            </div>
            <Switch aria-label={t("live.history")} checked={history} onCheckedChange={setHistory} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">{t("live.keepNotes")}</p>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("live.keepNotesHint")}</p>
            </div>
            <Switch aria-label={t("live.keepNotes")} checked={keepNotes} onCheckedChange={setKeepNotes} />
          </div>
          {saveError && <p role="alert">{t("live.saveError")}</p>}
          {direct && replaceOwner && <p className="text-sm text-warning">{t("live.recording")}</p>}
        </>}
      <DialogFooter>
        <DialogCancelButton onClick={close}>{t("common.cancel")}</DialogCancelButton>
        {error ? <Button onClick={() => { if (sessionID) void audio.refetch(); if (checkVAD) void vad.refetch(); void profilesQuery.refetch(); }}>{t("common.retry")}</Button> :
          !pending && needsSetup ? <Button onClick={() => { setAuto(false); openSettings("model"); }}>{t("live.configure")}</Button> :
          <Button disabled={pending || needsSetup || !profileID || auto} onClick={() => {
            if (!profileID || !sessionID) return;
            const options = { profileID, history, model, voice, keepNotes };
            if (direct && !vad.data?.installed) setInstall({ options, replaceOwner });
            else if (direct) void startAssistantCall(token, sessionID, options, replaceOwner);
            else {
              try { saveCallOptions(sessionID, options); close(); }
              catch { setSaveError(true); }
            }
          }}>{t(!direct ? "common.save" : replaceOwner ? "live.replace" : "live.start")}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
