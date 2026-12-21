import { useRevealSessionWorkspace } from "@/hooks/useSessionWorkspacePresentation";
import type { ScheduledTaskView } from "@/api/client";
import { Clock3 } from "@/components/icons";
import { AppTooltip } from "@/components/AppTooltip";
import { activityRowClass } from "@/components/ActivityGroup";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { useI18n } from "@/i18n";
import { scheduleLabel, scheduledTaskStatus, taskDate, taskShortDate } from "@/lib/scheduledTasks";
import { cn } from "@/lib/utils";
import { useScheduledTaskActions } from "@/hooks/useScheduledTaskActions";
import { openWorkspaceTab, scheduledTaskWorkspaceTabKey } from "@/state/workspaceStore";

export function ScheduledTaskActivityRow({
  token,
  task,
  presentation,
  showDetailsOnHover = true,
}: {
  token: string;
  task: ScheduledTaskView;
  presentation: "rail" | "overview";
  showDetailsOnHover?: boolean;
}) {
  const { t, locale } = useI18n();
  const action = useScheduledTaskActions(token, task);
  const revealWorkspace = useRevealSessionWorkspace(task.sessionID);
  const openDetails = () => revealWorkspace(() => openWorkspaceTab(task.sessionID, scheduledTaskWorkspaceTabKey(task.id)));
  const status = scheduledTaskStatus(task);
  const statusLabel = t(`schedule.${status === "completed" ? "done" : status}`);
  const schedule = scheduleLabel(task.schedule, locale, t);
  const timing = task.enabled && task.nextAt
    ? `${t("schedule.next")} · ${taskDate(task.nextAt, locale, task.schedule.timezone)}`
    : task.latestRun
      ? `${t("schedule.lastRun")} · ${taskDate(task.latestRun.scheduledFor, locale, task.latestRun.schedule.timezone)}`
      : t("schedule.noRuns");
  const statusClass = status === "failed" || status.startsWith("awaiting_")
    ? "text-amber-700 dark:text-amber-400"
    : status === "completed"
      ? "text-emerald-700 dark:text-emerald-400"
      : "text-muted-foreground";

  const hasIssue = status === "failed" || status.startsWith("awaiting_");
  const taskThemeClass = hasIssue
    ? "bg-amber-500/10 text-amber-600 dark:bg-amber-400/15 dark:text-amber-400"
    : "bg-sky-500/10 text-sky-600 dark:bg-sky-400/15 dark:text-sky-400";
  const icon = (
    <span className={cn("grid shrink-0 place-items-center rounded-md", taskThemeClass,
      presentation === "overview" ? "size-7" : "size-6")}>
      <Clock3 aria-hidden className="size-4!" />
    </span>
  );
  const detailsButton = (
    <Button
      size="sm"
      variant="outline"
      aria-label={`${task.name} · ${t("schedule.details")}`}
      onClick={openDetails}
    >
      {t("schedule.details")}
    </Button>
  );

  if (presentation === "overview") {
    const next = status === "enabled" && task.nextAt
      ? t("schedule.next") + " · " + taskShortDate(task.nextAt, locale, t, task.schedule.timezone, true)
      : statusLabel;
    return (
      <AppTooltip content={[task.name, schedule, timing].join(" · ")}>
        <button
          type="button"
          aria-label={`${t("schedule.title")}: ${task.name} · ${next}`}
          data-scheduled-task-id={task.id}
          onClick={openDetails}
          className="relative flex min-h-13 w-full min-w-0 cursor-default items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors only:col-span-full hover:bg-interactive-hover focus-visible:ring-2 focus-visible:ring-ring @min-[34rem]:even:before:absolute @min-[34rem]:even:before:inset-y-2 @min-[34rem]:even:before:-left-1.5 @min-[34rem]:even:before:border-l @min-[34rem]:even:before:border-border/60"
        >
          {icon}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] leading-tight font-medium">{task.name}</span>
            <span className={cn("mt-0.5 block truncate text-xs tabular-nums", statusClass)}>{next}</span>
          </span>
        </button>
      </AppTooltip>
    );
  }

  const row = (
    <ShellActionButton
      aria-label={`${t("schedule.title")}: ${task.name} · ${statusLabel}`}
      className={activityRowClass}
      title={showDetailsOnHover ? undefined : task.name + " · " + schedule}
      data-scheduled-task-id={task.id}
      size="sm"
      onClick={openDetails}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{task.name}</span>
      <span className={cn("max-w-[45%] truncate text-[11px] font-normal tabular-nums", hasIssue ? statusClass : "text-muted-foreground")}>
        {hasIssue || !task.enabled ? statusLabel : schedule}
      </span>
    </ShellActionButton>
  );

  if (!showDetailsOnHover) return row;

  return (
    <HoverCard openDelay={200} closeDelay={200}>
      <HoverCardTrigger asChild>
        {row}
      </HoverCardTrigger>
      <HoverCardContent side="left" align="start" sideOffset={8} className="w-72 max-w-[calc(100vw-2rem)] p-3">
        <div className="flex items-start gap-2">
          <Clock3 aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1 break-words font-medium">{task.name}</p>
          <span className={cn("shrink-0 text-xs leading-5", statusClass)}>{statusLabel}</span>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{schedule}</p>
        <p className="mt-1 text-xs text-muted-foreground">{timing}</p>
        <p className="mt-2 line-clamp-3 whitespace-pre-wrap break-words text-xs leading-relaxed">{task.prompt}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={action.isPending || Boolean(task.activeRun) || task.sessionArchived}
            onClick={() => action.mutate("run")}
          >
            {action.isPending && action.variables === "run" ? <Spinner className="size-3.5" /> : null}
            {t(task.state === "ended" && task.latestRun ? "schedule.runAgain" : "schedule.run")}
          </Button>
          {task.state !== "ended" && task.state !== "deleted" ? (
            <Button
              size="sm"
              variant="outline"
              className="hover:border-foreground/30 hover:bg-foreground/10 dark:hover:bg-foreground/10"
              disabled={action.isPending || task.sessionArchived}
              onClick={() => action.mutate("toggle")}
            >
              {action.isPending && action.variables === "toggle" ? <Spinner className="size-3.5" /> : null}
              {t(task.enabled ? "schedule.pause" : "schedule.resume")}
            </Button>
          ) : null}
          <div className="ml-auto">{detailsButton}</div>
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}
