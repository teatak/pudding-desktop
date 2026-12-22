import { useRailCollapsed } from "@/state/railStore";
import { LocalWidgetDevelopmentMenu, LocalWidgetDevelopmentBanner } from "./WidgetDevelopment";
import { FloatingLayerScope } from "@/components/ui/floating-layer";
import { isWindowsShell } from "@/state/shell";
import { saveStudioDrafts } from "./saveStudioDrafts";
import { StudioConversationProvider } from "./StudioConversationContext";
import { StudioContentContext } from "./StudioContentContext";
import { StudioWorkspaceConversation } from "./StudioWorkspaceConversation";
import { useStudioConversationStore } from "@/state/studioConversationStore";
import { DndContext, closestCenter, KeyboardSensor, MouseSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { StudioOpenedItem } from "./StudioOpenedItem";
import { StudioContentLibrary } from "./StudioContentLibrary";
import { Library, ChevronDown } from "lucide-react";
import { StudioToolbar, StudioToolbarContext } from "./StudioToolbar";
import { WidgetErrorPanel } from "./WidgetErrorPanel";
import { WidgetPermissionsDialog } from "./WidgetPermissionsDialog";
import { WidgetClipboardPermissionHint } from "./WidgetClipboardPermissionHint";
import { WidgetConnectionPrompt } from "./WidgetConnectionPrompt";
import { useWidgetReadiness } from "./useWidgetReadiness";
import { WidgetReadinessError, type WidgetSourceReadiness } from "./widgetReadiness";
import { desktopBridge } from "@/lib/desktopBridge";
import sdkPolicy from "@/contracts/widget.json";
import { supportsVersion } from "@/contracts/compatibility.mjs";
import { widgetBuildErrorDetails, isWidgetSDKError } from "./widgetError";
import { useInstalledWidgetTitles } from "./useInstalledWidgetTitles";
import { studioItemDisplayName } from "./itemDisplayName";
import { recentStudioItems } from "./sidebarItems";
import { AppSelectItem as SelectItem, AppSelectContent as SelectContent } from "@/components/AppSelectContent";
import { SectionSelectTrigger as SelectTrigger } from "@/components/SectionForm";
import { SectionDialogContent as DialogContent } from "@/components/SectionDialog";
import { SectionEmptyState, SectionLoadingState } from "@/components/SectionState";
import { StatusBadge, type StatusTone } from "@/components/StatusBadge";
import { preferredWidgetSessionIDs } from "./widgetSessions";
import { listWidgetSessionCandidates } from "./widgetSessionCandidates";
import { closeWidgetPages, selectWidgetPage, authorizeWidgetPage, widgetPageSelectionKey } from "./widgetPageClient";
import { isWidgetHistoryPreview } from "./widgetRevisionView";
import { useWidgetActivation } from "./useWidgetActivation";
import { WidgetOriginBadge } from "./WidgetOriginBadge";
import { WidgetCatalog } from "./WidgetCatalog";
import { useWidgetCatalog } from "./useWidgetCatalog";
import { widgetUpdateIDs } from "./widgetCatalogClient";
import { UpdateDot } from "@/components/UpdateDot";
import { widgetInteractionConnect } from "@/contracts/widget";
import { PageMenuItems } from "./PageMenuItems";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { newClientID } from "@/lib/id";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { createNativeItem, nativeImportIntent } from "./nativeCreation";
import { pageImportAccept, readPageImport } from "./page/importPage";
import { PageHeader } from "@/components/PageHeader";
import { FocusModeButton } from "@/components/FocusModeButton";
import { ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { WorkspaceResizableHandle } from "@/components/WorkspaceResizableHandle";
import { useGroupRef } from "react-resizable-panels";
import { layoutStorageKeys, resizeTargetMinimumSize, workspaceLayout } from "@/lib/layoutConstants";
import { readPanelLayout, savePanelLayout } from "@/lib/panelLayout";
import { sectionCardClassName, sectionCardHoverClassName } from "@/components/SectionPage";
import {
  LandingBlankPreview,
  LandingCard,
  LandingCardGrid,
  LandingSection,
  LandingTile,
  LandingTileGrid,
  SectionLanding,
} from "@/components/SectionLanding";
import { formatRelative } from "@/lib/time";
import { saveWidgetExport } from "@/lib/widgetExport";
import { widgetExportPayload } from "@/lib/widgetExportPayload";
import { LibraryFavoriteButton } from "@/components/workspace/LibraryFavoriteButton";
import { useLibrary } from "@/components/workspace/useLibrary";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { type QueryClient, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useAppSearch } from "@/hooks/useAppSearch";
import { toast } from "@/lib/notifications";
import { getSettings, listSessions } from "@/api/client";
import { boolSetting, SETTINGS_KEYS } from "@/lib/appSettings";
import { comparePluginVersions } from "@/lib/pluginVersions";
import { compatibleWidgetRelease, fetchWidgetRegistry, fetchWidgetPackage } from "./widgetCatalogClient";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Sidebar, SidebarMenuItem, SidebarProvider } from "@/components/ui/sidebar";
import {
  RailGroup,
  RailItem,
  RailPanelContent,
  RailPanelHeader,
  RailPanelMenuButton,
} from "@/components/session-rail/RailPanelLayout";
import { cn } from "@/lib/utils";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/AppDialog";
import {
  Select,
  SelectValue,
} from "@/components/ui/select";
import { ShellActionButton } from "@/components/ShellActionButton";
import { CalendarDays, ChartColumn, Blocks, EllipsisVertical, FileText, Gamepad2, Trash2, ListChecks, Sheet, LayoutDashboard, PenLine } from "lucide-react";
import { CirclePlus, RefreshCw, Archive } from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  AppDropdownMenuContent,
  AppDropdownMenuItem,
} from "@/components/AppMenu";
import { Spinner } from "@/components/Spinner";
import { localizeAccountAvatar } from "./accountAvatar";
import { useI18n } from "@/i18n";
import { useStudioTabsStore } from "@/state/studioTabsStore";
import type { StudioItem } from "@/contracts/studio";
import { widgetLinkInput, widgetDataWrite } from "@/contracts/widget";
import { WidgetFrame, type WidgetRequest } from "./WidgetFrame";
import { reloadWidgetRuntime } from "./runtime";
import { WidgetFindBar } from "./WidgetFindBar";
import { WidgetAskPudding } from "./WidgetAskPudding";
import { ItemAppearanceDialog } from "./ItemAppearanceDialog";
import { widgetPage, zoomWidgetPage } from "./pageControls";
import { useWidgetConfirmation } from "./WidgetConfirmation";
import { executePreparedWidgetAction } from "./widgetRequestPolicy";
import { z } from "zod";
import {
  listWidgetLinks,
  readWidgetData,
  writeWidgetData,
  createWidgetLink,
  removeWidgetLink,
  prepareWidgetAction,
  executeWidgetAction,
  listWidgetActions,
  bindWidget,
  buildWidget,
  installWidgetPackage,
  activateWidget,
  getStudioItem,
  listStudioItems,
  listItemRevisions,
  queryWidget,
  readWidgetRevision,
  studioKeys,
  invalidateStudioItems,
  updateItemAppearance,
} from "./client";
import { useWidgetAuthoring } from "./useWidgetAuthoring";
import { newSheetID } from "./sheetModel";
import { widgetTemplateIDs, type WidgetTemplateID } from "./templates";
import { widgetTemplateAppearance } from "./appearance";
import { isInstalledWidget, useRemoveStudioItem } from "./useRemoveStudioItem";

const SheetDetail = lazy(() => import("./SheetDetail").then((module) => ({ default: module.SheetDetail })));
const PageDetail = lazy(() => import("./page/PageDetail").then((module) => ({ default: module.PageDetail })));

function WidgetTemplatePreview({ template }: { template: WidgetTemplateID | "blank" }) {
  if (template === "game") return <div aria-hidden className="flex h-32 items-center justify-center overflow-hidden bg-rose-500/10 p-3 dark:bg-rose-400/25">
    <div className="flex h-full w-full max-w-44 items-center justify-center rounded-lg border border-slate-200/80 bg-background p-2 dark:border-slate-400/25 dark:bg-card/90">
      <svg viewBox="0 0 144 88" className="h-full w-full" focusable="false">
        <g className="stroke-slate-300 dark:stroke-slate-600" strokeWidth="1" strokeLinecap="round">
          {[32, 48, 64, 80, 96, 112].map(x => <path key={x} d={`M${x} 12V76`} />)}
          {[12, 28, 44, 60, 76].map(y => <path key={y} d={`M32 ${y}H112`} />)}
        </g>
        <g className="fill-slate-800 stroke-slate-600 dark:fill-slate-700 dark:stroke-slate-500" strokeWidth="1">
          <circle cx="64" cy="44" r="6" /><circle cx="80" cy="60" r="6" /><circle cx="48" cy="60" r="6" />
        </g>
        <g className="fill-white stroke-slate-300 dark:fill-slate-200 dark:stroke-slate-400" strokeWidth="1">
          <circle cx="80" cy="44" r="6" /><circle cx="48" cy="28" r="6" />
        </g>
      </svg>
    </div>
  </div>;
  if (template === "tasks") return <div aria-hidden className="flex h-32 items-start justify-center overflow-hidden bg-violet-500/10 p-3 dark:bg-violet-400/25">
    <div className="flex h-full w-full max-w-44 flex-col gap-3 rounded-lg border border-violet-200/80 bg-background p-3 dark:border-violet-400/25 dark:bg-card/90">
      <div className="h-2 w-16 rounded-full bg-violet-400/70" />
      {["w-full", "w-3/4", "w-5/6"].map((width, i) => <div key={width} className="flex items-center gap-2">
        <div className={cn("size-3 shrink-0 rounded-sm border border-violet-400/40", i === 0 && "bg-violet-400/60")} />
        <div className={cn("h-1.5 rounded-full bg-violet-400/20", width)} />
      </div>)}
    </div>
  </div>;
  if (template === "timeline") return <div aria-hidden className="flex h-32 items-start justify-center overflow-hidden bg-amber-500/10 p-3 dark:bg-amber-400/25">
    <div className="h-full w-full max-w-44 rounded-lg border border-amber-200/80 bg-background p-3 dark:border-amber-400/25 dark:bg-card/90">
      <div className="mb-3 h-2 w-16 rounded-full bg-amber-400/70" />
      <div className="ml-1 space-y-3 border-l border-amber-400/30 pl-3">
        {["w-full", "w-3/4", "w-5/6"].map((width) => <div key={width} className="relative pt-0.5">
          <div className="absolute -left-4 top-0.5 size-1.5 rounded-full bg-amber-400/70" />
          <div className={cn("h-1.5 rounded-full bg-amber-400/20", width)} />
        </div>)}
      </div>
    </div>
  </div>;
  if (template === "report") return <div aria-hidden className="flex h-32 items-start justify-center overflow-hidden bg-teal-500/10 p-3 dark:bg-teal-400/25">
    <div className="flex h-full w-full max-w-44 flex-col gap-2 rounded-lg border border-teal-200/80 bg-background p-3 shadow-[0_10px_30px_-12px_rgba(13,148,136,0.32)] dark:border-teal-400/25 dark:bg-card/90">
      <div className="h-2 w-16 shrink-0 rounded-full bg-teal-400/70" />
      <div className="flex shrink-0 gap-2"><div className="h-6 flex-1 rounded bg-teal-400/15" /><div className="h-6 flex-1 rounded bg-teal-400/15" /></div>
      <div className="flex min-h-0 flex-1 items-end gap-1.5 border-b border-teal-400/20 pb-1"><div className="h-3 w-3 rounded-t-sm bg-teal-300/70" /><div className="h-5 w-3 rounded-t-sm bg-teal-400/70" /><div className="h-4 w-3 rounded-t-sm bg-teal-300/70" /><div className="h-6 w-3 rounded-t-sm bg-teal-500/70" /><div className="h-5 w-3 rounded-t-sm bg-teal-400/70" /></div>
    </div>
  </div>;
  if (template === "dashboard") return <div aria-hidden className="flex h-32 items-start justify-center overflow-hidden bg-blue-500/10 p-3 dark:bg-blue-400/25">
    <div className="h-full w-full max-w-44 rounded-lg border border-blue-200/80 bg-background p-3 shadow-[0_10px_30px_-12px_rgba(37,99,235,0.32)] dark:border-blue-400/25 dark:bg-card/90">
      <div className="mb-1.5 h-2 w-16 rounded-full bg-blue-400/70" />
      <div className="mb-1.5 grid grid-cols-3 gap-1.5"><div className="h-7 rounded bg-blue-400/15" /><div className="h-7 rounded bg-blue-400/15" /><div className="h-7 rounded bg-blue-400/15" /></div>
      <div className="flex h-7 items-end gap-1.5 rounded bg-blue-400/10 px-2 pb-1"><div className="h-2 w-5 rounded-t-sm bg-blue-300/70" /><div className="h-4 w-5 rounded-t-sm bg-blue-400/70" /><div className="h-3 w-5 rounded-t-sm bg-blue-300/70" /><div className="h-5 w-5 rounded-t-sm bg-blue-500/70" /><div className="h-4 w-5 rounded-t-sm bg-blue-400/70" /></div>
    </div>
  </div>;
  return <LandingBlankPreview className="bg-slate-500/10 dark:bg-slate-400/25 [&>div]:border-slate-400/40 [&>div]:text-slate-500 dark:[&>div]:bg-card/90" />;
}

// 原生内容直接新建；小组件进入对话草稿，发送需求后再创作。
function StudioLanding({ recent, onContinue, onStart, creation }: {
  creation: ReturnType<typeof useCreateNativeItem>;
  recent: StudioItem[];
  onContinue: (item: StudioItem) => void;
  onStart: (template?: WidgetTemplateID) => void;
}) {
  const { locale, t } = useI18n();
  const { widgetRuntime } = useClientCapabilities();
  const pageImportInput = useRef<HTMLInputElement>(null);
  return (
    <SectionLanding
      data-studio-empty
      description={t("studio.landingHint")}
      title={t("studio.create")}
    >
      <LandingSection data-studio-new-content title={t("studio.newContent")}>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4">
          <div role="group" aria-label={t("page.name")} className={cn("flex min-w-0 overflow-hidden", sectionCardClassName, sectionCardHoverClassName)}>
            <LandingTile
              data-page-create
              disabled={creation.pending}
              className="flex-1 rounded-r-none border-0 bg-transparent focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50"
              icon={<FileText strokeWidth={2.2} />}
              iconClassName="bg-violet-500 text-white [&>svg]:size-6"
              title={t("page.name")}
              description={t("page.createHint")}
              onClick={() => creation.create("page")}
            />
            <button
              type="button"
              data-page-import
              aria-label={t("page.import")}
              title={t("page.importHint")}
              disabled={creation.pending}

              className="w-14 shrink-0 border-l border-border/70 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
              onClick={() => pageImportInput.current?.click()}
            >{t("studio.import")}</button>
          </div>
          <input ref={pageImportInput} data-studio-import-markdown type="file" accept={pageImportAccept} hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) creation.import(file); }} />
          <LandingTile
            data-sheet-create
            disabled={creation.pending}
            className="disabled:pointer-events-none disabled:opacity-50"
            icon={<Sheet strokeWidth={2.2} />}
            iconClassName="bg-teal-500 text-white [&>svg]:size-6"
            title={t("studio.newTable")}
            description={t("studio.newTableHint")}
            onClick={() => creation.create("sheet")}
          />
        </div>
      </LandingSection>
      {widgetRuntime ? <LandingSection data-studio-ai-create title={t("studio.createWithAI")}>
        <LandingCardGrid>
          {[...widgetTemplateIDs, "blank" as const].map((template) => {
            const Icon = template === "report" ? ChartColumn : template === "dashboard" ? LayoutDashboard : template === "tasks" ? ListChecks : template === "timeline" ? CalendarDays : template === "game" ? Gamepad2 : PenLine;
            return (
              <LandingCard
                key={template}
                accent={template === "blank" ? "slate" : widgetTemplateAppearance[template].iconColor}
                data-widget-template={template}
                description={t(`studio.template.${template}.hint`)}
                icon={<Icon strokeWidth={1.8} />}
                preview={<WidgetTemplatePreview template={template} />}
                title={t(`studio.template.${template}`)}
                onClick={() => onStart(template === "blank" ? undefined : template)}
              />
            );
          })}
        </LandingCardGrid>
      </LandingSection> : null}
      {recent.length > 0 ? (
        <LandingSection title={t("studio.recentTitle")}>
          <LandingTileGrid>
            {recent.slice(0, 4).map((w) => (
              <LandingTile
                key={w.id}
                data-studio-recent={w.id}
                description={<span className="flex items-center gap-2">
                  {w.kind === "widget" ? <StatusBadge tone={widgetStatus(w, t).tone}>{widgetStatus(w, t).label}</StatusBadge> : <span>{widgetStatus(w, t).label}</span>}
                  <span>{formatRelative(w.updatedAt, locale)}</span>
                </span>}
                icon={<StudioItemIcon className="!size-10 !rounded-lg [&>svg]:!size-6" kind={w.kind} icon={w.icon} iconColor={w.iconColor} size="md" />}
                iconClassName="bg-transparent"
                title={studioItemDisplayName(w, locale)}
                onClick={() => onContinue(w)}
              />
            ))}
          </LandingTileGrid>
        </LandingSection>
      ) : null}
    </SectionLanding>
  );
}

// 小组件的发布状态：已启用、有新版本待启用、草稿。正常（已启用）不显示状态点，待启用与草稿才显示。
function widgetStatus(w: StudioItem, t: (key: string) => string): { label: string; tone: StatusTone; dotClassName?: string } {
  if(w.kind === "sheet") return {label:t("sheet.name"),tone:"neutral"};
  if(w.kind === "page") return {label:t("page.name"),tone:"neutral"};
  return w.headRevision
    ? w.headRevision === w.activeRevision
      ? { label: t("studio.active"), tone: "success" }
      : { label: t("studio.pendingActivation"), tone: "warning", dotClassName: "bg-warning" }
    : { label: t("studio.draft"), tone: "neutral", dotClassName: "bg-muted-foreground/40" };
}

// 还没有版本的小组件：继续在对话里创作。
function WidgetStart({ onStart }: { onStart: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex h-full min-h-0 items-center justify-center overflow-y-auto p-6 pb-[12vh]" data-studio-empty>
      <SectionEmptyState className="max-w-3xl" title={t("studio.continueTitle")} description={t("studio.creationHint")}
        action={<Button onClick={onStart}>{t("studio.continue")}</Button>} />
    </div>
  );
}

function useStudioList(token: string) {
  const list = useQuery({
    queryKey: studioKeys.all,
    queryFn: () => listStudioItems(token),
    enabled: hasAPIAuthentication(token),
  });
  const sessions = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
    enabled: hasAPIAuthentication(token),
  });
  useInstalledWidgetTitles(token, list.data?.items ?? []);
  const favoriteSessionID = sessions.data?.sessions[0]?.id ?? list.data?.items.find((item) => item.sourceSessionID)?.sourceSessionID ?? "";
  return { list, favoriteSessionID };
}

function useOpenStudioItem() {
  const navigate = useNavigate();
  const selectTab = useStudioTabsStore((state) => state.select);
  return (id?: string) => {
    if (id) selectTab(id);
    void navigate({ to: "/", search: { view: "studio", item: id } });
  };
}

const nativeCreationKey = ["studio", "create-native"] as const;

// Document and table actions share creation behavior and in-flight state.
function useCreateNativeItem(token: string) {
  const { t } = useI18n();
  const client = useQueryClient();
  const router = useRouter();
  const open = useOpenStudioItem();
  const pending = useIsMutating({ mutationKey: nativeCreationKey }) > 0;
  type Creation = "page" | "note" | "sheet" | { kind: "page" | "note"; file: File };
  const mutation = useMutation({
    mutationKey: nativeCreationKey,
    mutationFn: async ({ kind }: { kind: Creation; location: typeof router.state.location }) => {
      if (typeof kind !== "string") {
        const { file } = kind;
        const { name, body } = await readPageImport(file, t);
        return createNativeItem(client, token, nativeImportIntent("page", file.name, body),
          () => ({ kind: "page", name, body, nameFallback: t("page.untitled") }));
      }
      const type = kind === "sheet" ? "sheet" : "page";
      return createNativeItem(client, token, `new:${type}`, () => type === "page"
        ? { kind: "page", name: t("page.untitled"), body: "", nameFallback: t("page.untitled") }
        : { kind: "sheet", name: t("sheet.untitled"), body: {
          columns: [1, 2, 3].map((i) => ({ id: newSheetID("column"), name: t("sheet.defaultColumn", { number: i }), type: "text" })),
          rows: [{ id: newSheetID("row"), cells: {} }],
        } });
    },
    onSuccess: (item, { location }) => {
      client.setQueryData(studioKeys.detail(item.id), item);
      void invalidateStudioItems(client);
      if (router.state.location === location) open(item.id);
    },
    onError: (error) => toast.error(error.message),
  });
  const create = (kind: Creation) => {
    if (!client.isMutating({ mutationKey: nativeCreationKey })) mutation.mutate({ kind, location: router.state.location });
  };
  return { pending, import: (file: File) => create({ kind: "page", file }), create };
}

// 关闭内容标签；关的是当前内容时切到相邻标签，没有标签时回到 Studio 首页。
function useCloseStudioItem(token: string) {
  const { t } = useI18n();
  const { item: selected } = useAppSearch();
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const { widgetRuntime } = useClientCapabilities();
  const client = useQueryClient();
  const open = useOpenStudioItem();
  return async (id: string, kind: StudioItem["kind"] | undefined) => {
    try {
      if (!await saveStudioDrafts(id, token, client)) throw new Error(t("studio.closeSaveFailed"));
      if (widgetRuntime && kind === "widget") await closeWidgetPages(token, id, "library");
    }
    catch (error) { toast.error(String(error)); return; }
    const list = client.getQueryData<{ items: StudioItem[] }>(studioKeys.all);
    if (list) useStudioTabsStore.getState().prune(list.items.map((w) => w.id));
    const { tabs, close } = useStudioTabsStore.getState();
    const next = tabs.filter((other) => other !== id);
    close(id);
    if (id === selectedRef.current) open(next[Math.min(tabs.indexOf(id), next.length - 1)]);
  };
}

function cacheStudioItem(client: QueryClient, updated: StudioItem) {
  client.setQueryData(studioKeys.detail(updated.id), updated);
  void invalidateStudioItems(client);
  void client.invalidateQueries({ queryKey: ["widget-query", updated.id] });
}

// Studio 入口的侧栏：展开时占会话栏的位置，收起后显示在侧栏悬停面板里。
export function StudioSidebar({ token }: { token: string }) {
  const { locale, t } = useI18n();
  const { item: selected, widgetLibrary, studioLibrary } = useAppSearch();
  const navigate = useNavigate();
  const { widgetRuntime } = useClientCapabilities();
  const open = useOpenStudioItem();
  const close = useCloseStudioItem(token);
  const { list, favoriteSessionID } = useStudioList(token);
  const widgetCatalog = useWidgetCatalog(token, widgetRuntime);
  const updateIDs = widgetUpdateIDs(list.data?.items ?? [], widgetCatalog.sourceList.map((source, index) => ({
    url: source.url, items: widgetCatalog.catalogs[index]?.data?.items ?? [],
  })), widgetCatalog.showPreviewVersions);
  const userLibrary = useLibrary(token, favoriteSessionID);
  const tabs = useStudioTabsStore(state => state.tabs);
  const move = useStudioTabsStore(state => state.move);
  const [showAllRecent, setShowAllRecent] = useState(false);

  const items = tabs.flatMap(id => { const item = list.data?.items.find(item => item.id === id); return item ? [item] : []; });

  const favoriteItems = useMemo(() => {
    if (!userLibrary.data?.entries || !list.data?.items) return [];
    const itemMap = new Map(list.data.items.map(item => [item.id, item]));
    const favoriteEntries = userLibrary.data.entries
      .filter(entry => entry.kind === "studio" && Boolean(entry.favoriteID) && Boolean(entry.savedItemID));

    favoriteEntries.sort((a, b) => {
      const timeA = a.createdAt ? Date.parse(a.createdAt) : 0;
      const timeB = b.createdAt ? Date.parse(b.createdAt) : 0;
      return timeB - timeA;
    });

    return favoriteEntries
      .map(entry => itemMap.get(entry.savedItemID!))
      .filter((item): item is StudioItem => Boolean(item));
  }, [userLibrary.data?.entries, list.data?.items]);

  const recentItems = recentStudioItems(list.data?.items ?? [], tabs, favoriteItems.map(item => item.id));

  const recentLimit = 6;
  const visibleRecent = showAllRecent ? recentItems : recentItems.slice(0, recentLimit);
  const hiddenRecentCount = Math.max(0, recentItems.length - recentLimit);

  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const library = (search = false) => void navigate({ to: "/", search: { view: "studio", studioLibrary: search ? "search" : "all" } });
  return <SidebarProvider className="pudding-session-rail !contents">
    <Sidebar data-studio-list className="min-h-0 w-full flex-1 bg-transparent" collapsible="none">
      <RailPanelHeader>
        <RailPanelMenuButton data-studio-create icon={<CirclePlus />} isActive={!selected && !widgetLibrary && !studioLibrary} label={t("studio.create")} onClick={() => open()} />
        <RailPanelMenuButton data-studio-library-open icon={<Library />} isActive={!selected && !!studioLibrary} label={t("studio.library")} onClick={() => library()} />
        {widgetRuntime && <RailPanelMenuButton data-widget-catalog icon={<Blocks />} isActive={!selected && !!widgetLibrary} label={t("studio.hub.title")}
          badge={updateIDs.size ? <UpdateDot label={t("studio.hub.update")} className="ml-auto size-1.5 border-0" /> : undefined}
          onClick={() => void navigate({ to: "/", search: { view: "studio", widgetLibrary: "browse" } })} />}
        <LocalWidgetDevelopmentMenu />
      </RailPanelHeader>
      <RailPanelContent>
        {list.isLoading ? <SectionLoadingState compact className="border-0 bg-transparent" /> : list.error ? <SectionEmptyState compact error description={list.error.message} /> : null}
        {items.length > 0 && (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => { if (over && active.id !== over.id) move(String(active.id), String(over.id)); }}>
            <SortableContext items={items.map(item => item.id)} strategy={verticalListSortingStrategy}>
              <RailGroup collapseKey="studio.opened" label={t("studio.opened")}>
                {items.map(item => <StudioOpenedItem key={item.id} item={item} active={selected === item.id} onOpen={() => open(item.id)} onClose={() => void close(item.id, item.kind)} />)}
              </RailGroup>
            </SortableContext>
          </DndContext>
        )}
        {favoriteItems.length > 0 && (
          <RailGroup collapseKey="studio.favorites" label={t("rail.favorites")}>
            {favoriteItems.map(item => (
              <RailItem
                key={item.id}
                active={false}
                data-studio-favorite-item={item.id}
                className="gap-1.5 text-muted-foreground hover:text-foreground"
                icon={<StudioItemIcon size="xs" kind={item.kind} icon={item.icon} iconColor={item.iconColor} />}
                label={studioItemDisplayName(item, locale)}
                onClick={() => open(item.id)}
              />
            ))}
          </RailGroup>
        )}
        {recentItems.length > 0 ? (
          <RailGroup collapseKey="studio.recent" label={t("rail.recent")}>
            {visibleRecent.map(item => (
              <RailItem
                key={item.id}
                active={false}
                data-studio-recent-item={item.id}
                className="gap-1.5 text-muted-foreground hover:text-foreground"
                icon={<StudioItemIcon size="xs" kind={item.kind} icon={item.icon} iconColor={item.iconColor} />}
                label={studioItemDisplayName(item, locale)}
                onClick={() => open(item.id)}
              />
            ))}
            {recentItems.length > recentLimit ? (
              <SidebarMenuItem>
                <button
                  type="button"
                  aria-expanded={showAllRecent}
                  className="flex h-[30px] w-full items-center rounded-md pr-2 pl-[34px] text-left text-xs text-sidebar-foreground/50 hover:text-sidebar-foreground/80"
                  onClick={() => setShowAllRecent(curr => !curr)}
                >
                  <span>
                    {showAllRecent
                      ? t("session.showLess")
                      : t("session.showMore").replace("{count}", String(hiddenRecentCount))}
                  </span>
                </button>
              </SidebarMenuItem>
            ) : null}
          </RailGroup>
        ) : null}
      </RailPanelContent>
    </Sidebar>
  </SidebarProvider>;
}

// active 为 false 时整页隐藏但不卸载：已打开的小组件转入后台待命（暂停读取），切回时不重新加载。
type StudioPaneProps = { active: boolean; token: string; toolbarActions?: ReactNode };

export function StudioPane(props: StudioPaneProps) {
  return <StudioConversationProvider><StudioWorkspace {...props} /></StudioConversationProvider>;
}
function StudioWorkspace({ active, token, toolbarActions }: StudioPaneProps) {
  const railCollapsed = useRailCollapsed();
  const [chatToolbarTarget, setChatToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [chatBodyTarget, setChatBodyTarget] = useState<HTMLDivElement | null>(null);
  const [splitElement, setSplitElement] = useState<HTMLDivElement | null>(null);
  const [splitWidth, setSplitWidth] = useState(0);
  const splitGroup = useGroupRef();
  const savedSplit = useRef(readPanelLayout(layoutStorageKeys.studioConversationSplitRatio, { chat: 50, content: 50 }));
  const { locale, t } = useI18n();
  const search = useAppSearch();
  const startAuthoring = useWidgetAuthoring();
  const creation = useCreateNativeItem(token);
  const selected = search.item;
  const presentation = useStudioConversationStore(state => state.layout.presentation);
  const hasContent = !!selected;
  const canFitInline = splitWidth === 0 || splitWidth >= workspaceLayout.minChatPx + workspaceLayout.minWorkspacePx;
  // A narrow window temporarily floats the same conversation, preserving the user's layout preference.
  const inline = hasContent && presentation === "inline" && canFitInline;
  useLayoutEffect(() => {
    if (!splitElement) return;
    const observer = new ResizeObserver(() => setSplitWidth(splitElement.clientWidth));
    observer.observe(splitElement);
    return () => observer.disconnect();
  }, [splitElement]);
  useLayoutEffect(() => {
    if (active && inline) splitGroup.current?.setLayout(savedSplit.current);
  }, [active, inline, splitGroup]);
  const tabs = useStudioTabsStore((state) => state.tabs);
  const selectTab = useStudioTabsStore((state) => state.select);
  const pruneTabs = useStudioTabsStore((state) => state.prune);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  const client = useQueryClient();
  const { list, favoriteSessionID } = useStudioList(token);
  const selectedDetail = useQuery({
    queryKey: studioKeys.detail(selected || ""),
    queryFn: () => getStudioItem(token, selected!),
    enabled: Boolean(selected),
  });
  const open = useOpenStudioItem();
  const navigate = useNavigate();
  useEffect(() => {
    if (!list.data || list.isFetching) return;
    const validIDs = new Set(list.data.items.map((w) => w.id));
    for (const id of useStudioTabsStore.getState().tabs) {
      if (client.getQueryData(studioKeys.detail(id))) validIDs.add(id);
    }
    if (selected && client.getQueryData(studioKeys.detail(selected))) validIDs.add(selected);
    const hadStaleSelectedTab = Boolean(selected && !validIDs.has(selected) && useStudioTabsStore.getState().tabs.includes(selected));
    pruneTabs(validIDs);
    if (hadStaleSelectedTab) {
      const remaining = useStudioTabsStore.getState().tabs;
      open(remaining[remaining.length - 1]);
    }
  }, [client, list.data, list.isFetching, open, pruneTabs, selected]);
  useEffect(() => {
    if (!selected) return;
    if (!list.data || list.isFetching || list.data.items.some((w) => w.id === selected) || selectedDetail.data) {
      selectTab(selected);
    }
  }, [list.data, list.isFetching, selected, selectedDetail.data, selectTab]);
  const visibleTabs = tabs.filter((id) => list.data?.items.some((w) => w.id === id));
  // List refreshes may lag a newly opened item. Only closing/pruning a tab
  // should unmount its editor, not temporarily missing list metadata.
  const mountedTabs = selected && !tabs.includes(selected) ? [...tabs, selected] : tabs;
  const selectedItem = selectedDetail.data ?? list.data?.items.find(item => item.id === selected);
  const currentTitle = selectedItem ? studioItemDisplayName(selectedItem, locale)
    : t(search.studioLibrary ? "studio.library" : search.widgetLibrary ? "studio.hub.title" : "studio.title");
  return (
    <section
      className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-background"
      data-studio
      hidden={!active}
    >
      <ResizablePanelGroup id="studio-workspace" data-studio-inline={inline} disabled={!inline}
        orientation="horizontal" groupRef={splitGroup} elementRef={setSplitElement}
        defaultLayout={savedSplit.current} resizeTargetMinimumSize={resizeTargetMinimumSize}
        onLayoutChanged={layout => {
          if (active && inline && layout.chat > 0 && layout.content > 0) {
            savedSplit.current = layout;
            savePanelLayout(layoutStorageKeys.studioConversationSplitRatio, layout);
          }
        }}>
        <ResizablePanel id="chat" data-studio-chat-column
          minSize={inline ? `${workspaceLayout.minChatPx}px` : 0}>
          <div className="flex h-full min-h-0 min-w-0 flex-col">
            <div ref={setChatToolbarTarget} data-studio-chat-toolbar hidden={!inline} className="h-(--toolbar-h) shrink-0" />
            <div ref={setChatBodyTarget} className="relative min-h-0 flex-1" />
          </div>
        </ResizablePanel>
        <WorkspaceResizableHandle data-studio-split-handle aria-label={t("layout.resizeHint")} protectNativeGuests={active}
          className={inline ? "pudding-studio-divider no-drag-region z-50" : "hidden"} disabled={!inline} disableDoubleClick
          onDoubleClick={() => splitGroup.current?.setLayout({ chat: 50, content: 50 })} />
        <ResizablePanel id="content" data-studio-content-panel minSize={inline ? `${workspaceLayout.minWorkspacePx}px` : 0}>
          <div data-studio-content-column className="flex h-full min-h-0 min-w-0 flex-col">
            <StudioContentContext active={active} itemID={selected} />
            {hasContent || !isWindowsShell() ? <PageHeader actionsClassName="gap-(--rail-controls-gap)" className="pudding-workspace-topbar" reserveTopLeftInset={!inline} content={<>
              {railCollapsed && !inline && <DropdownMenu><DropdownMenuTrigger asChild>
                <Button variant="ghost" className="no-drag-region pointer-events-auto min-w-0 max-w-48 gap-1 px-1" data-studio-title-menu aria-label={t("studio.opened")}>
                  <span className="truncate" title={currentTitle}>{currentTitle}</span>
                  <ChevronDown className="size-3 shrink-0" />
                </Button></DropdownMenuTrigger>
                <AppDropdownMenuContent align="start">
                  {visibleTabs.map(id => { const item = list.data!.items.find(item => item.id === id)!; return <AppDropdownMenuItem key={id} onSelect={() => open(id)}>{studioItemDisplayName(item, locale)}</AppDropdownMenuItem>; })}
                  <AppDropdownMenuItem onSelect={() => void navigate({ to: "/", search: { view: "studio", studioLibrary: "all" } })}><Library />{t("studio.library")}</AppDropdownMenuItem>
                </AppDropdownMenuContent>
              </DropdownMenu>}
              <div ref={setToolbarTarget} data-studio-toolbar className={cn(isWindowsShell() ? "no-drag-region" : "drag-region", "pointer-events-auto min-w-0 flex-1")} />
            </>} actions={hasContent ? <>{toolbarActions}<FocusModeButton focused={!inline} disabled={!canFitInline}
              hint={!canFitInline ? t("studio.conversation.widenForInline") : undefined}
              onClick={() => useStudioConversationStore.getState().update({ presentation: inline ? "floating" : "inline" })} /></> : toolbarActions} /> : null}
            <div data-studio-content className="flex min-h-0 min-w-0 flex-1 flex-col">
              {mountedTabs.map((id) => (
                <div key={id} data-studio-detail-tab={id} aria-hidden={id !== selected}
                  className={cn("relative min-h-0 flex-1 flex-col", id === selected ? "flex" : "hidden")}>
                  <StudioToolbarContext.Provider value={{ target: toolbarTarget, active: active && id === selected }}>
                    <FloatingLayerScope active={active && id === selected}>
                    <StudioItemDetail token={token} id={id} initialRevision={id === selected ? search.revision : undefined}
                      visible={active && id === selected} favoriteSessionID={favoriteSessionID} />
                    </FloatingLayerScope>
                  </StudioToolbarContext.Provider>
                </div>
              ))}
              {selected ? null : list.isLoading ? (
                <SectionLoadingState className="flex-1 border-0" />
              ) : list.error ? (
                <SectionEmptyState error className="m-6 w-auto flex-none" description={list.error.message} />
              ) : search.studioLibrary ? (
                <StudioContentLibrary token={token} sessionID={favoriteSessionID} items={list.data?.items ?? []} onOpen={open} focusSearch={search.studioLibrary === "search"} />
              ) : search.widgetLibrary ? (
                <WidgetCatalog token={token} items={list.data?.items ?? []} onOpen={open} />
              ) : (
                <StudioLanding
                  recent={(list.data?.items ?? []).filter((item) => !isInstalledWidget(item))}
                  onContinue={(item) => item.kind !== "widget" ? open(item.id) : startAuthoring({ itemID: item.id, name: item.name })}
                  creation={creation}
                  onStart={(template) => startAuthoring({ template })}
                />
              )}
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      <StudioWorkspaceConversation token={token} itemID={selected} active={active} presented={active && hasContent} inline={inline}
        headerTarget={chatToolbarTarget} inlineContainer={chatBodyTarget} />
    </section>
  );
}

export function StudioItemDetail(props: Parameters<typeof WidgetDetail>[0]) {
  const capabilities = useClientCapabilities();
  const archiving = useIsMutating({
    mutationKey: ["studio", "archive"],
    predicate: (mutation) => mutation.state.variables === props.id,
  }) > 0;
  const item = useQuery({ queryKey: studioKeys.detail(props.id), queryFn: () => getStudioItem(props.token, props.id) });
  if (item.isLoading) return <SectionLoadingState className="flex-1 border-0" />;
  // Keep a known widget mounted through a failed metadata refresh so its
  // in-progress activation and explicit retry do not disappear with the view.
  if (item.error && !(item.data?.kind === "widget" && capabilities.widgetRuntime))
    return <SectionEmptyState error description={item.error.message} />;
  if (!item.data) return null;
  const Detail = item.data.kind === "page" ? PageDetail : SheetDetail;
  return (
    <div className="contents" inert={archiving} aria-busy={archiving}>
      {item.data.kind === "widget" ? (capabilities.widgetRuntime ? <><LocalWidgetDevelopmentBanner itemID={props.id} /><WidgetDetail {...props} /></> : <WidgetSourceDetail token={props.token} item={item.data} />) : <Suspense fallback={<SectionLoadingState className="flex-1 border-0" />}>
        <Detail token={props.token} item={item.data} sessionID={props.sessionID}
          favoriteSessionID={props.favoriteSessionID} visible={props.visible ?? true} onArchived={props.onArchived} />
      </Suspense>}
    </div>
  );
}

function WidgetSourceDetail({ token, item }: { token: string; item: import("@/contracts/studio").StudioItem }) {
  const { locale, t } = useI18n();
  const source = useQuery({ queryKey: ["studio", item.id, "remote-source", item.activeRevision || item.headRevision],
    queryFn: () => readWidgetRevision(token, item.id, item.activeRevision || item.headRevision),
    enabled: Boolean(item.activeRevision || item.headRevision) });
  return <section className="flex h-full min-h-0 flex-col" data-widget-source={item.id}>
    <div className="border-b px-4 py-3"><h2 className="text-sm font-medium">{studioItemDisplayName(item, locale)}</h2>
      <p className="mt-1 text-xs text-muted-foreground">{t("remote.widgetRuntimeOnDesktop")}</p></div>
    <div className="min-h-0 flex-1 overflow-auto p-4">{source.isLoading ? <Spinner /> : source.error ? <p role="alert">{source.error.message}</p> :
      Object.entries(source.data?.package.files || {}).map(([name, content]) => <details key={name} className="mb-3 rounded-md border p-3"><summary className="text-sm font-medium">{name}</summary><pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-words font-mono text-xs">{String(content)}</pre></details>)}</div>
  </section>;
}

export function WidgetDetail({
  token,
  id,
  initialRevision,
  sessionID,
  favoriteSessionID,
  visible = true,
  previewOnly = false,
  onArchived,
}: {
  token: string;
  id: string;
  initialRevision?: string;
  sessionID?: string;
  favoriteSessionID?: string;
  visible?: boolean;
  previewOnly?: boolean;
  onArchived?: () => void;
}) {
  const { locale, t } = useI18n();
  const startAuthoring = useWidgetAuthoring();
  const openingRoute = useAppSearch();
  const [selectedRevision, setSelectedRevision] = useState(initialRevision);
  const previousRouteRevision = useRef(initialRevision);
  const [showVersions, setShowVersions] = useState(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [showPermissions, setShowPermissions] = useState(false);
  useEffect(() => {
    if (visible && initialRevision !== previousRouteRevision.current) setSelectedRevision(initialRevision);
    previousRouteRevision.current = initialRevision;
  }, [visible, initialRevision]);
  const [findOpen, setFindOpen] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const client = useQueryClient();
  const detail = useQuery({
    queryKey: studioKeys.detail(id),
    queryFn: () => getStudioItem(token, id),
  });
  const versions = useQuery({
    queryKey: studioKeys.revisions(id),
    queryFn: () => listItemRevisions(token, id),
    enabled: showVersions,
  });
  const w = detail.data;
  // Studio and conversation tabs share this view. Background previews and
  // metadata refreshes must not move a widget up the new-tab shortcuts.
  useEffect(() => {
    if (visible && !previewOnly && w?.kind === "widget") useStudioTabsStore.getState().recordWidgetOpen(id);
  }, [id, visible, previewOnly, w?.kind]);
  useInstalledWidgetTitles(token, w ? [w] : []);
  const pageSessionID = sessionID ?? "library";
  const pageSelection = useQuery({
    queryKey: widgetPageSelectionKey(id, pageSessionID),
    queryFn: () => selectWidgetPage(token, id, pageSessionID),
    enabled: !previewOnly && !!w?.activeRevision,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const pinnedRevision = pageSelection.isFetchedAfterMount ? pageSelection.data?.revisionHash : undefined;
  const hash = selectedRevision || pinnedRevision || (!w?.activeRevision ? w?.headRevision : "") || "";
  const viewingPreview = previewOnly || !pinnedRevision || hash !== pinnedRevision;
  const pageIdentity = `${id}:${hash}:${w?.bindingVersion}`;
  const [dismissedUpdate, setDismissedUpdate] = useState("");
  const capabilities = useClientCapabilities();
  const settings = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: () => getSettings(token),
    enabled: capabilities.configuration && Boolean(token),
  });
  const showPreviewVersions = boolSetting(settings.data?.settings, SETTINGS_KEYS.showWidgetPreviewVersions, false);
  const isInstalled = Boolean(w && isInstalledWidget(w));
  const registryURL = isInstalled ? w?.origin?.registryURL : undefined;
  const catalog = useQuery({
    queryKey: ["widget-catalog", registryURL],
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchWidgetRegistry(registryURL!, signal),
    staleTime: 300000,
    retry: false,
    enabled: Boolean(isInstalled && registryURL),
  });
  const entry = catalog.data?.items.find((item) => item.id === w?.origin?.packageID);
  const release = entry && compatibleWidgetRelease(entry, showPreviewVersions, w?.origin);
  const modified = Boolean(w && w.origin && w.headRevision !== w.origin.sourceHash);
  const remoteUpdateAvailable = Boolean(
    entry &&
      release &&
      w &&
      w.origin &&
      !w.origin.copy &&
      !modified &&
      comparePluginVersions(release.version, w.origin.version) > 0,
  );
  const [dismissedRemoteVersion, setDismissedRemoteVersion] = useState("");
  const upgradeUpdate = useMutation({
    mutationFn: async () => {
      if (!w || !w.origin || !entry || !release || !registryURL) return;
      const packageJSON = await fetchWidgetPackage(release, registryURL);
      let result = await installWidgetPackage(token, {
        packageJSON,
        packageHash: release.packageHash,
        registryURL,
        packageID: entry.id,
        version: release.version,
        mode: "upgrade",
        locale,
        clientRequestID: newClientID(),
        itemID: w.id,
        expectedRevision: w.revision,
      });
      if (result.activeRevision !== result.headRevision) {
        const built = await buildWidget(token, result.id, result.headRevision);
        if (!built.ok)
          throw new Error(built.diagnostics.map((d) => d.message).join("\n"));
        result = await activateWidget(
          token,
          result.id,
          result.revision,
          result.headRevision,
        );
      }
      cacheStudioItem(client, result);
      await invalidateStudioItems(client);
      const selection = await selectWidgetPage(token, result.id, pageSessionID, result.activeRevision);
      client.setQueryData(widgetPageSelectionKey(result.id, pageSessionID), selection);
      setSelectedRevision(undefined);
      return result;
    },
    onSuccess: () => {
      toast.success(t("studio.hub.updated"));
    },
    onError: (error) => toast.error(t("studio.hub.failed"), { description: error.message }),
  });
  const reloadUpdate = useMutation({
    mutationFn: () => selectWidgetPage(token, id, pageSessionID, w!.activeRevision),
    onSuccess: (selection) => {
      client.setQueryData(widgetPageSelectionKey(id, pageSessionID), selection);
      setSelectedRevision(undefined);
    },
    onError: (error) => toast.error(error.message),
  });
  const activation = useWidgetActivation({
    token, scope: pageSessionID, viewKey: JSON.stringify([id, selectedRevision]), enabled: visible && !previewOnly,
    onItem: (updated) => {
      const cached = client.getQueryData<StudioItem>(studioKeys.detail(updated.id));
      if (!cached || cached.revision < updated.revision || (cached.revision === updated.revision && client.getQueryState(studioKeys.detail(updated.id))?.status === "error"))
        cacheStudioItem(client, updated);
    },
    onSelected: (selection) => {
      client.setQueryData(widgetPageSelectionKey(id, pageSessionID), selection);
      setSelectedRevision(undefined);
      setShowVersions(false);
    },
  });
  const favoriteActorSessionID = sessionID ?? favoriteSessionID;
  const source = useQuery({
    queryKey: [...studioKeys.detail(id), "source", hash],
    queryFn: () => readWidgetRevision(token, id, hash),
    enabled: !!hash,
  });
  const readiness = useWidgetReadiness({ token, item: w, sources: source.data?.manifest.sources, hash,
    sessionID: pageSessionID, visible: visible && !previewOnly, autoBind: !previewOnly });
  const connections = readiness.connections;
  const [showActions, setShowActions] = useState(false);
  const [runtimeError, setRuntimeError] = useState("");
  const sdkCompatible = !source.data || supportsVersion(source.data.manifest.sdkVersion, sdkPolicy.sdkVersion);
  const built = useQuery({
    queryKey: ["widget-build", id, hash, sdkPolicy.sdkVersion],
    queryFn: () => buildWidget(token, id, hash),
    enabled: !!hash && !!source.data && sdkCompatible,
    staleTime: Infinity,
    retry: false,
  });
  useEffect(() => {
    setRuntimeError("");
    setFindOpen(false);
  }, [hash, w?.bindingVersion]);
  const page = () => widgetPage(pageIdentity, pageSessionID);
  const changeZoom = (action: "in" | "out" | "reset") => {
    const guest = page();
    if (guest) setZoomPercent(zoomWidgetPage(guest, action));
  };
  const printPage = () => {
    const guest = page();
    if (!guest) return;
    void guest.print({ printBackground: true, usePrinterDefaultPageSize: true }).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error);
      if (!/cancel/i.test(reason)) toast.error(t("browser.printFailed"), { description: reason });
    });
  };
  const refreshPage = async () => {
    // Initialization failures and crashed guests must also be reloadable.
    try {
      setRuntimeError("");
      // A previously activated source preview may still have an older page
      // pin. Refresh can select the displayed active revision without moving
      // independent pages or activating an unapproved draft.
      if (!previewOnly && hash === w?.activeRevision && pinnedRevision !== hash) {
        toast.info(t("studio.updateStateWarning"));
        const selection = await selectWidgetPage(token, id, pageSessionID, hash);
        client.setQueryData(widgetPageSelectionKey(id, pageSessionID), selection);
      }
      reloadWidgetRuntime(id, hash, pageSessionID);
    } catch (error) {
      setRuntimeError(`${t("studio.refreshFailed")}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const mutate = useMutation({
    mutationFn: async (action: () => Promise<StudioItem>) => action(),
    onSuccess: (updated) => cacheStudioItem(client, updated),
    onError: (e) => toast.error(e.message),
  });
  const removal = useRemoveStudioItem(token, onArchived);
  const confirmation = useWidgetConfirmation(
    token,
    `${id}:${hash}:${w?.bindingVersion}`,
    visible,
  );
  const actions = useQuery({
    queryKey: [...studioKeys.detail(id), "actions"],
    queryFn: () => listWidgetActions(token, id),
    enabled: showActions && !!source.data,
  });
  const accountChoices = readiness.states.filter(state => state.plugin?.enabled && state.connections.length >= 2);
  const pageAvailable = sdkCompatible && !!built.data?.html && readiness.ready && !readiness.issue;
  const [openedIdentity, setOpenedIdentity] = useState("");
  useEffect(() => { if (pageAvailable) setOpenedIdentity(pageIdentity); }, [pageAvailable, pageIdentity]);
  const retainingContent = openedIdentity === pageIdentity;
  useEffect(() => {
    if (!visible || previewOnly || !pageAvailable) return;
    const shortcut = (key: string) => {
      if (key === "f") setFindOpen(true);
      if (key === "p") printPage();
      if (key === "Escape") setFindOpen(false);
    };
    const fromGuest = (event: Event) => {
      const detail = (event as CustomEvent<{ identity: string; sessionID: string; key: string }>).detail;
      if (detail.identity === pageIdentity && detail.sessionID === pageSessionID) shortcut(detail.key);
    };
    const fromHost = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || (!event.metaKey && !event.ctrlKey)) return;
      if (event.target instanceof Element && event.target.closest('[data-chat-pane-role]')) return;
      const key = event.key.toLowerCase();
      if (key !== "f" && key !== "p") return;
      event.preventDefault();
      shortcut(key);
    };
    window.addEventListener("pudding:widget:shortcut", fromGuest);
    window.addEventListener("keydown", fromHost, true);
    return () => {
      window.removeEventListener("pudding:widget:shortcut", fromGuest);
      window.removeEventListener("keydown", fromHost, true);
    };
  }, [visible, previewOnly, pageAvailable, pageIdentity, pageSessionID]);
  const onRequest = async (request: WidgetRequest) => {
    if (!w || !source.data) throw new Error(t("studio.unavailable"));
    if (previewOnly && request.method !== "query" && request.method !== "linksList" && request.method !== "storageRead")
      throw new Error(t("studio.previewReadOnly"));
    if (request.method === "storageRead") {
      z.object({}).strict().parse(request.params);
      return readWidgetData(token, id, request.signal);
    }
    if (request.method === "storageWrite") {
      if (viewingPreview || !request.targetID) throw new Error(t("studio.inactiveActionsDisabled"));
      const input = widgetDataWrite.parse(request.params);
      const saved = await writeWidgetData(token, id, hash, input.expectedVersion, input.data, request.targetID, request.signal);
      window.dispatchEvent(new CustomEvent("pudding:widget:storage-changed", { detail: { itemID: id } }));
      return saved;
    }
    if (["linksCreate", "linksRemove", "requestAgent"].includes(request.method)) {
      if (viewingPreview || !request.targetID) throw new Error(t("studio.inactiveActionsDisabled"));
      await authorizeWidgetPage(token, id, hash, request.targetID);
    }
    if (request.method === "linksList")
      return listWidgetLinks(token, id);
    if (request.method === "linksCreate" || request.method === "linksRemove") {
      if (request.method === "linksCreate") {
        const link = widgetLinkInput.parse(request.params);
        return confirmation.confirm(
          {
            kind: "local",
            details: { ...link, bindings: w.bindings },
            execute: () =>
              createWidgetLink(token, id, w.revision, hash, link),
          },
          request.signal,
        );
      }
      const { linkID } = z
        .object({ linkID: z.string().min(1) })
        .strict()
        .parse(request.params);
      const current = await listWidgetLinks(token, id);
      const link = current.links.find((l) => l.id === linkID);
      if (!link) throw new Error(t("studio.unavailable"));
      return confirmation.confirm(
        {
          kind: "local",
          details: { remove: link },
          execute: () => removeWidgetLink(token, id, w.revision, linkID),
        },
        request.signal,
      );
    }
    if (request.method === "interactionCandidates") {
      if (viewingPreview) throw new Error(t("studio.inactiveActionsDisabled"));
      const sessions = await listWidgetSessionCandidates(token);
      const available = new Set(sessions.map((s) => s.id));
      return {
        sessions,
        preferredSessionIDs: preferredWidgetSessionIDs(
          pageSessionID,
          openingRoute,
        ).filter((id) => available.has(id)),
        maxSessions: 15,
      };
    }
    if (request.method === "interactionConnect") {
      if (viewingPreview || !request.targetID)
        throw new Error(t("studio.inactiveActionsDisabled"));
      await authorizeWidgetPage(token, id, hash, request.targetID);
      const input = widgetInteractionConnect.parse(request.params);
      if (new Set(input.sessionIDs).size !== input.sessionIDs.length)
        throw new Error("Duplicate session");
      return input;
    }
    if (request.method === "requestAgent") {
      const params = z
        .object({
          prompt: z.string().trim().min(1).max(10000),
          context: z.unknown().optional(),
        })
        .strict()
        .parse(request.params);
      return confirmation.confirm(
        {
          kind: "agent",
          ...params,
          source: { itemID: id, revisionHash: hash },
        },
        request.signal,
      );
    }
    if (request.method === "exportFile") {
      const file = widgetExportPayload(request.params);
      const result = await saveWidgetExport(
        file.filename,
        file.bytes,
      );
      return { saved: result.saved };
    }
    const operationID = request.operationID || "";
    const operation = source.data.manifest.operations[operationID];
    if (!operation) throw new Error(t("studio.unknownOperation"));
    if (request.method === "action") {
      if (viewingPreview || !request.targetID) throw new Error(t("studio.inactiveActionsDisabled"));
      const action = await prepareWidgetAction(
        token,
        id,
        hash,
        w.bindingVersion,
        operationID,
        request.params,
        newClientID(),
        request.targetID,
      );
      const result = await executePreparedWidgetAction(
        action,
        request.signal,
        () => confirmation.confirm({ kind: "action", action }, request.signal),
        () => executeWidgetAction(token, id, action.id),
      );
      await client.invalidateQueries({ queryKey: ["widget-query", id] });
      await client.invalidateQueries({
        queryKey: [...studioKeys.detail(id), "actions"],
      });
      return result;
    }
    if (!readiness.ready || readiness.issue) {
      if (previewOnly) throw new Error(t("studio.connection.waiting"));
      throw new WidgetReadinessError("widget_setup_required", t("studio.connection.waiting"));
    }
    try { return await client.fetchQuery({
      queryKey: [
        "widget-query",
        id,
        operationID,
        hash,
        operation.source,
        w.bindings[operation.source],
        w.bindingVersion,
        connections.dataUpdatedAt,
        request.params,
      ],
      staleTime: 0,
      retry: false,
      queryFn: async ({ signal }) => {
        const combinedSignal = AbortSignal.any([signal, request.signal]);
        const result = await queryWidget(
          token,
          id,
          hash,
          w.bindingVersion,
          operationID,
          request.params,
          combinedSignal,
        );
        const accountAvatarURL = connections.data?.connections.find(
          (connection) => connection.id === w.bindings[operation.source],
        )?.account?.avatarURL;
        return localizeAccountAvatar(result, accountAvatarURL, combinedSignal);
      },
    }); } catch (error) {
      if (!previewOnly && !request.signal.aborted && readiness.report(error, operation.source)) {
        throw new WidgetReadinessError("widget_setup_required", t("studio.connection.waiting"));
      }
      throw error;
    }
  };
  if (previewOnly && (detail.isLoading || detail.error || !w)) return null;
  if (detail.isLoading)
    return (
      <div className="m-auto">
        <Spinner />
      </div>
    );
  if (!w)
    return (
      <div className="flex h-full min-h-0 min-w-0 flex-col">
        <WidgetErrorPanel kind="load" detail={detail.error?.message || t("studio.unavailable")} />
      </div>
    );
  if (previewOnly) return sdkCompatible && built.data?.html && readiness.ready ? (
    <WidgetFrame html={built.data.html} identity={`${id}:${hash}:${w.bindingVersion}`} title={studioItemDisplayName(w, locale)}
      sessionID={sessionID} inspectionSurface="preview" onRequest={onRequest} onError={setRuntimeError} />
  ) : null;
  const waitingForSelection = !previewOnly && w.activeRevision && !pinnedRevision && !selectedRevision;
  const loadError = (waitingForSelection ? pageSelection.error : source.error)?.message || detail.error?.message;
  const buildError = built.error?.message || (built.data && !built.data.ok ? widgetBuildErrorDetails(built.data) || t("studio.widgetError.build") : "");
  const compatibilityError = !sdkCompatible || [source.error, built.error, pageSelection.error].some(isWidgetSDKError);
  const failure = compatibilityError ? { kind: "compatibility" as const, detail: t("studio.widgetError.compatibilityHint") } : loadError ? { kind: "load" as const, detail: loadError }
    : buildError ? { kind: "build" as const, detail: buildError }
    : runtimeError ? { kind: "runtime" as const, detail: runtimeError } : null;
  const issueSource = readiness.states.find(state => state.slot === readiness.issue?.slot);
  const promptSource = readiness.blocker || (issueSource && { ...issueSource,
    connection: connections.data?.connections.find(connection => connection.id === readiness.issue?.connectionID) || issueSource.connection });
  const promptKind = readiness.error ? "snapshot" : readiness.blocker ? readiness.blocker.kind as Exclude<WidgetSourceReadiness["kind"], "ready"> : readiness.issue?.kind;
  const selectAccount = async (slot: string, connectionID: string) => {
    try { cacheStudioItem(client, await bindWidget(token, id, w.revision, hash, { ...w.bindings, [slot]: connectionID })); }
    catch (error) { readiness.report(error, slot, connectionID); throw error; }
  };
  const connectionPrompt = promptKind ? <WidgetConnectionPrompt token={token} banner={retainingContent} source={promptSource} kind={promptKind}
    connections={connections.data?.connections ?? []} canConfigure={capabilities.configuration}
    onRetry={readiness.retry}
    onSelect={selectAccount} /> : null;
  const activationFeedback = activation.error ? (
    <div role="alert" data-widget-activation-error className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2 text-sm">
      <div className="mr-auto min-w-0">
        <p>{t(activation.conflict ? "studio.activationConflict" : "studio.activationIncomplete")}</p>
        {!activation.conflict ? <p className="mt-1 break-words text-xs text-muted-foreground">{activation.error}</p> : null}
      </div>
      {!activation.conflict ? <Button size="sm" data-widget-activation-retry disabled={mutate.isPending || activation.pending} onClick={() => void activation.retry()}>{t("common.retry")}</Button> : null}
      <Button size="sm" variant="ghost" onClick={activation.dismiss}>{t("common.close")}</Button>
    </div>
  ) : null;
  return (
    <>
      {visible ? confirmation.dialog : null}
      {removal.dialog}
      {showPermissions && visible ? <WidgetPermissionsDialog itemID={id} name={studioItemDisplayName(w, locale)} onClose={() => setShowPermissions(false)} /> : null}
      {showAppearance && visible && !isInstalledWidget(w) ? <ItemAppearanceDialog name={w.name} icon={w.icon} iconColor={w.iconColor}
        pending={mutate.isPending} onClose={() => setShowAppearance(false)}
        onSave={(icon, iconColor) => mutate.mutate(
          () => updateItemAppearance(token, id, w.revision, icon, iconColor),
          { onSuccess: () => setShowAppearance(false) },
        )} /> : null}
      <Dialog open={showVersions && visible} onOpenChange={setShowVersions}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("studio.versionHistory")}</DialogTitle>
            <DialogDescription>{t("studio.versionHistoryHint")}</DialogDescription>
          </DialogHeader>
          {activationFeedback}
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {versions.isLoading ? <Spinner /> : null}
            {versions.error ? <p role="alert" className="text-destructive">{versions.error.message}</p> : null}
            {versions.data?.revisions.map((revision) => (
              <div key={revision.hash} className="flex items-center gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">
                    {new Date(revision.createdAt).toLocaleString()}
                    {revision.hash === w.activeRevision ? ` · ${t("studio.active")}` : ""}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">{revision.hash.slice(0, 8)}</p>
                </div>
                {revision.hash !== hash ? (
                  <Button size="sm" variant="ghost" data-widget-preview={revision.hash} onClick={() => {
                    setSelectedRevision(revision.hash);
                    setShowVersions(false);
                  }}>
                    {t("studio.previewVersion")}
                  </Button>
                ) : null}
                {revision.hash !== w.activeRevision && revision.buildReceipt?.ok ? (
                  <Button
                    size="sm"
                    variant="outline"
                    data-widget-restore={revision.hash}
                    disabled={mutate.isPending || activation.pending}
                    onClick={() => void activation.start(w, revision.hash)}
                  >
                    {t(revision.hash === w.headRevision ? "studio.activate" : "studio.restoreVersion")}
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <StudioToolbar><div data-studio-widget-toolbar className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--workspace-border)] bg-[var(--workspace-content-toolbar-background)] px-3">
        <div data-studio-content-title className="mr-auto flex min-w-0 items-center gap-2">
          <h2 className="truncate text-sm font-medium">{studioItemDisplayName(w, locale)}</h2>
          <WidgetOriginBadge item={w} />
        </div>
        {w.headRevision && w.headRevision !== w.activeRevision && hash === w.headRevision && built.data?.ok ? (
          <Button size="sm" data-widget-activate disabled={mutate.isPending || activation.pending} onClick={() => void activation.start(w, w.headRevision)}>
            {t("studio.activate")}
          </Button>
        ) : null}
        {!!source.data ? (
          <>
            {accountChoices.map(({ slot, pluginID, connections: options }) => (
              <Select
                key={slot}
                value={options.some((connection) => connection.id === w.bindings[slot]) ? w.bindings[slot] : undefined}
                onValueChange={(connectionID) =>
                  mutate.mutate(() =>
                    bindWidget(token, id, w.revision, hash, {
                      ...w.bindings,
                      [slot]: connectionID,
                    }),
                  )
                }
              >
                <SelectTrigger size="sm" className="w-44 text-xs" aria-label={`${t("studio.account")} ${pluginID} · ${slot}`}>
                  <SelectValue placeholder={`${pluginID} · ${t("studio.selectAccount")}`} />
                </SelectTrigger>
                <SelectContent position="item-aligned" align="center">
                  {options.map((connection) => (
                    <SelectItem key={connection.id} value={connection.id}>
                      {connection.name || connection.account?.login || connection.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ))}
          </>
        ) : null}
        <ShellActionButton
          aria-label={t("studio.refresh")}
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          disabled={!pageAvailable}
          size="icon-sm"
          type="button"
          onClick={refreshPage}
        >
          <RefreshCw className="size-4" />
        </ShellActionButton>
        {favoriteActorSessionID ? (
          <LibraryFavoriteButton
            token={token}
            sessionID={favoriteActorSessionID}
            target={{ kind: "studio", savedItemID: id }}
          />
        ) : null}
        <Popover open={findOpen && visible && pageAvailable} onOpenChange={setFindOpen}>
          <PopoverAnchor asChild>
            <span className="inline-flex shrink-0">
              <DropdownMenu onOpenChange={(open) => {
                if (open) setZoomPercent(Math.round((page()?.getZoomFactor() ?? 1) * 100));
              }}>
                <DropdownMenuTrigger asChild>
                  <ShellActionButton
                    aria-label={t("studio.moreActions")}
                    className="relative h-7 w-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
                    size="icon-sm"
                    type="button"
                  >
                    <EllipsisVertical className="size-4" />
                  </ShellActionButton>
                </DropdownMenuTrigger>
                <AppDropdownMenuContent align="end" className="w-72" onCloseAutoFocus={(event) => {
                  if (findOpen) event.preventDefault();
                }}>
                  {pageAvailable ? <PageMenuItems onFind={() => setFindOpen(true)} onPrint={printPage} zoomPercent={zoomPercent} onZoom={changeZoom} /> : null}
                  {hash ? (
                    <AppDropdownMenuItem onSelect={() => setShowVersions(true)}>
                      {t("studio.versionHistory")}
                    </AppDropdownMenuItem>
                  ) : null}
                  {!!source.data ? (
                    <AppDropdownMenuItem onSelect={() => setShowActions((value) => !value)}>
                      {t("studio.actionHistory")}
                    </AppDropdownMenuItem>
                  ) : null}
                  {!isInstalledWidget(w) ? <AppDropdownMenuItem onSelect={() => setShowAppearance(true)}>
                    {t("studio.appearance")}
                  </AppDropdownMenuItem> : null}
                  {desktopBridge()?.widgetPermissions ? <AppDropdownMenuItem data-widget-permissions-open onSelect={() => setShowPermissions(true)}>
                    {t("studio.permissions.title")}
                  </AppDropdownMenuItem> : null}
                  <AppDropdownMenuItem disabled={removal.isPending} onSelect={() => removal.remove(w)}>
                    {isInstalledWidget(w) ? <Trash2 /> : <Archive />}{t(isInstalledWidget(w) ? "studio.uninstall" : "studio.archive")}
                  </AppDropdownMenuItem>
                </AppDropdownMenuContent>
              </DropdownMenu>
            </span>
          </PopoverAnchor>
          <PopoverContent align="end" className="w-[22rem] max-w-[calc(100vw-1.5rem)] gap-0 p-1" sideOffset={7}
            onInteractOutside={(event) => event.preventDefault()}>
            <WidgetFindBar identity={pageIdentity} sessionID={pageSessionID} onClose={() => setFindOpen(false)} />
          </PopoverContent>
        </Popover>
      </div></StudioToolbar>
      {!showVersions ? activationFeedback : null}
      {!viewingPreview &&
        (remoteUpdateAvailable && release && dismissedRemoteVersion !== release.version ? (
          <div data-widget-update className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-muted/40 px-4 py-2 text-xs">
            <div className="mr-auto">
              <p>{t("studio.remoteUpdateAvailable", { version: `v${release.version}` })}</p>
              <p className="mt-1 text-muted-foreground">{t("studio.updateStateWarning")}</p>
            </div>
            <Button size="sm" variant="ghost" disabled={upgradeUpdate.isPending} onClick={() => setDismissedRemoteVersion(release.version)}>
              {t("studio.updateLater")}
            </Button>
            <Button size="sm" data-widget-upgrade-update disabled={upgradeUpdate.isPending} onClick={() => upgradeUpdate.mutate()}>
              {upgradeUpdate.isPending ? <Spinner className="size-3.5" /> : null}
              {t("studio.remoteUpdateAction")}
            </Button>
          </div>
        ) : pinnedRevision && w?.activeRevision && pinnedRevision !== w.activeRevision && dismissedUpdate !== w.activeRevision ? (
          <div data-widget-update className="flex shrink-0 flex-wrap items-center gap-3 border-b bg-muted/40 px-4 py-2 text-xs">
            <div className="mr-auto">
              <p>{t("studio.updateAvailable")}</p>
              <p className="mt-1 text-muted-foreground">{t("studio.updateStateWarning")}</p>
            </div>
            <Button size="sm" variant="ghost" disabled={reloadUpdate.isPending} onClick={() => setDismissedUpdate(w.activeRevision)}>
              {t("studio.updateLater")}
            </Button>
            <Button size="sm" data-widget-reload-update disabled={reloadUpdate.isPending} onClick={() => reloadUpdate.mutate()}>
              {reloadUpdate.isPending ? <Spinner className="size-3.5" /> : null}
              {t("studio.updateReload")}
            </Button>
          </div>
        ) : null)}
      {isWidgetHistoryPreview(selectedRevision, pinnedRevision, w.activeRevision) ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
          <span>{t("studio.historyPreview")}</span>
          <Button size="sm" variant="ghost" onClick={() => setSelectedRevision(undefined)}>
            {t("studio.backToCurrent")}
          </Button>
        </div>
      ) : null}
      {showActions && !!source.data ? (
        <div className="max-h-72 shrink-0 overflow-y-auto border-b p-4 text-sm">
          <div className="font-medium">{t("studio.actionHistory")}</div>
          <p className="mt-1 text-xs text-muted-foreground">{t("studio.actionHistoryHint")}</p>
          {actions.isLoading ? <Spinner /> : null}
          {actions.error ? <p role="alert" className="text-destructive">{actions.error.message}</p> : null}
          {actions.data?.actions.length ? (
            <div>
              {actions.data.actions.map((a) => (
                <div key={a.id} className="mt-2 rounded-lg border p-2">
                  <p>
                    {a.spec.description || a.spec.operationID} ·{" "}
                    {t(`studio.actionState.${a.state}`)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {a.spec.connectionID} ·{" "}
                    {new Date(a.createdAt).toLocaleString()}
                  </p>
                  {a.state === "unknown" ? (
                    <p className="text-xs text-destructive">
                      {t("studio.unknownHint")}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          ) : !actions.isLoading && !actions.error ? (
            <p className="mt-2 text-muted-foreground">{t("studio.noActions")}</p>
          ) : null}
        </div>
      ) : null}
      {failure ? <WidgetErrorPanel kind={failure.kind} detail={failure.detail} /> : null}
      {retainingContent ? connectionPrompt : null}
      <WidgetClipboardPermissionHint itemID={id} visible={visible && !previewOnly && pageAvailable} onManage={() => setShowPermissions(true)} />
      <div className="relative min-h-0 flex-1">
        {!previewOnly && w.activeRevision && !pinnedRevision && !selectedRevision ? (
          pageSelection.error ? null : (
            <div className="flex h-full items-center justify-center"><Spinner /></div>
          )
        ) : !hash ? (
          <WidgetStart onStart={() => startAuthoring({ itemID: id, name: w.name })} />
        ) : !sdkCompatible || source.error ? null : source.isLoading ? (
          <div className="flex h-full items-center justify-center">
            <Spinner />
          </div>
        ) : built.isLoading ? (
          <div className="flex h-full items-center justify-center gap-2">
            <Spinner />
            {t("studio.building")}
          </div>
        ) : built.error || (built.data && !built.data.ok) ? null : readiness.loading && !retainingContent ? (
          <div className="flex h-full items-center justify-center"><Spinner /></div>
        ) : !retainingContent && connectionPrompt ? connectionPrompt : built.data?.html ? (
          <WidgetFrame
            html={built.data.html}
            identity={`${id}:${hash}:${w.bindingVersion}`}
            title={studioItemDisplayName(w, locale)}
            visible={visible}
            sessionID={sessionID}
            onRequest={onRequest}
            onError={setRuntimeError}
          />
        ) : null}
        <WidgetAskPudding token={token} item={{ ...w, name: studioItemDisplayName(w, locale) }} revision={hash} available={pageAvailable}
          identity={pageIdentity} sessionID={sessionID} visible={visible} />
      </div>
    </>
  );
}
