import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { ChevronRight, CircleCheck, CircleX, Clock3, MessageCircle, MessageCircleQuestionMark, RefreshCw, ShieldAlert } from "lucide-react";
import { ActivityGroup } from "@/components/ActivityGroup";
import { APIError, getSession } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import type { AssistantTask } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { cn } from "@/lib/utils";
import { assistantTaskPreview } from "@/lib/assistantTaskPreview";
import { hasAPIAuthentication } from "@/state/apiTransport";

type Presentation = "rail" | "overview" | "finished";

export function assistantTaskFinished(task: AssistantTask) {
  return !task.pendingApprovals && !task.pendingUserInputs && (task.status === "completed" || task.status === "cancelled");
}

export function assistantTaskStatus(task: AssistantTask) {
  return task.pendingApprovals ? "pendingApproval" : task.pendingUserInputs ? "pendingInput" : task.status;
}

function taskPriority(task: AssistantTask) {
  if (task.pendingApprovals || task.pendingUserInputs) return 0;
  return task.status === "running" || task.status === "queued" ? 1 : 2;
}

export function AssistantTaskList({ token, tasks, error = false, onRetry, presentation = "rail", searching = false }: {
  token: string;
  tasks: AssistantTask[];
  error?: boolean;
  onRetry: () => void;
  presentation?: Presentation;
  searching?: boolean;
}) {
  const { t } = useI18n();
  const headingID = useId();
  const [expanded, setExpanded] = useState(false);
  if (!tasks.length && !error) return null;
  const loadError = error && <div role="alert" className="flex min-w-0 items-center gap-2 p-2 text-xs text-destructive">
    <span className="min-w-0 flex-1">{t("assistant.tasksLoadFailed")}</span>
    <Button type="button" size="xs" variant="ghost" aria-label={`${t("assistant.tasksLoadFailed")} · ${t("common.retry")}`} onClick={onRetry}><RefreshCw className="size-3" />{t("common.retry")}</Button>
  </div>;
  const ordered = [...tasks].sort((a, b) => taskPriority(a) - taskPriority(b) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (presentation === "rail") return <ActivityGroup title={t("assistant.tasks")} count={tasks.length}>
    {limit => <>
      {loadError}
      <ul>{ordered.slice(0, limit).map(task => (
        <AssistantTaskCard key={task.taskID} token={token} task={task} presentation={presentation} />
      ))}</ul>
    </>}
  </ActivityGroup>;
  const finished = presentation === "finished";
  const visible = !finished || expanded || searching;
  const completed = tasks.filter(task => task.status === "completed").length;
  return <section data-overview-assistant-tasks aria-labelledby={headingID} className="min-w-0 p-1.5">
    <h2 id={headingID} className={finished ? "text-xs text-muted-foreground" : "sr-only"}>
      {finished ? <button type="button" data-finished-tasks aria-expanded={visible} disabled={searching}
        className="flex min-h-7 w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2 py-1 text-left enabled:hover:bg-interactive-hover"
        onClick={() => setExpanded(!expanded)}>
        <ChevronRight className={cn("size-3.5 shrink-0", visible && "rotate-90")} aria-hidden />
        <span className="mr-auto">{t("workspace.overview.finished")}</span>
        {completed > 0 && <span className="flex items-center gap-1"><CircleCheck className="size-3.5 text-success" aria-hidden />{t("collaboration.completed")} {completed}</span>}
        {completed < tasks.length && <span className="flex items-center gap-1"><CircleX className="size-3.5" aria-hidden />{t("collaboration.cancelled")} {tasks.length - completed}</span>}
      </button> : t("assistant.tasks")}
    </h2>
    {loadError}
    {visible && <ul>{ordered.map(task => <AssistantTaskCard key={task.taskID} token={token} task={task} presentation={presentation} />)}</ul>}
  </section>;
}

function AssistantTaskCard({ token, task, presentation }: { token: string; task: AssistantTask; presentation: Presentation }) {
  const { t } = useI18n();
  const target = useQuery({
    queryKey: queryKeys.session(task.sessionID),
    queryFn: () => getSession(token, task.sessionID),
    enabled: hasAPIAuthentication(token),
    retry: false,
  });
  const sessionTitle = target.data?.title?.trim() || "";
  const showSessionTitle = Boolean(sessionTitle) && sessionTitle !== task.title.trim();
  const unavailable = Boolean(target.data?.archivedAt) || target.error instanceof APIError && target.error.status === 404;
  const status = assistantTaskStatus(task);
  const summary = assistantTaskPreview(task.summary || "");
  const statusLabel = t(unavailable ? "session.unavailable" : `collaboration.${status}`);
  const statusClass = status.startsWith("pending") ? "text-warning" : task.status === "failed" ? "text-destructive" : "text-muted-foreground";
  const bodyClassName = cn(
    "min-w-0 rounded-lg",
    presentation === "rail" ? "mx-1.5 px-2.5 py-1.5" : "px-2 py-1.5",
  );
  const StateIcon = {
    completed: CircleCheck, failed: CircleX, cancelled: CircleX, pendingApproval: ShieldAlert,
    pendingInput: MessageCircleQuestionMark, queued: Clock3, running: Spinner, unavailable: MessageCircle,
  }[unavailable ? "unavailable" : status];
  const content = (
    <div className={cn("flex min-w-0 items-center gap-2 text-xs", presentation !== "rail" && "gap-2.5 text-[13px]")} title={[task.title, showSessionTitle && sessionTitle, summary].filter(Boolean).join("\n")}>
      <span className={cn("grid size-6 shrink-0 place-items-center", presentation === "rail" ? "rounded-md" : "rounded-full", {
        completed: "bg-success/10 text-success", running: "bg-info/10 text-info", failed: "bg-destructive/10 text-destructive",
        pendingApproval: "bg-warning/10 text-warning", pendingInput: "bg-warning/10 text-warning",
        queued: "bg-muted text-muted-foreground", cancelled: "bg-muted text-muted-foreground", unavailable: "bg-muted text-muted-foreground",
      }[unavailable ? "unavailable" : status])}>
        <StateIcon className="size-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <span data-assistant-task-unavailable={unavailable ? "" : undefined} className="block truncate font-medium">{task.title}</span>
        <p className={cn("mt-0.5 flex min-w-0 items-center gap-1 text-muted-foreground", presentation === "rail" ? "text-[11px]" : "text-xs")}>
          <span className={cn("shrink-0", !unavailable && statusClass)}>{statusLabel}</span>
          {presentation !== "rail" && showSessionTitle && summary && <>
            <span aria-hidden>·</span>
            <span data-assistant-task-session className="max-w-28 truncate font-medium" title={sessionTitle}>{sessionTitle}</span>
          </>}
          {(summary || showSessionTitle) && <span aria-hidden>·</span>}
          {summary ? <span data-assistant-task-summary className="min-w-0 flex-1 truncate">{summary}</span>
            : showSessionTitle && <span data-assistant-task-session className="min-w-0 flex-1 truncate">{sessionTitle}</span>}
        </p>
      </div>
    </div>
  );
  return <li data-assistant-task={task.taskID} data-task-status={status} className="min-w-0">
    {unavailable ? <div className={bodyClassName}>{content}</div> : (
      <Link
        to="/"
        search={{ session: task.sessionID }}
        data-assistant-task-open
        aria-label={task.title}
        className={cn(bodyClassName, "block cursor-default no-underline transition-colors hover:bg-interactive-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
      >
        {content}
      </Link>
    )}
  </li>;
}
