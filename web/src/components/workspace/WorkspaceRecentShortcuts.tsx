import { useQuery } from "@tanstack/react-query";
import { listBrowserHistory } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { browserCompactURL, browserShortcutHistory } from "@/browser/helpers";
import type { LibraryEntry } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { recentShortcutLimit, useStudioTabsStore } from "@/state/studioTabsStore";
import { LibraryResourceIcon } from "./LibraryResourceRow";
import { LibraryRows } from "./LibraryRows";
import { shortcutSurfaceClassName, WorkspaceLibraryGrid, WorkspaceShortcutButton } from "./WorkspaceLibraryGrid";
import { libraryShortcuts } from "./libraryPresentation";

export function WorkspaceRecentShortcuts({
  sessionID, token, entries, columns, expanded, onToggle, pending, openedItemIDs, onOpenBrowserURL, onOpen,
}: {
  sessionID: string;
  token: string;
  entries: LibraryEntry[];
  columns: number;
  expanded: boolean;
  onToggle: () => void;
  pending?: boolean;
  openedItemIDs?: ReadonlySet<string>;
  onOpenBrowserURL: (url: string) => void;
  onOpen: (entry: LibraryEntry) => void;
}) {
  const { t } = useI18n();
  const visits = useStudioTabsStore(state => state.recentWidgets);
  const historyQuery = useQuery({
    enabled: Boolean(token && sessionID),
    queryKey: queryKeys.browserHistoryRecent(recentShortcutLimit),
    queryFn: () => listBrowserHistory(token, sessionID, "", 64),
    staleTime: 0,
  });
  const history = browserShortcutHistory(historyQuery.data?.history || []);
  const { favorites, recent } = libraryShortcuts(history, entries, visits, recentShortcutLimit);
  const count = favorites.length + recent.length;
  if (!count) return null;
  return (
    <WorkspaceLibraryGrid kind="shortcuts" title={t("workspace.overview.quickAccess")} count={count} columns={columns}
      expanded={expanded} onToggle={onToggle}>
      {limit => <>
        {favorites.length > 0 && (
          <LibraryRows entries={favorites.slice(0, limit)} layout="tile" token={token} sessionID={sessionID}
            disabled={pending} openedItemIDs={openedItemIDs} onOpen={onOpen} />
        )}
        {recent.slice(0, Math.max(0, limit - favorites.length)).map(({ entry, openedAt }) => {
          const widget = "kind" in entry;
          const title = entry.title || (widget ? t("studio.untitled") : browserCompactURL(entry.url));
          return (
            <WorkspaceShortcutButton key={entry.id} className={shortcutSurfaceClassName} disabled={pending}
              data-recent-widget={widget ? entry.savedItemID : undefined} data-recent-site={widget ? undefined : entry.url}
              label={title} openedAt={openedAt} icon={<LibraryResourceIcon layout="tile" entry={widget ? entry : { ...entry, kind: "web" }} />}
              onClick={() => widget ? onOpen(entry) : onOpenBrowserURL(entry.url)}>
              {widget ? t("workspace.kind.widget") : entry.url}
            </WorkspaceShortcutButton>
          );
        })}
      </>}
    </WorkspaceLibraryGrid>
  );
}
