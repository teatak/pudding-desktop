import { SectionEmptyState, SectionLoadingState } from "@/components/SectionState";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useAppSearch } from "@/hooks/useAppSearch";
import {
  FolderClosed,
  FolderOpen,
  FolderPlus,
  MessageCirclePlus,
  MessageSquareText,
} from "@/components/icons";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AppTooltip, TruncatedTooltip } from "@/components/AppTooltip";

import { listProjects, listSessions, type Project } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { SectionPage, SectionPageHeader, sectionCardClassName, sectionCardHoverClassName, sectionListClassName } from "@/components/SectionPage";
import { PageHeader } from "@/components/PageHeader";
import { PageActionButton } from "@/components/PageActionButton";
import { LandingList, LandingListRow, LandingTile, SectionLanding } from "@/components/SectionLanding";
import { SectionSearchInput } from "@/components/SectionSearchInput";
import { ProjectActionsMenu } from "@/components/ProjectActionsMenu";
import { ShellActionButton } from "@/components/ShellActionButton";
import { sortSessionsByActivity } from "@/components/session-rail/model";
import { railFilterMatches } from "@/components/session-rail/RailPanelLayout";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { pickProjectDirectories } from "@/hooks/useCreateProject";
import { useProjectFolderDrop } from "@/hooks/useProjectFolderDrop";
import { getDesktopHomeDirectory } from "@/lib/desktopBridge";
import { displayUserPath } from "@/lib/displayPath";
import { formatRelative } from "@/lib/time";
import { cn } from "@/lib/utils";

function useDesktopHomeDirectory() {
  const [homeDirectory, setHomeDirectory] = useState("");
  useEffect(() => {
    let current = true;
    void getDesktopHomeDirectory().then((next) => {
      if (current) {
        setHomeDirectory(next);
      }
    });
    return () => {
      current = false;
    };
  }, []);
  return homeDirectory;
}

function sortProjectsByActivity(projects: Project[]) {
  return [...projects].sort((left, right) => Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt));
}

// 主区：选中项目显示详情；首页共用版式与整页拖拽，空态提供创建入口，有项目时显示搜索、卡片与最近对话。
export function ProjectsPane({
  token,
  toolbarActions,
  onCreateProject,
  onOpenProjectDraft,
}: {
  token: string;
  toolbarActions?: ReactNode;
  onCreateProject: (rootDirs?: string[]) => void;
  onOpenProjectDraft: (projectID: string) => void;
}) {
  const { locale, t } = useI18n();
  const capabilities = useClientCapabilities();
  const navigate = useNavigate();
  const { view, project: selectedProjectID } = useAppSearch();
  const homeDirectory = useDesktopHomeDirectory();
  const [filter, setFilter] = useState("");

  const projectsQuery = useQuery({
    queryKey: queryKeys.projects(),
    queryFn: () => listProjects(token),
    enabled: hasAPIAuthentication(token),
  });
  const sessionsQuery = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
    enabled: hasAPIAuthentication(token),
  });
  const projects = projectsQuery.data?.projects || [];
  const selectedProject = projects.find((project) => project.id === selectedProjectID);
  useEffect(() => {
    if (view !== "projects" || !selectedProjectID || selectedProject || !projectsQuery.isSuccess || projectsQuery.fetchStatus !== "idle") return;
    void navigate({
      to: "/",
      replace: true,
      search: (current) => current.view === "projects" && current.project === selectedProjectID ? { view: "projects" } : current,
    });
  }, [view, selectedProjectID, selectedProject, projectsQuery.isSuccess, projectsQuery.fetchStatus, navigate]);
  const recentProjects = sortProjectsByActivity(projects);
  const visibleProjects = recentProjects.filter((project) => railFilterMatches(filter, locale, project.name, ...project.rootDirs));
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const projectSessions = sortSessionsByActivity(
    (sessionsQuery.data?.sessions || []).filter((session) => session.projectID && projectNames.has(session.projectID)),
  );
  const projectFolderDrop = useProjectFolderDrop({ token, projects, onOpenProject: onOpenProjectDraft, enabled: capabilities.nativeActions && capabilities.configuration });

  return (
    <main className="flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <PageHeader actions={toolbarActions} />
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {projectsQuery.isLoading ? (
          <SectionPage><SectionLoadingState /></SectionPage>
        ) : projectsQuery.isError ? (
          <SectionPage>
            <SectionEmptyState error description={t("project.loadFailed")} action={
              <PageActionButton variant="outline" onClick={() => void projectsQuery.refetch()}>{t("common.refresh")}</PageActionButton>
            } />
          </SectionPage>
        ) : selectedProject ? (
          <SectionPage>
            <ProjectDetail
              key={selectedProject.id}
              project={selectedProject}
              token={token}
              onBack={() => void navigate({ to: "/", search: { view: "projects" } })}
              onOpenProjectDraft={onOpenProjectDraft}
            />
          </SectionPage>
        ) : (
          // 整页都可以拖入文件夹创建项目，与会话侧栏一致。
          <div className="relative flex min-h-0 flex-1 flex-col" {...projectFolderDrop.handlers}>
            <SectionLanding
              actions={projects.length > 0 ? (
                <>
                  <SectionSearchInput
                    data-project-search
                    aria-label={t("project.searchPlaceholder")}
                    placeholder={t("project.searchPlaceholder")}
                    value={filter}
                    onValueChange={setFilter}
                  />
                  {capabilities.configuration ? (
                    <PageActionButton data-project-create type="button" onClick={() => onCreateProject()}>
                      <FolderPlus className="size-4" />
                      {t("project.add")}
                    </PageActionButton>
                  ) : null}
                </>
              ) : null}
              data-project-landing
              description={t("project.manageDescription")}
              title={t("project.manage")}
              footnote={projects.length === 0 && capabilities.configuration && capabilities.nativeActions ? t("project.folderDropStartHint") : undefined}
            >
              {projects.length === 0 ? (
                capabilities.configuration ? (
                  <ProjectEmptyState onCreateProject={onCreateProject} />
                ) : (
                  <SectionEmptyState icon={<FolderClosed />} description={t("remote.projectSetupOnDesktop")} />
                )
              ) : visibleProjects.length === 0 ? (
                <SectionEmptyState compact description={t("project.noMatches")} />
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4">
                  {visibleProjects.map((project) => (
                    <ProjectManageCard
                      key={project.id}
                      homeDirectory={homeDirectory}
                      project={project}
                      sessionCount={projectSessions.filter((session) => session.projectID === project.id).length}
                      token={token}
                      onNewConversation={() => onOpenProjectDraft(project.id)}
                      onOpen={() => void navigate({ to: "/", search: { view: "projects", project: project.id } })}
                    />
                  ))}
                </div>
              )}
              {projectSessions.length > 0 ? (
                <LandingList title={t("project.recentConversations")}>
                  {projectSessions.slice(0, 5).map((session) => (
                    <LandingListRow
                      key={session.id}
                      className="@container"
                      data-project-session={session.id}
                      onClick={() => void navigate({ to: "/", search: { session: session.id } })}
                    >
                      <MessageSquareText className="size-4 shrink-0 text-muted-foreground" />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5 @lg:flex-row @lg:items-center @lg:gap-3">
                        <span className="min-w-0 flex-1 truncate">{session.title || t("session.untitled")}</span>
                        <span className="flex min-w-0 items-center gap-3 text-xs text-muted-foreground @lg:max-w-[45%]">
                          <span className="min-w-0 truncate">{projectNames.get(session.projectID!)}</span>
                          <span className="shrink-0">{formatRelative(session.lastActivityAt || session.createdAt, locale)}</span>
                        </span>
                      </span>
                    </LandingListRow>
                  ))}
                </LandingList>
              ) : null}
            </SectionLanding>
            {projectFolderDrop.active ? (
              <div className="pointer-events-none absolute inset-3 z-10 grid place-items-center rounded-2xl border-2 border-dashed border-foreground/25 bg-background/85 text-sm font-medium">
                {t("project.folderDropCreateHint")}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </main>
  );
}

// 项目卡片（一行）：名称、最近活动、对话数和目录；右侧是新对话与项目管理菜单，点卡片空白处进入项目详情。
function ProjectManageCard({
  homeDirectory,
  project,
  sessionCount,
  token,
  onNewConversation,
  onOpen,
}: {
  homeDirectory: string;
  project: Project;
  sessionCount: number;
  token: string;
  onNewConversation: () => void;
  onOpen: () => void;
}) {
  const { locale, t } = useI18n();
  const titleRef = useRef<HTMLSpanElement>(null);
  return (
    <section
      className={cn(
        "relative flex min-w-0 items-center gap-3 py-3 pr-2 pl-4",
        sectionCardClassName,
        sectionCardHoverClassName,
      )}
      data-project-card={project.id}
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
        <FolderClosed className="size-[18px]" />
      </span>
      <TruncatedTooltip content={project.name} textRef={titleRef} side="bottom">
        <button
          className="min-w-0 flex-1 text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          data-projects-item={project.id}
          type="button"
          onClick={onOpen}
        >
          <span ref={titleRef} className="block truncate text-sm font-medium">{project.name}</span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {[
              formatRelative(project.lastActivityAt, locale),
              t("project.conversationCount").replace("{count}", String(sessionCount)),
              ...(project.rootDirs.length === 1
                ? [displayUserPath(project.rootDirs[0], homeDirectory)]
                : project.rootDirs.length > 1
                  ? [t("project.folderCount").replace("{count}", String(project.rootDirs.length))]
                  : []),
            ].join(" · ")}
          </span>
        </button>
      </TruncatedTooltip>
      <div className="relative z-10 flex shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <ShellActionButton aria-label={t("project.newConversation")} size="icon" onClick={onNewConversation}>
              <MessageCirclePlus className="size-4" />
            </ShellActionButton>
          </TooltipTrigger>
          <TooltipContent>{t("project.newConversation")}</TooltipContent>
        </Tooltip>
        <ProjectActionsMenu project={project} token={token} />
      </div>
    </section>
  );
}

// 项目详情：名称与操作、项目目录、项目里的对话（按最近活动排序，点击打开）。
function ProjectDetail({
  project,
  token,
  onBack,
  onOpenProjectDraft,
}: {
  project: Project;
  token: string;
  onBack?: () => void;
  onOpenProjectDraft: (projectID: string) => void;
}) {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const sessionsQuery = useQuery({
    queryKey: queryKeys.sessions(),
    queryFn: () => listSessions(token),
    enabled: hasAPIAuthentication(token),
  });
  const sessions = sortSessionsByActivity(
    (sessionsQuery.data?.sessions || []).filter((session) => session.projectID === project.id),
  );
  return (
    <section className="grid gap-8" data-project-detail={project.id}>
      <SectionPageHeader
        back={onBack ? { label: t("project.backToOverview"), onBack } : undefined}
        title={project.name}
        icon={<div className="grid size-10 place-items-center rounded-lg bg-muted text-muted-foreground"><FolderClosed className="size-5" /></div>}
        badges={<span className="text-xs text-muted-foreground" data-project-activity>{formatProjectActivityAt(project.lastActivityAt, locale, t)}</span>}
        actions={<>
          <AppTooltip content={t("project.newConversation")}>
            <ShellActionButton size="icon" aria-label={t("project.newConversation")} onClick={() => onOpenProjectDraft(project.id)}>
              <MessageCirclePlus />
            </ShellActionButton>
          </AppTooltip>
          <ProjectActionsMenu project={project} surface="detail" token={token} />
        </>}
      />
      <div className="grid gap-4">
        <h3 className="text-base font-semibold">{t("project.folders")}</h3>
        {project.rootDirs.length > 0 ? (
          <div className={sectionListClassName}>
            {project.rootDirs.map((path) => (
              <div key={path} className="flex min-w-0 items-center gap-2.5 px-3 py-2.5 text-sm">
                <FolderClosed className="size-4 shrink-0 text-muted-foreground" />
                <span dir="ltr" className="selectable-text min-w-0 wrap-anywhere">{path}</span>
              </div>
            ))}
          </div>
        ) : (
          <SectionEmptyState compact description={t("project.noFolders")} />
        )}
      </div>
      <div className="grid gap-4">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          {t("project.conversations")}
          <span className="text-xs font-normal text-muted-foreground tabular-nums">{sessions.length}</span>
        </h3>
        {sessionsQuery.isLoading ? (
          <SectionLoadingState compact />
        ) : sessionsQuery.isError ? (
          <SectionEmptyState compact error description={t("project.loadFailed")} />
        ) : sessions.length > 0 ? (
          <div className={sectionListClassName}>
            {sessions.map((session) => (
              <button
                key={session.id}
                className="flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-(--interactive-hover) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                data-project-session={session.id}
                type="button"
                onClick={() => void navigate({ to: "/", search: { session: session.id } })}
              >
                <MessageSquareText className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{session.title || t("session.untitled")}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatRelative(session.lastActivityAt || session.createdAt, locale)}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <SectionEmptyState compact description={t("project.noConversations")} />
        )}
      </div>
    </section>
  );
}

function ProjectEmptyState({ onCreateProject }: { onCreateProject: (rootDirs?: string[]) => void }) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();

  async function startFromFolder() {
    const rootDirs = await pickProjectDirectories(t);
    if (rootDirs.length > 0) onCreateProject(rootDirs);
  }

  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-4" data-project-empty>
      <LandingTile
        data-project-create
        description={t("project.createDescription")}
        icon={<FolderPlus />}
        title={t("project.add")}
        onClick={() => onCreateProject()}
      />
      {capabilities.nativeActions ? (
        <LandingTile
          data-project-from-folder
          description={t("project.fromFolderDescription")}
          icon={<FolderOpen />}
          title={t("project.fromFolder")}
          onClick={() => void startFromFolder()}
        />
      ) : null}
    </div>
  );
}

function formatProjectActivityAt(value: string, locale: string, t: (key: string) => string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const now = new Date();
  const elapsed = now.getTime() - date.getTime();
  if (elapsed >= -60_000 && elapsed < 60_000) {
    return t("project.activityJustNow");
  }
  if (elapsed >= 0 && elapsed < 60 * 60_000) {
    return t("project.activityMinutesAgo").replace(
      "{count}",
      String(Math.max(1, Math.floor(elapsed / 60_000))),
    );
  }
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
  if (isSameCalendarDay(date, now)) {
    return t("project.activityToday").replace("{time}", time);
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (isSameCalendarDay(date, yesterday)) {
    return t("project.activityYesterday").replace("{time}", time);
  }
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function isSameCalendarDay(left: Date, right: Date) {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}
