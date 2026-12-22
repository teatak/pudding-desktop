import { preserveTurnFileChangeState, preserveTurnFileChangePages } from "@/lib/turnFileChangeRequests";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useInfiniteQuery, useQueryClient, replaceEqualDeep, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { listTurns, type ConversationTurn } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";

// Tool-heavy turns can be several MB each. Keep the initial snapshot small
// without making history navigation fetch a page for every few turns.
export const LATEST_TURNS_LIMIT = 5;
const TURNS_PAGE_SIZE = 20;
type TurnsPage = {
  turns: ConversationTurn[];
  hasMore: boolean;
  // Single-turn updates after this point don't prove the history is continuous.
  lastSnapshotTurnID?: string;
};
export type TurnsInfiniteData = InfiniteData<TurnsPage, string | undefined>;
type LatestTurnsRefresh = { pending: boolean; promise: Promise<void> };
const latestTurnsRefreshes = new WeakMap<QueryClient, Map<string, LatestTurnsRefresh>>();

export function useTranscriptTurnsQuery(token: string, sessionID: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: queryKeys.turns(sessionID),
    queryFn: ({ pageParam }) => listTurns(token, sessionID, {
      before: pageParam,
      limit: pageParam ? TURNS_PAGE_SIZE : LATEST_TURNS_LIMIT,
    }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => {
      if (!lastPage?.hasMore || !lastPage.turns?.length) {
        return undefined;
      }
      return lastPage.turns[0].id;
    },
    getPreviousPageParam: () => undefined,
    enabled: enabled && Boolean(hasAPIAuthentication(token) && sessionID),
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    staleTime: "static",
    structuralSharing: (previous, incoming) => replaceEqualDeep(previous, preserveTurnFileChangePages(previous as TurnsInfiniteData | undefined, incoming as TurnsInfiniteData)),
  });
}

export function useTranscriptTurns(token: string, sessionID: string, active = true) {
  const queryClient = useQueryClient();
  const latestRefreshRef = useRef({
    cachePresent: false,
    key: "",
    started: false,
  });
  // Refresh cached turns on return just as on mount. An idle event stream
  // may not open until its next heartbeat.
  const latestRefreshKey = active ? `${token}\u0000${sessionID}` : "";
  if (latestRefreshRef.current.key !== latestRefreshKey) {
    latestRefreshRef.current = {
      cachePresent: active && Boolean(queryClient.getQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID))?.pages.length),
      key: latestRefreshKey,
      started: false,
    };
  }
  const query = useTranscriptTurnsQuery(token, sessionID, active);
  const queryDataRef = useRef(query.data);
  const fetchNextPageRef = useRef(query.fetchNextPage);
  const revealRequestsRef = useRef(new Map<string, Promise<boolean>>());
  const sessionIDRef = useRef(sessionID);
  queryDataRef.current = query.data;
  fetchNextPageRef.current = query.fetchNextPage;
  sessionIDRef.current = sessionID;

  useEffect(() => {
    const refresh = latestRefreshRef.current;
    if (!hasAPIAuthentication(token) || !sessionID || refresh.key !== latestRefreshKey || !refresh.cachePresent || refresh.started) {
      return;
    }
    refresh.started = true;
    void refreshLatestTurns(queryClient, token, sessionID).catch((error) => {
      console.warn("failed to refresh latest turns", error);
    });
  }, [latestRefreshKey, queryClient, sessionID, token]);

  const hasMoreHistory = Boolean(query.hasNextPage);
  const loadHistory = useCallback(() => {
    if (!query.hasNextPage || query.isFetchingNextPage) {
      return Promise.resolve(query.data);
    }
    return query.fetchNextPage();
  }, [query.data, query.fetchNextPage, query.hasNextPage, query.isFetchingNextPage]);
  const revealTurn = useCallback((turnID: string) => {
    const targetSessionID = sessionIDRef.current;
    const requestKey = `${targetSessionID}:${turnID}`;
    const existing = revealRequestsRef.current.get(requestKey);
    if (existing) {
      return existing;
    }
    const request = (async () => {
      try {
        let pages = queryDataRef.current?.pages;
        while (true) {
          if (sessionIDRef.current !== targetSessionID) {
            return false;
          }
          if (turnPagesReadyToReveal(pages, turnID)) {
            return true;
          }
          const lastPage = pages?.at(-1);
          if (!lastPage?.hasMore) {
            return false;
          }
          const previousOldestTurnID = lastPage.turns[0]?.id;
          const result = await fetchNextPageRef.current();
          pages = result.data?.pages;
          if (result.isError) {
            return false;
          }
          if (pages?.at(-1)?.turns[0]?.id === previousOldestTurnID) {
            return false;
          }
        }
      } catch {
        return false;
      }
    })().finally(() => {
      revealRequestsRef.current.delete(requestKey);
    });
    revealRequestsRef.current.set(requestKey, request);
    return request;
  }, []);

  const turns = useMemo(() => flattenTurnPages(query.data?.pages), [query.data]);
  const messages = useMemo(() => turns.flatMap((turn) => turn.messages), [turns]);

  return {
    hasMoreHistory,
    isLoadingHistory: query.isFetchingNextPage,
    loadHistory,
    messages,
    query,
    revealTurn,
    turns,
  };
}

export function refreshLatestTurns(queryClient: QueryClient, token: string, sessionID: string): Promise<void> {
  let refreshes = latestTurnsRefreshes.get(queryClient);
  if (!refreshes) {
    refreshes = new Map();
    latestTurnsRefreshes.set(queryClient, refreshes);
  }
  const refreshKey = `${token}\u0000${sessionID}`;
  const existing = refreshes.get(refreshKey);
  if (existing) {
    // An in-flight snapshot may predate this lifecycle event. Coalesce the
    // signal, not the required refresh after the current request settles.
    existing.pending = true;
    return existing.promise;
  }
  const refresh: LatestTurnsRefresh = { pending: false, promise: Promise.resolve() };
  refreshes.set(refreshKey, refresh);
  // Register the shared promise before starting work, including reentrant calls.
  refresh.promise = Promise.resolve().then(async () => {
    try {
      do {
        refresh.pending = false;
        try {
          const latestPage = await listTurns(token, sessionID, { limit: LATEST_TURNS_LIMIT });
          queryClient.setQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID), (previous) =>
            mergeLatestTurnPage(previous, latestPage),
          );
        } catch (error) {
          // A newer signal still needs its own snapshot after an obsolete GET
          // fails. Without one, propagate the error rather than polling.
          if (!refresh.pending) throw error;
        }
      } while (refresh.pending);
    } finally {
      // Release the slot in the same microtask as the final pending check.
      refreshes.delete(refreshKey);
    }
  });
  return refresh.promise;
}

export function flattenTurnPages(pages: { turns: ConversationTurn[] }[] | undefined) {
  const out: ConversationTurn[] = [];
  const indexByID = new Map<string, number>();
  for (const page of pages?.slice().reverse() || []) {
    for (const turn of page.turns) {
      const existing = indexByID.get(turn.id);
      if (existing == null) {
        indexByID.set(turn.id, out.length);
        out.push(turn);
      } else {
        out[existing] = turn;
      }
    }
  }
  return out;
}

function mergeLatestTurnPage(previous: TurnsInfiniteData | undefined, latestPage: TurnsPage) {
  const first = latestPage.turns[0];
  if (!previous?.pages.length || !first) {
    return previous;
  }
  const cached = flattenTurnPages(previous.pages);
  const turnsByID = new Map(cached.map(turn => [turn.id, turn]));
  // A reconnect can recover the first turn of the new page but miss earlier
  // turns. Only join the prefix where the two paged snapshots overlap.
  const startIndex = cached.findIndex(turn => turn.id === first.id);
  const snapshotEnd = previous.pages[0].lastSnapshotTurnID;
  const keepPrefix = startIndex > 0 && (!snapshotEnd || cached.findIndex(turn => turn.id === snapshotEnd) >= startIndex);
  const latest = latestPage.turns.map(turn => {
    const existing = turnsByID.get(turn.id);
    if (!existing) return turn;
    return turnUpdateIsStale(existing, turn) ? existing : preserveTurnFileChangeState(existing, turn);
  });
  // Keep Core's page order and any turns that arrived after its snapshot.
  const last = latest.at(-1)!;
  const lastCreatedAt = Date.parse(last.createdAt);
  const turns = [
    ...(keepPrefix ? cached.slice(0, startIndex) : []),
    ...latest,
    ...cached.filter(turn => Date.parse(turn.createdAt) > lastCreatedAt),
  ];
  const oldestPageHasMore = keepPrefix ? Boolean(previous.pages.at(-1)?.hasMore) : latestPage.hasMore;
  const pages: TurnsPage[] = [];
  for (let end = turns.length; end > 0; end -= TURNS_PAGE_SIZE) {
    const start = Math.max(0, end - TURNS_PAGE_SIZE);
    pages.push({
      hasMore: start > 0 || oldestPageHasMore,
      turns: turns.slice(start, end),
    });
  }
  pages[0].lastSnapshotTurnID = last.id;
  const pageParams = pages.map((_, index) =>
    index === 0 ? undefined : pages[index - 1]?.turns[0]?.id,
  );
  return { pages, pageParams };
}

export function turnPagesReadyToReveal(
  pages: TurnsPage[] | undefined,
  turnID: string,
) {
  if (!pages?.some((page) => page.turns.some((turn) => turn.id === turnID))) return false;
  const oldest = pages.at(-1)!;
  if (!oldest.hasMore) return true;
  // The target needs leading context to align inside the reading area. Without
  // it, a boundary jump clamps to zero and starts another history load. Retry
  // attempts share a row and must not count as preceding context.
  let rows = 0;
  for (const turn of oldest.turns) {
    if (!turn.retryOfTurnID) rows++;
    if (turn.id === turnID) return rows > 3;
  }
  return true;
}

export function upsertTurnIntoPages(previous: TurnsInfiniteData | undefined, turn: ConversationTurn) {
  if (!previous?.pages?.length) {
    return previous;
  }
  const existingPageIndex = previous.pages.findIndex((page) => page.turns.some((item) => item.id === turn.id));
  const pages = previous.pages.map((page, pageIndex) => {
    const existingIndex = page.turns.findIndex((item) => item.id === turn.id);
    if (existingIndex >= 0) {
      const existing = page.turns[existingIndex];
      if (turnUpdateIsStale(existing, turn)) {
        return page;
      }
      const turns = page.turns.slice();
      turns[existingIndex] = preserveTurnFileChangeState(existing, turn);
      return { ...page, turns };
    }
    if (existingPageIndex < 0 && pageIndex === 0) {
      const turns = sortTurnsByCreatedAt([...page.turns, turn]);
      let start = previous.pages.length === 1 ? Math.max(0, turns.length - TURNS_PAGE_SIZE) : 0;
      while (start > 0 && turns[start].retryOfTurnID) start--;
      const cappedTurns = turns.slice(start);
      return {
        ...page,
        lastSnapshotTurnID: page.lastSnapshotTurnID ?? page.turns.at(-1)?.id,
        hasMore: page.hasMore || cappedTurns.length < turns.length,
        turns: cappedTurns,
      };
    }
    return page;
  });
  return { ...previous, pages };
}

function turnUpdateIsStale(existing: ConversationTurn, incoming: ConversationTurn) {
  if (existing.status !== "running" && incoming.status === "running") {
    return true;
  }
  const existingUpdatedAt = Date.parse(existing.updatedAt);
  const incomingUpdatedAt = Date.parse(incoming.updatedAt);
  return Number.isFinite(existingUpdatedAt) && Number.isFinite(incomingUpdatedAt) && incomingUpdatedAt < existingUpdatedAt;
}

function sortTurnsByCreatedAt(turns: ConversationTurn[]) {
  const indexByID = new Map<string, ConversationTurn>();
  for (const turn of turns) {
    indexByID.set(turn.id, turn);
  }
  return Array.from(indexByID.values()).sort((a, b) => {
    const createdDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (createdDiff !== 0) {
      return createdDiff;
    }
    return a.id.localeCompare(b.id);
  });
}
