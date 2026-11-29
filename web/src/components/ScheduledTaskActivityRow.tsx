import { useRevealSessionWorkspace } from "@/hooks/useSessionWorkspacePresentation";
import type { ScheduledTaskView } from "@/api/client";
import { Clock3 } from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { useI18n } from "@/i18n";
import { scheduleLabel, scheduledTaskStatus, taskDate } from "@/lib/scheduledTasks";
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
    <span
      className={cn(
        "flex shrink-0 items-center justify-center",
        presentation === "overview"
          ? "size-7 rounded-md bg-muted/60 dark:bg-muted/40"
          : cn("size-6 rounded-md", taskThemeClass),
      )}
    >
      <Clock3
        aria-hidden="true"
        className={cn(
          "size-4!",
          presentation === "rail" ? "text-current" : statusClass,
        )}
      />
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
    return (
      <button
        type="button"
        aria-label={`${t("schedule.title")}: ${task.name} · ${statusLabel}`}
        data-scheduled-task-id={task.id}
        onClick={openDetails}
        className="group flex h-auto min-h-14 w-full flex-1 items-center gap-2.5 rounded-lg border border-border/50 bg-muted/20 px-3 py-2.5 text-left cursor-default transition-colors hover:border-border/80 hover:bg-(--interactive-hover) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-[13px] leading-tight">{task.name}</span>
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground truncate mt-0.5 leading-tight">
            <span className="min-w-0 truncate">{schedule}</span>
            {hasIssue ? (
              <span className={cn("shrink-0 font-medium", statusClass)}>· {statusLabel}</span>
            ) : task.enabled && task.nextAt ? (
              <span className="truncate text-muted-foreground/80">· {timing}</span>
            ) : null}
          </span>
        </span>
      </button>
    );
  }

  const row = (
    <ShellActionButton
      aria-label={`${t("schedule.title")}: ${task.name} · ${statusLabel}`}
      className="no-drag-region mx-1.5 h-auto min-h-11 w-auto cursor-default self-stretch justify-start gap-2.5 rounded-lg px-2.5 py-2 text-left"
      data-scheduled-task-id={task.id}
      size="sm"
      onClick={openDetails}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium leading-tight text-xs">{task.name}</span>
        <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground truncate mt-0.5 leading-tight">
          <span className="min-w-0 truncate">{schedule}</span>
          {hasIssue ? (
            <span className={cn("shrink-0 font-medium", statusClass)}>· {statusLabel}</span>
          ) : null}
        </span>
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
