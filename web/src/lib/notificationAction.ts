import type { Action, ExternalToast } from "sonner";
import { toast } from "./notifications";

export type NotificationAction = {
  id: string;
  message: string;
  label: string;
  pendingMessage: string;
  failure: string;
  retry: string;
  run: () => Promise<unknown>;
  description?: ExternalToast["description"];
  cancel?: Action;
  kind?: "message" | "success";
  duration?: number;
};

// Keep asynchronous notification actions visible, single-flight and retryable.
export function showNotificationAction({ id, message, label, pendingMessage, failure, retry, run,
  description, cancel, kind = "message", duration = 4000 }: NotificationAction) {
  let pending = false, retired = false;
  let owner: ExternalToast["onDismiss"];
  const current = () => !retired && owner !== undefined && toast.getToasts().some(notice => notice.id === id
    && "onDismiss" in notice && notice.onDismiss === owner);
  const retire = () => { retired = true; };
  const lifecycle = { id, testId: id, description, onDismiss: retire, onAutoClose: retire };
  const show = (type: "message" | "success" | "loading" | "error", title: string, options: ExternalToast) => {
    const result = toast[type](title, { ...lifecycle, ...options });
    const notice = toast.getToasts().find(notice => notice.id === id);
    // Lifecycle ownership survives hiding the action, and rejects late results
    // from a previous notification that used the same resource ID.
    owner = notice && "onDismiss" in notice ? notice.onDismiss : undefined;
    return result;
  };
  const cancelAction = cancel && { ...cancel, onClick: (event: Parameters<Action["onClick"]>[0]) => {
    if (pending || !current()) return;
    retire(); cancel.onClick(event);
  } };
  const execute = async () => {
    if (pending || !current()) return;
    pending = true;
    show("loading", pendingMessage, { duration: Infinity, description: undefined, action: undefined, cancel: undefined });
    try {
      await run();
      if (current()) { retire(); toast.dismiss(id); }
    } catch {
      if (current()) show("error", failure, { duration: Infinity, action: { label: retry, onClick }, cancel: cancelAction });
    } finally { pending = false; }
  };
  const onClick = (event?: { preventDefault: () => void }) => { event?.preventDefault(); void execute(); };
  return show(kind, message, { duration, action: { label, onClick }, cancel: cancelAction });
}
