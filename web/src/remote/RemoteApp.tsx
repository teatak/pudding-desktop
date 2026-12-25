import { discardPageDraft, usePageDrafts } from "@/studio/page/drafts";
import { discardSheetDraft, useSheetDrafts } from "@/studio/sheetDrafts";
import { useStudioTabsStore } from "@/state/studioTabsStore";
import { clearProjectFileDrafts } from "@/state/projectFileDrafts";
import { clearFilePreviews } from "@/state/filePreviewStore";
import { App } from "@/App";
import { PairPage } from "./PairPage";
import { Ellipsis } from "@/components/icons";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { queryKeys } from "@/api/queryKeys";
import { AppToaster } from "@/components/AppToaster";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAppSearch } from "@/hooks/useAppSearch";
import { useAssistant } from "@/hooks/useAssistant";
import { useHasHoverInput } from "@/hooks/use-hover-input";
import { useI18n, setLocale, type Locale } from "@/i18n";
import { setTheme, useTheme, type Theme } from "@/theme/theme";
import { browserCapabilities, ClientCapabilitiesContext } from "@/lib/clientCapabilities";
import { refreshLatestTurns } from "@/components/transcript/useTranscriptTurns";
import { useInputFlowStore } from "@/state/inputFlowStore";
import { useDraftStore } from "@/state/draftStore";
import { useSessionDraftStore } from "@/state/sessionDraftStore";
import { useOverlayStore } from "@/state/overlayStore";
import { logoutRemote, remoteRequest, remoteConfig, remoteIdentity, RemoteError, RemoteProtocolError } from "./client";
import { type RemoteMode } from "./protocol";

function BrowserOptions({ onSignOut, signingOut }: { onSignOut?: () => void; signingOut: boolean }) {
  const { t, locale } = useI18n();
  const { theme } = useTheme();
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button data-remote-menu className="pudding-round-action size-11" variant="ghost" size="icon" aria-label={t("remote.browserOptions")}><Ellipsis className="size-5" /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-48">
      <DropdownMenuLabel>{t("language.label")}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={locale} onValueChange={value => setLocale(value as Locale)}>
        <DropdownMenuRadioItem value="en">English</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="zh-CN">简体中文</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="zh-TW">繁體中文</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>{t("settings.general.appearance")}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuRadioGroup value={theme} onValueChange={value => setTheme(value as Theme)}>
            {(["light", "dark", "system"] as const).map(value => <DropdownMenuRadioItem key={value} value={value}>{t(`theme.${value}`)}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {onSignOut ? <><DropdownMenuSeparator /><DropdownMenuItem data-remote-sign-out disabled={signingOut} onSelect={onSignOut}>{t("remote.signOut")}</DropdownMenuItem></> : null}
    </DropdownMenuContent>
  </DropdownMenu>;
}


export function RemoteApp({ desktopID, initialCode }: { desktopID: string; initialCode: string }) {
  const { t } = useI18n();
  const hasHoverInput = useHasHoverInput();
  useEffect(() => {
    const viewport = window.visualViewport;
    if (hasHoverInput || !viewport) return;
    const style = document.documentElement.style;
    const clear = () => {
      style.removeProperty("--remote-viewport-height");
      style.removeProperty("--remote-viewport-top");
    };
    const sync = () => {
      if (viewport.scale !== 1) return clear();
      style.setProperty("--remote-viewport-height", `${viewport.height}px`);
      style.setProperty("--remote-viewport-top", `${viewport.offsetTop}px`);
    };
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
      clear();
    };
  }, [hasHoverInput]);
  const route = useAppSearch();
  const queryClient = useQueryClient();
  const logout = useMutation({ mutationFn: () => logoutRemote(desktopID), onSuccess: () => window.dispatchEvent(new Event("pudding-remote-auth-expired")) });
  const [mode, setMode] = useState<RemoteMode>();
  const [identity, setIdentity] = useState<z.infer<typeof remoteIdentity>>();
  const authenticated = Boolean(identity);
  const capabilities = useMemo(() => browserCapabilities(identity, hasHoverInput), [identity, hasHoverInput]);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const assistantProfile = useAssistant("", authenticated && !checking && !error && route.view === "assistant");
  const sessionID = route.view === "assistant" ? assistantProfile.data?.assistant?.sessionID : route.session;
  useEffect(() => {
    const abort = new AbortController();
    setChecking(true); setError("");
    void (async () => {
      const config = await remoteRequest(desktopID, "/config", remoteConfig, undefined, abort.signal);
      if (config.desktopID !== desktopID) throw new Error(t("remote.identityMismatch"));
      setMode(config.mode);
      try {
        const me = await remoteRequest(desktopID, "/me", remoteIdentity, undefined, abort.signal);
        if (me.desktopID !== desktopID) throw new Error(t("remote.identityMismatch"));
        setIdentity(me);
      } catch (failure) {
        if (!(failure instanceof RemoteError && failure.status === 401)) throw failure;
        setIdentity(undefined);
      }
    })().catch(failure => { if (!abort.signal.aborted) setError(failure instanceof RemoteProtocolError ? t("remote.upgradeRequired").replace("{page}", String(failure.pageProtocol)).replace("{desktop}", String(failure.desktopProtocol)) : failure.message); }).finally(() => { if (!abort.signal.aborted) setChecking(false); });
    return () => abort.abort();
  }, [desktopID, attempt]);
  useEffect(() => {
    const expired = () => {
      setIdentity(undefined); queryClient.clear();
      clearProjectFileDrafts();
      for (const id of Object.keys(usePageDrafts.getState().drafts)) discardPageDraft(id);
      for (const id of Object.keys(useSheetDrafts.getState().drafts)) discardSheetDraft(id);
      useStudioTabsStore.setState({ tabs: [], lastSelectedID: undefined });
      clearFilePreviews();
      for (const draft of [...Object.values(useDraftStore.getState().drafts), ...Object.values(useSessionDraftStore.getState().drafts)]) {
        for (const attachment of draft?.attachments || []) if (attachment.previewURL) URL.revokeObjectURL(attachment.previewURL);
      }
      useDraftStore.setState({ drafts: {} });
      useSessionDraftStore.setState({ drafts: {}, queueEdits: {} });
      useInputFlowStore.setState({ requests: [], drafts: {}, attentionRequests: [] });
      for (const id of Object.keys(useOverlayStore.getState().lastEventSeqs)) useOverlayStore.getState().clearSession(id);
    };
    window.addEventListener("pudding-remote-auth-expired", expired);
    return () => window.removeEventListener("pudding-remote-auth-expired", expired);
  }, [queryClient]);
  const [stream, setStream] = useState("connected");
  useEffect(() => {
    setStream("connected");
    const changed = (event: Event) => {
      const { sessionID: sourceID, state } = (event as CustomEvent<{ sessionID: string; state: string }>).detail;
      if (sourceID === sessionID) setStream(state);
      if (state === "disconnected") void remoteRequest(desktopID, "/me", remoteIdentity).catch(error => {
        if (error instanceof RemoteError && error.status === 401) window.dispatchEvent(new Event("pudding-remote-auth-expired"));
      });
    };
    window.addEventListener("pudding-remote-stream", changed);
    return () => window.removeEventListener("pudding-remote-stream", changed);
  }, [desktopID, sessionID]);
  useEffect(() => {
    if (!authenticated) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.assistant(), exact: true });
      if (sessionID) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.session(sessionID), exact: true });
        void refreshLatestTurns(queryClient, "", sessionID).catch(error => console.warn("failed to refresh remote turns", error));
      }
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [authenticated, queryClient, sessionID]);
  const ready = authenticated && !checking && !error;
  // Parent activity comes from its snapshots; the shared workspace owns the
  // single presented child's stream. Completed children never consume HTTP slots.
  return <><main className="pudding-remote flex min-h-0 flex-col bg-background text-foreground">
    {!ready ? <header className="flex min-h-14 shrink-0 items-center justify-between gap-2 border-b px-4 text-sm"><span className="font-semibold">Pudding · {t(mode ? `remote.${mode}` : "settings.section.remote")}</span><BrowserOptions signingOut={false} /></header> : null}
    {logout.error ? <p role="alert" className="px-4 py-2 text-sm text-destructive">{logout.error.message}</p> : null}
    {ready ? <ClientCapabilitiesContext.Provider value={capabilities}>
      {stream === "disconnected" ? <p role="status" className="bg-muted px-4 py-2 text-xs">{t("remote.disconnected")}</p> : null}
      <App connectionLabel={t(`remote.${mode!}`)} toolbarActions={<BrowserOptions onSignOut={() => logout.mutate()} signingOut={logout.isPending} />} />
    </ClientCapabilitiesContext.Provider> : checking ? <div className="m-auto"><Spinner /></div> : error ? <div role="alert" className="m-auto grid max-w-sm gap-3 p-4"><p>{error}</p><Button onClick={() => setAttempt(value => value + 1)}>{t("remote.reconnect")}</Button></div> : <PairPage desktopID={desktopID} initialCode={initialCode} onConnected={() => setAttempt(value => value + 1)} />}
  </main>{!ready ? <AppToaster /> : null}</>;
}
