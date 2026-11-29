import { useClientCapabilities } from "@/lib/clientCapabilities";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
  type ReactNode,
} from "react";
import type { ScheduledTaskView } from "@/api/client";
import type { ChildSession, LibraryEntry } from "@/contracts/api";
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
  Search,
  Trash2,
  X,
} from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { primaryShortcut } from "@/lib/keyboardShortcuts";
import { LibraryHistoryRows, useLibraryBrowserHistory } from "./LibraryHistory";
import { LibraryRows } from "./LibraryRows";
import { libraryMatches } from "./libraryPresentation";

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
  assistantTask,
  scheduledTasks,
  scheduledTasksQuery,
  onOpenSaved,
  onOpenBrowserURL,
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
  assistantTask?: ReactNode;
  scheduledTasks: ScheduledTaskView[];
  scheduledTasksQuery: LibraryQuery;
  onOpenSaved: (item: { id: string; title?: string }) => void;
  onOpenBrowserURL: (url: string) => void;
}) {
  const { t } = useI18n();
  const { embeddedBrowser } = useClientCapabilities();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [composing, setComposing] = useState(false);
  const [studioSearch, setStudioSearch] = useState("");
  const [studioLimit, setStudioLimit] = useState(6);
  const [favoritesExpanded, setFavoritesExpanded] = useState(false);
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
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, searchRef]);
  const browser = useLibraryBrowserHistory(
    active && embeddedBrowser,
    token,
    sessionID,
    query,
    historyExpanded,
  );
  const favorites = useMemo(
    () =>
      entries
        .filter((entry) => Boolean(entry.favoriteID))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [entries],
  );
  const studioEntries = useMemo(
    () =>
      entries
        .filter((entry) => entry.kind === "studio" && !entry.favoriteID)
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [entries],
  );
  const studioResults = useMemo(
    () => studioEntries.filter((entry) => libraryMatches(entry, studioSearch.trim(), t)),
    [studioEntries, studioSearch, t],
  );
  const openEntry = (entry: LibraryEntry) => {
    if (entry.kind === "studio" && entry.savedItemID)
      onOpenSaved({ id: entry.savedItemID });
    else if (entry.url) onOpenBrowserURL(entry.url);
  };
  const history = browser.history.data?.history || [];
  const pendingSearch = composing || search.trim() !== query;
  const loading =
    pendingSearch ||
    browserTabsQuery.isLoading ||
    browser.history.isFetching ||
    savedQuery.isLoading;
  const failed =
    browserTabsQuery.isError || browser.history.isError || savedQuery.isError;
  const navigateResults = (event: KeyboardEvent<HTMLElement>) => {
    if (
      composing ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    const fromSearch = event.target === searchRef.current;
    const buttons = Array.from(
      resultsRef.current?.querySelectorAll<HTMLButtonElement>(
        "[data-library-open]:not(:disabled)",
      ) || [],
    );
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (!fromSearch && index < 0) return;
    if (event.key === "Escape" && !fromSearch) {
      event.preventDefault();
      searchRef.current?.focus({ preventScroll: true });
    } else if (["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
      if (loading || failed) {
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
        searchRef.current?.focus({ preventScroll: true });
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
  const noResults = (message: string) =>
    !loading && !failed ? (
      <p className="py-2 text-xs text-muted-foreground">{message}</p>
    ) : null;
  return (
    <section
      data-workspace-library
      data-workspace-overview
      aria-label={t("workspace.app.library")}
      aria-hidden={!active}
      aria-busy={loading || childrenQuery.isLoading || scheduledTasksQuery.isLoading}
      onKeyDown={navigateResults}
      className={cn(
        "@container absolute inset-0 overflow-y-auto bg-[var(--workspace-chrome-background)]",
        !active && "hidden",
      )}
    >
      <div className="mx-auto flex w-full max-w-[800px] flex-col gap-6 px-5 pt-6 pb-12 @min-[32rem]:px-6">
        {active && assistantTask && <div data-overview-assistant-tasks>{assistantTask}</div>}
        {childrenQuery.isLoading || childrenQuery.isError || childSessions.length ? (
          <div data-overview-collaboration>
            {childSessions.length ? (
              <CollaborationActivitySection
                children={childSessions}
                sessionID={sessionID}
                token={token}
                presentation="overview"
              />
            ) : (
              <h2 className="mb-2 text-sm font-medium">{t("collaboration.title")}</h2>
            )}
            <OverviewQueryStatus query={childrenQuery} error={t("collaboration.loadFailed")} />
          </div>
        ) : null}
        {scheduledTasksQuery.isLoading || scheduledTasksQuery.isError || scheduledTasks.length ? (
          <section data-overview-scheduled-tasks aria-label={t("schedule.title")}>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">{t("schedule.title")}</h2>
              {scheduledTasks.length ? (
                <OverviewCount count={scheduledTasks.length} />
              ) : null}
            </div>
            <div className="grid grid-cols-1 gap-2.5 @min-[32rem]:grid-cols-2">
              {scheduledTasks.map((task) => (
                <ScheduledTaskActivityRow key={task.id} token={token} task={task} presentation="overview" />
              ))}
            </div>
            <OverviewQueryStatus query={scheduledTasksQuery} error={t("workspace.overview.activityLoadFailed")} />
          </section>
        ) : null}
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
                void browser.history.refetch();
                void savedQuery.refetch();
              }}
            >
              {t("common.refresh")}
            </Button>
          </div>
        ) : null}
        {favorites.length > 0 ? (
          <section data-library-favorites>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h2 className="text-sm font-medium">
                {t("workspace.library.saved")}
              </h2>
              {favorites.length > 6 ? (
                <Button
                  size="xs"
                  variant="ghost"
                  className="text-xs font-normal text-muted-foreground"
                  aria-expanded={favoritesExpanded}
                  onClick={() => setFavoritesExpanded((value) => !value)}
                >
                  {t(
                    favoritesExpanded
                      ? "workspace.collapseFavorites"
                      : "workspace.viewAll",
                  )}{" "}
                  · {favorites.length}
                </Button>
              ) : (
                <OverviewCount count={favorites.length} />
              )}
            </div>
            <div
              data-library-shortcuts
              className="grid grid-cols-1 gap-2.5 @min-[32rem]:grid-cols-2"
            >
              <LibraryRows
                entries={
                  favoritesExpanded
                    ? favorites
                    : favorites.slice(0, 6)
                }
                token={token}
                sessionID={sessionID}
                onOpen={openEntry}
                layout="card"
              />
            </div>
          </section>
        ) : null}
        {studioEntries.length > 0 ? (
          <section data-library-studio>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">
                {t("studio.title")}
              </h2>
              <OverviewCount count={studioResults.length} />
            </div>
            {studioEntries.length > 6 || studioSearch ? (
              <Input
                data-library-studio-search
                aria-label={t("studio.search")}
                placeholder={t("studio.search")}
                value={studioSearch}
                onChange={(event) => {
                  setStudioSearch(event.target.value);
                  setStudioLimit(6);
                }}
                className="mb-2.5 h-9 text-[13px]"
              />
            ) : null}
            <div className="grid grid-cols-1 gap-2.5 @min-[32rem]:grid-cols-2">
              <LibraryRows
                entries={studioResults.slice(0, studioLimit)}
                token={token}
                sessionID={sessionID}
                onOpen={openEntry}
                layout="card"
              />
            </div>
            {!studioResults.length ? noResults(t("workspace.noResults")) : null}
            {studioResults.length > studioLimit ? (
              <Button
                className="mt-2 h-7 px-0 text-xs font-normal text-muted-foreground"
                variant="ghost"
                onClick={() => setStudioLimit(studioResults.length)}
              >
                {t("workspace.viewAll")} · {studioResults.length}
              </Button>
            ) : null}
          </section>
        ) : null}
        {embeddedBrowser ? <section data-library-browser>
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">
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
          <div className="relative mb-2.5 min-w-0">
            <span className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground">
              {browser.history.isFetching || pendingSearch ? (
                <Spinner className="size-4" />
              ) : (
                <Search className="size-4" />
              )}
            </span>
            <Input
              ref={searchRef}
              aria-keyshortcuts={primaryShortcut("K").aria}
              aria-label={t(
                historyExpanded
                  ? "browser.searchHistory"
                  : "browser.searchRecent",
              )}
              placeholder={t(
                historyExpanded
                  ? "browser.searchHistory"
                  : "browser.searchRecent",
              )}
              autoComplete="off"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={(event) => {
                setComposing(false);
                setSearch(event.currentTarget.value);
              }}
              className="h-9 rounded-lg border-border/60 bg-muted/20 pr-14 pl-9 text-[13px] shadow-none transition-colors hover:border-border/80 focus-visible:border-foreground/30 focus-visible:ring-0 md:text-[13px]"
            />
            <div className="absolute inset-y-0 right-2 my-auto flex items-center gap-1">
              {search ? (
                <AppTooltip content={t("workspace.clearSearch")}>
                  <Button
                    aria-label={t("workspace.clearSearch")}
                    size="icon-xs"
                    variant="ghost"
                    className="text-muted-foreground"
                    onClick={() => {
                      setSearch("");
                      searchRef.current?.focus();
                    }}
                  >
                    <X className="size-3.5" />
                  </Button>
                </AppTooltip>
              ) : (
                <kbd className="pointer-events-none select-none rounded border border-border/50 bg-background/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground/70">
                  {primaryShortcut("K").label}
                </kbd>
              )}
            </div>
          </div>
          <div
            ref={resultsRef}
            data-library-results
            inert={pendingSearch || undefined}
            className={cn(
              historyExpanded && "-mx-2",
              !historyExpanded && history.length > 0
                && "overflow-hidden rounded-lg border border-border/50 bg-muted/20 divide-y divide-border/30",
            )}
          >
            <LibraryHistoryRows
              entries={history.slice(
                0,
                historyExpanded || query ? historyLimit : 5,
              )}
              actions={browser}
              onOpenBrowserURL={onOpenBrowserURL}
              groupByDate={historyExpanded}
            />
          </div>
          {!history.length ? noResults(t("browser.historyEmpty")) : null}
          {(historyExpanded || query) && history.length > historyLimit ? (
            <Button
              size="xs"
              variant="ghost"
              className="mt-2 font-normal text-muted-foreground"
              onClick={() => setHistoryLimit((value) => value + 20)}
            >
              {t("workspace.library.moreHistory")}
            </Button>
          ) : null}
        </section> : null}
      </div>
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
  );
}

// 总览各分区标题右侧的数量徽标，定时任务、收藏、产物共用。
function OverviewCount({ count }: { count: number }) {
  return (
    <span className="rounded-full bg-muted/60 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
      {count}
    </span>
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
