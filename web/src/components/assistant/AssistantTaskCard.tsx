import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { MessageCircle, RefreshCw } from "lucide-react";
import { APIError, getSession } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import type { AssistantTask } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { AppTooltip } from "@/components/AppTooltip";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { cn } from "@/lib/utils";
import { assistantTaskPreview } from "@/lib/assistantTaskPreview";
import { hasAPIAuthentication } from "@/state/apiTransport";

const statusDotClass = {
  completed: "bg-success",
  running: "bg-info",
  failed: "bg-destructive",
  pendingApproval: "bg-warning",
  pendingInput: "bg-warning",
  queued: "bg-muted-foreground",
  cancelled: "bg-muted-foreground",
  unavailable: "bg-muted-foreground",
};

type Presentation = "rail" | "overview";
const recentTaskCount = 2;

export function AssistantTaskList({ token, tasks, error = false, onRetry, presentation = "rail" }: {
  token: string;
  tasks: AssistantTask[];
  error?: boolean;
  onRetry: () => void;
  presentation?: Presentation;
}) {
  const { t } = useI18n();
  const headingID = useId();
  const [expanded, setExpanded] = useState(false);
  if (!tasks.length && !error) return null;
  const active = tasks.filter(task => task.status === "running" || task.status === "queued");
  const settled = tasks.filter(task => task.status !== "running" && task.status !== "queued");
  const hiddenCount = settled.length - recentTaskCount;
  const visible = [...active, ...(expanded ? settled : settled.slice(0, recentTaskCount))];
  return <section aria-labelledby={headingID} className="pointer-events-auto min-w-0">
    <h2 id={headingID} className={cn("font-medium", presentation === "rail"
      ? "flex min-h-6 items-center px-4 py-1.5 text-xs"
      : "mb-2.5 text-sm")}>{t("assistant.tasks")}</h2>
    {error && <div role="alert" className="flex min-w-0 items-center gap-2 p-2 text-xs text-destructive">
      <span className="min-w-0 flex-1">{t("assistant.tasksLoadFailed")}</span>
      <Button type="button" size="xs" variant="ghost" aria-label={`${t("assistant.tasksLoadFailed")} · ${t("common.retry")}`} onClick={onRetry}><RefreshCw className="size-3" />{t("common.retry")}</Button>
    </div>}
    <ul className={cn("flex flex-col", presentation === "rail" ? "gap-0.5" : "gap-2")}>
      {visible.map(task => <AssistantTaskCard key={task.taskID} token={token} task={task} presentation={presentation} />)}
    </ul>
    {hiddenCount > 0 && <Button type="button" size="xs" variant="ghost" aria-expanded={expanded}
      className={cn("mt-1 text-muted-foreground", presentation === "rail" && "mx-2")}
      onClick={() => setExpanded(!expanded)}>
      {expanded ? t("session.showLess") : t("session.showMore").replace("{count}", String(hiddenCount))}
    </Button>}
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
  const status = task.pendingApprovals ? "pendingApproval" : task.pendingUserInputs ? "pendingInput" : task.status;
  const summary = assistantTaskPreview(task.summary || "");
  const statusLabel = t(unavailable ? "session.unavailable" : `collaboration.${status}`);
  const statusClass = status.startsWith("pending") ? "text-warning" : task.status === "failed" ? "text-destructive" : "text-muted-foreground";
  const icon = task.status === "running" && !task.pendingApprovals && !task.pendingUserInputs
    ? <Spinner className="size-3.5 shrink-0" /> : <MessageCircle className={cn("size-3.5 shrink-0", statusClass)} />;
  const bodyClassName = cn(
    "min-w-0 rounded-lg",
    presentation === "rail" ? "mx-1.5 px-2.5 py-2" : "border border-border/50 bg-muted/20 p-3",
  );
  const content = <>
    <div className="flex min-w-0 items-center gap-2 text-xs">
      <span className="flex shrink-0">{icon}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span data-assistant-task-unavailable={unavailable ? "" : undefined} className="block truncate font-medium" title={task.title}>{task.title}</span>
        <AppTooltip content={statusLabel}>
          <span role="img" aria-label={statusLabel} className={cn("size-2 shrink-0 rounded-full", statusDotClass[unavailable ? "unavailable" : status])} />
        </AppTooltip>
      </div>
    </div>
    {(showSessionTitle || summary || statusLabel) && (
      <p className="mt-0.5 flex min-w-0 items-center gap-1 pl-5.5 text-xs text-muted-foreground">
        {showSessionTitle && (
          <span data-assistant-task-session className="max-w-28 shrink-0 truncate font-medium text-foreground/70" title={sessionTitle}>
            {sessionTitle}
          </span>
        )}
        {showSessionTitle && (summary || statusLabel) && <span aria-hidden="true" className="shrink-0 text-muted-foreground/60">·</span>}
        {summary ? (
          <span data-assistant-task-summary className="min-w-0 flex-1 truncate">{summary}</span>
        ) : (
          <span className={cn("min-w-0 flex-1 truncate", statusClass)}>{statusLabel}</span>
        )}
      </p>
    )}
  </>;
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
