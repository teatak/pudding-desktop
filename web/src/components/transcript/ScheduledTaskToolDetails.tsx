import { scheduledTask, scheduledTaskRun, scheduledTaskView } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { scheduleLabel } from "@/lib/scheduledTasks";

// Read the snapshot saved with the call. The task may have changed or been deleted since then.
const taskItem = scheduledTask.pick({ name: true, schedule: true });
const taskSummary = taskItem.extend({ status: scheduledTaskRun.shape.status.optional() });
const listItem = taskItem.extend({
  id: scheduledTask.shape.id,
  enabled: scheduledTask.shape.enabled,
  state: scheduledTaskView.shape.state.optional(),
});

export function ScheduledTaskToolSummary({ result }: { result: unknown }) {
  const { locale, t } = useI18n();
  const item = taskSummary.safeParse(result);
  if (!item.success) return null;
  const { name, schedule, status } = item.data;
  return `${name} · ${status ? t(`schedule.${status}`) : scheduleLabel(schedule, locale, t)}`;
}

export function ScheduledTaskToolDetails({ items, deleted }: { items: unknown[]; deleted: boolean }) {
  const { locale, t } = useI18n();
  return (
    <ul className="pudding-transcript-card max-h-64 divide-y divide-border overflow-y-auto rounded-lg text-xs">
      {items.map((item) => {
        const parsed = listItem.safeParse(item);
        if (!parsed.success) return null;
        const { id, name, schedule, state, enabled } = parsed.data;
        const status = state ?? (enabled ? "enabled" : "paused");
        return (
          <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <span className="min-w-0 break-words text-foreground">{name}</span>
            <span className="min-w-0 break-words text-muted-foreground">
              {scheduleLabel(schedule, locale, t)}
              {!deleted && status !== "enabled" ? ` · ${t(`schedule.${status}`)}` : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
