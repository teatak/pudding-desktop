import type { CommandShellStatus, Message } from "@/api/client";
import type { AssistantOverlay } from "@/state/overlayStore";

export const commandShellInstallPollMs = 3000;
export const commandShellInstallPollWindowMs = 15 * 60_000;

// Check before Code mode needs commands, or after a missing-shell failure.
// Poll only while an installation the user started may still finish.
export function commandShellRefetchInterval(state: CommandShellStatus["state"] | undefined, installStartedAt: number | undefined, now: number) {
  return state === "missing" && installStartedAt !== undefined && now - installStartedAt < commandShellInstallPollWindowMs
    ? commandShellInstallPollMs
    : false;
}

function isMissingCommandShell(name: string | undefined, content: string | undefined) {
  if (name !== "builtin_command_run" || !content) return false;
  try {
    return JSON.parse(content)?.reason === "shell_unavailable";
  } catch {
    return false;
  }
}

// A failure triggers a fresh runtime query; it never establishes installation
// state. Read canonical and live parts independently of transcript disclosure.
export function liveCommandShellFailureKey(overlays: AssistantOverlay[]) {
  for (let i = overlays.length - 1; i >= 0; i--) {
    const overlay = overlays[i];
    for (let j = overlay.parts.length - 1; j >= 0; j--) {
      const part = overlay.parts[j];
      if (part.type === "tool" && isMissingCommandShell(part.name, part.resultContent)) {
        return `${overlay.turnID}:${part.callID}`;
      }
    }
  }
  return undefined;
}

export function canonicalCommandShellFailureKey(messages: Message[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    for (let j = message.parts.length - 1; j >= 0; j--) {
      const part = message.parts[j];
      if (part.type === "tool_result" && isMissingCommandShell(part.name, part.content)) {
        return `${message.turnID}:${part.id}`;
      }
    }
  }
  return undefined;
}
