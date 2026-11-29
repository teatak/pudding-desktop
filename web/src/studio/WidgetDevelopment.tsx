import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bug, Square, RefreshCw } from "lucide-react";
import { APIError } from "@/api/client";
import { desktopBridge, type LocalWidgetSource, type LocalWidgetDevelopmentEvent } from "@/lib/desktopBridge";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { toast } from "@/lib/notifications";
import { useI18n } from "@/i18n";
import { useStudioTabsStore } from "@/state/studioTabsStore";
import { Button } from "@/components/ui/button";
import { SettingsToggleRow } from "@/components/settings/shared";
import { RailPanelMenuButton } from "@/components/session-rail/RailPanelLayout";
import { Spinner } from "@/components/Spinner";
import policy from "@/contracts/widget.json";
import { createWidget, getStudioItem, startWidgetDraft, writeWidgetDraftFile, commitWidgetDraft, buildWidget, activateWidget, invalidateStudioItems, studioKeys } from "./client";
import { selectWidgetPage, widgetPageSelectionKey } from "./widgetPageClient";
import { synchronizeLocalWidget } from "./widgetDevelopmentSync";

const stateKey = ["desktop", "widget-development"] as const;
type View = { id: string; directory: string; itemID?: string; status: "syncing" | "watching" | "error" | "stopped"; error?: string };
const useDevelopmentViews = create<{ views: Record<string, View>; set: (value: View) => void }>(set => ({
  views: {}, set: value => set(state => ({ views: { ...state.views, [value.id]: value } })),
}));
const DevelopmentContext = createContext<{ choose: () => Promise<void>; stop: (id: string) => Promise<void>; retry: (id: string) => Promise<void> } | null>(null);
function useDevelopmentState() {
  const bridge = desktopBridge()?.widgetDevelopment;
  return useQuery({ queryKey: stateKey, queryFn: () => bridge!.state(), enabled: !!bridge, staleTime: Infinity });
}

export function WidgetDevelopmentProvider({ token, children }: { token: string; children: ReactNode }) {
  const client = useQueryClient();
  const { t } = useI18n();
  const jobs = useRef(new Map<string, { active: boolean; running: boolean; blocked: boolean; reveal: boolean; source: LocalWidgetSource; pending?: LocalWidgetSource }>());
  const tabs = useStudioTabsStore(state => state.tabs);
  const state = useDevelopmentState();
  const [pendingOpen, setPendingOpen] = useState<string>();
  const bridge = desktopBridge()?.widgetDevelopment;
  const update = (id: string, patch: Partial<View>) => {
    const store = useDevelopmentViews.getState();
    const previous = store.views[id];
    if (previous) store.set({ ...previous, ...patch });
  };
  const enqueue = async (source: LocalWidgetSource, reveal = false) => {
    if (!bridge) return;
    let job = jobs.current.get(source.id);
    if (!job) {
      job = { active: true, running: false, blocked: false, reveal, source };
      jobs.current.set(source.id, job);
      useDevelopmentViews.getState().set({ id: source.id, directory: source.directory, itemID: source.itemID, status: "syncing" });
    }
    if (!job.active) return;
    job.blocked = false;
    job.reveal ||= reveal;
    job.pending = source;
    if (job.running) return;
    job.running = true;
    try {
      while (job.active && job.pending) {
        const next = job.pending;
        job.pending = undefined;
        update(source.id, { status: "syncing", error: undefined });
        try {
          await synchronizeLocalWidget(next, {
            prepare: async snapshot => {
              let item;
              let clientRequestID = snapshot.clientRequestID;
              const itemID = job!.source.itemID || snapshot.itemID;
              if (itemID) {
                try { item = await getStudioItem(token, itemID); }
                catch (error) {
                  if (!(error instanceof APIError) || error.status !== 404) throw error;
                  clientRequestID = await bridge.bind(snapshot.id, null);
                }
              }
              if (!item) {
                item = await createWidget(token, t("studio.localDebug.itemName", { name: Array.from(snapshot.name).slice(0, 50).join("") }), undefined, undefined,
                  { clientRequestID, initialFiles: {} });
                await bridge.bind(snapshot.id, item.id);
              }
              if (item.kind !== "widget" || item.origin) throw new Error(t("studio.localDebug.invalidCopy"));
              job!.source = { ...snapshot, itemID: item.id };
              update(snapshot.id, { itemID: item.id });
              client.setQueryData(studioKeys.detail(item.id), item);
              void invalidateStudioItems(client);
              if (job!.active && job!.reveal) {
                job!.reveal = false;
                useStudioTabsStore.getState().select(item.id);
                setPendingOpen(item.id);
              }
              return item;
            },
            draft: id => startWidgetDraft(token, id, ""),
            write: (id, name, content, hash) => writeWidgetDraftFile(token, id, name, content, hash),
            commit: (id, hash) => commitWidgetDraft(token, id, hash),
            build: (id, hash) => buildWidget(token, id, hash),
            activate: item => activateWidget(token, item.id, item.revision, item.headRevision),
            select: (id, hash) => selectWidgetPage(token, id, "library", hash),
            applied: (item, built, selection) => {
              client.setQueryData(["widget-build", item.id, item.activeRevision, policy.sdkVersion], built);
              client.setQueryData(studioKeys.detail(item.id), item);
              client.setQueryData(widgetPageSelectionKey(item.id, "library"), selection);
              void invalidateStudioItems(client);
            },
          }, () => job!.active && !job!.pending && !job!.blocked);
          if (job.active && !job.pending && !job.blocked) update(source.id, { status: "watching" });
        } catch (error) {
          if (job.active && !job.pending) {
            update(source.id, { status: "error", error: error instanceof Error ? error.message : String(error) });
            if (!job.source.itemID) toast.error(t("studio.localDebug.failed"), { description: String(error) });
          }
        }
      }
    } finally { job.running = false; }
  };
  const stop = async (id: string) => {
    const job = jobs.current.get(id);
    if (job) { job.active = false; job.pending = undefined; }
    jobs.current.delete(id);
    update(id, { status: "stopped" });
    await bridge?.stop(id);
  };
  const handlers = useRef({ enqueue, stop });
  handlers.current = { enqueue, stop };
  useEffect(() => {
    if (!bridge) return;
    const changed = (event: LocalWidgetDevelopmentEvent) => {
      if (event.kind === "state") client.setQueryData(stateKey, { enabled: event.enabled });
      else if (event.kind === "source") void handlers.current.enqueue(event.snapshot);
      else if (event.kind === "error") {
        const job = jobs.current.get(event.id);
        if (job) { job.blocked = true; job.pending = undefined; }
        update(event.id, { status: "error", error: event.message });
      }
      else if (event.kind === "stopped") {
        const job = jobs.current.get(event.id);
        if (job) { job.active = false; job.pending = undefined; }
        jobs.current.delete(event.id);
        update(event.id, { status: "stopped" });
      }
    };
    const unsubscribe = bridge.onUpdated(changed);
    return () => {
      unsubscribe();
      for (const [id, job] of jobs.current) { job.active = false; void bridge.stop(id); }
      jobs.current.clear();
    };
  }, [bridge, client, token]);
  useEffect(() => {
    for (const [id, job] of jobs.current) if (job.active && job.source.itemID && !tabs.includes(job.source.itemID)) void handlers.current.stop(id);
  }, [tabs]);
  const controls = useMemo(() => ({
    choose: async () => {
      if (!bridge || !state.data?.enabled) return;
      const source = await bridge.choose({ title: t("studio.localDebug.choose"), buttonLabel: t("studio.localDebug.open") });
      if (source) void handlers.current.enqueue(source, true);
    },
    stop: (id: string) => handlers.current.stop(id),
    retry: async (id: string) => { if (bridge) await handlers.current.enqueue(await bridge.read(id)); },
  }), [bridge, state.data?.enabled, t]);
  return <DevelopmentContext.Provider value={controls}>
    <DevelopmentReveal itemID={pendingOpen} onOpened={() => setPendingOpen(undefined)} />
    {children}
  </DevelopmentContext.Provider>;
}

// Kept separate so the provider can live above all application pages.
function DevelopmentReveal({ itemID, onOpened }: { itemID?: string; onOpened: () => void }) {
  const navigate = useNavigate();
  useEffect(() => { if (itemID) { void navigate({ to: "/", search: { view: "studio", item: itemID } }); onOpened(); } }, [itemID, navigate, onOpened]);
  return null;
}

export function LocalWidgetDevelopmentSetting() {
  const { t } = useI18n();
  const client = useQueryClient();
  const state = useDevelopmentState();
  const bridge = desktopBridge()?.widgetDevelopment;
  const change = useMutation({ mutationFn: (value: boolean) => bridge!.setEnabled(value),
    onSuccess: value => client.setQueryData(stateKey, value), onError: error => toast.error(t("studio.localDebug.failed"), { description: error.message }) });
  return <SettingsToggleRow id="pudding-widget-local-development" label={t("studio.localDebug.setting")} description={t("studio.localDebug.description")}
    checked={state.data?.enabled === true} disabled={!bridge || !state.isSuccess || change.isPending} onChange={value => change.mutate(value)} />;
}

export function LocalWidgetDevelopmentMenu() {
  const { t } = useI18n();
  const { widgetRuntime } = useClientCapabilities();
  const state = useDevelopmentState();
  const controls = useContext(DevelopmentContext);
  const choose = useMutation({ mutationFn: () => controls!.choose(), onError: error => toast.error(t("studio.localDebug.failed"), { description: error.message }) });
  return widgetRuntime && state.data?.enabled && controls ? <RailPanelMenuButton data-widget-development-open icon={choose.isPending ? <Spinner /> : <Bug />}
    label={t("studio.localDebug.open")} disabled={choose.isPending} onClick={() => choose.mutate()} /> : null;
}

export function LocalWidgetDevelopmentBanner({ itemID }: { itemID: string }) {
  const { t } = useI18n();
  const views = useDevelopmentViews(state => state.views);
  const view = Object.values(views).find(value => value.itemID === itemID && value.status !== "stopped") || Object.values(views).find(value => value.itemID === itemID);
  const controls = useContext(DevelopmentContext);
  if (!view || !controls) return null;
  return <div className="shrink-0 border-b bg-muted/30 text-xs" data-widget-development={itemID} data-widget-development-status={view.status}>
    <div className="flex min-h-9 items-center gap-2 px-3">
      {view.status === "syncing" ? <Spinner className="size-3.5" /> : <Bug className="size-3.5" />}
      <span>{t("studio.localDebug.label")}</span><span className="min-w-0 flex-1 truncate text-muted-foreground" title={view.directory}>{view.directory}</span>
      <span role="status">{t(`studio.localDebug.${view.status}`)}</span>
      {view.status === "error" && <Button size="icon-xs" variant="ghost" aria-label={t("common.retry")} onClick={() => void controls.retry(view.id).catch(error => toast.error(String(error)))}><RefreshCw /></Button>}
      {view.status !== "stopped" && <Button size="icon-xs" variant="ghost" aria-label={t("studio.localDebug.stop")} onClick={() => void controls.stop(view.id).catch(error => toast.error(String(error)))}><Square /></Button>}
    </div>
    {view.error && view.status === "error" && <details className="px-3 pb-2"><summary className="cursor-pointer text-destructive">{t("studio.localDebug.buildFailed")}</summary><pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words">{view.error}</pre></details>}
  </div>;
}
