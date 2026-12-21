import { useRevealSessionWorkspace } from "@/hooks/useSessionWorkspacePresentation";
import { Fragment, type ReactNode } from "react";
import type { ScheduledTaskView } from "@/api/client";
import { BrowserTabIcon } from "@/browser/BrowserTabIcon";
import { browserPageFaviconURL, browserPageTitle } from "@/browser/helpers";
import { ActivityGroup, activityRowClass } from "@/components/ActivityGroup";
import type { ConversationOutput } from "@/components/conversationOutputs";
import { ConversationOutputRow } from "@/components/ConversationOutputRow";
import type { ImageLightboxItem } from "@/components/ImageLightbox";
import { CollaborationActivitySection } from "@/components/CollaborationActivitySection";
import { ScheduledTaskActivityRow } from "@/components/ScheduledTaskActivityRow";
import { ShellActionButton } from "@/components/ShellActionButton";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import type { StudioWorkspaceArtifact, WorkspaceArtifact } from "@/components/workspace/types";
import type { ChildSession } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { scheduledTaskStatus } from "@/lib/scheduledTasks";
import { openBrowserReveal } from "@/state/browserRevealStore";
import { openStudioReveal } from "@/state/studioRevealStore";

type ActivityItem = Exclude<ConversationOutput, { kind: "studio" }> | StudioWorkspaceArtifact;

function outputTime(item: ActivityItem) {
  const time = item.kind === "studio" ? item.updatedAt : item.createdAt;
  return time ? Date.parse(time) : Infinity;
}

export function ConversationActivityCard({
  children = [],
  scheduledTasks = [],
  sessionID,
  token,
  artifacts = [],
  outputs,
  onPreviewImage,
  widgetPreview,
  assistantTask,
  preview = false,
}: {
  children?: ChildSession[];
  scheduledTasks?: ScheduledTaskView[];
  sessionID: string;
  token: string;
  artifacts?: WorkspaceArtifact[];
  outputs: ConversationOutput[];
  onPreviewImage: (image: ImageLightboxItem) => void;
  widgetPreview?: { content: ReactNode; resourceID: string };
  assistantTask?: ReactNode;
  preview?: boolean;
}) {
  const { t } = useI18n();
  const revealWorkspace = useRevealSessionWorkspace(sessionID);

  const activeChildren = children.filter((child) => !child.archivedAt);
  const pages = artifacts.filter(item => item.kind === "browser");
  const waiting = (task: ScheduledTaskView) => scheduledTaskStatus(task).startsWith("awaiting_");
  const schedules = [...scheduledTasks].sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const studio = artifacts.filter(item => item.kind === "studio");
  const written = new Set(outputs.flatMap(item => item.kind === "studio" ? [item.itemID] : []));
  const opened = studio.filter(item => !item.itemID || !written.has(item.itemID));
  const recent = [...outputs.filter(item => item.kind !== "studio"), ...studio.filter(item => item.itemID && written.has(item.itemID))];
  const isPreview = (item: ActivityItem) => !preview && item.kind === "studio" && item.resourceID === widgetPreview?.resourceID;
  const previewFirst = (a: ActivityItem, b: ActivityItem) => Number(isPreview(b)) - Number(isPreview(a));
  recent.sort((a, b) => previewFirst(a, b) || outputTime(b) - outputTime(a));
  opened.sort(previewFirst);
  if (!activeChildren.length && !scheduledTasks.length && !assistantTask && !recent.length && !artifacts.length) return null;

  const renderItem = (item: ActivityItem) => item.kind === "studio" ? (
    <Fragment key={"studio:" + item.resourceID}>
      <WorkspaceActivityRow artifact={item} onOpen={() => revealWorkspace(() => openWorkspaceArtifact(item))} />
      {isPreview(item) && <div className="mx-1.5">{widgetPreview?.content}</div>}
    </Fragment>
  ) : (
    <ConversationOutputRow key={item.key} item={item} sessionID={sessionID} token={token} onPreviewImage={onPreviewImage} />
  );

  return (
    <section
      aria-label={t("workspace.activityPreview")}
      data-conversation-activity-card=""
      className="pointer-events-auto flex min-h-0 w-full min-w-0 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain rounded-xl border border-border/70 bg-popover/95 py-1.5 text-popover-foreground shadow-md backdrop-blur-md"
    >
      {assistantTask}
      {activeChildren.length > 0 && (
        <CollaborationActivitySection children={activeChildren} sessionID={sessionID} token={token} presentation="rail" />
      )}
      {recent.length > 0 && (
        <ActivityGroup title={t("workspace.activity.recent")} count={recent.length}>
          {limit => recent.slice(0, limit).map(renderItem)}
        </ActivityGroup>
      )}
      {opened.length > 0 && (
        <ActivityGroup title={t(opened.every(item => item.resourceKind === "widget")
          ? "workspace.activity.widgets" : "workspace.activity.opened")} count={opened.length}>
          {limit => opened.slice(0, limit).map(renderItem)}
        </ActivityGroup>
      )}
      {scheduledTasks.length > 0 && (
        <ActivityGroup title={t("schedule.title")} count={scheduledTasks.length}>
          {limit => schedules.slice(0, limit).map(task => (
            <ScheduledTaskActivityRow key={task.id} token={token} task={task} presentation="rail" showDetailsOnHover={!preview} />
          ))}
        </ActivityGroup>
      )}
      {pages.length > 0 && (
        <ActivityGroup title={t("workspace.activity.pages")} count={pages.length}>
          {limit => pages.slice(0, limit).map(page => (
            <WorkspaceActivityRow key={page.resourceID} artifact={page} onOpen={() => revealWorkspace(() => openWorkspaceArtifact(page))} />
          ))}
        </ActivityGroup>
      )}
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
      className={activityRowClass}
      title={title}
      size="sm"
      onClick={onOpen}
    >
      <WorkspaceActivityIcon artifact={artifact} />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className="max-w-[40%] truncate text-[11px] font-normal text-muted-foreground">{detail}</span>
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
    page: "workspace.kind.markdown",
    note: "workspace.kind.markdown",
    doc: "workspace.kind.markdown",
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
