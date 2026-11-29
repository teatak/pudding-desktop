import { toast as sonnerToast, type ExternalToast } from "sonner";

type Message = Parameters<typeof sonnerToast>[0];
type Kind = "message" | "success" | "info" | "warning" | "error" | "loading";
let nextNotificationID = 0;

// Keep explicit IDs (approvals, questions, undo actions) intact. Plain repeated
// feedback shares one toast and cannot restart its timer on every event.
export function createAppToast(client: typeof sonnerToast, now = Date.now): typeof sonnerToast {
  type Recent = { id: string | number; at: number; signature: string };
  const recent = new Map<string, Recent>();
  const show = (kind: Kind, message: Message, data: ExternalToast = {}) => {
    const options = { position: "top-center" as const, action: undefined, cancel: undefined, duration: undefined, ...data };
    const text = typeof message === "string" || typeof message === "number";
    const description = data.description;
    const plain = description == null || typeof description === "string" || typeof description === "number";
    const signature = text && plain ? JSON.stringify([kind, message, description ?? "", options.position]) : undefined;
    const deduplicate = !data.action && !data.cancel && kind !== "loading";
    const key = data.id !== undefined ? `id:${typeof data.id}:${data.id}` : deduplicate ? signature : undefined;
    const previous = key ? recent.get(key) : undefined;
    const active = previous && client.getToasts().some(toast => toast.id === previous.id);
    const time = now();
    if (previous && signature && previous.signature === signature && time - previous.at < 3000
      && active
      && deduplicate) return previous.id;
    if (options.id === undefined) options.id = previous && active ? previous.id : `app-notice-${++nextNotificationID}`;
    let entry: Recent;
    const forget = () => { if (key && recent.get(key) === entry) recent.delete(key); };
    // Sonner removes a closed toast from getToasts only after its exit animation.
    // Retire dedupe immediately so a deliberate retry cannot disappear meanwhile.
    options.onDismiss = notice => { forget(); data.onDismiss?.(notice); };
    options.onAutoClose = notice => { forget(); data.onAutoClose?.(notice); };
    // Sonner's callable entry appends duplicate IDs instead of updating them.
    // Reset the normal type as well when replacing an earlier loading state.
    const messageOptions = { ...options, type: "normal" as const };
    const id = kind === "message" ? client.message(message, messageOptions) : client[kind](message, options);
    if (key) {
      recent.delete(key);
      if (signature) {
        entry = { id, at: time, signature };
        recent.set(key, entry);
        if (recent.size > 256) recent.delete(recent.keys().next().value!);
      }
    }
    return id;
  };
  return Object.assign((message: Message, data?: ExternalToast) => show("message", message, data), client, {
    message: (message: Message, data?: ExternalToast) => show("message", message, data),
    success: (message: Message, data?: ExternalToast) => show("success", message, data),
    info: (message: Message, data?: ExternalToast) => show("info", message, data),
    warning: (message: Message, data?: ExternalToast) => show("warning", message, data),
    error: (message: Message, data?: ExternalToast) => show("error", message, data),
    loading: (message: Message, data?: ExternalToast) => show("loading", message, data),
    dismiss: (id?: string | number) => {
      if (id === undefined) recent.clear();
      else for (const [key, value] of recent) if (value.id === id) recent.delete(key);
      return client.dismiss(id);
    },
  });
}

export const toast: typeof sonnerToast = createAppToast(sonnerToast);
