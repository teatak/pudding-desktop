import { useEffect, useState } from "react";
import { AssistantLiveVoice } from "./AssistantLiveVoice";
import { Phone } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { defaultLiveThinking, liveModels, livePrivacy, liveProfiles, liveProvider, liveProviderNames, liveProviders, liveThinkingLabel, liveThinkingLevels, type CallOptions, type LiveProvider } from "@/api/assistantLive";
import type { AssistantAppearance } from "@/lib/assistantAppearance";
import { appearanceVoice } from "@/lib/assistantLooks";
import { APIError, getAudioBindings, getAudioRuntime } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Dialog, DialogCancelButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { AppSelectContent, AppSelectItem } from "@/components/AppSelectContent";
import { AudioRuntimeInstallDialog } from "@/components/SessionAudioControls";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { useCanCall } from "@/lib/clientCapabilities";
import { openSettings, useSettingsDialogStore } from "@/state/settingsDialogStore";
import { liveErrorKey, liveThinkingKey, saveCallOptions, savedCallOptions, startAssistantCall, useAssistantLive } from "@/state/assistantLiveStore";

function useLiveProfiles(token: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.liveProfiles(), queryFn: () => liveProfiles(token), enabled,
    staleTime: 0, refetchOnWindowFocus: false, retry: false,
  });
}

function defaultModel(provider: LiveProvider) {
  return provider === "openai" ? "gpt-live-1.2" : "gemini-live-1";
}

export function AssistantAppearanceVoice({ token, sessionID, appearance, onChange }: {
  token: string; sessionID?: string; appearance: AssistantAppearance; onChange: (appearance: AssistantAppearance) => void;
}) {
  const { t } = useI18n();
  const { data, error } = useLiveProfiles(token);
  const [choice, setChoice] = useState<LiveProvider>();
  if (error) return <p className="mb-3 text-xs text-destructive" role="alert">{t(liveErrorKey(error instanceof APIError ? error.code : undefined, "live.previewFailed"))}</p>;
  if (!data) return <Spinner />;
  const active = sessionID ? savedCallOptions(sessionID) : undefined;
  const providers = liveProviders.filter(id => data.profiles.some(p => p.provider === id));
  const selected = choice ?? (active && liveProvider(active.model));
  const provider = selected && providers.includes(selected) ? selected : providers[0] ?? "google";
  const saved = sessionID ? savedCallOptions(sessionID, provider) : undefined;
  const profiles = data.profiles.filter(p => p.provider === provider);
  const profile = profiles.find(p => p.id === saved?.profileID) ?? profiles[0];
  return <div className="mb-3 w-full space-y-1.5">
    {providers.length > 1 && <div role="group" aria-label={t("live.profile")} className="flex rounded-lg bg-muted p-0.5">
      {providers.map(id => <Button type="button" key={id} size="sm" variant="ghost" aria-pressed={id === provider}
        className="h-6 flex-1 px-1 text-xs aria-pressed:bg-background aria-pressed:shadow-sm"
        onClick={() => setChoice(id)}>{liveProviderNames[id]}</Button>)}
    </div>}
    <AssistantLiveVoice key={provider} token={token} model={saved?.model ?? defaultModel(provider)} profileID={profile?.id ?? ""}
      groups={provider === "openai" ? data.openaiVoices : data.voices} voice={appearanceVoice(appearance, provider)}
      onChange={voice => onChange({ ...appearance, [provider === "openai" ? "openaiVoice" : "voice"]: voice })} />
    {!profile && <p className="text-xs text-muted-foreground">{t("live.noProfile")}</p>}
    {saved?.voice && <p className="text-xs text-muted-foreground">{t("live.fixedVoice", { voice: saved.voice })}</p>}
  </div>;
}

export function AssistantLiveEntry({ token, sessionID, appearance }: { token: string; sessionID: string; appearance: AssistantAppearance }) {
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
    {setup && <CallSetup key={sessionID} token={token} sessionID={sessionID} direct={setup.mode === "dial"} options={setup.options} appearance={appearance} />}
  </>;
}

function CallSetup({ token, sessionID, direct, options, appearance }: {
  token: string; sessionID: string; direct: boolean; options?: CallOptions; appearance: AssistantAppearance;
}) {
  const { t, locale } = useI18n();
  // Retry the choices made for this call without replacing saved preferences before connection.
  const [saved] = useState(() => options ?? (sessionID ? savedCallOptions(sessionID) : undefined));
  const [drafts, setDrafts] = useState(() => {
    const draft = (provider: LiveProvider): Omit<CallOptions, "profileID"> => {
      if (saved && liveProvider(saved.model) === provider) return saved;
      return savedCallOptions(sessionID, provider) ?? { model: defaultModel(provider), voice: "", thinkingLevel: defaultLiveThinking[provider] };
    };
    return { google: draft("google"), openai: draft("openai") };
  });
  const [choice, setChoice] = useState(saved?.profileID ?? "");
  const settings = useSettingsDialogStore(s => s.open);
  const [saveError, setSaveError] = useState(false);
  const [auto, setAuto] = useState(direct && !!saved);
  const [install, setInstall] = useState<{ options: CallOptions; replaceOwner?: string }>();
  const profilesQuery = useLiveProfiles(token, !settings);
  const audio = useQuery({
    queryKey: queryKeys.audioBindings(), queryFn: () => getAudioBindings(token, sessionID),
    enabled: !!sessionID && !settings, staleTime: 0, retry: false,
  });
  const profiles = profilesQuery.data?.profiles ?? [];
  const selected = choice ? profiles.find(p => p.id === choice) : profiles.find(p => p.provider === "google") ?? profiles[0];
  const profileID = selected?.id;
  const provider = selected?.provider ?? (saved ? liveProvider(saved.model) : "google");
  const { model, voice, thinkingLevel } = drafts[provider];
  const thinkingLabel = t(liveThinkingLabel(model));
  const update = (patch: Partial<Omit<CallOptions, "profileID">>) =>
    setDrafts(previous => ({ ...previous, [provider]: { ...previous[provider], ...patch } }));
  const effectiveVoice = voice || appearanceVoice(appearance, provider);
  const models = Object.entries(liveModels).filter(([id]) => liveProvider(id as CallOptions["model"]) === provider);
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
    if (sessionID && saved && selected?.provider === liveProvider(saved.model) && !error && !replaceOwner) {
      if (vad.data?.installed) void startAssistantCall(token, sessionID, saved, effectiveVoice, locale);
      else setInstall({ options: saved });
    }
  }, [auto, settings, pending, error, saved, selected, replaceOwner, sessionID, token, vad.data?.installed, effectiveVoice, locale]);

  if (install) return <AudioRuntimeInstallDialog
    open={!settings} token={token} profile="live"
    onOpenChange={open => { if (!open) close(); }}
    onInstalled={() => void startAssistantCall(token, sessionID, install.options, effectiveVoice, locale, install.replaceOwner)}
  />;

  return <Dialog open={!settings} onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t(direct ? "live.call" : "live.settings")}</DialogTitle>
        <DialogDescription>{selected && t(livePrivacy(model))}</DialogDescription>
      </DialogHeader>
      {error ? <p role="alert">{t(liveErrorKey(error instanceof APIError ? error.code : undefined))}</p> : pending || auto ? <Spinner /> : needsSetup ?
        <p className="text-sm">{t(!profiles.length ? "live.noProfile" : "composer.noModel")}</p> : <>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{t("live.profile")}</span>
            <Select value={profileID ?? ""} onValueChange={setChoice}>
              <SelectTrigger className="max-w-56" aria-label={t("live.profile")}><SelectValue placeholder={t("live.profile")} /></SelectTrigger>
              <AppSelectContent>{profiles.map(profile => <AppSelectItem key={profile.id} value={profile.id}>
                {profile.name || liveProviderNames[profile.provider]}
              </AppSelectItem>)}</AppSelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{t("live.model")}</span>
            {models.length === 1 ? <span>{liveModels[model]}</span> : <Select value={model} onValueChange={id => update({ model: id as CallOptions["model"] })}>
              <SelectTrigger aria-label={t("live.model")}><SelectValue /></SelectTrigger>
              <AppSelectContent>{models.map(([id,name]) =>
                <AppSelectItem key={id} value={id}>{name}</AppSelectItem>)}</AppSelectContent>
            </Select>}
          </div>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{thinkingLabel}</span>
            <Select value={thinkingLevel} onValueChange={level => update({ thinkingLevel: level as CallOptions["thinkingLevel"] })}>
              <SelectTrigger aria-label={thinkingLabel}><SelectValue /></SelectTrigger>
              <AppSelectContent>{liveThinkingLevels[provider].map(level =>
                <AppSelectItem key={level} value={level}>{t(liveThinkingKey(level))}</AppSelectItem>)}</AppSelectContent>
            </Select>
          </div>
          <AssistantLiveVoice key={provider} token={token} profileID={profileID ?? ""} model={model}
            groups={(provider === "openai" ? profilesQuery.data?.openaiVoices : profilesQuery.data?.voices) ?? []}
            voice={effectiveVoice} followAppearance={!voice} onChange={voice => update({ voice })} />
          {saveError && <p role="alert">{t("live.saveError")}</p>}
          {direct && replaceOwner && <p className="text-sm text-warning">{t("live.recording")}</p>}
        </>}
      <DialogFooter>
        <DialogCancelButton onClick={close}>{t("common.cancel")}</DialogCancelButton>
        {error ? <Button onClick={() => { if (sessionID) void audio.refetch(); if (checkVAD) void vad.refetch(); void profilesQuery.refetch(); }}>{t("common.retry")}</Button> :
          !pending && needsSetup ? <Button onClick={() => { setAuto(false); openSettings("model"); }}>{t("live.configure")}</Button> :
          <Button disabled={pending || needsSetup || !profileID || auto} onClick={() => {
            if (!profileID || !sessionID) return;
            const options = { profileID, model, voice, thinkingLevel };
            if (direct && !vad.data?.installed) setInstall({ options, replaceOwner });
            else if (direct) void startAssistantCall(token, sessionID, options, effectiveVoice, locale, replaceOwner);
            else {
              try { saveCallOptions(sessionID, options); close(); }
              catch { setSaveError(true); }
            }
          }}>{t(!direct ? "common.save" : replaceOwner ? "live.replace" : "live.start")}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
