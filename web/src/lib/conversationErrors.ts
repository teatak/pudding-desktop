// Keep stack frames, never the raw message (it may include tool output),
// request URLs with query arguments, or conversation data.
function frames(stack?: string | null) {
  return stack?.split("\n").filter(line => /^\s*at /.test(line)).slice(0, 16)
    .map(line => line.trim().replace(/\?[^\s)]*?(?=:\d+:\d+\)?$|[\s)]|$)/g, "").slice(0, 240));
}

export function reportConversationError(
  source: "transcript" | "session-event",
  sessionID: string,
  error: unknown,
  componentStack?: string | null,
) {
  const cause = error instanceof Error ? error : undefined;
  console.error("[pudding:conversation-error] " + JSON.stringify({
    source, sessionID,
    error: cause?.message.startsWith("Maximum update depth exceeded") ? "Maximum update depth exceeded" : cause?.name,
    components: frames(componentStack),
    stack: frames(cause?.stack),
  }));
}
