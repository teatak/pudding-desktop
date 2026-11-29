import { useEffect, useId, useRef, useState } from "react";
import type { PageEditOperation } from "@/contracts/studio";
import { currentPageToolName } from "@/lib/pageToolCompat";
import { useOverlayStore } from "@/state/overlayStore";
import { useStudioConversationStore } from "@/state/studioConversationStore";
import { PageEditPreviewDecoder, editRanges, type PageEditPreviews } from "./editPreview";

export function usePageEditPreviews(id: string, operations: PageEditOperation[], visible: boolean) {
  const owner = useId();
  const [previews, setPreviews] = useState<PageEditPreviews>({});
  const latest = useRef(operations); latest.current = operations;
  const activeKey = operations.filter(op => op.state === "active").map(op => `${op.operationID}:${op.author.turnID}:${op.author.sessionID}`).join("/");
  useEffect(() => {
    if (!visible || !activeKey) { setPreviews({}); return; }
    const cache = new Map<string, { decoder: PageEditPreviewDecoder; args: string }>();
    const sessions = [...new Set(latest.current.filter(op => op.state === "active").flatMap(op => op.author.sessionID ? [op.author.sessionID] : []))];
    // Each mounted surface owns its registration, even for the same Page/author.
    // App still deduplicates session IDs into shared SSE connections.
    const surface = (session: string) => `page-edit:${owner}:${id}:${session}`;
    sessions.forEach(session => useStudioConversationStore.getState().setSession(surface(session), session));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      timer = undefined;
      const state = useOverlayStore.getState();
      const next: PageEditPreviews = {};
      for (const op of latest.current) {
        if (op.state !== "active" || op.expiresAt <= Date.now() || !op.author.turnID) continue;
        const turn = state.assistants[op.author.turnID];
        // A successful tool result may precede the content snapshot. Keep its
        // preview until that snapshot arrives; failed/cancelled turns restore.
        if (!turn || turn.sessionID !== op.author.sessionID || turn.status === "failed" || turn.status === "cancelled") continue;
        for (const part of turn.parts) {
          if (part.type !== "tool" || currentPageToolName(part.name) !== "builtin_page_edit") continue;
          const key = `${turn.turnID}:${part.callID}`;
          let entry = cache.get(key);
          if (!entry || !part.argsText.startsWith(entry.args)) { entry = { decoder: new PageEditPreviewDecoder(), args: "" }; cache.set(key, entry); }
          entry.decoder.append(part.argsText.slice(entry.args.length)); entry.args = part.argsText;
          const preview = entry.decoder.preview(id, op.operationID);
          if (preview && preview.length <= editRanges(op).length) {
            if (part.phase === "error" || (turn.status !== "streaming" && part.phase !== "ok")) delete next[op.operationID];
            else next[op.operationID] = preview;
          }
        }
      }
      setPreviews(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    // At most 10 visual updates/s; provider token frequency never drives editor
    // transactions or Markdown parsing. Nothing runs while the stream is idle.
    const schedule = () => { timer ??= setTimeout(update, 100); };
    const unsubscribe = useOverlayStore.subscribe((state, previous) => {
      if (latest.current.some(op => op.author.turnID && state.assistants[op.author.turnID] !== previous.assistants[op.author.turnID])) schedule();
    });
    update();
    return () => {
      clearTimeout(timer); unsubscribe();
      sessions.forEach(session => useStudioConversationStore.getState().setSession(surface(session)));
    };
  }, [id, activeKey, visible, owner]);
  return previews;
}
