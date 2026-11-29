import { sessionRailLayout, workspaceLayout } from "./layoutConstants";

// Growing the sidebar only consumes spare space on the conversation's side of
// the workspace divider; it must not trigger responsive collapse while dragging.
export function sidebarMaximumWidth(layoutWidth: number, dockedLeftGroupRatio?: number) {
  if (layoutWidth <= 0) return sessionRailLayout.maxWidthPx;
  const available = layoutWidth * (dockedLeftGroupRatio ?? 1) - workspaceLayout.minChatPx;
  return Math.max(sessionRailLayout.minWidthPx, Math.min(sessionRailLayout.maxWidthPx, Math.floor(available)));
}

export function clampSidebarWidth(width: number, maximum: number = sessionRailLayout.maxWidthPx) {
  return Math.max(sessionRailLayout.minWidthPx, Math.min(maximum, Math.round(width)));
}
