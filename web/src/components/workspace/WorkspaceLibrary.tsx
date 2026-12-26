import { BrowserStartIllustration } from "@/browser/BrowserStartIllustration";
import { WorkspaceSearch } from "./WorkspaceSearch";
import type { ElectronBrowserSurfaceTab } from "@/browser/useElectronRequiredBrowserTabs";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { WorkspaceStartContext, type WorkspaceStartNavigation } from "@/hooks/useSessionWorkspacePresentation";
import {
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { ScheduledTaskView } from "@/api/client";
import type { AssistantTask, ChildSession, LibraryEntry } from "@/contracts/api";
import { AssistantTaskList, assistantTaskFinished } from "@/components/assistant/AssistantTaskCard";
import { useConversationOutputs, type ConversationOutput } from "@/components/conversationOutputs";
import { ConversationOutputRow } from "@/components/ConversationOutputRow";
import { ImageLightbox, type ImageLightboxItem } from "@/components/ImageLightbox";
import { scheduledTaskStatus } from "@/lib/scheduledTasks";
import { AppTooltip } from "@/components/AppTooltip";
import { overviewActivityCardClass, overviewActivityGridClass } from "@/components/ActivityGroup";
import { CollaborationActivitySection } from "@/components/CollaborationActivitySection";
import { ScheduledTaskActivityRow } from "@/components/ScheduledTaskActivityRow";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import {
  ArrowLeft,
  FolderClosed,
  ChevronRight,
  Trash2,
} from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { useWorkspacePresentation } from "@/state/workspaceStore";
import { LibraryHistoryRows, useLibraryBrowserHistory } from "./LibraryHistory";
import { LibraryRows } from "./LibraryRows";
import { LibraryExpandButton, LibraryTime, useLibraryColumns, WorkspaceLibraryGrid } from "./WorkspaceLibraryGrid";
import { WorkspaceRecentShortcuts } from "./WorkspaceRecentShortcuts";
import { useSessionFiles } from "./useLibrary";

type LibraryQuery = {
  isLoading: boolean;
  isError: boolean;
  refetch: () => unknown;
};

export function WorkspaceLibrary({
  active,
  sessionID,
  token,
  entries,
  savedQuery,
  browserTabsQuery,
  childSessions,
  childrenQuery,
  assistantTasks = [],
  assistantTasksQuery,
  hasProject,
  browserTab,
  navigating,
  openedItemIDs,
  scheduledTasks,
  scheduledTasksQuery,
  onOpenSaved,
  onOpenBrowserURL,
  onOpenTab,
  searchRef,
}: {
  searchRef: RefObject<HTMLInputElement | null>;
  active: boolean;
  sessionID: string;
  token: string;
  entries: LibraryEntry[];
  savedQuery: LibraryQuery;
  browserTabsQuery: LibraryQuery;
  childSessions: ChildSession[];
  childrenQuery: LibraryQuery;
  assistantTasks?: AssistantTask[];
  assistantTasksQuery?: LibraryQuery;
  hasProject?: boolean;
  browserTab?: ElectronBrowserSurfaceTab;
  navigating?: boolean;
  openedItemIDs?: ReadonlySet<string>;
  scheduledTasks: ScheduledTaskView[];
  scheduledTasksQuery: LibraryQuery;
  onOpenSaved: (item: { id: string; title?: string }) => void;
  onOpenBrowserURL: (url: string) => void;
  onOpenTab: WorkspaceStartNavigation["openTab"];
}) {
  const { t } = useI18n();
  const { embeddedBrowser } = useClientCapabilities();
  const files = useSessionFiles(token, sessionID, active && hasProject === false);
  const [image, setImage] = useState<ImageLightboxItem>();
  const [shortcutsExpanded, setShortcutsExpanded] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(20);
  const [confirmClear, setConfirmClear] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  const presentation = useWorkspacePresentation(active ? sessionID : undefined);
  const columns = useLibraryColumns(resultsRef, presentation);
  const browser = useLibraryBrowserHistory(active && embeddedBrowser, token, sessionID, historyExpanded);
  const outputs = useConversationOutputs(token, sessionID, active);
  const sorted = useMemo(() => [...entries].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)), [entries]);
  const favorites = sorted.filter(entry => entry.favoriteID);
  const studio = sorted.filter(entry => entry.kind === "studio" && !entry.favoriteID);
  const openEntry = (entry: LibraryEntry) => {
    if (entry.kind === "studio" && entry.savedItemID) onOpenSaved({ id: entry.savedItemID });
    else if (entry.url) onOpenBrowserURL(entry.url);
  };
  const savedProps = { token, sessionID, openedItemIDs, onOpen: openEntry };
  const current = assistantTasks.filter(task => !assistantTaskFinished(task));
  const finished = assistantTasks.filter(assistantTaskFinished);
  const schedules = [...scheduledTasks].sort(compareSchedules);
  const recent = outputs.filter(item => item.kind !== "studio" || entries.some(entry => entry.savedItemID === item.itemID));
  const history = embeddedBrowser ? browser.history.data?.history || [] : [];
  const loading = savedQuery.isLoading || browserTabsQuery.isLoading ||
    (embeddedBrowser && browser.history.isFetching) || childrenQuery.isLoading ||
    scheduledTasksQuery.isLoading || assistantTasksQuery?.isLoading;
  const failed = savedQuery.isError || browserTabsQuery.isError || (embeddedBrowser && browser.history.isError);
  const hasChildren = childSessions.length || childrenQuery.isLoading || childrenQuery.isError;
  const hasSchedules = schedules.length || scheduledTasksQuery.isLoading || scheduledTasksQuery.isError;
  const hasTasks = assistantTasks.length || assistantTasksQuery?.isError || hasChildren || hasSchedules;
  const busy = loading || files?.query.isLoading;
  const empty = !busy && !failed && !files?.query.isError && !hasTasks && !recent.length && !favorites.length && !studio.length && !history.length;
  const navigateResults = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      event.altKey || event.ctrlKey || event.metaKey || !["Escape", "ArrowDown", "ArrowUp"].includes(event.key)) return;
    const buttons = Array.from(
      resultsRef.current?.querySelectorAll<HTMLElement>(
        ":is([data-library-open],[data-recent-site],[data-recent-widget],[data-assistant-task-open],[data-scheduled-task-id],[data-child-session-id],[data-overview-output] > :is(a,button)):not(:disabled)",
      ) || [],
    );
    const index = buttons.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    if (event.key === "Escape" || (event.key === "ArrowUp" && index === 0)) {
      searchRef.current?.focus();
    } else {
      const next = buttons[Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1))];
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: "nearest" });
    }
  };
  return (
    <WorkspaceStartContext.Provider value={{ openTab: onOpenTab, openURL: onOpenBrowserURL }}>
    <section
      data-workspace-library
      data-workspace-overview
      aria-label={t("browser.newTab")}
      aria-hidden={!active}
      aria-busy={Boolean(busy)}
      onKeyDown={navigateResults}
      className={cn(
        "@container absolute inset-0 flex flex-col overflow-hidden bg-[var(--workspace-chrome-background)]",
        !active && "hidden",
      )}
    >
      <div className="flex h-11 shrink-0 items-center border-b border-[var(--workspace-border)] bg-[var(--workspace-content-toolbar-background)] px-3">
        <WorkspaceSearch active={active} sessionID={sessionID} token={token} searchRef={searchRef} browserTab={browserTab}
          navigating={navigating} loading={Boolean(loading)} narrow={columns.studio < 3} entries={sorted} openedItemIDs={openedItemIDs}
          assistantTasks={assistantTasks} childSessions={childSessions} schedules={schedules} outputs={recent}
          onPreviewImage={setImage} onOpen={openEntry} onOpenTab={onOpenTab} onOpenBrowserURL={onOpenBrowserURL} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[58.5rem] px-3.5 pt-5 pb-10 @min-[32rem]:px-6">
        {files?.query.isError && <OverviewQueryStatus query={files.query} error={t("project.browserLoadFailed")} />}
        {(hasProject || files?.query.isSuccess) && <button type="button" data-workspace-project-open onClick={() => onOpenTab("project")} disabled={navigating}
          className="group mb-5 flex w-full min-w-0 items-center gap-2.5 rounded-xl border border-border/80 px-3 py-2 text-left transition-colors hover:bg-item-hover focus-visible:ring-2 focus-visible:ring-ring">
          <span className="grid size-7 shrink-0 place-items-center rounded-full bg-info/10 text-info">
            <FolderClosed className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <span className="max-w-full shrink-0 truncate text-sm font-medium">{t(hasProject ? "project.browserFiles" : "workspace.sessionFiles")}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground transition-colors group-hover:text-link group-focus-visible:text-link">
            {t("studio.hub.open")}<ChevronRight className="size-3.5" />
          </span>
        </button>}
        <div data-overview-results ref={resultsRef} className="flex min-w-0 flex-col gap-5">
          {active && embeddedBrowser && (
            <WorkspaceRecentShortcuts {...savedProps} entries={sorted} columns={columns.shortcuts}
              expanded={shortcutsExpanded} onToggle={() => setShortcutsExpanded(value => !value)}
              pending={navigating} onOpenBrowserURL={onOpenBrowserURL} />
          )}
          {active && Boolean(hasTasks) && (
            <div data-overview-session role="group" aria-label={t("workspace.overview.session")}
              className="min-w-0 divide-y divide-border/60 rounded-xl border border-border/80">
              <AssistantTaskList token={token} tasks={current} presentation="overview"
                error={assistantTasksQuery?.isError} onRetry={() => void assistantTasksQuery?.refetch()} />
              {Boolean(hasChildren) && <div data-overview-collaboration className="p-3">
                {childSessions.length > 0 && <CollaborationActivitySection
                  children={childSessions} sessionID={sessionID} token={token} presentation="overview" overviewColumns={columns.activity} />}
                <OverviewQueryStatus query={childrenQuery} error={t("collaboration.loadFailed")} />
              </div>}
              {Boolean(hasSchedules) && <ScheduledTasksOverview key={sessionID} token={token} schedules={schedules}
                columns={columns.activity} query={scheduledTasksQuery} />}
              <AssistantTaskList token={token} tasks={finished} presentation="finished" onRetry={() => void assistantTasksQuery?.refetch()} />
            </div>
          )}
          {active && recent.length > 0 && (
            <RecentOutputs outputs={recent} {...savedProps} entries={entries} onPreviewImage={setImage} />
          )}
          {failed ? (
            <div
              role="alert"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              {t("workspace.libraryLoadFailed")}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  void browserTabsQuery.refetch();
                  if (embeddedBrowser) void browser.history.refetch();
                  void savedQuery.refetch();
                }}
              >
                {t("common.refresh")}
              </Button>
            </div>
          ) : null}
          {!embeddedBrowser && favorites.length > 0 && <SavedGroup entries={favorites} columns={columns.shortcuts} favorites
            disabled={navigating} {...savedProps} />}
          {studio.length > 0 && <SavedGroup entries={studio} columns={columns.studio} {...savedProps} />}
          {embeddedBrowser && (history.length > 0 || historyExpanded) && <section data-library-browser>
            <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold">
                {t(
                  historyExpanded
                    ? "browser.historyResults"
                    : "browser.historyRecent",
                )}
              </h2>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="xs"
                  variant="ghost"
                  className={cn(
                    "gap-1 font-normal text-muted-foreground",
                    !historyExpanded && "-mr-2",
                  )}
                  aria-expanded={historyExpanded}
                  onClick={() => {
                    setHistoryExpanded((value) => !value);
                    setHistoryLimit(20);
                  }}
                >
                  {historyExpanded ? <ArrowLeft className="size-3" /> : null}
                  {t(
                    historyExpanded
                      ? "workspace.library.backRecent"
                      : "browser.historyResults",
                  )}
                  {!historyExpanded && <ChevronRight className="size-3.5" aria-hidden />}
                </Button>
                {historyExpanded && history.length > 0 ? (
                  <AppTooltip content={t("browser.historyClear")}>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("browser.historyClear")}
                      className="text-muted-foreground"
                      onClick={() => setConfirmClear(true)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </AppTooltip>
                ) : null}
              </div>
            </div>
            <div data-library-results className="-mx-2">
              <LibraryHistoryRows
                entries={history.slice(0, historyExpanded ? historyLimit : 5)}
                actions={browser}
                onOpenBrowserURL={onOpenBrowserURL}
                groupByDate={historyExpanded}
              />
            </div>
            {!history.length && !loading && !failed &&
              <p className="py-2 text-xs text-muted-foreground">{t("workspace.overview.empty")}</p>}
            {historyExpanded && history.length > historyLimit && (
              <Button size="xs" variant="ghost" className="mt-2 font-normal text-muted-foreground"
                onClick={() => setHistoryLimit(value => value + 20)}>
                {t("workspace.library.moreHistory")}
              </Button>
            )}
          </section>}
          {empty && embeddedBrowser && !historyExpanded && <div className="mt-8 flex justify-center"><BrowserStartIllustration /></div>}
          {empty && !historyExpanded && <p role="status" className="py-6 text-center text-sm text-muted-foreground">
            {t("workspace.overview.empty")}
          </p>}
        </div>
      </div>
      </div>
      {active && image && <ImageLightbox images={[image]} openIndex={0} onOpenIndexChange={index => { if (index === null) setImage(undefined); }} />}
      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("browser.historyClearTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("browser.historyClearDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={browser.clear.isPending}
              onClick={(event) => {
                event.preventDefault();
                browser.clear.mutate(undefined, {
                  onSuccess: () => setConfirmClear(false),
                });
              }}
            >
              {t("browser.historyClear")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
    </WorkspaceStartContext.Provider>
  );
}

function compareSchedules(a: ScheduledTaskView, b: ScheduledTaskView) {
  const rank = (task: ScheduledTaskView) => {
    const status = scheduledTaskStatus(task);
    if (status.startsWith("awaiting_") || status === "failed") return 0;
    if (task.activeRun) return 1;
    return task.enabled && task.nextAt ? 2 : 3;
  };
  return rank(a) - rank(b) || (a.nextAt && b.nextAt ? Date.parse(a.nextAt) - Date.parse(b.nextAt) : 0);
}

function ScheduledTasksOverview({ token, schedules, columns, query }: {
  token: string;
  schedules: ScheduledTaskView[];
  columns: number;
  query: LibraryQuery;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const limit = columns * 2;
  const visible = expanded ? schedules : schedules.slice(0, limit);
  return (
    <section data-overview-scheduled-tasks aria-label={t("schedule.title")} className="min-w-0 p-3">
      <div className="mb-2.5 flex min-h-8 items-center gap-2">
        <h2 className="text-sm font-medium">{t("schedule.title")}</h2>
        {schedules.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{schedules.length}</span>}
        {schedules.length > limit && (
          <LibraryExpandButton expanded={expanded} onToggle={() => setExpanded(value => !value)} />
        )}
      </div>
      {visible.length > 0 && <ol className={overviewActivityGridClass(columns)}>
        {visible.map(task => (
          <li key={task.id} className={overviewActivityCardClass}>
            <ScheduledTaskActivityRow token={token} task={task} presentation="overview" />
          </li>
        ))}
      </ol>}
      <OverviewQueryStatus query={query} error={t("workspace.overview.activityLoadFailed")} />
    </section>
  );
}

type SavedGroupProps = {
  token: string;
  sessionID: string;
  entries: LibraryEntry[];
  openedItemIDs?: ReadonlySet<string>;
  onOpen: (item: LibraryEntry) => void;
};

function SavedGroup({ entries, columns, favorites = false, ...props }: SavedGroupProps & {
  columns: number;
  favorites?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <WorkspaceLibraryGrid kind={favorites ? "favorites" : "studio"} count={entries.length} columns={columns}
      expanded={expanded} onToggle={() => setExpanded(value => !value)}
      title={t(favorites ? "workspace.library.saved" : "studio.title")}>
      {limit => <LibraryRows {...props} entries={entries.slice(0, limit)} layout={favorites ? "tile" : "card"} />}
    </WorkspaceLibraryGrid>
  );
}

function RecentOutputs({ outputs, entries, onPreviewImage, ...props }: SavedGroupProps & {
  outputs: ConversationOutput[];
  onPreviewImage: (image: ImageLightboxItem) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <WorkspaceLibraryGrid kind="outputs" title={t("workspace.activity.recent")} count={outputs.length}
      columns={1} expanded={expanded} onToggle={() => setExpanded(value => !value)}>
      {limit => outputs.slice(0, limit).map(item => {
        const time = <LibraryTime timestamp={Date.parse(item.createdAt)}
          className="shrink-0 text-xs font-normal whitespace-nowrap text-muted-foreground tabular-nums" />;
        return (
          <div key={item.key} data-overview-output className="flex min-w-0 flex-col">
            {item.kind === "studio"
              ? <LibraryRows {...props} entries={entries.filter(entry => entry.savedItemID === item.itemID)}
                  layout="output" outputTime={time} />
              : <ConversationOutputRow item={item} token={props.token} sessionID={props.sessionID}
                  onPreviewImage={onPreviewImage} outputTime={time} />}
          </div>
        );
      })}
    </WorkspaceLibraryGrid>
  );
}

function OverviewQueryStatus({ query, error }: { query: LibraryQuery; error: string }) {
  const { t } = useI18n();
  if (query.isLoading) {
    return <p role="status" className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
      <Spinner className="size-3.5" />
      {t("common.loading")}
    </p>;
  }
  if (query.isError) {
    return <div role="alert" className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
      {error}
      <Button size="xs" variant="ghost" onClick={() => void query.refetch()}>{t("common.refresh")}</Button>
    </div>;
  }
  return null;
}
