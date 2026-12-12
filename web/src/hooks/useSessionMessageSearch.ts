import { hasAPIAuthentication } from "@/state/apiTransport";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import { searchSessionMessages, type Message, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { normalizeSessionSearchText, sessionActivityTime } from "@/lib/sessionSearch";

const searchDelayMs = 180;
// Each batch must fit within the server's hit limit, even if every session matches.
const batchSize = 100;
const maxConcurrentBatches = 3;

type SearchBatchResult = Awaited<ReturnType<typeof searchSessionMessages>>;

export function useSessionMessageSearch({
  active,
  query,
  sessions,
  token,
}: {
  active: boolean;
  query: string;
  sessions: Session[];
  token: string;
}) {
  const searchQuery = active ? query.trim() : "";
  const normalizedQuery = normalizeSessionSearchText(searchQuery);
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const { sessionIDs, recentSessionIDs } = useMemo(() => sessionSearchScope(sessions), [sessions]);

  useEffect(() => {
    if (!searchQuery) {
      setDebouncedQuery("");
      return;
    }
    const timeoutID = window.setTimeout(() => setDebouncedQuery(searchQuery), searchDelayMs);
    return () => window.clearTimeout(timeoutID);
  }, [searchQuery]);

  const canSearch = Boolean(searchQuery && sessionIDs.length && hasAPIAuthentication(token));
  const ready = canSearch && searchQuery === debouncedQuery;
  const search = useQuery({
    // Switching keys detaches the old request immediately, even during debounce.
    queryKey: ready ? queryKeys.sessionSearch(sessionIDs, searchQuery) : queryKeys.sessionSearch([], ""),
    queryFn: ({ signal }) => searchSessionMessageBatches(token, recentSessionIDs, searchQuery, signal),
    enabled: ready,
    retry: false,
  });
  const data = ready && !search.isError ? search.data : undefined;

  return {
    isError: ready && search.isError,
    isPartial: data?.isPartial ?? false,
    matchTerms: data?.matchTerms,
    messages: data?.messages ?? [],
    normalizedQuery,
    waiting: canSearch && (!ready || search.isFetching),
  };
}

function sessionSearchScope(sessions: Session[]) {
  const activityByID = new Map<string, number>();
  for (const session of sessions) {
    const id = session.id.trim();
    if (id) {
      const activity = sessionActivityTime(session) || 0;
      activityByID.set(id, Math.max(activity, activityByID.get(id) ?? -Infinity));
    }
  }
  const sessionIDs = [...activityByID.keys()].sort();
  const recentSessionIDs = [...sessionIDs].sort((left, right) => activityByID.get(right)! - activityByID.get(left)!);
  return { sessionIDs, recentSessionIDs };
}

async function searchSessionMessageBatches(token: string, sessionIDs: string[], query: string, signal: AbortSignal) {
  const results: PromiseSettledResult<SearchBatchResult>[] = [];
  let nextBatchStart = 0;

  async function searchBatches() {
    while (nextBatchStart < sessionIDs.length) {
      signal.throwIfAborted();
      const start = nextBatchStart;
      nextBatchStart += batchSize;
      const batch = sessionIDs.slice(start, start + batchSize);
      try {
        const value = await searchSessionMessages(token, { sessionIDs: batch, query, limit: batchSize }, signal);
        results[start / batchSize] = { status: "fulfilled", value };
      } catch (reason) {
        signal.throwIfAborted();
        results[start / batchSize] = { status: "rejected", reason };
      }
    }
  }

  const workerCount = Math.min(maxConcurrentBatches, Math.ceil(sessionIDs.length / batchSize));
  await Promise.all(Array.from({ length: workerCount }, searchBatches));
  signal.throwIfAborted();

  const successes = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  const failure = results.find((result) => result.status === "rejected");
  if (failure && successes.length === 0) {
    throw failure.reason;
  }

  const messages = new Map<string, Message>();
  const matchTerms = new Set<string>();
  for (const result of successes) {
    for (const message of result.messages) {
      if (!messages.has(message.sessionID) && message.text.trim()) {
        messages.set(message.sessionID, message);
      }
    }
    for (const term of result.matchTerms.map(normalizeSessionSearchText).filter(Boolean)) {
      matchTerms.add(term);
    }
  }
  return { messages: [...messages.values()], matchTerms: [...matchTerms], isPartial: Boolean(failure) };
}
