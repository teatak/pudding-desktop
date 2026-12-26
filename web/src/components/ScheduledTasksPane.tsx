import { SectionDialogContent as DialogContent } from "@/components/SectionDialog";
import { SectionEmptyState, SectionLoadingState } from "@/components/SectionState";
import { StatusBadge } from "@/components/StatusBadge";
import { newClientID } from "@/lib/id";
import { describeCron } from "@/lib/scheduleCron";
import { formatModelLabel } from "@/lib/model";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { useQueuedInputRevealStore } from "@/state/queuedInputRevealStore";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { groupTimelinePoints, loadScheduledTaskDayRuns, scheduledRunTimelineTime } from "@/lib/scheduledTaskTimeline";
import { AppPopoverContent } from "@/components/AppPopover";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useNavigate } from "@tanstack/react-router";
import { useAppSearch } from "@/hooks/useAppSearch";
import { type ReactElement, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  scheduledTasksKey,
  useScheduledTasks,
  taskDate,
  taskShortDate,
  taskNextRunLabel,
  scheduledRunReason,
  scheduledTaskStatus,
  scheduleLabel,
  reportTaskError,
} from "@/lib/scheduledTasks";
import {
  CalendarDays,
  CloudSun,
  Clock3,
  ArrowLeft,
  Check,
  Info,
  ChevronDown,
  Ellipsis,
  Newspaper,
  Pause,
  Play,
  Plus,
  Trash2,
} from "@/components/icons";
import {
  APIError,
  createScheduledTask,
  listScheduledTaskRuns,
  listSessions,
  updateScheduledTask,
  type ScheduledTaskView,
  type ScheduledTaskRun,
  type TaskSchedule,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { SectionPage, SectionPageHeader, sectionCardClassName, sectionListClassName } from "@/components/SectionPage";
import { PageHeader } from "@/components/PageHeader";
import { PageActionButton } from "@/components/PageActionButton";
import { ShellActionButton } from "@/components/ShellActionButton";
import { SectionSearchInput } from "@/components/SectionSearchInput";
import { AppTooltip } from "@/components/AppTooltip";
import {
  LandingList,
  LandingSection,
  LandingTile,
  LandingTileGrid,
  SectionLanding,
} from "@/components/SectionLanding";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { railFilterMatches } from "@/components/session-rail/RailPanelLayout";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SectionInput as Input, SectionTextarea as Textarea, SectionSelectTrigger as SelectTrigger } from "@/components/SectionForm";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AppDropdownMenuContent,
  AppDropdownMenuItem,
  AppDropdownMenuLabel,
  AppDropdownMenuSeparator,
} from "@/components/AppMenu";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DialogCancelButton,
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  DialogTitle,
} from "@/components/AppDialog";
import {
  Select,
  SelectValue,
} from "@/components/ui/select";
import { AppSelectItem as SelectItem, AppSelectContent } from "@/components/AppSelectContent";
import {
  ScheduledTaskBoundPicker,
  ScheduledTaskDateTimePicker,
  ScheduledTaskTimePicker,
} from "@/components/ScheduledTaskDateTimePicker";
import { useI18n } from "@/i18n";
import { requestTranscriptTurnReveal } from "@/state/transcriptRevealStore";
import { cn } from "@/lib/utils";
import { useDraftStore } from "@/state/draftStore";
import { routeFromScheduledTask } from "@/lib/route";
import { useScheduledTaskActions } from "@/hooks/useScheduledTaskActions";

function ScheduleStatus({
  status,
}: {
  status: ScheduledTaskRun["status"] | ScheduledTaskView["state"];
}) {
  const { t } = useI18n();
  const tone = status === "failed" ? "danger"
    : status.startsWith("awaiting_") ? "warning"
    : status === "completed" || status === "enabled" ? "success"
    : status === "running" || status === "queued" || status === "pending" ? "info"
    : "neutral";
  return (
    <StatusBadge tone={tone} busy={status === "running"} icon={status === "completed" ? <Check /> : status === "paused" ? <Pause /> : undefined}>
      {t(`schedule.${status === "completed" ? "done" : status}`)}
    </StatusBadge>
  );
}
function TaskStatus({ task }: { task: ScheduledTaskView }) {
  const status = scheduledTaskStatus(task);
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {task.state === "paused" && status !== "paused" && (
        <ScheduleStatus status="paused" />
      )}
      {task.state === "ended" && task.schedule.endsAt && status !== "ended" && (
        <ScheduleStatus status="ended" />
      )}
      <ScheduleStatus status={status} />
    </span>
  );
}

function TaskTiming({ task }: { task: ScheduledTaskView }) {
  const { t, locale } = useI18n();
  if (task.enabled && task.nextAt)
    return (
      <>
        {t("schedule.next")} ·{" "}
        {taskShortDate(task.nextAt, locale, t, task.schedule.timezone)}
      </>
    );
  if (task.state === "ended" && task.latestRun)
    return (
      <>
        {taskShortDate(
          task.latestRun.scheduledFor,
          locale,
          t,
          task.latestRun.schedule.timezone,
        )}{" "}
        · {t(`schedule.${task.latestRun.source}`)}
      </>
    );
  return (
    <>
      {task.schedule.kind === "once" && task.schedule.at
        ? taskShortDate(task.schedule.at, locale, t, task.schedule.timezone)
        : scheduleLabel(task.schedule, locale, t)}
    </>
  );
}
// 任务列表行：左侧为图标、名称与调度/下次执行时间，右侧为状态徽标与操作菜单。
function ScheduledTaskListRow({
  task,
  token,
  onOpen,
}: {
  task: ScheduledTaskView;
  token: string;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const action = useScheduledTaskActions(token, task);
  const nextRunDescription = task.enabled && task.nextAt
    ? `${t("schedule.next")} · ${taskDate(task.nextAt, locale, task.schedule.timezone)} · ${task.schedule.timezone}`
    : undefined;
  const button = (
    <button
      aria-description={nextRunDescription}
      className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
      data-scheduled-task-item={task.id}
      type="button"
      onClick={onOpen}
    >
      <Clock3 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 @lg:flex-row @lg:items-center @lg:gap-3">
        <span className="min-w-0 flex-1 truncate font-medium">{task.name}</span>
        <span className="truncate text-xs text-muted-foreground tabular-nums @lg:shrink-0">
          <TaskTiming task={task} />
        </span>
      </span>
    </button>
  );
  return (
    <div className="@container flex min-w-0 items-center gap-2 pr-2 transition-colors hover:bg-(--interactive-hover)">
      {nextRunDescription ? (
        <AppTooltip
          side="bottom"
          content={(
            <div className="max-w-80 space-y-1">
              <div>{task.name}</div>
              {task.schedule.kind === "cron" && <div>{scheduleLabel(task.schedule, locale, t)}</div>}
              <div>{nextRunDescription}</div>
            </div>
          )}
        >
          {button}
        </AppTooltip>
      ) : button}
      <TaskStatus task={task} />
      <div className="shrink-0">
        <ScheduledTaskActionsMenu
          action={action}
          align="end"
          task={task}
          trigger={(
            <ShellActionButton aria-label={t("schedule.actions")} disabled={action.isPending} size="icon-sm">
              <Ellipsis className="size-4" />
            </ShellActionButton>
          )}
        />
      </div>
    </div>
  );
}

// 任务的操作菜单（暂停/恢复、删除）与删除确认，任务详情和侧栏任务项共用。
function ScheduledTaskActionsMenu({
  action,
  align,
  showToggle = true,
  task,
  trigger,
}: {
  action: ReturnType<typeof useScheduledTaskActions>;
  align: "start" | "end";
  showToggle?: boolean;
  task: ScheduledTaskView;
  trigger: ReactElement;
}) {
  const { t } = useI18n();
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <AppDropdownMenuContent align={align}>
          {showToggle && task.state !== "ended" && (
            <>
              <AppDropdownMenuItem
                disabled={task.sessionArchived}
                onSelect={() => action.mutate("toggle")}
              >
                {task.enabled ? <Pause /> : <Play />}
                {t(task.enabled ? "schedule.pause" : "schedule.resume")}
              </AppDropdownMenuItem>
              <AppDropdownMenuSeparator />
            </>
          )}
          <AppDropdownMenuItem
            variant="destructive"
            onSelect={() => setDeleting(true)}
          >
            <Trash2 />
            {t("schedule.delete")}
          </AppDropdownMenuItem>
          {task.state !== "ended" && (
            <>
              <AppDropdownMenuSeparator />
              <AppDropdownMenuLabel className="max-w-60 whitespace-normal text-xs leading-relaxed">
                {t("schedule.pauseNote")}
              </AppDropdownMenuLabel>
            </>
          )}
        </AppDropdownMenuContent>
      </DropdownMenu>
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("schedule.delete")}</DialogTitle>
            <DialogDescription>{t("schedule.deleteConfirm")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancelButton onClick={() => setDeleting(false)}>
              {t("schedule.cancel")}
            </DialogCancelButton>
            <Button
              variant="destructive"
              disabled={action.isPending}
              onClick={() => action.mutate("delete")}
            >
              {t("schedule.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// 首页的任务模板：点开后按模板预填新建表单，名称和内容跟随界面语言。
const taskTemplates = [
  { id: "news", icon: Newspaper, kind: "daily", time: "09:00" },
  { id: "weather", icon: CloudSun, kind: "daily", time: "07:30" },
  { id: "weekly", icon: CalendarDays, kind: "weekly", time: "09:00", weekdays: [1] },
] as const;

type TaskTemplateValues = Partial<Pick<TaskFormValues, "name" | "prompt" | "kind" | "time" | "weekdays">>;

// 打开这次执行所在的会话之前，先请求定位到它的消息（排队中的输入或对应的轮次）。
function revealScheduledRun(run: ScheduledTaskRun) {
  if (run.queuedInputID)
    useQueuedInputRevealStore.getState().request(run.sessionID, run.queuedInputID);
  else if (run.turnID)
    requestTranscriptTurnReveal(run.sessionID, run.turnID, run.status === "completed" ? "assistant" : "user");
}

function runNeedsAttention(run: ScheduledTaskRun) {
  return run.status === "failed" || run.status.startsWith("awaiting_");
}

function runDotClassName(status: ScheduledTaskRun["status"]) {
  return status === "completed"
    ? "bg-success"
    : status === "failed" ? "bg-destructive"
    : status.startsWith("awaiting_")
      ? "bg-warning"
      : status === "skipped" || status === "cancelled"
        ? "bg-muted-foreground/40"
        : "bg-info";
}

const finishedRunStatuses = new Set<ScheduledTaskRun["status"]>(["completed", "failed", "cancelled", "skipped"]);
const recentSkippedRunDays = 7;
const runPreviewCount = 3;
const runPageSize = 50;

function useMinuteClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

// 时间轴只显示本地当天的执行点，跨日的下次执行单独显示在卡片下方。
function ScheduledTaskToday({ token, tasks, onOpenTask }: { token: string; tasks: ScheduledTaskView[]; onOpenTask: (id: string) => void }) {
  const { t, locale } = useI18n();
  const now = useMinuteClock();
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  // 本地时间的整点；夏令时切换当天不是 24 小时，结束取本地的下一个零点。
  const localHour = (hour: number) => new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate(), hour).getTime();
  const start = dayStart.getTime();
  const end = localHour(24);
  const tasksWithRuns = tasks.filter(task => task.latestRun && Date.parse(task.latestRun.acceptedAt) >= start);
  const histories = useQueries({ queries: tasksWithRuns.map(task => ({
    queryKey: [...scheduledTasksKey, task.id, "day", start, task.latestRun!.id, task.latestRun!.status],
    queryFn: () => loadScheduledTaskDayRuns(offset => listScheduledTaskRuns(token, task.id, offset), start, end),
    staleTime: 30_000,
    refetchInterval: task.activeRun ? 3000 : 30_000,
  })) });
  const historyError = histories.some(query => query.isError);
  const historyPending = histories.some(query => query.isPending);
  const upcoming = tasks
    .flatMap((task) => {
      if (!task.enabled || task.sessionArchived || !task.nextAt) return [];
      const at = Date.parse(task.nextAt);
      return at > now ? [{ key: `${task.id}:next`, task, at, nextAt: task.nextAt, status: undefined }] : [];
    })
    .sort((left, right) => left.at - right.at);
  const upcomingToday = upcoming.filter((point) => point.at < end);
  const recent = histories.flatMap((query, index) => (query.data ?? []).flatMap(run => {
    const at = scheduledRunTimelineTime(run);
    return at <= now ? [{ key: run.id, task: tasksWithRuns[index], run, at, status: run.status }] : [];
  }));
  const points = [...recent, ...upcomingToday].sort((left, right) => left.at - right.at);
  const axisRef = useRef<HTMLDivElement>(null);
  const nowLabelRef = useRef<HTMLSpanElement>(null);
  const [axis, setAxis] = useState({ width: 0, labelWidth: 0 });
  useLayoutEffect(() => {
    const measure = () => setAxis({ width: axisRef.current!.clientWidth, labelWidth: nowLabelRef.current!.offsetWidth });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(axisRef.current!);
    observer.observe(nowLabelRef.current!);
    return () => observer.disconnect();
  }, []);
  const groups = groupTimelinePoints(points, start, end, axis.width);
  const active = tasks.flatMap((task) => {
    const run = task.activeRun ?? task.latestRun;
    return run && !finishedRunStatuses.has(run.status) ? [{ task, status: run.status }] : [];
  });
  const current = active.find((point) => point.status.startsWith("awaiting_")) ?? active[0];
  const next = upcomingToday[0];
  const nextAfterToday = !next ? upcoming[0] : undefined;
  const daySummary = [
    t("schedule.todaySummary", {
      done: recent.filter((point) => point.status === "completed").length,
      upcoming: upcomingToday.length,
    }),
    ...(["failed", "cancelled", "skipped"] as const).flatMap((status) => {
      const count = recent.filter((point) => point.status === status).length;
      return count ? [`${t(`schedule.${status}`)} ${count}`] : [];
    }),
  ].join(" · ");
  const position = (at: number) => `${((at - start) / (end - start)) * 100}%`;
  const time = (at: number) => taskNextRunLabel(new Date(at).toISOString(), locale);
  const pointLabel = (point: (typeof points)[number]) => `${time(point.at)} · ${point.task.name}${point.status ? ` · ${t(`schedule.${point.status === "completed" ? "done" : point.status}`)}` : ""}`;
  return (
    <LandingSection data-scheduled-task-today title={t("schedule.today")}>
      <div data-scheduled-task-day-chart className={cn(sectionCardClassName, "px-6 pt-5 pb-4")}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="grid min-w-0 gap-1 text-sm font-medium">
            {current && (
              <span>{t("schedule.currentRun", { status: t(`schedule.${current.status}`), name: current.task.name })}</span>
            )}
            {next ? (
              <button
                className="w-fit max-w-full rounded-sm text-left wrap-anywhere decoration-muted-foreground underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                data-scheduled-task-next={next.task.id}
                type="button"
                onClick={() => onOpenTask(next.task.id)}
              >
                {t("schedule.nextUp", { time: taskShortDate(next.nextAt, locale, t), name: next.task.name })}
              </button>
            ) : !current ? <span>{t("schedule.todayNoUpcoming")}</span> : null}
          </div>
          <span className="text-xs text-muted-foreground" data-scheduled-task-today-counts>
            {historyError ? t("schedule.error") : historyPending ? <Spinner className="size-3.5" /> : daySummary}
          </span>
        </div>
        <div ref={axisRef} data-scheduled-task-axis className="relative mt-9 h-4">
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted" />
          <div className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-sky-500/25" style={{ width: position(now) }} />
          <div className="absolute -top-2 -bottom-2 w-px bg-sky-500" style={{ left: position(now) }} />
          <span ref={nowLabelRef} data-scheduled-task-now className="absolute -top-7 text-[11px] font-medium whitespace-nowrap text-sky-600 tabular-nums dark:text-sky-400"
            style={{ left: Math.max(0, Math.min(axis.width - axis.labelWidth, (now - start) / (end - start) * axis.width - axis.labelWidth / 2)) }}>
            {t("schedule.now")} {time(now)}
          </span>
          {groups.map((group) => {
            const point = group.points[0];
            if (group.points.length > 1) return <Popover key={point.key}>
              <PopoverTrigger asChild>
                <button type="button" data-scheduled-task-cluster={group.points.length}
                  aria-label={t("schedule.timelineGroup", { count: group.points.length })}
                  className="absolute top-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-muted text-[10px] font-semibold tabular-nums ring-2 ring-border hover:bg-item-hover focus-visible:ring-ring focus-visible:outline-none"
                  style={{ left: group.left }}>
                  {group.points.length > 99 ? "99+" : group.points.length}
                </button>
              </PopoverTrigger>
              <AppPopoverContent className="w-80 p-1" side="top">
                <div className="pudding-menu-list max-h-72 overflow-y-auto">
                  {group.points.map(item => <button key={item.key} type="button" data-scheduled-task-point={item.key}
                    className="pudding-menu-row flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-interactive-hover focus-visible:bg-interactive-hover focus-visible:outline-none"
                    onClick={() => onOpenTask(item.task.id)}>
                    <span aria-hidden className={cn("size-2 shrink-0 rounded-full", item.status ? runDotClassName(item.status) : "border-2 border-sky-500")} />
                    <span className="min-w-0 break-words">{pointLabel(item)}</span>
                  </button>)}
                </div>
              </AppPopoverContent>
            </Popover>;
            const label = pointLabel(point);
            return (
              <Tooltip key={point.key}>
                <TooltipTrigger asChild>
                  <button
                    aria-label={label}
                    className={cn(
                      "absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card transition-transform hover:scale-125 focus-visible:ring-ring focus-visible:outline-none",
                      point.status ? runDotClassName(point.status) : "border-2 border-sky-500 bg-card",
                    )}
                    data-scheduled-task-point={point.key}
                    style={{ left: group.left }}
                    type="button"
                    onClick={() => onOpenTask(point.task.id)}
                  />
                </TooltipTrigger>
                <TooltipContent>{label}</TooltipContent>
              </Tooltip>
            );
          })}
        </div>
        <div className="relative mt-2 h-4 text-[11px] text-muted-foreground tabular-nums">
          {[0, 6, 12, 18, 24].map((hour) => (
            <span key={hour} className={cn("absolute", hour === 24 ? "-translate-x-full" : hour !== 0 && "-translate-x-1/2")} style={{ left: position(localHour(hour)) }}>
              {String(hour).padStart(2, "0")}:00
            </span>
          ))}
        </div>
      </div>
      {nextAfterToday && <button type="button" data-scheduled-task-next={nextAfterToday.task.id}
        className="mt-3 max-w-full rounded-sm text-left text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => onOpenTask(nextAfterToday.task.id)}>
        {t("schedule.nextUp", { time: taskShortDate(nextAfterToday.nextAt, locale, t), name: nextAfterToday.task.name })}
      </button>}
    </LandingSection>
  );
}

// 主区：选中任务显示详情；未选中时是首页：展示今日时间轴、全部任务（含搜索与状态切换）、最近动态和新建模板。
export function ScheduledTasksPane({ token, toolbarActions }: { token: string; toolbarActions?: ReactNode }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const routeSearch = useAppSearch();
  const { view, task: taskID } = routeSearch;
  const query = useScheduledTasks(token);
  const [creating, setCreating] = useState<TaskTemplateValues | null>(null);
  const [filter, setFilter] = useState("");
  const [stateFilter, setStateFilter] = useState<"all" | "enabled" | "paused" | "ended">("all");
  const tasks = query.data?.tasks || [];
  const selected = tasks.find((task) => task.id === taskID);
  useEffect(() => {
    if (view !== "tasks" || !taskID || selected || !query.isSuccess || query.fetchStatus !== "idle") return;
    void navigate({
      to: "/",
      replace: true,
      search: (current) => current.view === "tasks" && current.task === taskID ? { view: "tasks" } : current,
    });
  }, [view, taskID, selected, query.isSuccess, query.fetchStatus, navigate]);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const skippedRunCutoff = new Date();
  skippedRunCutoff.setDate(skippedRunCutoff.getDate() - recentSkippedRunDays);
  const recentRuns = tasks
    .flatMap((task) => (task.latestRun ? [{ task, run: task.latestRun }] : []))
    .filter(({ task, run }) =>
      task.state !== "paused" || run.status !== "skipped" ||
      Date.parse(run.skippedThrough ?? run.scheduledFor) >= skippedRunCutoff.getTime(),
    )
    .sort((left, right) =>
      Number(runNeedsAttention(right.run)) - Number(runNeedsAttention(left.run)) ||
      Date.parse(right.run.scheduledFor) - Date.parse(left.run.scheduledFor),
    )
    .slice(0, 5);
  const stateRank: Record<ScheduledTaskView["state"], number> = { enabled: 0, paused: 1, ended: 2, deleted: 3 };
  const filteredTasks = tasks
    .filter((task) =>
      (stateFilter === "all" || task.state === stateFilter) &&
      railFilterMatches(filter, locale, task.name, task.sessionTitle, task.prompt),
    )
    .sort((left, right) => {
      const stateDifference = stateRank[left.state] - stateRank[right.state];
      if (stateDifference !== 0) return stateDifference;
      if (left.state === "enabled") {
        const leftNext = left.nextAt ? Date.parse(left.nextAt) : Number.POSITIVE_INFINITY;
        const rightNext = right.nextAt ? Date.parse(right.nextAt) : Number.POSITIVE_INFINITY;
        if (leftNext !== rightNext) return leftNext - rightNext;
      }
      return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
    });
  const openTask = (id: string) => void navigate({ to: "/", search: { view: "tasks", task: id } });
  return (
    <section className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col bg-background">
      <PageHeader actions={toolbarActions} />
      {query.isLoading ? (
        <SectionPage><SectionLoadingState /></SectionPage>
      ) : query.isError ? (
        <SectionPage><SectionEmptyState error description={t("schedule.error")} /></SectionPage>
      ) : selected ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SectionPage>
            <ScheduledTaskDetail
              key={selected.id}
              token={token}
              task={selected}
              backLabel={routeSearch.session ? t("schedule.backToConversation") : t("schedule.backToList")}
              onBack={() =>
                void navigate({ to: "/", search: routeFromScheduledTask(routeSearch) })
              }
              onOpenSession={(sessionID) =>
                void navigate({ to: "/", search: { session: sessionID } })
              }
            />
          </SectionPage>
        </div>
      ) : (
        <SectionLanding
          actions={(
            <>
              {tasks.length > 0 ? (
                <SectionSearchInput
                  data-scheduled-task-search
                  aria-label={t("schedule.search")}
                  placeholder={t("schedule.search")}
                  value={filter}
                  onValueChange={setFilter}
                />
              ) : null}
              <PageActionButton data-scheduled-task-create type="button" onClick={() => setCreating({})}>
                <Plus />
                {t("schedule.create")}
              </PageActionButton>
            </>
          )}
          data-scheduled-task-landing
          description={null}
          badges={<span className="text-xs text-muted-foreground" data-scheduled-task-timezone>{t("schedule.localTimezone", { timezone })}</span>}
          footnote={(
            <p className="flex items-start gap-2 leading-relaxed">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {t("schedule.localOnly")}
            </p>
          )}
          title={t("schedule.title")}
        >
          {tasks.length > 0 ? <ScheduledTaskToday token={token} tasks={tasks} onOpenTask={openTask} /> : null}
          {tasks.length > 0 ? (
            <LandingSection data-scheduled-task-all>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 text-base font-semibold">
                  <span>{t("schedule.all")}</span>
                  <span className="text-xs font-normal text-muted-foreground tabular-nums">{filteredTasks.length}</span>
                </h3>
                <Tabs value={stateFilter} onValueChange={(value) => setStateFilter(value as typeof stateFilter)}>
                  <TabsList className="group-data-horizontal/tabs:h-8">
                    <TabsTrigger className="px-2.5 text-xs" value="all" data-scheduled-task-filter="all">
                      {t("schedule.all")}
                    </TabsTrigger>
                    <TabsTrigger className="px-2.5 text-xs" value="enabled" data-scheduled-task-filter="enabled">
                      {t("schedule.enabled")}
                    </TabsTrigger>
                    <TabsTrigger className="px-2.5 text-xs" value="paused" data-scheduled-task-filter="paused">
                      {t("schedule.paused")}
                    </TabsTrigger>
                    <TabsTrigger className="px-2.5 text-xs" value="ended" data-scheduled-task-filter="ended">
                      {t("schedule.ended")}
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {filteredTasks.length > 0 ? (
                <div className={sectionListClassName}>
                  {filteredTasks.map((task) => (
                    <ScheduledTaskListRow
                      key={task.id}
                      task={task}
                      token={token}
                      onOpen={() => openTask(task.id)}
                    />
                  ))}
                </div>
              ) : (
                <SectionEmptyState compact description={t("schedule.noMatch")} />
              )}
            </LandingSection>
          ) : null}
          {recentRuns.length > 0 ? (
            <LandingList title={t("schedule.recentRuns")}>
              {recentRuns.map(({ task, run }) => (
                <div
                  key={task.id}
                  className="@container flex min-w-0 items-center transition-colors hover:bg-(--interactive-hover)"
                  data-scheduled-task-run={task.id}
                >
                  <button
                    className="flex min-w-0 flex-1 flex-col gap-0.5 px-3 py-2.5 text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset @lg:flex-row @lg:items-center @lg:gap-3"
                    type="button"
                    onClick={() => openTask(task.id)}
                  >
                    <span className="min-w-0 flex-1 truncate">{task.name}</span>
                    <time dateTime={run.scheduledFor} className="truncate text-xs text-muted-foreground tabular-nums @lg:shrink-0">
                      {taskShortDate(run.scheduledFor, locale, t, timezone)}
                    </time>
                  </button>
                  <ScheduleStatus status={run.status} />
                  {run.handoff === "submitted" ? (
                    <Button
                      className="h-auto shrink-0 px-3 text-xs"
                      disabled={task.sessionArchived}
                      variant="link"
                      onClick={() => {
                        revealScheduledRun(run);
                        void navigate({ to: "/", search: { session: run.sessionID } });
                      }}
                    >
                      {t(run.status === "completed" ? "schedule.viewResult" : "schedule.openSession")}
                    </Button>
                  ) : (
                    <span className="w-3 shrink-0" />
                  )}
                </div>
              ))}
            </LandingList>
          ) : null}
          <LandingSection title={t("schedule.fromTemplate")}>
            <LandingTileGrid>
              {taskTemplates.map((template) => (
                <LandingTile
                  key={template.id}
                  data-scheduled-task-template={template.id}
                  description={scheduleLabel(
                    { kind: template.kind, time: template.time, timezone, ...("weekdays" in template ? { weekdays: [...template.weekdays] } : {}) },
                    locale,
                    t,
                  )}
                  icon={<template.icon />}
                  title={t(`schedule.template.${template.id}`)}
                  onClick={() =>
                    setCreating({
                      name: t(`schedule.template.${template.id}`),
                      prompt: t(`schedule.template.${template.id}.prompt`),
                      kind: template.kind,
                      time: template.time,
                      ...("weekdays" in template ? { weekdays: [...template.weekdays] } : {}),
                    })
                  }
                />
              ))}
            </LandingTileGrid>
          </LandingSection>
        </SectionLanding>
      )}
      {creating ? (
        <TaskForm
          token={token}
          template={creating}
          onClose={() => setCreating(null)}
          onSaved={(id) => {
            setCreating(null);
            void navigate({ to: "/", search: { view: "tasks", task: id } });
          }}
        />
      ) : null}
    </section>
  );
}

function ScheduledTaskPrompt({ prompt }: { prompt: string }) {
  const { t } = useI18n();
  const previewRef = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  useLayoutEffect(() => {
    const preview = previewRef.current;
    if (!preview || expanded) return;
    const measure = () => setOverflows(preview.scrollHeight > preview.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(preview);
    return () => observer.disconnect();
  }, [prompt, expanded]);

  return (
    <section className="mt-6" data-scheduled-task-prompt>
      <h3 className="mb-3 text-base font-semibold">{t("schedule.content")}</h3>
      <div className={cn(sectionCardClassName, "px-4 py-3")}>
        <p ref={previewRef} className={cn("whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed", !expanded && "line-clamp-3")}>
          {prompt}
        </p>
        {(overflows || expanded) && (
          <Button
            aria-expanded={expanded}
            className="mt-2 -ml-2 h-7 px-2 text-xs text-muted-foreground"
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => setExpanded(!expanded)}
          >
            {t(expanded ? "schedule.collapsePrompt" : "schedule.expandPrompt")}
          </Button>
        )}
      </div>
    </section>
  );
}

export function ScheduledTaskDetail({
  token,
  task,
  backLabel,
  onBack,
  onOpenSession,
}: {
  token: string;
  task: ScheduledTaskView;
  backLabel?: string;
  onBack: () => void;
  onOpenSession: (sessionID: string) => void;
}) {
  const { t, locale } = useI18n();
  const [editing, setEditing] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [offset, setOffset] = useState(0);
  const runs = useQuery({
    queryKey: [...scheduledTasksKey, task.id, "runs", offset],
    queryFn: () => listScheduledTaskRuns(token, task.id, offset),
    refetchInterval: 3000,
  });
  const action = useScheduledTaskActions(token, task, (kind) => {
    if (kind === "delete") onBack();
  });
  const visibleRuns = showHistory ? runs.data?.runs : runs.data?.runs.slice(0, runPreviewCount);
  const canExpandHistory = Boolean(runs.data && (runs.data.runs.length > runPreviewCount || runs.data.hasMore));
  const runAction = t(task.state === "ended" && task.latestRun ? "schedule.runAgain" : "schedule.run");
  const openRun = (run: ScheduledTaskRun) => {
    revealScheduledRun(run);
    onOpenSession(run.sessionID);
  };
  const manualOnce =
    task.state === "ended" &&
    task.schedule.kind === "once" &&
    task.latestRun?.source === "manual" &&
    task.latestRun.schedule.at === task.schedule.at
      ? task.latestRun
      : undefined;
  return (
    <>
      <SectionPageHeader
        className="mb-4"
        back={backLabel ? { label: backLabel, onBack } : undefined}
        title={task.name}
        badges={<TaskStatus task={task} />}
        actions={<>
          <PageActionButton
            variant="outline"
            disabled={action.isPending}
            onClick={() => setEditing(true)}
          >
            {t("schedule.edit")}
          </PageActionButton>
          {task.state !== "ended" && (
            <PageActionButton
              variant="outline"
              disabled={action.isPending || task.sessionArchived}
              onClick={() => action.mutate("toggle")}
            >
              {action.isPending && action.variables === "toggle" ? (
                <Spinner className="size-4" />
              ) : task.enabled ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {t(task.enabled ? "schedule.pause" : "schedule.resume")}
            </PageActionButton>
          )}
          <PageActionButton
            variant="outline"
            disabled={
              action.isPending ||
              Boolean(task.activeRun) ||
              task.sessionArchived
            }
            onClick={() => action.mutate("run")}
          >
            {action.isPending && action.variables === "run" ? (
              <Spinner className="size-4" />
            ) : (
              <Play className="size-3.5" />
            )}
            {runAction}
          </PageActionButton>
          <ScheduledTaskActionsMenu
            action={action}
            align="end"
            showToggle={false}
            task={task}
            trigger={(
              <ShellActionButton
                size="icon"
                aria-label={t("schedule.actions")}
                disabled={action.isPending}
              >
                <Ellipsis className="size-4" />
              </ShellActionButton>
            )}
          />
        </>}
      />
      <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-2 border-y py-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <dt className="text-xs text-muted-foreground">
            {t("schedule.time")}
          </dt>
          <dd className="text-sm">
            {manualOnce && task.schedule.at
              ? t("schedule.manualOnce")
                  .replace(
                    "{planned}",
                    taskShortDate(
                      task.schedule.at,
                      locale,
                      t,
                      task.schedule.timezone,
                    ),
                  )
                  .replace(
                    "{actual}",
                    taskShortDate(
                      manualOnce.acceptedAt,
                      locale,
                      t,
                      manualOnce.schedule.timezone,
                    ),
                  )
              : task.schedule.kind === "once" && task.schedule.at
                ? `${t("schedule.once")} · ${taskShortDate(task.schedule.at, locale, t, task.schedule.timezone)}`
                : scheduleLabel(task.schedule, locale, t)}
          </dd>
          {task.enabled && task.nextAt && task.schedule.kind !== "once" && (
            <dd className="text-xs text-muted-foreground">
              <TaskTiming task={task} />
            </dd>
          )}
        </div>
        {(["startsAt", "endsAt"] as const).map((key) => task.schedule[key] && (
          <div key={key} className="flex flex-wrap items-baseline gap-x-2">
            <dt className="text-xs text-muted-foreground">{t(`schedule.${key}`)}</dt>
            <dd className="text-sm">{taskDate(task.schedule[key], locale, task.schedule.timezone)}</dd>
          </div>
        ))}
        <div className="flex min-w-0 items-baseline gap-2">
          <dt className="shrink-0 text-xs text-muted-foreground">
            {t("schedule.session")}
          </dt>
          <dd className="min-w-0">
            <Button
              variant="link"
              className="h-auto max-w-full justify-start p-0 text-sm text-foreground underline-offset-4"
              disabled={task.sessionArchived}
              onClick={() => onOpenSession(task.sessionID)}
            >
              <span className="truncate">
                {task.sessionTitle || t("schedule.openSession")}
              </span>
            </Button>
          </dd>
        </div>
      </dl>
      {task.sessionArchived && (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("schedule.sessionArchived")}
        </p>
      )}
      <section className="mt-6" data-scheduled-task-history>
        <header className="mb-3 flex flex-wrap items-center justify-between gap-x-2">
          <h3 className="text-base font-semibold">{t("schedule.history")}</h3>
          {(canExpandHistory || showHistory) && (
            <Button
              aria-expanded={showHistory}
              className="h-7 px-2 text-xs text-muted-foreground"
              size="sm"
              variant="ghost"
              onClick={() => {
                setOffset(0);
                setShowHistory(!showHistory);
              }}
            >
              {t(showHistory ? "schedule.collapseHistory" : "schedule.expandHistory")}
            </Button>
          )}
        </header>
        {runs.isLoading ? (
          <SectionLoadingState compact />
        ) : runs.isError ? (
          <SectionEmptyState compact error description={t("schedule.error")} />
        ) : !visibleRuns?.length ? (
          <SectionEmptyState compact description={t("schedule.noRuns")} />
        ) : (
          <div className={sectionListClassName}>
            {visibleRuns.map((run) => {
              const reason = scheduledRunReason(run, runAction, t);
              const inlineReason = run.status === "skipped" && (run.reason === "missed" || run.reason === "busy");
              return (
                <Collapsible className="px-4 py-2.5" data-scheduled-task-history-run={run.id} key={run.id}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <span className="text-sm">
                      {taskShortDate(
                        run.scheduledFor,
                        locale,
                        t,
                        run.schedule.timezone,
                      )}{" "}
                      · {t(`schedule.${run.source}`)}
                    </span>
                    <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-2">
                      {inlineReason && reason && (
                        <span className="min-w-0 break-words text-xs text-muted-foreground" data-scheduled-task-run-reason>{reason}</span>
                      )}
                      <ScheduleStatus status={run.status} />
                      {run.handoff === "submitted" && (
                        <Button
                          variant="link"
                          className="h-auto p-0 text-xs"
                          disabled={task.sessionArchived}
                          onClick={() => openRun(run)}
                        >
                          {t(
                            run.status === "completed"
                              ? "schedule.viewResult"
                              : "schedule.openSession",
                          )}
                        </Button>
                      )}
                      <CollapsibleTrigger asChild>
                        <Button
                          aria-label={t("schedule.details")}
                          variant="ghost"
                          size="icon"
                          className="group text-muted-foreground hover:border-border hover:bg-item-hover hover:text-foreground focus-visible:bg-item-hover focus-visible:text-foreground aria-expanded:border-border aria-expanded:bg-item-hover aria-expanded:text-foreground dark:hover:bg-item-hover"
                          title={t("schedule.details")}
                        >
                          <ChevronDown className="size-4 transition-transform group-data-[state=open]:rotate-180" />
                        </Button>
                      </CollapsibleTrigger>
                    </div>
                  </div>
                  <CollapsibleContent className="mt-3 space-y-2 border-t pt-3">
                    {!inlineReason && reason && (
                      <p
                        data-scheduled-task-run-reason
                        className={cn(
                          "break-words text-xs leading-relaxed",
                          run.status === "failed" ? "text-destructive"
                          : run.status.startsWith("awaiting_")
                            ? "text-amber-700 dark:text-amber-400"
                            : "text-muted-foreground",
                        )}
                      >
                        {reason}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">
                      <span>
                        {t("schedule.accepted")} ·{" "}
                        {taskDate(run.acceptedAt, locale)}
                      </span>
                      {run.startedAt && (
                        <span>
                          {t("schedule.started")} ·{" "}
                          {taskDate(run.startedAt, locale)}
                        </span>
                      )}
                      {run.finishedAt && (
                        <span>
                          {t("schedule.finished")} ·{" "}
                          {taskDate(run.finishedAt, locale)}
                        </span>
                      )}
                    </div>
                    {run.skippedThrough && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        {taskDate(run.scheduledFor, locale, run.schedule.timezone)}{" "}
                        –{" "}
                        {taskDate(
                          run.skippedThrough,
                          locale,
                          run.schedule.timezone,
                        )}{" "}
                        · {t("schedule.skipped")} × {run.skippedCount}
                      </p>
                    )}
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </div>
        )}
        {showHistory && (offset > 0 || runs.data?.hasMore) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {offset > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setOffset(Math.max(0, offset - runPageSize))}
              >
                <span className="sr-only">{t("schedule.previous")}</span>
                <ArrowLeft className="size-4" />
              </Button>
            )}
            {runs.data?.hasMore && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setOffset(offset + runPageSize)}
              >
                {t("schedule.more")}
              </Button>
            )}
          </div>
        )}
      </section>
      <ScheduledTaskPrompt prompt={task.prompt} />
      {editing && (
        <TaskForm
          token={token}
          task={task}
          onClose={() => setEditing(false)}
          onSaved={() => setEditing(false)}
        />
      )}
    </>
  );
}
const newSessionValue = "new";
const taskFrequencies = ["once", "delay", "daily", "weekly", "cron"] as const;
const scheduleRowClassName = "grid gap-2 @min-[29rem]:grid-cols-2 @min-[29rem]:gap-3";
const scheduleFieldClassName = "grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 @min-[29rem]:grid-cols-1";
const scheduleInlineClassName = "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 @min-[29rem]:gap-4";
const taskFormSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    prompt: z.string().trim().min(1).max(65536),
    sessionID: z.string().min(1),
    provider: z.string(),
    model: z.string(),
    kind: z.enum(taskFrequencies),
    cron: z.string().trim(),
    startsAt: z.string(),
    endsAt: z.string(),
    at: z.string(),
    time: z.string(),
    timezone: z.string().min(1),
    minutes: z.string(),
    weekdays: z.array(z.number()),
  })
  .superRefine((v, ctx) => {
    if (v.sessionID === newSessionValue && (!v.provider || !v.model))
      ctx.addIssue({ code: "custom", path: ["model"], message: "no_model" });
    try {
      new Intl.DateTimeFormat("en", { timeZone: v.timezone });
    } catch {
      ctx.addIssue({ code: "custom", path: ["timezone"], message: "invalid" });
    }
    if (v.kind === "once" && !Number.isFinite(Date.parse(v.at)))
      ctx.addIssue({ code: "custom", path: ["at"], message: "invalid" });
    if (
      v.kind === "delay" &&
      (!/^\d+$/.test(v.minutes) || +v.minutes < 1 || +v.minutes > 527040)
    )
      ctx.addIssue({ code: "custom", path: ["minutes"], message: "invalid" });
    if (
      (v.kind === "daily" || v.kind === "weekly") &&
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time)
    )
      ctx.addIssue({ code: "custom", path: ["time"], message: "invalid" });
    if (v.kind === "cron" && (v.cron.length > 256 || v.cron.split(/\s+/).length !== 5))
      ctx.addIssue({ code: "custom", path: ["cron"], message: "invalid" });
    if (v.kind === "weekly" && !v.weekdays.length)
      ctx.addIssue({ code: "custom", path: ["weekdays"], message: "invalid" });
  });
type TaskFormValues = z.infer<typeof taskFormSchema>;
function localDateInput(iso?: string) {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3600000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
// task 为编辑已有任务；template 为新建时的预填（首页的任务模板）。
function TaskForm({
  token,
  task,
  template,
  onClose,
  onSaved,
}: {
  token: string;
  task?: ScheduledTaskView;
  template?: TaskTemplateValues;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [requestID] = useState(() => newClientID());
  const [revision] = useState(task?.revision);
  const [originalSchedule] = useState(task?.schedule);
  const preferredModel = useDraftStore((state) => state.model);
  const form = useForm<TaskFormValues>({
    resolver: zodResolver(taskFormSchema),
    defaultValues: {
      name: task?.name || template?.name || "",
      prompt: task?.prompt || template?.prompt || "",
      sessionID: task?.sessionID || newSessionValue,
      provider: preferredModel.provider || "",
      model: preferredModel.model || "",
      kind: task?.schedule.kind || template?.kind || "once",
      cron: task?.schedule.cron ?? "0 * * * *",
      startsAt: task?.schedule.startsAt ?? "",
      endsAt: task?.schedule.endsAt ?? "",
      at: localDateInput(task?.schedule.at),
      time: task?.schedule.time || template?.time || "09:00",
      timezone: task?.schedule.timezone || timezone,
      minutes: "30",
      weekdays: task?.schedule.weekdays || template?.weekdays || [1],
    },
  });
  const sessions = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
    enabled: !task,
  });
  const values = form.watch();
  const recurring = values.kind !== "once" && values.kind !== "delay";
  const reversed = recurring && Date.parse(values.startsAt) > Date.parse(values.endsAt);
  const cronPreview = values.kind === "cron" ? describeCron(values.cron, locale, t) : "";
  const weekdayOptions = useMemo(() => {
    const short = new Intl.DateTimeFormat(locale, {
      weekday: locale.startsWith("zh") ? "narrow" : "short",
      timeZone: "UTC",
    });
    const full = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
    return [1, 2, 3, 4, 5, 6, 0].map((day) => {
      const date = Date.UTC(2026, 8, 20 + day);
      return { day, label: short.format(date), name: full.format(date) };
    });
  }, [locale]);
  const { profiles } = useModelCatalog(
    token,
    !task && values.sessionID === newSessionValue,
    true,
  );
  const modelAvailable = profiles.some(
    (profile) =>
      profile.id === values.provider &&
      profile.models.some((model) => model.id === values.model),
  );
  const save = useMutation({
    mutationFn: async (v: TaskFormValues) => {
      if (!task && v.sessionID === newSessionValue && !modelAvailable)
        throw new APIError(400, "no_model");
      let schedule: TaskSchedule;
      let unchanged = false;
      if (v.kind === "cron") {
        schedule = { kind: "cron", timezone: v.timezone, cron: v.cron };
        unchanged = originalSchedule?.kind === "cron" && v.cron === originalSchedule.cron;
      } else if (v.kind === "once") {
        schedule = { kind: "once", timezone, at: new Date(v.at).toISOString() };
        unchanged = originalSchedule?.kind === "once" && v.at === localDateInput(originalSchedule.at);
      } else if (v.kind === "delay") {
        schedule = { kind: "once", timezone };
      } else {
        schedule = {
          kind: v.kind,
          timezone: v.timezone,
          time: v.time,
          ...(v.kind === "weekly" ? { weekdays: v.weekdays } : {}),
        };
        unchanged = v.kind === originalSchedule?.kind && v.time === originalSchedule.time &&
          JSON.stringify([...v.weekdays].sort()) ===
            JSON.stringify([...(originalSchedule.weekdays || [1])].sort());
      }
      if (schedule.kind !== "once") {
        if (v.startsAt) schedule.startsAt = v.startsAt;
        if (v.endsAt) schedule.endsAt = v.endsAt;
        unchanged &&= schedule.startsAt === originalSchedule?.startsAt && schedule.endsAt === originalSchedule?.endsAt;
      }
      if (!unchanged && schedule.at && Date.parse(schedule.at) <= Date.now())
        throw new APIError(400, "invalid_schedule");
      return task
        ? updateScheduledTask(token, task.id, {
            revision: revision!,
            name: v.name,
            prompt: v.prompt,
            ...(unchanged ? {} : { schedule }),
          })
        : createScheduledTask(token, {
            ...(v.sessionID === newSessionValue
              ? { newSession: { provider: v.provider, model: v.model } }
              : { sessionID: v.sessionID }),
            requestID,
            name: v.name,
            prompt: v.prompt,
            schedule,
            ...(v.kind === "delay" ? { delaySeconds: +v.minutes * 60 } : {}),
          });
    },
    onSuccess: async (created) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: scheduledTasksKey }),
        qc.invalidateQueries({ queryKey: queryKeys.sessions() }),
      ]);
      onSaved(created.id);
    },
    onError: (error, values) => {
      if (error instanceof APIError && error.code === "invalid_schedule") {
        if (values.endsAt && values.kind !== "once" && values.kind !== "delay") {
          form.setError("endsAt", { type: "server" });
          return;
        }
        if (values.kind === "cron") {
          form.setError("cron", { type: "server" }, { shouldFocus: true });
          return;
        }
      }
      reportTaskError(error, t);
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] gap-4 overflow-hidden max-sm:gap-2 max-sm:p-4 sm:max-w-xl [@media(max-height:750px)]:gap-2 [@media(max-height:750px)]:py-4">
        <DialogHeader>
          <DialogTitle>
            {t(task ? "schedule.edit" : "schedule.create")}
          </DialogTitle>
          <DialogDescription>{t("schedule.localOnly")}</DialogDescription>
        </DialogHeader>
        <form
          id="scheduled-task-form"
          className="-m-1 flex min-h-0 flex-col gap-3 overflow-y-auto p-1 max-sm:gap-2 [@media(max-height:750px)]:gap-2"
          onSubmit={form.handleSubmit((v) => { if (!reversed) save.mutate(v); })}
        >
          <div className="grid items-center gap-2 max-sm:grid-cols-[auto_minmax(0,1fr)] [@media(max-height:600px)]:grid-cols-[auto_minmax(0,1fr)]">
            <Label htmlFor="task-name">{t("schedule.name")}</Label>
            <Input id="task-name" {...form.register("name")} maxLength={100} />
          </div>
          {!task && (
            <div className="grid gap-2">
              <Label>{t("schedule.session")}</Label>
              <Select
                value={values.sessionID}
                onValueChange={(value) => form.setValue("sessionID", value)}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label={t("schedule.session")}
                >
                  <SelectValue />
                </SelectTrigger>
                <AppSelectContent>
                  <SelectItem value={newSessionValue}>
                    {t("schedule.newSession")}
                  </SelectItem>
                  {sessions.data?.sessions.map((s) => (
                    <SelectItem value={s.id} key={s.id}>
                      {s.title || s.id}
                    </SelectItem>
                  ))}
                </AppSelectContent>
              </Select>
              {values.sessionID === newSessionValue && (
                <p className="text-xs text-muted-foreground">
                  {t("schedule.newSessionHint")}
                </p>
              )}
            </div>
          )}
          {!task && values.sessionID === newSessionValue && (
            <div className="grid gap-2">
              <Label>{t("schedule.model")}</Label>
              <Select
                value={
                  modelAvailable
                    ? JSON.stringify([values.provider, values.model])
                    : ""
                }
                onValueChange={(value) => {
                  const [provider, model] = JSON.parse(value) as [
                    string,
                    string,
                  ];
                  form.setValue("provider", provider, { shouldDirty: true });
                  form.setValue("model", model, {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                }}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label={t("schedule.model")}
                >
                  <SelectValue placeholder={t("schedule.chooseModel")} />
                </SelectTrigger>
                <AppSelectContent className="pudding-model-select">
                  {profiles.flatMap((profile) =>
                    profile.models.map((model) => (
                      <SelectItem
                        key={JSON.stringify([profile.id, model.id])}
                        value={JSON.stringify([profile.id, model.id])}
                      >
                        {profile.displayName || profile.id} ·{" "}
                        {formatModelLabel(model.id, model.displayName)}
                      </SelectItem>
                    )),
                  )}
                </AppSelectContent>
              </Select>
              {form.formState.errors.model && (
                <p role="alert" className="text-xs text-destructive">
                  {t("schedule.chooseModel")}
                </p>
              )}
            </div>
          )}
          <div className="flex min-h-22 flex-col gap-2">
            <Label htmlFor="task-prompt">{t("schedule.prompt")}</Label>
            <Textarea id="task-prompt" {...form.register("prompt")} rows={4}
              className="max-h-[min(10rem,22svh)] min-h-16 resize-none overflow-y-auto overscroll-contain" />
          </div>
          <Tabs
            className="@container min-w-0 shrink-0 gap-3 rounded-xl border bg-muted/25 p-3 max-sm:gap-2 max-sm:p-2 [@media(max-height:600px)]:gap-2 [@media(max-height:600px)]:py-2"
            value={values.kind}
            onValueChange={(kind) => {
              form.clearErrors(["at", "minutes", "time", "weekdays", "cron", "endsAt"]);
              form.setValue("kind", kind as TaskFormValues["kind"], { shouldDirty: true });
            }}
          >
            <div className="flex flex-wrap items-center gap-2 @min-[29rem]:gap-x-4">
              <span className="text-sm font-medium leading-none">{t("schedule.frequency")}</span>
              <TabsList
                aria-label={t("schedule.frequency")}
                className="min-w-0 flex-auto flex-wrap group-data-horizontal/tabs:h-auto"
              >
                {taskFrequencies.filter((kind) => !task || kind !== "delay").map((kind) => (
                  <TabsTrigger key={kind} value={kind} className="h-7 px-1 text-xs sm:text-sm">
                    {t(`schedule.${kind}`)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>
            <TabsContent value="once" className="grid items-center gap-x-4 gap-y-2 @min-[29rem]:grid-cols-[auto_1fr]">
              <Label htmlFor="task-at">{t("schedule.time")}</Label>
              <ScheduledTaskDateTimePicker
                id="task-at"
                value={values.at}
                onChange={(value) =>
                  form.setValue("at", value, {
                    shouldDirty: true,
                    shouldValidate: true,
                  })
                }
              />
            </TabsContent>
            {!task && (
              <TabsContent value="delay" className={scheduleInlineClassName}>
                <Label htmlFor="task-delay">{t("schedule.minutes")}</Label>
                <Input
                  id="task-delay"
                  type="number"
                  min={1}
                  {...form.register("minutes")}
                />
              </TabsContent>
            )}
            {(["daily", "weekly"] as const).map((kind) => (
              <TabsContent key={kind} value={kind} className={scheduleRowClassName}>
                <div className={kind === "weekly" ? scheduleFieldClassName : cn("col-span-full", scheduleInlineClassName)}>
                  <Label htmlFor="task-time">{t("schedule.time")}</Label>
                  <ScheduledTaskTimePicker
                    id="task-time"
                    value={values.time}
                    onChange={(value) =>
                      form.setValue("time", value, {
                        shouldDirty: true,
                        shouldValidate: true,
                      })
                    }
                  />
                </div>
                {kind === "weekly" && (
                  <div className="grid min-w-0 gap-2">
                    <span id="task-weekdays" className="text-sm font-medium leading-none">{t("schedule.days")}</span>
                    <div role="group" aria-labelledby="task-weekdays" className="grid h-9 grid-cols-7 items-center gap-1">
                      {weekdayOptions.map(({ day, label, name }) => (
                        <Button
                          type="button"
                          key={day}
                          size="sm"
                          className="h-8 min-w-0 px-0 text-xs"
                          variant={values.weekdays.includes(day) ? "default" : "outline"}
                          aria-label={name}
                          aria-pressed={values.weekdays.includes(day)}
                          onClick={() =>
                            form.setValue(
                              "weekdays",
                              values.weekdays.includes(day)
                                ? values.weekdays.filter((d) => d !== day)
                                : [...values.weekdays, day],
                            )
                          }
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </TabsContent>
            ))}
            <TabsContent value="cron" className="grid items-center gap-x-3 gap-y-1 @min-[29rem]:grid-cols-2">
              <Label htmlFor="task-cron" className="sr-only">{t("schedule.cronExpression")}</Label>
              <Input
                id="task-cron"
                className="font-mono"
                placeholder={t("schedule.cronExpression")}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!!form.formState.errors.cron}
                aria-describedby="task-cron-help"
                {...form.register("cron")}
              />
              {form.formState.errors.cron ? (
                <p id="task-cron-help" role="alert" className="text-xs text-destructive">
                  {t("schedule.invalidCron")}
                </p>
              ) : (
                <p id="task-cron-help" aria-live="polite" className="text-xs text-muted-foreground">
                  {cronPreview || t("schedule.cronHint")}
                </p>
              )}
            </TabsContent>
            {recurring && (
              <div className={scheduleRowClassName}>
                {(["startsAt", "endsAt"] as const).map((key) => (
                  <div key={key} className={scheduleFieldClassName}>
                    <Label htmlFor={`task-${key}`}>{t(`schedule.${key}`)}</Label>
                    <ScheduledTaskBoundPicker
                      id={`task-${key}`}
                      label={t(`schedule.${key}`)}
                      placeholder={t(key === "startsAt" ? "schedule.immediate" : "schedule.noEnd")}
                      timezone={values.timezone}
                      startsAt={key === "endsAt" ? values.startsAt : undefined}
                      value={values[key]}
                      onChange={(value) => {
                        form.clearErrors(["endsAt", "cron"]);
                        form.setValue(key, value, { shouldDirty: true });
                      }}
                    />
                  </div>
                ))}
                {(reversed || form.formState.errors.endsAt) && (
                  <p role="alert" className="col-span-full text-xs text-destructive">
                    {t(reversed ? "schedule.reversed" : "schedule.noFutureRun")}
                  </p>
                )}
              </div>
            )}
          </Tabs>
          {Object.keys(form.formState.errors).some(
            (key) => key !== "model" && key !== "cron" && key !== "endsAt",
          ) && (
            <p role="alert" className="text-sm text-destructive">
              {t("schedule.invalid")}
            </p>
          )}
        </form>
        <DialogFooter className="flex-row flex-wrap justify-end">
          <DialogCancelButton type="button" onClick={onClose}>
            {t("schedule.cancel")}
          </DialogCancelButton>
          <Button type="submit" form="scheduled-task-form" disabled={save.isPending || reversed}>
            {save.isPending && <Spinner className="size-4" />}
            {t("schedule.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
