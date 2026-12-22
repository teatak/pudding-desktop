import type { QueryClient } from "@tanstack/react-query";
import { APIError, getTurn, redoTurnFileChanges, undoTurnFileChanges, type ConversationTurn } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import type { TurnsInfiniteData } from "@/components/transcript/useTranscriptTurns";

type Attempt = { promise?: Promise<"confirmed" | "refreshed">; error?: unknown };
type Requests = { attempts: Map<string, Attempt>; listeners: Set<() => void> };
const requests = new WeakMap<QueryClient, Requests>();
function registry(client: QueryClient) {
  let value = requests.get(client);
  if (!value) { value = { attempts: new Map(), listeners: new Set() }; requests.set(client, value); }
  return value;
}
const keyFor = (token: string, sessionID: string, turnID: string) => JSON.stringify([token, sessionID, turnID]);
export function subscribeTurnFileChangeRequests(client: QueryClient, listener: () => void) {
  const { listeners } = registry(client);
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function turnFileChangeRequestStatus(client: QueryClient, token: string, sessionID: string, turnID: string) {
  const attempt = registry(client).attempts.get(keyFor(token, sessionID, turnID));
  return attempt?.promise ? "pending" : attempt ? "reconcile" : "idle";
}

// A delayed list/GET/SSE snapshot must not roll file state back across a replay.
export function preserveTurnFileChangeState(existing: ConversationTurn, incoming: ConversationTurn): ConversationTurn {
  return (existing.fileChangeRevision ?? 0) > (incoming.fileChangeRevision ?? 0)
    ? { ...incoming, fileChangeState: existing.fileChangeState, fileChangeRevision: existing.fileChangeRevision }
    : incoming;
}
export function preserveTurnFileChangePages(previous: TurnsInfiniteData | undefined, incoming: TurnsInfiniteData): TurnsInfiniteData {
  const byID = new Map(previous?.pages.flatMap(page => page.turns.map(turn => [turn.id, turn] as const)));
  return { ...incoming, pages: incoming.pages.map(page => ({ ...page, turns: page.turns.map(turn => {
    const existing = byID.get(turn.id);
    return existing ? preserveTurnFileChangeState(existing, turn) : turn;
  }) })) };
}
function updateState(client: QueryClient, sessionID: string, turnID: string, state: ConversationTurn["fileChangeState"], revision: number | undefined) {
  void client.invalidateQueries({ queryKey: queryKeys.outputTurns(sessionID) });
  client.setQueryData<TurnsInfiniteData>(queryKeys.turns(sessionID), previous => previous && ({
    ...previous,
    pages: previous.pages.map(page => ({ ...page, turns: page.turns.map(turn => turn.id === turnID
      ? preserveTurnFileChangeState(turn, { ...turn, fileChangeState: state, fileChangeRevision: revision }) : turn) })),
  }));
}

// After an uncertain write, retries only read the specific turn (including older
// pages). Keep this intent outside the component so unmounting cannot resend it.
export function replayTurnFileChanges(client: QueryClient, token: string, sessionID: string, turnID: string, action: "undo" | "redo", expectedRevision: number): Promise<"confirmed" | "refreshed"> {
  const { attempts, listeners } = registry(client);
  const key = keyFor(token, sessionID, turnID);
  const existing = attempts.get(key);
  if (existing?.promise) return existing.promise;
  const attempt: Attempt = existing ?? {};
  attempts.set(key, attempt);
  const notify = () => listeners.forEach(listener => listener());
  attempt.promise = Promise.resolve().then(async () => {
    try {
      if (!existing) {
        try {
          const result = await (action === "undo" ? undoTurnFileChanges : redoTurnFileChanges)(token, sessionID, turnID, expectedRevision);
          updateState(client, sessionID, turnID, result.state, result.revision);
          attempts.delete(key);
          return "confirmed" as const;
        } catch (error) {
          if (error instanceof APIError && error.code === "workspace_busy") {
            attempts.delete(key);
            throw error;
          }
          attempt.error = error;
        }
      }
      const turn = await getTurn(token, sessionID, turnID);
      updateState(client, sessionID, turnID, turn.fileChangeState, turn.fileChangeRevision);
      attempts.delete(key);
      // A real rejection is still an error even when reconciliation succeeds.
      if (attempt.error instanceof APIError) throw attempt.error;
      return "refreshed" as const;
    } finally {
      attempt.promise = undefined;
      notify();
    }
  });
  notify();
  return attempt.promise;
}
