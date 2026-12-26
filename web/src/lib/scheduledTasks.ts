import { hasAPIAuthentication } from "@/state/apiTransport";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useQuery } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import { describeCron } from "@/lib/scheduleCron";
import {
  APIError,
  listScheduledTasks,
  type ScheduledTaskRun,
  type TaskSchedule,
  type ScheduledTaskView,
} from "@/api/client";
export const scheduledTasksKey = ["scheduled-tasks"] as const;
const scheduledTasksReconcileInterval = 30_000;

export function computeNextScheduledTasksInterval(
  tasks: ScheduledTaskView[] | undefined,
  now = Date.now(),
): number {
  if (!tasks || tasks.length === 0) {
    return scheduledTasksReconcileInterval;
  }

  // 1. 如果存在正在运行的任务，使用 3 秒短轮询跟踪其执行状态
  if (tasks.some((task) => Boolean(task.activeRun))) {
    return 3000;
  }

  // 2. 查找已启用的任务中最近的触发时间 (nextAt)
  let closestDelay = Infinity;

  for (const task of tasks) {
    if (task.state === "enabled" && task.nextAt) {
      const triggerTime = Date.parse(task.nextAt);
      if (!isNaN(triggerTime)) {
        const delay = triggerTime - now;
        // 刚到期或过去 10 秒内到达，但当前快照暂未生成 activeRun 时，1 秒后快速对账重试
        if (delay <= 0 && delay > -10_000) {
          return 1000;
        }
        if (delay > 0 && delay < closestDelay) {
          closestDelay = delay;
        }
      }
    }
  }

  if (closestDelay !== Infinity) {
    // 到达计划时刻后留 1 秒缓冲，配合后端的秒级调度器生成 activeRun
    const delayWithBuffer = Math.max(1000, closestDelay + 1000);
    // 其他客户端也可以修改计划；未来的触发时间不能推迟快照对账。
    return Math.min(delayWithBuffer, scheduledTasksReconcileInterval);
  }

  // 空闲时低频对账，补上其他客户端或断线期间未收到的任务变更。
  return scheduledTasksReconcileInterval;
}

export function useScheduledTasks(token: string) {
  return useQuery({
    queryKey: scheduledTasksKey,
    queryFn: () => listScheduledTasks(token),
    enabled: useClientCapabilities().tasks && hasAPIAuthentication(token),
    staleTime: 0,
    // A hidden desktop still needs to record unread scheduled completions.
    refetchIntervalInBackground: true,
    refetchInterval: (query) =>
      computeNextScheduledTasksInterval(query.state.data?.tasks),
  });
}
export function scheduledTaskStatus(task: ScheduledTaskView) {
  if (task.activeRun) return task.activeRun.status;
  if (task.latestRun?.status === "failed") return "failed";
  if (task.state === "ended" && task.schedule.kind === "once" && task.latestRun)
    return task.latestRun.status;
  return task.state;
}
export function scheduledRunReason(
  run: ScheduledTaskRun,
  runAction: string,
  t: (key: string, values?: Record<string, string | number>) => string,
) {
  if (run.reason === "missed" || run.reason === "busy") {
    return t(`schedule.${run.reason}`);
  }
  const detail = run.detail || run.reason;
  if (run.handoff === "failed") {
    if (detail === "Codex requires a manual start for scheduled tasks")
      return t("schedule.codexManualRun", { action: runAction });
    // Older records only contain the source error, without the model name.
    if (detail === "local Agent conversations require an interactive desktop request")
      return t("schedule.localAgentStartDeclined", { action: runAction });
  }
  return detail;
}
export function taskDate(
  value: string | undefined,
  locale: string,
  timezone?: string,
) {
  return value
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: timezone,
      }).format(new Date(value))
    : "—";
}
// 侧栏列表用的下次执行时间：今天只显示时刻，其他日子只显示日期，长度与会话项右侧的相对时间相当。
export function taskNextRunLabel(value: string, locale: string, timezone?: string) {
  const date = new Date(value);
  const day = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: timezone });
  return day.format(date) === day.format(new Date())
    ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timezone }).format(date)
    : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: timezone }).format(date);
}

export function taskShortDate(
  value: string,
  locale: string,
  t: (key: string) => string,
  timezone?: string,
  relativeTomorrow = false,
) {
  const date = new Date(value);
  const now = new Date();
  const calendar = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: timezone,
  });
  // Compare calendar dates in the task's time zone, including 23/25-hour days.
  const calendarDay = (value: Date) => {
    const parts = Object.fromEntries(calendar.formatToParts(value).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day);
  };
  const offset = calendarDay(date) - calendarDay(now);
  const day =
    offset === 0
      ? t("schedule.today")
      : relativeTomorrow && offset === 86_400_000 ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(1, "day")
      : new Intl.DateTimeFormat(locale, {
          ...(calendar.formatToParts(date).find((p) => p.type === "year")
            ?.value !==
          calendar.formatToParts(now).find((p) => p.type === "year")?.value
            ? { year: "numeric" as const }
            : {}),
          month: "short",
          day: "numeric",
          timeZone: timezone,
        }).format(date);
  return `${day} ${new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone,
  }).format(date)}`;
}
export function scheduleLabel(
  schedule: TaskSchedule,
  locale: string,
  t: (key: string, values?: Record<string, number>) => string,
) {
  if (schedule.kind === "once")
    return taskDate(schedule.at, locale, schedule.timezone);
  if (schedule.kind === "cron" && schedule.cron) {
    const description = describeCron(schedule.cron, locale, t);
    return `${description || t("schedule.cron")} · ${schedule.cron}`;
  }
  const days = schedule.weekdays
    ?.map((day) =>
      new Intl.DateTimeFormat(locale, {
        weekday: "short",
        timeZone: "UTC",
      }).format(new Date(Date.UTC(2026, 8, 20 + day))),
    )
    .join("、");
  return `${schedule.kind === "weekly" ? days : t("schedule.daily")} ${schedule.time}`;
}
export function reportTaskError(error: unknown, t: (key: string) => string) {
  const code = error instanceof APIError ? error.code : "";
  toast.error(
    t(
      code === "no_model"
        ? "composer.noModel"
        : code === "scheduled_task_busy"
          ? "schedule.busy"
          : code === "schedule_conflict"
            ? "schedule.conflict"
            : code === "invalid_schedule"
              ? "schedule.invalid"
              : "schedule.error",
    ),
  );
}
