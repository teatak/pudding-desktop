import { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSession } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import type { PageContent } from "@/contracts/studio";
import type { EditorEditState } from "@/components/markdown/MarkdownEditor";
import { studioKeys } from "../client";
import { changePageEdit, getPageEdits, writePage } from "@/studio/page/client";
import { usePageEditPreviews } from "./usePageEditPreviews";
import { newClientID } from "@/lib/id";
import { savePageDraft, usePageDrafts } from "./drafts";

export function usePageEdits(token: string, id: string, visible: boolean, content?: PageContent) {
  const client = useQueryClient();
  const { t } = useI18n();
  const mounted = useRef(Date.now());
  const previous = useRef<EditorEditState>(undefined);
  const [expiration, expire] = useState(0);
  const [dismissed, setDismissed] = useState(new Set<string>());
  const snapshot = useQuery({ queryKey: studioKeys.edits(id), queryFn: () => getPageEdits(token, id),
    enabled: visible, refetchInterval: visible ? 1000 : false, refetchOnWindowFocus: "always" });
  // Resolve final anchors in the same render as the new body, not one effect
  // later. Fast commits must not expose the entire saved text for a frame.
  const editing = useMemo(() => {
    const state = snapshot.data;
    if (!state || !content) return undefined;
    if (state.contentHash !== content.contentHash) return previous.current && { ...previous.current, operations: previous.current.operations.filter(op => op.state !== "committed" || !dismissed.has(op.revisionID!)) };
    const now = Date.now();
    return previous.current = { body: content.body, operations: state.operations.filter(op => op.state === "active"
      || (op.state === "committed" && !dismissed.has(op.revisionID!) && op.contentHash === content.contentHash && op.updatedAt >= mounted.current && now - op.updatedAt < 30000)) };
  }, [snapshot.data, content, expiration, dismissed]);
  const previews = usePageEditPreviews(id, snapshot.data?.operations ?? [], visible);
  const authors = [...new Set((editing?.operations ?? []).flatMap(op => op.author.sessionID ? [op.author.sessionID] : []))];
  const sessions = useQueries({ queries: authors.map(sessionID => ({
    queryKey: queryKeys.session(sessionID), queryFn: () => getSession(token, sessionID), enabled: visible, staleTime: 30_000,
  })) });
  const names = JSON.stringify(Object.fromEntries(authors.map((author, i) => [author, sessions[i].data?.title?.trim() || t("session.untitled")])));
  const previewEditing = useMemo(() => editing && ({ ...editing, previews, authorNames: JSON.parse(names) as Record<string,string> }), [editing, previews, names]);
  useEffect(() => {
    const state = snapshot.data;
    if (!state || !content) return;
    if (state.contentHash !== content.contentHash) {
      void client.invalidateQueries({ queryKey: studioKeys.content(id) });
      void client.invalidateQueries({ queryKey: studioKeys.revisions(id) });
      return;
    }
    const expirations = editing?.operations.filter(op => op.state === "committed").map(op => op.updatedAt + 30000) ?? [];
    if (!expirations.length) return;
    const timer = setTimeout(() => expire(value => value + 1), Math.max(1, Math.min(...expirations) - Date.now()));
    return () => clearTimeout(timer);
  }, [snapshot.data, content, editing, client, id]);

  const cancel = async (operationID: string) => {
    await changePageEdit(token, id, { action: "cancel", operationID, clientRequestID: newClientID() });
    await client.invalidateQueries({ queryKey: studioKeys.edits(id) });
  };
  const undo = async (revisionID: string) => {
    if (usePageDrafts.getState().drafts[id]) await savePageDraft(id, token, client);
    if (usePageDrafts.getState().drafts[id]) throw new Error("studio.ai.saveFirst");
    const saved = await writePage(token, id, { clientRequestID: newClientID(), undoRevision: revisionID });
    setDismissed((previous) => new Set([...previous, revisionID]));
    // Re-fetch instead of replacing a possibly newer response or dirty buffer.
    await client.invalidateQueries({ queryKey: studioKeys.detail(id) });
    return saved;
  };
  return { editing: previewEditing, cancel, undo, dismiss: (revisions: string[]) => setDismissed(previous => new Set([...previous, ...revisions])), operations: (snapshot.data?.operations ?? []).filter((op) =>
    op.state !== "committed" || !dismissed.has(op.revisionID!)), error: snapshot.error };
}
