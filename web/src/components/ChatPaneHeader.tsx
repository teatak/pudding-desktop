import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

// Conversation and Studio headers use the same title/action geometry. Their
// parent column owns the width, including the toolbar above its content.
export function ChatPaneHeader({ title, actions, primary = false, reserveTopLeftInset = false, draggable = false, bordered = true, style }: {
  title: ReactNode; actions?: ReactNode; primary?: boolean; reserveTopLeftInset?: boolean; style?: CSSProperties;
  draggable?: boolean; bordered?: boolean;
}) {
  return <header className={cn(
    "pudding-chat-pane-header pointer-events-auto relative flex h-(--toolbar-h) min-w-0 shrink-0 items-center justify-between gap-3 pl-(--toolbar-edge-inset) pr-(--toolbar-divider-content-gap)",
    primary && "pudding-shell-toolbar",
    bordered && "shadow-[inset_0_-1px_0_var(--workspace-border)]",
    draggable && "drag-region",
    primary && reserveTopLeftInset && "pudding-toolbar-leading-inset",
  )} style={style}>
    <div className="flex h-8 min-w-0 max-w-(--chat-title-max-w) flex-1 items-center overflow-visible text-sm font-normal">{title}</div>
    <div className="no-drag-region relative z-30 flex shrink-0 items-center gap-2">{actions}</div>
  </header>;
}
