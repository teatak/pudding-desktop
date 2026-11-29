import { useRevealSessionWorkspace } from "@/hooks/useSessionWorkspacePresentation";
import { Fragment, type ReactNode } from "react";
import type { ScheduledTaskView } from "@/api/client";
import { BrowserTabIcon } from "@/browser/BrowserTabIcon";
import { browserPageFaviconURL, browserPageTitle } from "@/browser/helpers";
import { CollaborationActivitySection } from "@/components/CollaborationActivitySection";
import { ScheduledTaskActivityRow } from "@/components/ScheduledTaskActivityRow";
import { ShellActionButton } from "@/components/ShellActionButton";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import type { WorkspaceArtifact } from "@/components/workspace/types";
import type { ChildSession } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { openBrowserReveal } from "@/state/browserRevealStore";
import { openStudioReveal } from "@/state/studioRevealStore";

export function ConversationActivityCard({
  children = [],
  scheduledTasks = [],
  sessionID,
  token,
  artifacts = [],
  widgetPreview,
  browserPreview,
  assistantTask,
  preview = false,
}: {
  children?: ChildSession[];
  scheduledTasks?: ScheduledTaskView[];
  sessionID: string;
  token: string;
  artifacts?: WorkspaceArtifact[];
  widgetPreview?: { content: ReactNode; resourceID: string };
  browserPreview?: { content: ReactNode; resourceID: string };
  assistantTask?: ReactNode;
  preview?: boolean;
}) {
  const { t } = useI18n();
  const revealWorkspace = useRevealSessionWorkspace(sessionID);

  const activeChildren = children.filter((child) => !child.archivedAt);
  const hasTasks = Boolean(activeChildren.length || scheduledTasks.length || assistantTask);
  const hasArtifacts = Boolean(artifacts.length);

  if (!hasTasks && !hasArtifacts) {
    return null;
  }

  return (
    <section
      aria-label={t("workspace.activityPreview")}
      data-conversation-activity-card=""
      className="pointer-events-auto flex min-h-0 min-w-0 w-full flex-col gap-0.5 overflow-x-hidden overflow-y-auto overscroll-y-contain rounded-xl border border-border/70 bg-popover/95 py-1.5 text-popover-foreground shadow-md backdrop-blur-md"
    >
      {/* 任务区域：协作子会话与定时任务 */}
      {assistantTask}
      {assistantTask && (activeChildren.length > 0 || scheduledTasks.length > 0) && (
        <div className="mx-3 my-1 border-t border-border/50" />
      )}
      {hasTasks ? (
        <>
          {activeChildren.length ? (
            <CollaborationActivitySection
              children={activeChildren}
              sessionID={sessionID}
              token={token}
              presentation="rail"
            />
          ) : null}
          {activeChildren.length && scheduledTasks.length ? (
            <div className="mx-3 my-1 border-t border-border/50" />
          ) : null}
          {scheduledTasks.length ? (
            <div className="flex min-h-6 shrink-0 items-center justify-between gap-2 px-4 py-1.5">
              <p className="text-xs font-medium">{t("schedule.title")}</p>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {scheduledTasks.length}
              </span>
            </div>
          ) : null}
          {scheduledTasks.map((task) => (
            <ScheduledTaskActivityRow
              key={task.id}
              token={token}
              task={task}
              presentation="rail"
              showDetailsOnHover={!preview}
            />
          ))}
        </>
      ) : null}

      {/* 任务与产物之间的分区隔离 */}
      {hasTasks && hasArtifacts ? (
        <div className="mx-3 my-1 border-t border-border/50" />
      ) : null}

      {/* 产物区域 */}
      {hasArtifacts ? (
        <>
          <div className="flex min-h-6 shrink-0 items-center justify-between gap-2 px-4 py-1.5">
            <p className="text-xs font-medium">{t("conversation.other")}</p>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {artifacts.length}
            </span>
          </div>
          {artifacts.map((artifact) => {
            const key = `${artifact.kind}:${artifact.resourceID}`;
            const embeddedPreview = artifact.kind === "browser" ? browserPreview : widgetPreview;
            const showPreview = !preview && artifact.resourceID === embeddedPreview?.resourceID;
            return (
              <Fragment key={key}>
                <WorkspaceActivityRow
                  artifact={artifact}
                  onOpen={() => revealWorkspace(() => openWorkspaceArtifact(artifact))}
                />
                {showPreview ? <div className="mx-1.5">{embeddedPreview?.content}</div> : null}
              </Fragment>
            );
          })}
        </>
      ) : null}
    </section>
  );
}

function WorkspaceActivityRow({
  artifact,
  onOpen,
}: {
  artifact: WorkspaceArtifact;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  const title =
    artifact.kind === "browser"
      ? browserPageTitle(artifact.title, artifact.url, t("browser.newTab"), t("browser.newTab"))
      : artifact.title?.trim() || t("studio.untitled");
  const detail =
    artifact.kind === "browser"
      ? browserHost(artifact.url) || t("workspace.activity.browser")
      : t(itemKindKey(artifact.resourceKind));

  return (
    <ShellActionButton
      aria-label={`${t("workspace.openArtifact")}: ${title}`}
      className="no-drag-region group mx-1.5 h-auto min-h-11 w-auto self-stretch justify-start gap-2.5 rounded-lg px-2.5 py-2 text-left"
      size="sm"
      onClick={onOpen}
    >
      <WorkspaceActivityIcon artifact={artifact} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium leading-tight">{title}</span>
        <span className="mt-0.5 block truncate text-[11px] leading-tight text-muted-foreground">
          {detail}
        </span>
      </span>
    </ShellActionButton>
  );
}

function WorkspaceActivityIcon({
  artifact,
}: {
  artifact: WorkspaceArtifact;
}) {
  if (artifact.kind === "studio") {
    return (
      <StudioItemIcon
        size="md"
        kind={artifact.resourceKind}
        icon={artifact.icon}
        iconColor={artifact.iconColor}
      />
    );
  }
  return (
    <BrowserTabIcon
      className="size-6 rounded-md"
      faviconURL={browserPageFaviconURL(artifact.faviconURL, artifact.url)}
      pageURL={artifact.url || ""}
    />
  );
}

function openWorkspaceArtifact(artifact: WorkspaceArtifact) {
  if (artifact.kind === "browser") {
    openBrowserReveal(artifact.sessionID, artifact.resourceID);
    return;
  }
  openStudioReveal(artifact.sessionID, artifact.resourceID);
}

function browserHost(url: string | undefined) {
  if (!url || url === "about:blank") {
    return "";
  }
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function itemKindKey(kind: string) {
  const keys: Record<string, string> = {
    note: "page.name",
    doc: "page.name",
    sheet: "sheet.name",
    chart: "workspace.activity.chart",
    gallery: "workspace.activity.gallery",
    grid: "workspace.activity.grid",
    markdown: "workspace.activity.markdown",
    metric: "workspace.activity.metric",
    table: "workspace.activity.table",
    timeline: "workspace.activity.timeline",
  };
  return keys[kind] || "workspace.activity.widget";
}
