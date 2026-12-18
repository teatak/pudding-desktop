const focusedRailBreakpointPx = 720;

export type CenteredLayoutConstraints = {
  dockedMinimumWidth: number;
  railChatMinimumWidth: number;
  thirdColumnMinimumWidth: number;
};

export type CenteredLayoutPresentation = {
  railResponsiveCollapsed: boolean;
  workspaceOverlay: boolean;
};

export function resolveCenteredLayoutPresentation({
  focused,
  constraints,
  layoutWidth,
  leftGroupRatio,
  workspaceDockRequested,
  workspaceClosing = false,
}: {
  focused: boolean;
  constraints: CenteredLayoutConstraints;
  layoutWidth: number;
  leftGroupRatio: number;
  workspaceDockRequested: boolean;
  // A closing workspace keeps its docked/overlay presentation until it has slid
  // out, while the rail already takes its closed-workspace state and slides back
  // alongside it.
  workspaceClosing?: boolean;
}): CenteredLayoutPresentation {
  // The first measurement is delivered from ResizeObserver after mount. Keep the
  // preferred desktop presentation until then instead of flashing both overlays.
  if (!Number.isFinite(layoutWidth) || layoutWidth <= 0) {
    return {
      railResponsiveCollapsed: false,
      workspaceOverlay: false,
    };
  }

  const {
    dockedMinimumWidth,
    railChatMinimumWidth,
    thirdColumnMinimumWidth,
  } = constraints;

  if (!workspaceDockRequested) {
    return {
      railResponsiveCollapsed: layoutWidth < railChatMinimumWidth,
      workspaceOverlay: false,
    };
  }

  // In focus mode the conversation floats, so the saved split takes no space.
  if (focused) {
    return {
      railResponsiveCollapsed: layoutWidth < focusedRailBreakpointPx,
      workspaceOverlay: false,
    };
  }

  if (layoutWidth < dockedMinimumWidth) {
    return {
      railResponsiveCollapsed: layoutWidth < railChatMinimumWidth,
      workspaceOverlay: true,
    };
  }

  if (workspaceClosing) {
    return {
      railResponsiveCollapsed: layoutWidth < railChatMinimumWidth,
      workspaceOverlay: false,
    };
  }

  // The divider separates the rail and conversation from the workspace.
  const leftGroupWidth = layoutWidth * leftGroupRatio;
  const expandedRailFits =
    layoutWidth >= railChatMinimumWidth + thirdColumnMinimumWidth &&
    leftGroupWidth >= railChatMinimumWidth;
  return {
    railResponsiveCollapsed: !expandedRailFits,
    workspaceOverlay: false,
  };
}
