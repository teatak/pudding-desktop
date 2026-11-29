import type { DesktopComputerPreview, DesktopComputerPreviewFrame } from "./desktopBridge";

// Browser results use a viewing delay; native previews use Electron's per-app deadline.
export const AUTOMATION_PREVIEW_DISMISS_DELAY_MS = 30_000;

type PreviewAcknowledgement = Pick<DesktopComputerPreview, "sessionID" | "turnID" | "version">;

export function createComputerPreviewAcknowledgements(
  acknowledge: (receipt: PreviewAcknowledgement) => void,
  animation: Pick<Window, "requestAnimationFrame" | "cancelAnimationFrame"> = window,
) {
  let pending: PreviewAcknowledgement | undefined;
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const send = () => {
    if (!pending || stopped) return;
    try { acknowledge(pending); } catch {
      // A failed ACK must not prevent this live renderer from retrying it.
    }
  };
  const retry = () => {
    if (stopped) return;
    // Schedule before sending: a synchronous replacement or stop also clears it.
    timer = setTimeout(retry, 2_000);
    send();
  };
  return {
    receive(next: PreviewAcknowledgement) {
      if (stopped) return;
      // Keep only the receipt, never a PNG or a queue of old frames.
      pending = { sessionID: next.sessionID, turnID: next.turnID, version: next.version };
      if (frame !== undefined) animation.cancelAnimationFrame(frame);
      clearTimeout(timer);
      timer = setTimeout(retry, 2_000);
      frame = animation.requestAnimationFrame(() => { frame = undefined; send(); });
    },
    stop() {
      stopped = true;
      pending = undefined;
      if (frame !== undefined) animation.cancelAnimationFrame(frame);
      clearTimeout(timer);
    },
  };
}

export function updateComputerPreviews(current: DesktopComputerPreviewFrame[], next: DesktopComputerPreview, now = Date.now()) {
  const frames = current.filter(frame => frame.sessionID === next.sessionID && frame.turnID === next.turnID
    && frame.appID !== next.appID && frame.expiresAt > now);
  // Loading/failure is a removal, never a renderable placeholder or an old image.
  if (next.status === "live" && next.imageURL && next.expiresAt > now) frames.push(next);
  return frames.sort((a, b) => b.activityVersion - a.activityVersion);
}
