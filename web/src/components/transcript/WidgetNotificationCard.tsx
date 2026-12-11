import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { openStudioItem } from "@/api/client";
import type { ModelOutputSpec } from "@/contracts/api";
import { bindModelOutput } from "@/lib/modelOutput";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { useI18n } from "@/i18n";
import {
  getStudioItem,
  invalidateStudioItems,
  studioKeys,
} from "@/studio/client";
import { openStudioReveal } from "@/state/studioRevealStore";
import { widgetNotificationDisclosureKey, type WidgetNotificationVM } from "./widgetNotifications";
import type { TurnDisclosureState } from "./types";
import { TranscriptDisclosure } from "./TranscriptDisclosure";
import { useLocalDisclosure } from "./useLocalDisclosure";
import { ToolHoverCopyButton } from "./CodeToolDetails";

export function WidgetNotificationCard({
  event,
  token,
  sessionID,
  disclosure,
}: {
  event: WidgetNotificationVM;
  token: string;
  sessionID: string;
  disclosure?: TurnDisclosureState;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const { notice } = event;
  const disclosureKey = widgetNotificationDisclosureKey(notice);
  const details = useLocalDisclosure(
    disclosure?.isOpen(disclosureKey) ?? false,
    (open) => disclosure?.setOpen(disclosureKey, open),
  );
  const item = useQuery({
    queryKey: studioKeys.detail(notice.itemID),
    queryFn: () => getStudioItem(token, notice.itemID),
    retry: false,
    // Virtual rows remount while scrolling. Appearance changes already
    // invalidate studioKeys, so remounting must not refetch the same item.
    staleTime: Infinity,
  });
  const open = useMutation({
    mutationFn: () => openStudioItem(token, sessionID, notice.itemID),
    onSuccess: async (mount) => {
      await invalidateStudioItems(client);
      openStudioReveal(sessionID, mount.id);
    },
  });
  return (
    <div
      data-widget-notification={notice.notificationID}
      className="min-w-0 max-w-full"
    >
      <TranscriptDisclosure
        icon={<StudioItemIcon size="xs" icon={item.data?.icon} iconColor={item.data?.iconColor} />}
        title={<span className="inline-flex max-w-48 items-center gap-1.5">
          <span className="truncate" title={notice.title}>{notice.title}</span>
          {notice.audience && <span className="shrink-0 text-muted-foreground">{t(`studio.notification.${notice.audience.kind}`)}</span>}
        </span>}
        summary={notice.summary ||
          t(
            notice.delivery === "inform"
              ? "studio.notification.informSummary"
              : "studio.notification.actionSummary",
          )}
        open={details.open}
        summaryTabIndex={0}
        onSummaryClick={details.handleSummaryClick}
        onSummaryKeyDown={details.handleSummaryKeyDown}
        onToggle={details.handleToggle}
        action={<button
          type="button"
          data-widget-notification-open
          disabled={open.isPending}
          aria-label={`${t("studio.hub.open")} ${notice.title}`}
          className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
          onClick={(event) => { event.preventDefault(); open.mutate(); }}
        >{t("studio.hub.open")}</button>}
      >
        <NotificationDetails event={event} />
      </TranscriptDisclosure>
      {open.error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {open.error.message}
        </p>
      )}
    </div>
  );
}

function NotificationDetails({ event }: { event: WidgetNotificationVM }) {
  const { t } = useI18n();
  const { notice } = event;
  let data = notice.data;
  let blocks: ReturnType<typeof bindModelOutput>["blocks"] = [];
  let presentationError: string | undefined;
  if (event.modelOutput != null) {
    try {
      const bound = bindModelOutput(notice, event.modelOutput as ModelOutputSpec);
      blocks = bound.blocks.filter(block => block.path === "/data" || block.path.startsWith("/data/"));
      data = omitDeclaredTexts(notice.data, "/data", new Set(blocks.map(block => block.path)));
    } catch (error) {
      presentationError = error instanceof Error ? error.message : String(error);
    }
  }
  const dataText = data == null ? undefined : JSON.stringify(data, null, 2);
  const text = [notice.summary, notice.message,
    ...blocks.map(block => [block.title, block.text].filter(Boolean).join("\n")),
    dataText,
  ].filter(Boolean).join("\n\n");
  return (
    <div className="group/notification-copy relative rounded-lg border border-border/80 bg-muted/25 dark:border-border dark:bg-muted/70" data-widget-notification-details>
      <div className="min-h-10 max-h-64 overflow-auto p-2 pr-9 text-xs whitespace-pre-wrap break-words">
        {notice.summary && <p className="mb-2">{notice.summary}</p>}
        <p>{notice.message}</p>
        {presentationError && <p role="status" className="mt-2 text-muted-foreground" title={presentationError}>{t("studio.notification.presentationUnavailable")}</p>}
        {blocks.map(block => (
          <div key={block.path} className="mt-2" data-widget-notification-text>
            {block.title && <p className="mb-1 font-medium">{block.title}</p>}
            <pre className="overflow-x-auto whitespace-pre font-mono">{block.text}</pre>
          </div>
        ))}
        {dataText != null && (
          <pre className="mt-2 whitespace-pre-wrap break-words">
            {dataText}
          </pre>
        )}
      </div>
      <ToolHoverCopyButton className="absolute right-1 top-1 group-hover/notification-copy:opacity-100" text={text} />
    </div>
  );
}

// Remove only the declared fields from the display copy. Keep other data,
// including literal $text_ref keys, intact; never alter the canonical notice.
function omitDeclaredTexts(value: unknown, path: string, paths: Set<string>): unknown {
  if (paths.has(path)) return undefined;
  if (Array.isArray(value)) {
    const items = value.map((item, index) => omitDeclaredTexts(item, `${path}/${index}`, paths));
    return value.length && items.every(item => item === undefined) ? undefined : items.map(item => item === undefined ? null : item);
  }
  if (value && typeof value === "object") {
    const original = Object.entries(value);
    const entries = original.map(([key, item]) => [key, omitDeclaredTexts(item, `${path}/${key.replace(/~/g, "~0").replace(/\//g, "~1")}`, paths)] as const)
      .filter(([, item]) => item !== undefined);
    return original.length && !entries.length ? undefined : Object.fromEntries(entries);
  }
  return value;
}
