import type { QueryClient } from "@tanstack/react-query";
import type { SessionEvent } from "@/contracts/events";

const fileMutations = new Set([
  "builtin_file_write", "builtin_file_patch", "builtin_file_delete",
  "builtin_file_move", "builtin_file_copy", "builtin_attachment_export",
  "codex.fileChange",
]);

// File tools can finish well before the turn. Refresh file snapshots as well as
// Git/tree queries, including clients without the desktop filesystem watcher.
export function syncProjectFromEvent(client: QueryClient, event: SessionEvent) {
  if (event.kind === "session.directories.changed" || (event.kind === "approval.resolved" && event.approvalKind === "capability")) {
    void client.invalidateQueries({ queryKey: ["session", event.sessionID, "directories"] });
    void client.invalidateQueries({ queryKey: ["session", event.sessionID, "command-approvals"] });
    void client.invalidateQueries({ queryKey: ["session", event.sessionID, "project"] });
    return;
  }
  if (event.kind === "turn.tool") {
    if (event.phase !== "ok" && event.phase !== "error") return;
    const name = event.name ?? "";
    if (!fileMutations.has(name) && !["builtin_patch_", "builtin_git_", "builtin_command_"].some(prefix => name.startsWith(prefix))) return;
  } else if (event.kind !== "process.finished" && event.kind !== "process.stopped") return;
  void client.invalidateQueries({ queryKey: ["session", event.sessionID, "project"] });
}
