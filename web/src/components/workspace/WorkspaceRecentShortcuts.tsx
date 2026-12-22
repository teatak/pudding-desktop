import { useQuery } from "@tanstack/react-query";
import { listBrowserHistory } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { BrowserFavicon } from "@/browser/BrowserFavicon";
import { browserCompactURL, uniqueBrowserHistoryBySite } from "@/browser/helpers";
import { AppTooltip } from "@/components/AppTooltip";
import { Globe } from "@/components/icons";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import type { LibraryEntry } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { recentShortcutLimit, useStudioTabsStore } from "@/state/studioTabsStore";
import { recentLibraryShortcuts } from "./libraryPresentation";

export function WorkspaceRecentShortcuts({ sessionID, token, entries, pending, onOpenBrowserURL, onOpenWidget }: {
  sessionID: string;
  token: string;
  entries: LibraryEntry[];
  pending?: boolean;
  onOpenBrowserURL: (url: string) => void;
  onOpenWidget: (entry: LibraryEntry) => void;
}) {
  const { t } = useI18n();
  const visits = useStudioTabsStore(state => state.recentWidgets);
  const historyQuery = useQuery({
    enabled: Boolean(token && sessionID),
    queryKey: queryKeys.browserHistoryRecent(recentShortcutLimit),
    queryFn: () => listBrowserHistory(token, sessionID, "", 64),
    staleTime: 0,
  });
  const sites = uniqueBrowserHistoryBySite(historyQuery.data?.history || [], recentShortcutLimit);
  const shortcuts = recentLibraryShortcuts(sites, entries, visits, recentShortcutLimit);
  if (!shortcuts.length) return null;
  return (
    <div role="group" aria-label={t("browser.historyRecent")}
      className="mb-5 flex items-center gap-2 overflow-x-auto pb-1">
      {shortcuts.map(entry => {
        const widget = "kind" in entry;
        const title = entry.title || (widget ? t("studio.untitled") : browserCompactURL(entry.url));
        return (
          <AppTooltip key={entry.id} content={widget ? `${title} · ${t("workspace.kind.widget")}` : entry.url}>
            <button type="button" disabled={pending} data-recent-widget={widget ? entry.savedItemID : undefined}
              onClick={() => widget ? onOpenWidget(entry) : onOpenBrowserURL(entry.url)}
              className="flex max-w-40 shrink-0 items-center gap-2 rounded-lg border border-border/70 px-2.5 py-2 text-xs hover:bg-accent focus-visible:bg-accent disabled:opacity-60">
              {widget
                ? <StudioItemIcon size="xs" className="size-4" kind={entry.itemKind} icon={entry.icon} iconColor={entry.iconColor} />
                : <BrowserFavicon className="size-4 shrink-0 object-contain" fallback={<Globe className="size-4 text-muted-foreground" />} faviconURL={entry.faviconURL} pageURL={entry.url} />}
              <span className="truncate">{title}</span>
            </button>
          </AppTooltip>
        );
      })}
    </div>
  );
}
