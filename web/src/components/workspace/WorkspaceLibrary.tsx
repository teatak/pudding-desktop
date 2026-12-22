import { BrowserStartIllustration } from "@/browser/BrowserStartIllustration";
import { BrowserToolbar } from "@/browser/BrowserToolbar";
import { BrowserToolbarInput } from "@/browser/BrowserToolbarInput";
import { browserAddressToURL, browserStartAddress } from "@/browser/helpers";
import type { ElectronBrowserSurfaceTab } from "@/browser/useElectronRequiredBrowserTabs";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { WorkspaceStartContext, type WorkspaceStartNavigation } from "@/hooks/useSessionWorkspacePresentation";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { ScheduledTaskView } from "@/api/client";
import type { AssistantTask, ChildSession, LibraryEntry } from "@/contracts/api";
import { AssistantTaskList, assistantTaskFinished, assistantTaskStatus } from "@/components/assistant/AssistantTaskCard";
import { useConversationOutputs, type ConversationOutput } from "@/components/conversationOutputs";
import { ConversationOutputRow } from "@/components/ConversationOutputRow";
import { ImageLightbox, type ImageLightboxItem } from "@/components/ImageLightbox";
import { scheduleLabel, scheduledTaskStatus } from "@/lib/scheduledTasks";
import { AppTooltip } from "@/components/AppTooltip";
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
  ArrowRight,
  FolderClosed,
  Globe,
  ChevronRight,
  Search,
  Trash2,
  X,
} from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { primaryShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";
import { LibraryHistoryRows, useLibraryBrowserHistory } from "./LibraryHistory";
import { LibraryRows } from "./LibraryRows";
import { WorkspaceRecentShortcuts } from "./WorkspaceRecentShortcuts";
import { libraryMatches } from "./libraryPresentation";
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
  sessionTitle,
  hasProject,
  projectName,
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
  sessionTitle?: string;
  hasProject?: boolean;
  projectName?: string;
  browserTab?: ElectronBrowserSurfaceTab;
  navigating?: boolean;
  openedItemIDs?: ReadonlySet<string>;
  scheduledTasks: ScheduledTaskView[];
  scheduledTasksQuery: LibraryQuery;
  onOpenSaved: (item: { id: string; title?: string }) => void;
  onOpenBrowserURL: (url: string) => void;
  onOpenTab: WorkspaceStartNavigation["openTab"];
}) {
  const { t, locale } = useI18n();
  const { embeddedBrowser } = useClientCapabilities();
  const files = useSessionFiles(token, sessionID, active && hasProject === false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [composing, setComposing] = useState(false);
  const [image, setImage] = useState<ImageLightboxItem>();
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(20);
  const [confirmClear, setConfirmClear] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (composing) return;
    const timeout = window.setTimeout(() => {
      setQuery(search.trim());
      setHistoryLimit(20);
    }, 180);
    return () => window.clearTimeout(timeout);
  }, [search, composing]);
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!event.isComposing && (event.metaKey || event.ctrlKey) &&
        (event.key.toLowerCase() === "k" || (embeddedBrowser && event.key.toLowerCase() === "l"))) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, embeddedBrowser, searchRef]);
  const browser = useLibraryBrowserHistory(
    active && embeddedBrowser,
    token,
    sessionID,
    query,
    historyExpanded,
  );
  const outputs = useConversationOutputs(token, sessionID, active);
  const term = query.toLocaleLowerCase();
  const matches = (...values: (string | undefined)[]) => !term || values.join(" ").toLocaleLowerCase().includes(term);
  const searchLabel = t(embeddedBrowser ? "workspace.overview.search" : "workspace.overview.searchLocal");
  const clearSearch = () => {
    setSearch("");
    setQuery("");
    searchRef.current?.focus();
  };
  const sorted = useMemo(() => [...entries].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)), [entries]);
  const results = term ? sorted.filter(entry => libraryMatches(entry, term, t) ||
    (entry.kind === "studio" && matches(t("studio.title"), entry.savedItemID && openedItemIDs?.has(entry.savedItemID) ? t("studio.opened") : undefined))) : sorted;
  const favorites = results.filter(entry => entry.favoriteID);
  const studio = results.filter(entry => entry.kind === "studio" && !entry.favoriteID);
  const openEntry = (entry: LibraryEntry) => {
    if (entry.kind === "studio" && entry.savedItemID) onOpenSaved({ id: entry.savedItemID });
    else if (entry.url) onOpenBrowserURL(entry.url);
  };
  const savedProps = { token, sessionID, openedItemIDs, onOpen: openEntry };
  const assignments = term ? assistantTasks.filter(task =>
    matches(task.title, task.summary, t(`collaboration.${assistantTaskStatus(task)}`),
      assistantTaskFinished(task) ? t("workspace.overview.finished") : t("assistant.tasks"))) : assistantTasks;
  const current = assignments.filter(task => !assistantTaskFinished(task));
  const finished = assignments.filter(assistantTaskFinished);
  const children = !term ? childSessions : childSessions.filter(child =>
    !child.archivedAt && matches(child.taskTitle, child.session.title, child.summary, t(`collaboration.${child.status}`)));
  const schedules = scheduledTasks.filter(task => {
    if (!term) return true;
    const status = scheduledTaskStatus(task);
    return matches(task.name, scheduleLabel(task.schedule, locale, t), t("schedule.title"),
      t(`schedule.${status === "completed" ? "done" : status}`));
  }).sort(compareSchedules);
  const recent = outputs.filter(item => {
    if (item.kind === "studio") return !term && entries.some(entry => entry.savedItemID === item.itemID);
    if (item.kind === "attachment") return matches(item.attachment.name);
    if (item.kind === "changes") return !term || item.changes.some(change => matches(change.path));
    return matches(item.path);
  });
  const history = embeddedBrowser ? browser.history.data?.history || [] : [];
  const pendingSearch = composing || search.trim() !== query;
  const loading = pendingSearch || savedQuery.isLoading || browserTabsQuery.isLoading ||
    (embeddedBrowser && browser.history.isFetching) || childrenQuery.isLoading ||
    scheduledTasksQuery.isLoading || assistantTasksQuery?.isLoading;
  const failed = savedQuery.isError || browserTabsQuery.isError || (embeddedBrowser && browser.history.isError);
  const hasChildren = children.length || childrenQuery.isLoading || childrenQuery.isError;
  const hasSchedules = schedules.length || scheduledTasksQuery.isLoading || scheduledTasksQuery.isError;
  const hasActivity = assignments.length || assistantTasksQuery?.isError || hasChildren || hasSchedules || recent.length;
  const busy = loading || files?.query.isLoading;
  const empty = !busy && !failed && !files?.query.isError && !hasActivity && !favorites.length && !studio.length && !history.length;
  const address = embeddedBrowser ? browserStartAddress(search) : "";
  const webTarget = address || (embeddedBrowser && search.trim() ? browserAddressToURL("?" + search.trim()) : "");
  const navigateResults = (event: KeyboardEvent<HTMLElement>) => {
    if (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey) return;
    const fromSearch = event.target === searchRef.current;
    const modified = event.ctrlKey || event.metaKey;
    if (fromSearch && event.key === "Enter" && webTarget && (address || modified)) {
      event.preventDefault();
      if (!navigating) onOpenBrowserURL(webTarget);
      return;
    }
    if (modified || !["Escape", "ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    const buttons = Array.from(
      resultsRef.current?.querySelectorAll<HTMLElement>(
        ":is([data-library-open],[data-assistant-task-open],[data-scheduled-task-id],[data-child-session-id],[data-overview-output] > :is(a,button)):not(:disabled)",
      ) || [],
    );
    const index = buttons.indexOf(event.target as HTMLElement);
    if (!fromSearch && index < 0) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (fromSearch) clearSearch();
      else searchRef.current?.focus();
    } else {
      if (pendingSearch || (loading && fromSearch)) {
        event.preventDefault();
        return;
      }
      if (event.key === "Enter") {
        if (fromSearch && buttons[0]) {
          event.preventDefault();
          buttons[0].click();
        }
        return;
      }
      event.preventDefault();
      if (event.key === "ArrowUp" && index <= 0)
        searchRef.current?.focus();
      else {
        const next =
          buttons[
            Math.min(
              buttons.length - 1,
              index + (event.key === "ArrowDown" ? 1 : -1),
            )
          ];
        next?.focus({ preventScroll: true });
        next?.scrollIntoView({ block: "nearest" });
      }
    }
  };
  const searchField = (
    <BrowserToolbarInput
      ref={active ? searchRef : null}
      leading={loading ? <Spinner className="size-3.5" /> : <Search className="size-3.5" />}
      aria-keyshortcuts={primaryShortcut("K").aria}
      data-overview-search
      aria-label={searchLabel}
      placeholder={searchLabel}
      autoComplete="off"
      value={search}
      onChange={(event) => setSearch(event.target.value)}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={(event) => {
        setComposing(false);
        setSearch(event.currentTarget.value);
      }}
      className={webTarget ? "pr-20" : "pr-14"}
    >
      <div className={cn("absolute inset-y-0 my-auto flex items-center gap-1", search ? "right-[3px]" : "right-2")}>
        {webTarget && (
          <AppTooltip content={address ? t("browser.openURL") : t("transcript.toolWebSearch")}>
            <Button size="icon-xs" variant="ghost" disabled={navigating || composing}
              aria-label={address ? t("browser.openURL") : t("transcript.toolWebSearch")}
              onClick={() => onOpenBrowserURL(webTarget)}>
              {address ? <ArrowRight className="size-4" /> : <Globe className="size-4" />}
            </Button>
          </AppTooltip>
        )}
        {search ? (
          <AppTooltip content={t("workspace.clearSearch")}>
            <Button
              aria-label={t("workspace.clearSearch")}
              size="icon-xs"
              variant="ghost"
              className="text-muted-foreground"
              onClick={clearSearch}
            >
              <X className="size-3.5" />
            </Button>
          </AppTooltip>
        ) : (
          <kbd className={shortcutKeycapClassName}>
            {primaryShortcut("K").label}
          </kbd>
        )}
      </div>
    </BrowserToolbarInput>
  );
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
        {embeddedBrowser && active ? (
          <BrowserToolbar activeTab={browserTab} sessionID={sessionID} token={token} addressField={searchField}
            onOpenFind={() => searchRef.current?.focus()} />
        ) : searchField}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[52rem] px-3.5 pt-5 pb-10 @min-[32rem]:px-6">
        {files?.query.isError && <OverviewQueryStatus query={files.query} error={t("project.browserLoadFailed")} />}
        {(hasProject || files?.available) && <button type="button" data-workspace-project-open onClick={() => onOpenTab("project")} disabled={navigating}
          className="mb-4 flex w-full min-w-0 items-center gap-3 rounded-xl border border-border/80 bg-muted/30 px-3 py-2.5 text-left transition-colors hover:bg-interactive-hover focus-visible:ring-2 focus-visible:ring-ring">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-info/10 text-info">
            <FolderClosed className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
            <span className="text-[15px] font-semibold">{t(hasProject ? "workspace.overview.project" : "workspace.sessionFiles")}</span>
            {projectName && <span className="truncate text-sm text-muted-foreground" title={projectName}>{projectName}</span>}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[13px] font-medium text-link">
            {t("studio.hub.open")}<ChevronRight className="size-4" />
          </span>
        </button>}
        {active && embeddedBrowser && !search && !historyExpanded && (
          <WorkspaceRecentShortcuts sessionID={sessionID} token={token} entries={entries} pending={navigating}
            onOpenBrowserURL={onOpenBrowserURL} onOpenWidget={openEntry} />
        )}
        <header className="mb-3 flex items-center gap-3">
          <h1 className="flex min-w-0 flex-1 items-center gap-2 text-[15px] font-semibold">
            <span className="shrink-0">{t("workspace.overview.session")}</span>
            {sessionTitle && <>
              <span className="text-muted-foreground" aria-hidden>·</span>
              <span className="truncate text-[13px] font-normal text-muted-foreground" title={sessionTitle}>{sessionTitle}</span>
            </>}
          </h1>
        </header>
        <div ref={resultsRef} inert={pendingSearch || undefined} className="flex min-w-0 flex-col gap-5">
          {active && Boolean(hasActivity) && (
            <div data-overview-session className="min-w-0 divide-y divide-border/60 rounded-xl border border-border/80">
              <AssistantTaskList token={token} tasks={current} presentation="overview"
                error={assistantTasksQuery?.isError} onRetry={() => void assistantTasksQuery?.refetch()} />
              {Boolean(hasChildren) && <div data-overview-collaboration className="p-3">
                {children.length > 0 && <CollaborationActivitySection key={term ? "search" : "all"}
                  children={children} sessionID={sessionID} token={token} presentation="overview" searching={Boolean(term)} />}
                <OverviewQueryStatus query={childrenQuery} error={t("collaboration.loadFailed")} />
              </div>}
              {Boolean(hasSchedules) && <section data-overview-scheduled-tasks aria-label={t("schedule.title")} className="p-1.5">
                <div className="grid grid-cols-1 gap-1 @min-[34rem]:grid-cols-2 @min-[34rem]:gap-x-2.5">
                  {schedules.map(task => (
                    <ScheduledTaskActivityRow key={task.id} token={token} task={task} presentation="overview" />
                  ))}
                </div>
                <OverviewQueryStatus query={scheduledTasksQuery} error={t("workspace.overview.activityLoadFailed")} />
              </section>}
              <AssistantTaskList token={token} tasks={finished} presentation="finished" searching={Boolean(term)} onRetry={() => void assistantTasksQuery?.refetch()} />
              {recent.length > 0 && <RecentOutputs outputs={recent} searching={Boolean(term)} {...savedProps} entries={entries} onPreviewImage={setImage} />}
            </div>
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
          {favorites.length > 0 && <SavedGroup entries={favorites} favorites searching={Boolean(term)} {...savedProps} />}
          {studio.length > 0 && <SavedGroup entries={studio} searching={Boolean(term)} {...savedProps} />}
          {embeddedBrowser && (history.length > 0 || historyExpanded) && <section data-library-browser>
            <div className="mb-2 flex items-center justify-between gap-2">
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
                entries={history.slice(0, historyExpanded || query ? historyLimit : 5)}
                actions={browser}
                onOpenBrowserURL={onOpenBrowserURL}
                groupByDate={historyExpanded}
              />
            </div>
            {!term && !history.length && !loading && !failed &&
              <p className="py-2 text-xs text-muted-foreground">{t("workspace.overview.empty")}</p>}
            {(historyExpanded || query) && history.length > historyLimit && (
              <Button size="xs" variant="ghost" className="mt-2 font-normal text-muted-foreground"
                onClick={() => setHistoryLimit(value => value + 20)}>
                {t("workspace.library.moreHistory")}
              </Button>
            )}
          </section>}
          {empty && !term && embeddedBrowser && !historyExpanded && <div className="mt-8 flex justify-center"><BrowserStartIllustration /></div>}
          {empty && (term || !historyExpanded) && <p role="status" className="py-6 text-center text-sm text-muted-foreground">
            {t(term ? "workspace.noResults" : "workspace.overview.empty")}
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

type SavedGroupProps = {
  token: string;
  sessionID: string;
  entries: LibraryEntry[];
  openedItemIDs?: ReadonlySet<string>;
  onOpen: (item: LibraryEntry) => void;
};

function SavedGroup({ entries, favorites = false, searching, ...props }: SavedGroupProps & {
  favorites?: boolean;
  searching: boolean;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const title = t(favorites ? "workspace.library.saved" : "studio.title");
  return (
    <section data-library-favorites={favorites || undefined} data-library-studio={!favorites || undefined} aria-label={title}>
      <div className="mb-2 flex h-7 items-center gap-2">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{entries.length}</span>
        {entries.length > 6 && !searching && (
          <Button size="xs" variant="ghost" aria-expanded={expanded}
            className="-mr-2 ml-auto gap-1 text-xs font-normal text-muted-foreground"
            onClick={() => setExpanded(value => !value)}>
            {t(expanded ? "session.showLess" : "workspace.viewAll")}
            <ChevronRight className={cn("size-3.5", expanded && "rotate-90")} aria-hidden />
          </Button>
        )}
      </div>
      <div data-library-shortcuts={favorites || undefined}
        className="grid grid-cols-1 gap-2 @min-[24rem]:grid-cols-2 @min-[42.5rem]:grid-cols-3">
        <LibraryRows {...props} entries={expanded || searching ? entries : entries.slice(0, 6)} layout="card" />
      </div>
    </section>
  );
}

function RecentOutputs({ outputs, entries, searching, onPreviewImage, ...props }: SavedGroupProps & {
  outputs: ConversationOutput[];
  searching: boolean;
  onPreviewImage: (image: ImageLightboxItem) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return <section data-overview-outputs className="p-1.5">
    <div className="flex min-h-7 items-center justify-between px-2">
      <h2 className="text-xs font-medium text-muted-foreground">{t("workspace.activity.recent")}</h2>
      {!searching && outputs.length > 3 && <Button size="xs" variant="ghost" aria-expanded={expanded} className="text-xs text-muted-foreground"
        onClick={() => setExpanded(value => !value)}>
        {expanded ? t("session.showLess") : t("session.showMore", { count: outputs.length - 3 })}
      </Button>}
    </div>
    <div className="grid grid-cols-1 gap-1 @min-[34rem]:grid-cols-2">
      {(expanded || searching ? outputs : outputs.slice(0, 3)).map(item =>
        <div key={item.key} data-overview-output className="flex min-w-0 flex-col">
          {item.kind === "studio"
            ? <LibraryRows {...props} entries={entries.filter(entry => entry.savedItemID === item.itemID)} layout="shortcut" />
            : <ConversationOutputRow item={item} token={props.token} sessionID={props.sessionID} onPreviewImage={onPreviewImage} />}
        </div>)}
    </div>
  </section>;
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
