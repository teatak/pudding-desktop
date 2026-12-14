import type { SessionEvent } from "@/contracts/events";

// Deliver a burst of tool events in one task so React can paint once. Only
// text deltas may be merged: tool arguments, output and results all matter.
export function createSessionEventBatcher(deliver: (event: SessionEvent) => void) {
  let pending: Extract<SessionEvent, { kind: "turn.delta" | "turn.tool" }>[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const events = pending;
    pending = [];
    for (const event of events) deliver(event);
  }

  function push(event: SessionEvent) {
    if (event.kind !== "turn.delta" && event.kind !== "turn.tool") {
      flush();
      deliver(event);
      return;
    }
    const first = pending[0];
    if (first && (first.kind !== event.kind || first.sessionID !== event.sessionID || first.turnID !== event.turnID)) {
      flush();
    } else if (first?.kind === "turn.delta" && event.kind === "turn.delta") {
      if (first.part === event.part) {
        pending[0] = { ...first, delta: first.delta + event.delta };
        return;
      }
      flush();
    }
    pending.push(event);
    timer ??= setTimeout(flush, event.kind === "turn.tool" ? 16 : 50);
  }

  return { push, flush };
}
