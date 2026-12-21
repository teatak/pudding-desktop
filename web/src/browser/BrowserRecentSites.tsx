import { AppTooltip } from "@/components/AppTooltip";
import { useQuery } from "@tanstack/react-query";
import { listBrowserHistory } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Globe } from "@/components/icons";
import { useI18n } from "@/i18n";
import { BrowserFavicon } from "./BrowserFavicon";
import { browserCompactURL, uniqueBrowserHistoryBySite } from "./helpers";

export function BrowserRecentSites({ sessionID, token, pending = false, onOpen }: {
  sessionID: string;
  token: string;
  pending?: boolean;
  onOpen: (url: string) => void;
}) {
  const { t } = useI18n();
  const historyQuery = useQuery({
    enabled: Boolean(token && sessionID),
    queryKey: queryKeys.browserHistoryRecent(16),
    queryFn: () => listBrowserHistory(token, sessionID, "", 64),
    staleTime: 0,
  });
  const history = uniqueBrowserHistoryBySite(historyQuery.data?.history || [], 16);
  if (!history.length) return null;
  return (
    <div role="group" aria-label={t("browser.historyRecent")}
      className="mb-5 flex items-center gap-2 overflow-x-auto pb-1">
      {history.map((entry) => (
        <AppTooltip key={entry.id} content={entry.url}>
          <button type="button" disabled={pending} onClick={() => onOpen(entry.url)}
            className="flex max-w-40 shrink-0 items-center gap-2 rounded-lg border border-border/70 px-2.5 py-2 text-xs hover:bg-accent focus-visible:bg-accent disabled:opacity-60">
            <BrowserFavicon className="size-4 shrink-0 object-contain" fallback={<Globe className="size-4 text-muted-foreground" />} faviconURL={entry.faviconURL} pageURL={entry.url} />
            <span className="truncate">{entry.title || browserCompactURL(entry.url)}</span>
          </button>
        </AppTooltip>
      ))}
    </div>
  );
}
