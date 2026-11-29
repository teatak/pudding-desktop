export const layoutStorageKeys = {
  agentConsoleDockSplitRatio: "pudding.agentConsoleDockSplitRatio",
  projectSidebarWidth: "pudding.projectSidebarWidth",
  splitRatio: "pudding.splitRatio",
  sessionRailWidth: "pudding.sessionRailWidth",
  studioConversationSplitRatio: "pudding.studioConversationSplitRatio",
} as const;

// 侧栏宽度的默认、最小与最大限制：默认 220px，最小 200px（大于 macOS 顶栏 3 按钮所需 187px，且双段切换器不拥挤）。
export const sessionRailLayout = {
  defaultWidthPx: 220,
  minWidthPx: 200,
  maxWidthPx: 360,
} as const;

export const projectSidebarLayout = {
  defaultWidthPx: 240,
  minWidthPx: 160,
  maxWidthPx: 480,
} as const;

export const chatLayout = {
  minimumContentWidthPx: 380,
  horizontalGutterPx: 40,
} as const;

export const workspaceLayout = {
  defaultLeftGroupRatio: 0.55,
  minChatPx: chatLayout.minimumContentWidthPx + chatLayout.horizontalGutterPx,
  minWorkspacePx: 380,
  drawerBreakpointPx:
    chatLayout.minimumContentWidthPx + chatLayout.horizontalGutterPx + 380,
  drawerWidthPx: 560,
} as const;

export const resizeTargetMinimumSize = {
  coarse: 20,
  fine: 10,
} as const;

export const splitLayout = {
  fallback: { primary: 50, split: 50 },
  closed: { primary: 100, split: 0 },
  minPercent: 20,
  maxPercent: 80,
  minPanePx: 280,
} as const;
