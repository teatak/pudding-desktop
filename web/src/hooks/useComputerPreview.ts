import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useEffect, useState } from "react";

import { acknowledgeComputerPreview, onComputerPreview, subscribeComputerPreview, type DesktopComputerPreviewFrame } from "@/lib/desktopBridge";
import { createComputerPreviewAcknowledgements, updateComputerPreviews } from "@/lib/automationPreview";
import { useOverlayStore } from "@/state/overlayStore";

export function useComputerPreview(sessionID: string, presented: boolean) {
  const enabled = useClientCapabilities().nativeActions;
  const turnID = useOverlayStore(state => state.runningTurns[sessionID]);
  const [pageVisible, setPageVisible] = useState(document.visibilityState === "visible");
  const visible = presented && pageVisible;
  const [previews, setPreviews] = useState<DesktopComputerPreviewFrame[]>([]);
  const terminalStatus = useOverlayStore(state => previews[0] ? state.assistants[previews[0].turnID]?.status : undefined);

  useEffect(() => {
    const changed = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  useEffect(() => {
    // A new turn/session invalidates the retained result, even without new
    // Computer Use activity. Merely hiding it would revive it when chat ends.
    setPreviews(current => current.filter(frame => frame.sessionID === sessionID && (!turnID || frame.turnID === turnID)));
    if (!enabled || !visible || !turnID) return;
    const acknowledgements = createComputerPreviewAcknowledgements(acknowledgeComputerPreview);
    const stop = onComputerPreview(next => {
      if (next.sessionID !== sessionID || next.turnID !== turnID) return;
      // Only a responsive renderer retries ACKs; main keeps its single-packet limit.
      acknowledgements.receive(next);
      setPreviews(current => updateComputerPreviews(current, next));
    });
    return () => { stop(); acknowledgements.stop(); };
  }, [enabled, sessionID, turnID, visible]);
  useEffect(() => {
    if (!enabled) return;
    // Pause native capture while the rail is hidden. Keep a finished turn's
    // last frame only until its original deadline when the layout changes.
    if (!pageVisible || (!presented && turnID)) setPreviews([]);
    void subscribeComputerPreview(sessionID, turnID || "", visible).catch(() => setPreviews([]));
  }, [enabled, pageVisible, presented, sessionID, turnID, visible]);
  useEffect(() => () => { if (enabled) void subscribeComputerPreview(sessionID, "", false); }, [enabled, sessionID]);
  useEffect(() => {
    if (!previews.length) return;
    if (!turnID && terminalStatus === "cancelled") { setPreviews([]); return; }
    // A frame never renews activity. Use the native deadline even after turn completion.
    const timer = window.setTimeout(() => setPreviews(current => current.filter(frame => frame.expiresAt > Date.now())),
      Math.max(0, Math.min(...previews.map(frame => frame.expiresAt)) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [turnID, previews, terminalStatus]);

  return {
    previews: visible ? previews.filter(frame => frame.sessionID === sessionID && (!turnID || frame.turnID === turnID)) : [],
    completed: !turnID,
  };
}
