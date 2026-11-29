import { showNotificationAction } from "./notificationAction";

export function showArchiveUndo({ restore, ...options }: {
  id: string; message: string; pendingMessage: string; label: string; failure: string; retry: string;
  restore: () => Promise<unknown>;
}) {
  return showNotificationAction({ ...options, run: restore, kind: "success", duration: 8000 });
}
