import { z } from "zod";
import type { TranscriptTurnVM, TurnDisclosureState } from "./types";

const noticeMetadata = z.object({
  // Keep the declaration even if malformed: a presentation error must not
  // prevent the notification itself from appearing.
  modelOutput: z.unknown().optional(),
  widgetNotification: z.object({
    runID: z.string(),
    itemID: z.string(),
    title: z.string(),
    notificationID: z.string(),
    participantID: z.string(),
    delivery: z.enum(["inform", "request-action"]),
    audience: z.object({ kind: z.enum(["all", "selected"]) }).optional(),
    message: z.string(),
    summary: z.string().optional(),
    data: z.unknown().optional(),
  }).passthrough(),
});
const actionMetadata = z.object({
  widgetAction: z.object({ sourceMessageID: z.string() }),
});
export type WidgetNotificationVM = {
  notice: z.infer<typeof noticeMetadata>["widgetNotification"];
  modelOutput?: unknown;
};

export function widgetNotificationDisclosureKey(notice: WidgetNotificationVM["notice"]) {
  return `widget-notification:${notice.runID}:${notice.notificationID}:${notice.participantID}`;
}

// Only an isolated, collapsed notification has the fixed summary-row height.
// Assistant output and expanded details still need the ordinary turn estimate.
export function isCollapsedNotificationTurn(turn: TranscriptTurnVM, disclosure?: TurnDisclosureState): boolean {
  if (!turn.widgetNotification || turn.contextReset || turn.user || turn.header || turn.assistant || turn.compact ||
    turn.sequence?.length || turn.fileChanges?.length || turn.previousAttempts?.length) {
    return false;
  }
  return !disclosure?.isOpen(widgetNotificationDisclosureKey(turn.widgetNotification.notice));
}

// Keep both canonical records for model context; present the notice once and
// hide only the host-generated wake-up input. Model output stays in turn order.
export function projectWidgetNotifications(
  items: TranscriptTurnVM[],
): TranscriptTurnVM[] {
  return items.map((item) => {
    const notice = noticeMetadata.safeParse(item.user?.metadata);
    if (notice.success)
      return {
        ...item,
        user: undefined,
        header: undefined,
        widgetNotification: {
          notice: notice.data.widgetNotification,
          ...(notice.data.modelOutput == null ? {} : { modelOutput: notice.data.modelOutput }),
        },
      };
    if (actionMetadata.safeParse(item.user?.metadata).success)
      return { ...item, user: undefined };
    return item;
  });
}
