import {
  type DragEvent as ReactDragEvent,
  type RefObject,
  type ReactNode,
  useState,
} from "react";
import { createPortal } from "react-dom";

import type { Project } from "@/api/client";
import {
  AppDropdownMenuContent as DropdownMenuContent,
  AppDropdownMenuRadioItem as DropdownMenuRadioItem,
} from "@/components/AppMenu";
import {
  ArrowUpDown,
  ChevronRight,
  FolderClosed,
  FolderOpen,
  FolderPlus,
  MessageCirclePlus,
} from "@/components/icons";
import { ProjectActionsMenu } from "@/components/ProjectActionsMenu";
import type { SessionGroupActivity } from "@/components/session-rail/activity";
import type {
  ProjectSortMode,
} from "@/components/session-rail/model";
import { RailIconAction } from "@/components/session-rail/RailIconAction";
import { Spinner } from "@/components/Spinner";
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarGroup,
  SidebarGroupLabel,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export function dragPreviewTransform(clientX: number, clientY: number) {
  return `translate3d(${clientX + 12}px, ${clientY}px, 0) translateY(-50%)`;
}

export function SessionDragPreview({
  point,
  preview,
  previewRef,
}: {
  point: {
    x: number;
    y: number;
  };
  preview: {
    title: string;
    x: number;
    y: number;
  };
  previewRef: RefObject<HTMLDivElement | null>;
}) {
  if (typeof document === "undefined") {
    return null;
  }
  return createPortal(
    <div
      ref={previewRef}
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 z-50 max-w-[220px] select-none rounded-md bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lg ring-1 ring-border/70 will-change-transform"
      style={{
        transform: dragPreviewTransform(point.x || preview.x, point.y || preview.y),
      }}
    >
      <div className="truncate">{preview.title}</div>
    </div>,
    document.body,
  );
}

export function CollapsibleSessionGroupLabel({
  active = false,
  activity,
  collapsed,
  dropTargetActive = false,
  interactionDisabled = false,
  icon,
  label,
  actions,
  actionLabel,
  reorderable = false,
  dragging = false,
  onAction,
  onDragEnd,
  onDragStart,
  onToggle,
}: {
  active?: boolean;
  activity?: SessionGroupActivity;
  collapsed: boolean;
  dropTargetActive?: boolean;
  interactionDisabled?: boolean;
  icon: "chat" | "pinned" | "project";
  label: string;
  actions?: ReactNode;
  actionLabel?: string;
  reorderable?: boolean;
  dragging?: boolean;
  onAction?: () => void;
  onDragEnd?: () => void;
  onDragStart?: (event: ReactDragEvent<HTMLButtonElement>) => void;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const Icon = collapsed ? FolderClosed : FolderOpen;
  return (
    <SidebarGroupLabel
      data-active={active}
      data-project-menu-context-target={actions ? "true" : undefined}
      data-project-dragging={dragging || undefined}
      className={cn(
        "group/project-label relative gap-1 px-0",
        // 分组标题与列表项同高（30px）。
        "h-[30px] min-h-[30px]",
        icon === "project" ? "text-sm" : "text-[13px]",
        !interactionDisabled && !active && "has-[:focus-visible]:bg-[var(--sidebar-hover-background)] has-[:focus-visible]:text-sidebar-accent-foreground has-[[data-project-actions-open=true]]:bg-[var(--sidebar-hover-background)] has-[[data-project-actions-open=true]]:text-sidebar-accent-foreground",
        !interactionDisabled && !active && icon === "project" && "hover:bg-[var(--sidebar-hover-background)]",
        icon === "project" && "font-normal text-sidebar-foreground!",
        icon !== "project" && "font-normal text-sidebar-foreground/45!",
        dragging && "opacity-45",
      )}
    >
      <button
        className="group flex h-full min-w-0 flex-1 cursor-default items-center gap-2 rounded-md px-2 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring"
        draggable={reorderable}
        type="button"
        onDragEnd={onDragEnd}
        onDragStart={onDragStart}
        onClick={interactionDisabled ? undefined : onToggle}
      >
        {icon === "project" ? (
          <Icon
            className="size-4 shrink-0 text-sidebar-foreground/80"
          />
        ) : null}
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate">{label}</span>
          {!dropTargetActive && !interactionDisabled ? (
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 opacity-0 transition-[opacity,transform] group-hover:opacity-100 group-focus-visible:opacity-100",
                !collapsed && "rotate-90",
              )}
            />
          ) : null}
        </span>
      </button>
      {!dropTargetActive && !interactionDisabled ? actions : null}
      {onAction && !dropTargetActive && !interactionDisabled ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <RailIconAction
              aria-label={actionLabel || label}
              className="mr-1 group-hover/project-label:opacity-100 group-has-[[data-state=open]]/project-label:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                onAction();
              }}
            >
              <MessageCirclePlus className="size-3.5" />
            </RailIconAction>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={4}>
            {actionLabel || label}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {activity && !dropTargetActive && !interactionDisabled ? (
        <span
          data-session-attention={activity}
          aria-label={activity === "waiting" ? t("notification.attentionRequired") : activity === "running" ? t("session.processing") : t("session.completed")}
          className="flex size-6 shrink-0 items-center justify-center text-sidebar-foreground/55"
        >
          {activity === "waiting" ? (
            <span aria-hidden="true" className="size-2 rounded-full bg-warning" />
          ) : activity === "running" ? (
            <Spinner className="size-3" />
          ) : (
            <span aria-hidden="true" className="size-2 rounded-full bg-success" />
          )}
        </span>
      ) : null}
    </SidebarGroupLabel>
  );
}

export function ProjectSortHeader({
  activity,
  collapsed,
  interactionDisabled = false,
  mode,
  onCreateProject,
  onModeChange,
  onToggle,
}: {
  activity?: SessionGroupActivity;
  collapsed: boolean;
  interactionDisabled?: boolean;
  mode: ProjectSortMode;
  onCreateProject?: () => void;
  onModeChange: (mode: ProjectSortMode) => void;
  onToggle: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const sortOptions: Array<{ value: ProjectSortMode; label: string }> = [
    { value: "activity", label: t("project.sortRecentUsage") },
    { value: "name", label: t("project.sortNameAsc") },
    { value: "name-desc", label: t("project.sortNameDesc") },
    { value: "custom", label: t("project.sortCustom") },
  ];
  const modeLabel = sortOptions.find((option) => option.value === mode)?.label || t("project.sortCustom");

  const sortButton = (
    <RailIconAction
      aria-expanded={open}
      aria-haspopup="menu"
      aria-label={`${t("project.sortLabel")}：${modeLabel}`}
      className="text-sidebar-foreground/55 group-hover/project-section:opacity-100 group-has-[[data-state=open]]/project-section:opacity-100"
      data-state={open ? "open" : "closed"}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.click();
      }}
    >
      <ArrowUpDown className="size-3.5" />
    </RailIconAction>
  );

  return (
    <SidebarGroup className="px-2 pt-2 pb-0">
      <SidebarGroupLabel
        className={cn(
          "group/project-section h-[30px] min-h-[30px] gap-1 px-0 text-[13px] font-normal text-sidebar-foreground/45!",
          !interactionDisabled && "has-[:focus-visible]:bg-sidebar-accent has-[:focus-visible]:text-sidebar-accent-foreground has-[[data-state=open]]:text-sidebar-accent-foreground",
        )}
      >
        <button
          className="group flex h-full min-w-0 flex-1 cursor-default items-center gap-1 rounded-md px-2 pr-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring"
          type="button"
          onClick={interactionDisabled ? undefined : onToggle}
        >
          <span className="min-w-0 truncate">{t("project.manage")}</span>
          {!interactionDisabled ? (
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 opacity-0 transition-[opacity,transform] group-hover:opacity-100 group-focus-visible:opacity-100",
                !collapsed && "rotate-90",
              )}
            />
          ) : null}
          {activity === "waiting" ? (
            <span data-session-attention="waiting" aria-label={t("notification.attentionRequired")} className="ml-auto size-2 rounded-full bg-warning" />
          ) : null}
        </button>
        {!interactionDisabled ? (
          <>
            <DropdownMenu open={open} onOpenChange={setOpen}>
              <DropdownMenuTrigger asChild>{sortButton}</DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup
                  value={mode}
                  onValueChange={(value) => onModeChange(value as ProjectSortMode)}
                >
                  {sortOptions.map((option) => (
                    <DropdownMenuRadioItem key={option.value} value={option.value}>
                      {option.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {onCreateProject ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <RailIconAction
                  aria-label={t("project.add")}
                  className="mr-1 text-sidebar-foreground/55 group-hover/project-section:opacity-100 group-has-[[data-state=open]]/project-section:opacity-100"
                  onClick={onCreateProject}
                >
                  <FolderPlus className="size-3.5" />
                </RailIconAction>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={4}>
                {t("project.add")}
              </TooltipContent>
            </Tooltip>
            ) : null}
          </>
        ) : null}
      </SidebarGroupLabel>
    </SidebarGroup>
  );
}

export function RailProjectActionsMenu({
  homeDirectory,
  project,
  token,
}: {
  homeDirectory: string;
  project: Project;
  token: string;
}) {
  return (
    <ProjectActionsMenu
      project={project}
      surface="sidebar"
      token={token}
      homeDirectory={homeDirectory}
    />
  );
}
