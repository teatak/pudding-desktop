import { useEffect } from "react";
import { clearVisibleUIContext, setVisibleUIContext } from "@/state/uiContextStore";
import { useStudioSessionID } from "@/state/studioConversationStore";
import { useStudioConversationSource } from "./StudioConversationContext";

// Studio always presents its selected content, independently of the conversation's workspace.
export function StudioContentContext({ active, itemID }: { active: boolean; itemID?: string }) {
  const sessionID = useStudioSessionID();
  const { source } = useStudioConversationSource(itemID);
  const item = source?.item;
  useEffect(() => {
    if (!active || !sessionID || !item?.id || !item.kind) return;
    setVisibleUIContext(sessionID, { type: "ui_context", surface: "studio", resource: "studio_item", id: item.id, name: item.name, kind: item.kind });
    return () => clearVisibleUIContext(sessionID);
  }, [active, sessionID, item?.id, item?.kind, item?.name]);
  return null;
}
