import type { QueryClient } from "@tanstack/react-query";
import type { BrowserHistoryEntry } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";

export async function removeBrowserHistoryFromCache(client: QueryClient, entryID?: string) {
  const filter = { queryKey: queryKeys.browserHistory() };
  // Recent visits, search results and the start page have separate cache keys.
  // Cancel old reads before removing deleted entries from every cached view.
  await client.cancelQueries(filter);
  client.setQueriesData<{ history: BrowserHistoryEntry[] }>(filter, current => current ? {
    ...current,
    history: entryID ? current.history.filter(entry => entry.id !== entryID) : [],
  } : current);
  return client.invalidateQueries(filter);
}
