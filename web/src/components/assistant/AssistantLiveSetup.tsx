import { useEffect, useState } from "react";
import { AssistantLiveVoice } from "./AssistantLiveVoice";
import { Phone, RefreshCw } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { cachedLiveModels, defaultLiveThinking, defaultLiveToolModel, fetchLiveModels, liveModelName, liveModels, livePrivacy, liveProfiles, liveProvider, liveProviderNames, liveProviders, liveThinkingLabel, liveThinkingLevels, type CallOptions, type LiveModel, type LiveProvider, type VoiceGroup } from "@/api/assistantLive";
import type { AssistantAppearance } from "@/lib/assistantAppearance";
import { appearanceVoice } from "@/lib/assistantLooks";
import { APIError, getAudioBindings, getAudioRuntime } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Dialog, DialogCancelButton, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { AppSelectContent, AppSelectItem } from "@/components/AppSelectContent";
import { AudioRuntimeInstallDialog } from "@/components/SessionAudioControls";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { useCanCall, useClientCapabilities } from "@/lib/clientCapabilities";
import { openSettings, useSettingsDialogStore } from "@/state/settingsDialogStore";
import { liveErrorKey, liveThinkingKey, saveCallOptions, savedCallOptions, startAssistantCall, useAssistantLive } from "@/state/assistantLiveStore";

function useLiveProfiles(token: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.liveProfiles(), queryFn: () => liveProfiles(token), enabled,
    staleTime: 0, refetchOnWindowFocus: false, retry: false,
  });
}

function useLiveModels(token: string, provider: LiveProvider, profileID: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.liveModels(provider, profileID),
    queryFn: ({ signal }) => fetchLiveModels(token, provider, profileID, signal),
    initialData: () => profileID ? cachedLiveModels(provider, profileID) : undefined,
    initialDataUpdatedAt: 0, staleTime: 5 * 60_000, refetchOnWindowFocus: false, retry: false,
    enabled: enabled && !!profileID,
  });
}

function availableVoices(groups: VoiceGroup[], supported?: string[]) {
  if (!supported) return groups;
  return groups.map(g => ({ ...g, names: g.names.filter(v => supported.includes(v)) })).filter(g => g.names.length);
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
  // The appearance editor can sample a voice without picking or saving a call model.
  const model = saved?.model ?? (provider === "openai" ? "gpt-live-1.2" : "gemini-live-1");
  const supported = profile && cachedLiveModels(provider, profile.id)?.find(m => m.id === model)?.voices;
  const voice = appearanceVoice(appearance, provider);
  return <div className="mb-3 w-full space-y-1.5">
    {providers.length > 1 && <div role="group" aria-label={t("live.profile")} className="flex rounded-full bg-interactive-hover p-0.5">
      {providers.map(id => <Button type="button" key={id} size="sm" variant="ghost" aria-pressed={id === provider}
        className="h-6 flex-1 px-1 text-xs hover:bg-interactive-hover aria-pressed:bg-background aria-pressed:shadow-sm dark:hover:bg-interactive-hover dark:aria-pressed:bg-interactive-pressed"
        onClick={() => setChoice(id)}>{liveProviderNames[id]}</Button>)}
    </div>}
    <AssistantLiveVoice key={provider} token={token} model={model} profileID={profile?.id ?? ""}
      groups={availableVoices(provider === "openai" ? data.openaiVoices : data.voices, supported)} voice={voice}
      unsupported={supported && !supported.includes(voice)}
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
    <ShellActionButton
      className="pudding-round-action gap-1.5 text-xs @[480px]:w-auto @[480px]:px-2"
      size="icon"
      aria-label={t("live.call")}
      onClick={dial}
    >
      <Phone className="size-4" /><span className="hidden @[480px]:inline">{t("live.call")}</span>
    </ShellActionButton>
    {setup && <CallSetup key={sessionID} token={token} sessionID={sessionID} direct={setup.mode === "dial"} options={setup.options} appearance={appearance} />}
  </>;
}

function CallSetup({ token, sessionID, direct, options, appearance }: {
  token: string; sessionID: string; direct: boolean; options?: CallOptions; appearance: AssistantAppearance;
}) {
  const { t, locale } = useI18n();
  // Retry the choices made for this call without replacing saved preferences before connection.
  const [saved] = useState(() => options ?? (sessionID ? savedCallOptions(sessionID) : undefined));
  type Draft = Omit<CallOptions, "profileID"> & { selectedModel?: LiveModel };
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [choice, setChoice] = useState(saved?.profileID ?? "");
  const settings = useSettingsDialogStore(s => s.open);
  const [saveError, setSaveError] = useState(false);
  const [auto, setAuto] = useState(direct && !!saved);
  const [install, setInstall] = useState<{ options: CallOptions; replaceOwner?: string }>();
  const profilesQuery = useLiveProfiles(token, !settings);
  const checkOwner = useClientCapabilities().voice && !!sessionID && !settings;
  const audio = useQuery({
    queryKey: queryKeys.audioBindings(), queryFn: () => getAudioBindings(token, sessionID),
    enabled: checkOwner, staleTime: 0, retry: false,
  });
  const profiles = profilesQuery.data?.profiles ?? [];
  const selected = choice ? profiles.find(p => p.id === choice) : profiles.length === 1 ? profiles[0] : undefined;
  const profileID = selected?.id ?? "";
  const provider = selected?.provider ?? "google";
  const catalog = useLiveModels(token, provider, profileID, !auto && !install && !settings);
  const previous = saved && liveProvider(saved.model) === provider ? saved : savedCallOptions(sessionID, provider);
  const draftKey = provider + "." + profileID;
  const draft: Draft = drafts[draftKey] ?? (previous?.profileID === profileID ? previous :
    { model: "", voice: "", thinkingLevel: defaultLiveThinking[provider] });
  const { model, voice } = draft;
  const update = (patch: Partial<Draft>) =>
    setDrafts(current => ({ ...current, [draftKey]: { ...draft, ...patch } }));
  const models = catalog.data?.map(m => m.id) ?? Object.keys(liveModels).filter(id => liveProvider(id) === provider);
  // Redial and an in-progress choice survive a transient catalog omission.
  if (model && !models.includes(model)) models.unshift(model);
  const capabilities = catalog.data?.find(m => m.id === model) ?? draft.selectedModel;
  const toolModels = profilesQuery.data?.openaiToolModels ?? [];
  const toolModel = provider === "openai" ? draft.toolModel ?? defaultLiveToolModel : undefined;
  const toolLevels = toolModels.find(m => m.id === toolModel)?.thinkingLevels;
  const levels: readonly CallOptions["thinkingLevel"][] = toolLevels ?? capabilities?.thinkingLevels ??
    (previous?.model === model && previous.thinkingLevel === "" ? [] : liveThinkingLevels[provider]);
  const thinkingLevel = levels.includes(draft.thinkingLevel) ? draft.thinkingLevel : levels.length ? defaultLiveThinking[provider] : "";
  const thinkingLabel = t(liveThinkingLabel(model));
  const effectiveVoice = voice || appearanceVoice(appearance, provider);
  const unsupportedVoice = capabilities?.voices && !capabilities.voices.includes(effectiveVoice);
  const groups = (provider === "openai" ? profilesQuery.data?.openaiVoices : profilesQuery.data?.voices) ?? [];
  const checkVAD = direct && !!profileID && !!sessionID && !settings;
  const vad = useQuery({
    queryKey: queryKeys.audioRuntime("live"), queryFn: () => getAudioRuntime(token, "live"),
    enabled: checkVAD, staleTime: 0, refetchOnWindowFocus: false, retry: false,
  });
  const replaceOwner = checkOwner ? audio.data?.bindings.inputOwner : undefined;
  const needsSetup = !profiles.length || !sessionID;
  const pending = profilesQuery.isFetching || (checkOwner && audio.isFetching) || (checkVAD && vad.isFetching);
  const error = profilesQuery.error ?? (checkOwner ? audio.error : null) ?? (checkVAD ? vad.error : null);
  const close = () => useAssistantLive.setState({ setup: null });
  useEffect(() => {
    if (!auto || settings || pending) return;
    setAuto(false);
    if (sessionID && saved && selected?.provider === liveProvider(saved.model) && !unsupportedVoice && !error && !replaceOwner) {
      if (vad.data?.installed) void startAssistantCall(token, sessionID, saved, effectiveVoice, locale);
      else setInstall({ options: saved });
    }
  }, [auto, settings, pending, error, saved, selected, replaceOwner, sessionID, token, vad.data?.installed, effectiveVoice, unsupportedVoice, locale]);

  if (install) return <AudioRuntimeInstallDialog
    open={!settings} token={token} profile="live"
    onOpenChange={open => { if (!open) close(); }}
    onInstalled={() => void startAssistantCall(token, sessionID, install.options, effectiveVoice, locale, install.replaceOwner)}
  />;

  return <Dialog open={!settings} onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md" {...(direct ? {} : { "aria-describedby": undefined })}>
      <DialogHeader>
        <DialogTitle>{t(direct ? "live.call" : "live.settings")}</DialogTitle>
        {direct && <DialogDescription>{selected && t(livePrivacy(provider), toolModel ? { toolModel: liveModelName(toolModel) } : undefined)}</DialogDescription>}
      </DialogHeader>
      {error ? <p role="alert">{t(liveErrorKey(error instanceof APIError ? error.code : undefined))}</p> : pending || auto ? <Spinner /> : needsSetup ?
        <p className="text-sm">{t(!profiles.length ? "live.noProfile" : "composer.noModel")}</p> : <>
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>{t("live.profile")}</span>
            <Select value={profileID} onValueChange={setChoice}>
              <SelectTrigger className="max-w-56" aria-label={t("live.profile")}><SelectValue placeholder={t("live.selectProfile")} /></SelectTrigger>
              <AppSelectContent>{profiles.map(profile => <AppSelectItem key={profile.id} value={profile.id}>
                {profile.name || liveProviderNames[profile.provider]}
              </AppSelectItem>)}</AppSelectContent>
            </Select>
          </div>
          {selected && <div className="space-y-1">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>{t("live.model")}</span>
              <div className="flex min-w-0 items-center gap-1">
                <Button type="button" variant="ghost" size="icon-sm" className="pudding-round-action" title={t("live.refreshModels")} aria-label={t("live.refreshModels")}
                  disabled={catalog.isFetching} onClick={() => void catalog.refetch()}>
                  <RefreshCw className={catalog.isFetching ? "animate-spin" : undefined} />
                </Button>
                <Select value={model} onValueChange={id => update({ model: id, selectedModel: catalog.data?.find(m => m.id === id) })}>
                  <SelectTrigger className="max-w-56" title={model ? liveModelName(model) : undefined} aria-label={t("live.model")}><SelectValue placeholder={t("live.selectModel")} /></SelectTrigger>
                  <AppSelectContent>{models.map(id =>
                    <AppSelectItem key={id} value={id}>{liveModelName(id)}</AppSelectItem>)}</AppSelectContent>
                </Select>
              </div>
            </div>
            {catalog.isError && <p role="status" className="text-xs text-muted-foreground">{t(catalog.data ? "picker.modelsRefreshFailed" : "live.fallbackModels")}</p>}
            {capabilities?.video === false && <p className="text-xs text-muted-foreground">{t("live.audioOnly")}</p>}
          </div>}
          {model && toolModel && toolModels.length > 0 && <div className="flex items-center justify-between gap-3 text-sm">
            <span>{t("live.toolModel")}</span>
            <Select value={toolModel} onValueChange={id => update({ toolModel: id })}>
              <SelectTrigger className="max-w-56" aria-label={t("live.toolModel")}><SelectValue /></SelectTrigger>
              <AppSelectContent>{toolModels.map(m =>
                <AppSelectItem key={m.id} value={m.id}>{liveModelName(m.id)}</AppSelectItem>)}</AppSelectContent>
            </Select>
          </div>}
          {model && levels.length > 0 && <div className="flex items-center justify-between gap-3 text-sm">
            <span>{thinkingLabel}</span>
            <Select value={thinkingLevel} onValueChange={level => update({ thinkingLevel: level as CallOptions["thinkingLevel"] })}>
              <SelectTrigger aria-label={thinkingLabel}><SelectValue /></SelectTrigger>
              <AppSelectContent>{levels.map(level =>
                <AppSelectItem key={level} value={level}>{t(liveThinkingKey(level))}</AppSelectItem>)}</AppSelectContent>
            </Select>
          </div>}
          {model && <AssistantLiveVoice key={model} token={token} profileID={profileID} model={model}
            groups={availableVoices(groups, capabilities?.voices)} unsupported={unsupportedVoice}
            voice={effectiveVoice} followAppearance={!voice} onChange={voice => update({ voice })} />}
          {saveError && <p role="alert">{t("live.saveError")}</p>}
          {direct && replaceOwner && <p className="text-sm text-warning">{t("live.recording")}</p>}
        </>}
      <DialogFooter>
        <DialogCancelButton onClick={close}>{t("common.cancel")}</DialogCancelButton>
        {error ? <Button onClick={() => { if (checkOwner) void audio.refetch(); if (checkVAD) void vad.refetch(); void profilesQuery.refetch(); }}>{t("common.retry")}</Button> :
          !pending && needsSetup ? <Button onClick={() => { setAuto(false); openSettings("model"); }}>{t("live.configure")}</Button> :
          <Button disabled={pending || needsSetup || !profileID || !model || unsupportedVoice || auto} onClick={() => {
            if (!profileID || !sessionID || !model || unsupportedVoice) return;
            const options = { profileID, model, toolModel, voice, thinkingLevel };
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
