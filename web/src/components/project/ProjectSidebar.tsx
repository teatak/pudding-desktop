import { ArrowLeft, Files, GitBranch } from "@/components/icons";
import { type ReactNode, startTransition, useEffect, useRef, useState } from "react";

import { AppTooltip } from "@/components/AppTooltip";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export type ProjectSidebarView = "files" | "git";

export function ProjectSidebar({
  activeView,
  files,
  git,
  gitChangeCount,
  onBackToFile,
  onViewChange,
}: {
  activeView: ProjectSidebarView;
  files: ReactNode;
  git?: ReactNode;
  gitChangeCount: number;
  onBackToFile?: () => void;
  onViewChange: (view: ProjectSidebarView) => void;
}) {
  const { t } = useI18n();
  const visibleView = activeView === "git" && !git ? "files" : activeView;
  const [pendingView, setPendingView] = useState<{ from: ProjectSidebarView; to: ProjectSidebarView } | null>(null);
  const frameRef = useRef<{ first: number | null; second: number | null }>({ first: null, second: null });

  function cancelScheduledViewChange() {
    if (frameRef.current.first !== null) {
      window.cancelAnimationFrame(frameRef.current.first);
      frameRef.current.first = null;
    }
    if (frameRef.current.second !== null) {
      window.cancelAnimationFrame(frameRef.current.second);
      frameRef.current.second = null;
    }
  }

  useEffect(() => cancelScheduledViewChange, []);

  useEffect(() => {
    setPendingView((current) => (current && current.from !== visibleView ? null : current));
  }, [visibleView]);

  const displayedView = pendingView && pendingView.from === visibleView ? pendingView.to : visibleView;
  const views: Array<{
    badge?: number;
    icon: ReactNode;
    id: ProjectSidebarView;
    label: string;
    shortLabel: string;
  }> = [
    {
      icon: <Files />,
      id: "files",
      label: t("project.browserFiles"),
      shortLabel: t("project.browserFilesShort"),
    },
    ...(git
      ? [{
          badge: gitChangeCount,
          icon: <GitBranch />,
          id: "git" as const,
          label: t("project.git"),
          shortLabel: t("project.gitShort"),
        }]
      : []),
  ];
  const activeIndex = Math.max(0, views.findIndex((view) => view.id === displayedView));

  function handleViewClick(nextView: ProjectSidebarView) {
    cancelScheduledViewChange();
    if (nextView === visibleView) {
      setPendingView(null);
      onViewChange(nextView);
      return;
    }
    setPendingView({ from: visibleView, to: nextView });
    frameRef.current.first = window.requestAnimationFrame(() => {
      frameRef.current.first = null;
      frameRef.current.second = window.requestAnimationFrame(() => {
        frameRef.current.second = null;
        startTransition(() => {
          onViewChange(nextView);
        });
      });
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--workspace-tree-background)]">
      <nav
        aria-label={t("workspace.project")}
        className="flex h-11 shrink-0 items-center px-2 pt-2 pb-1"
      >
        {onBackToFile && (
          <AppTooltip content={t("project.browserBackToFile")}>
            <ShellActionButton aria-label={t("project.browserBackToFile")} className="mr-1 shrink-0" size="icon-sm" onClick={onBackToFile}>
              <ArrowLeft />
            </ShellActionButton>
          </AppTooltip>
        )}
        <div
          className="relative grid h-8 min-w-0 flex-1 items-center rounded-(--rail-radius) bg-foreground/[0.065] p-[3px] dark:bg-white/[0.09]"
          style={{ gridTemplateColumns: `repeat(${views.length}, minmax(0, 1fr))` }}
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-[3px] left-[3px] rounded-[calc(var(--rail-radius)-3px)] bg-background shadow-[0_1px_2px_oklch(0_0_0/10%)] transition-transform duration-150 ease-out will-change-transform dark:bg-white/[0.17] dark:shadow-[0_1px_2px_oklch(0_0_0/28%)]"
            style={{
              transform: `translateX(${activeIndex * 100}%)`,
              width: `calc((100% - 6px) / ${views.length})`,
            }}
          />
          {views.map((view) => (
            <ProjectActivityButton
              active={displayedView === view.id}
              badge={view.badge}
              icon={view.icon}
              key={view.id}
              label={view.label}
              shortLabel={view.shortLabel}
              onClick={() => handleViewClick(view.id)}
            />
          ))}
        </div>
      </nav>
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
        {visibleView === "git" ? git : files}
      </div>
    </div>
  );
}

function ProjectActivityButton({
  active,
  badge,
  icon,
  label,
  shortLabel,
  onClick,
}: {
  active: boolean;
  badge?: number;
  icon: ReactNode;
  label: string;
  shortLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "relative z-10 inline-flex h-full min-w-0 items-center justify-center gap-1 rounded-[calc(var(--rail-radius)-3px)] px-1 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring [&>svg]:size-3.5 [&>svg]:shrink-0",
        // 只有滑动的指示块有底色；未选中段悬停只提亮文字，不另起一块底色抢指示块的滑动效果。
        active
          ? "text-foreground dark:text-white"
          : "text-muted-foreground hover:text-foreground/80 dark:text-white/70 dark:hover:text-white",
      )}
      type="button"
      onClick={onClick}
    >
      {icon}
      <span className="truncate">{shortLabel}</span>
      {badge ? (
        <span className="inline-flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-0.5 text-[8px] font-semibold leading-none tabular-nums text-primary-foreground">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </button>
  );
}
