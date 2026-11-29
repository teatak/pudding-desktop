import type { ReactNode } from "react";

import { cn } from "@/lib/utils";
import { isWindowsShell } from "@/state/shell";

export function PageHeader({
  actions,
  actionsClassName,
  className,
  content,
  icon,
  title,
  reserveTopLeftInset = true,
}: {
  actions?: ReactNode;
  actionsClassName?: string;
  className?: string;
  content?: ReactNode;
  icon?: ReactNode;
  title?: ReactNode;
  reserveTopLeftInset?: boolean;
}) {
  // 每个页面顶栏都以页面图标开头，标题距图标 gap-1。
  const iconBox = icon ? (
    <div className="pudding-chrome-icon no-drag-region pointer-events-auto flex h-(--toolbar-icon-button-size) w-(--toolbar-icon-button-size) shrink-0 items-center justify-center">
      {icon}
    </div>
  ) : null;

  const hasContent = Boolean(content || iconBox || title || actions);

  // Windows 下无内容的顶栏不显示，内容直接紧贴 Windows 标题栏；
  // macOS 下无内容时保留外框工具栏（--toolbar-h），确保一体化 chrome 结构完整。
  if (!hasContent && isWindowsShell()) {
    return null;
  }

  // 顶栏左侧给侧栏开关与前导分隔线让位，随侧栏开合逐帧计算（见 styles.css）。
  return (
    <header
      data-empty={!hasContent || undefined}
      className={cn(
        "pudding-page-header pudding-shell-toolbar pointer-events-none relative z-30 flex h-(--toolbar-h) shrink-0 items-center justify-between gap-3 px-(--toolbar-edge-inset)",
        reserveTopLeftInset && "pudding-toolbar-leading-inset",
        className,
      )}
    >
      {content ? (
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {title ? <h1 className="sr-only">{title}</h1> : null}
          {iconBox}
          {content}
        </div>
      ) : iconBox || title ? (
        <div className="flex min-w-0 items-center gap-1">
          {iconBox}
          {title ? <h1 className="truncate text-sm font-medium">{title}</h1> : null}
        </div>
      ) : (
        <div className="min-w-0 flex-1" />
      )}
      {actions ? <div className={cn("no-drag-region pointer-events-auto flex shrink-0 items-center gap-2", actionsClassName)}>{actions}</div> : null}
    </header>
  );
}
