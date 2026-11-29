import { useSyncExternalStore, type CSSProperties, type TransitionEvent } from "react";
import { layoutStorageKeys, sessionRailLayout } from "@/lib/layoutConstants";
import { readPanelPixelSize, savePanelPixelSize } from "@/lib/panelLayout";
import { clampSidebarWidth } from "@/lib/sidebarLayout";

// 用户偏好持久化；响应式折叠由 App 根据「左栏 + Chat」区域宽度派生。
// 响应式折叠时侧栏以覆盖层从左侧打开，drawerOpen 只在这种形态下有效。
// animating 由用户开合与工作区收起置位：滑动动画期间保留侧栏 DOM，动画结束由 finishRailAnimation 清除；
// 窗口缩放、切换会话等其他响应式变化瞬时生效。
const KEY = "pudding.railCollapsed";

let pref = localStorage.getItem(KEY) === "1";
let responsiveCollapsed = false;
let drawerOpen = false;
let animating = false;
let suppressHoverUntilLeave = false;
let drawerOpenedByHover = false;
let drawerCloseTimer: ReturnType<typeof setTimeout> | null = null;
let preferredWidth = readPanelPixelSize(layoutStorageKeys.sessionRailWidth, sessionRailLayout.defaultWidthPx, sessionRailLayout.minWidthPx, sessionRailLayout.maxWidthPx);
const listeners = new Set<() => void>();

function clearDrawerCloseTimer() {
  if (drawerCloseTimer !== null) {
    clearTimeout(drawerCloseTimer);
    drawerCloseTimer = null;
  }
}

function notify() {
  listeners.forEach((listener) => listener());
}

export function setRailWidth(width: number) {
  const next = clampSidebarWidth(width);
  if (preferredWidth === next) return;
  preferredWidth = next;
  notify();
}

export function saveRailWidth() {
  savePanelPixelSize(layoutStorageKeys.sessionRailWidth, preferredWidth);
}

export function useRailWidth() {
  return useSyncExternalStore(subscribe, () => preferredWidth, () => preferredWidth);
}

export function setRailCollapsed(next: boolean) {
  clearDrawerCloseTimer();
  pref = next;
  drawerOpen = false;
  drawerOpenedByHover = false;
  suppressHoverUntilLeave = next;
  localStorage.setItem(KEY, next ? "1" : "0");
  notify();
}

export function getRailCollapsedPreference() {
  return pref;
}

// animate 只用于工作区收起：侧栏与工作区同步滑回。其余变化瞬时生效，并打断进行中的滑动；
// 用户已收起侧栏时可见宽度不变，没有过渡需要收尾，不置位。
export function setRailResponsiveCollapsed(next: boolean, animate = false) {
  if (responsiveCollapsed === next) {
    return;
  }
  clearDrawerCloseTimer();
  responsiveCollapsed = next;
  animating = animate && !pref;
  drawerOpenedByHover = false;
  if (!next) {
    drawerOpen = false;
  }
  notify();
}

export function setRailDrawerOpen(next: boolean) {
  clearDrawerCloseTimer();
  if (drawerOpen === next) {
    return;
  }
  drawerOpen = next;
  drawerOpenedByHover = false;
  if (!next && responsiveCollapsed) {
    suppressHoverUntilLeave = true;
  }
  notify();
}

export function cancelRailDrawerClose() {
  clearDrawerCloseTimer();
}

export function openRailDrawerOnHover() {
  clearDrawerCloseTimer();
  if (suppressHoverUntilLeave || (!pref && !responsiveCollapsed) || animating || drawerOpen) {
    return;
  }
  drawerOpen = true;
  drawerOpenedByHover = true;
  notify();
}

export function handleRailToggleMouseLeave(shouldScheduleClose = false) {
  suppressHoverUntilLeave = false;
  if (shouldScheduleClose) {
    scheduleRailDrawerClose();
  }
}

export function scheduleRailDrawerClose() {
  clearDrawerCloseTimer();
  if (!drawerOpen || !drawerOpenedByHover) {
    return;
  }
  drawerCloseTimer = setTimeout(() => {
    drawerCloseTimer = null;
    if (
      typeof document !== "undefined" &&
      (document.querySelector('[role="menu"]') ||
        document.querySelector('[data-session-rail-drawer] [aria-haspopup="menu"][aria-expanded="true"]'))
    ) {
      return;
    }
    if (drawerOpen && drawerOpenedByHover) {
      drawerOpen = false;
      drawerOpenedByHover = false;
      notify();
    }
  }, 120);
}

// 侧栏开关：窗口够宽时瞬时切换收起偏好（无宽度过渡动画），被响应式收起时开合覆盖层。
export function toggleRail() {
  clearDrawerCloseTimer();
  if (responsiveCollapsed) {
    if (drawerOpen && drawerOpenedByHover) {
      drawerOpenedByHover = false;
      notify();
      return;
    }
    setRailDrawerOpen(!drawerOpen);
    return;
  }
  drawerOpen = false;
  drawerOpenedByHover = false;
  animating = false;
  setRailCollapsed(!pref);
}

export function finishRailAnimation() {
  if (!animating) {
    return;
  }
  animating = false;
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRailCollapsed() {
  const preferredCollapsed = useSyncExternalStore(
    subscribe,
    () => pref,
    () => pref,
  );
  const forcedCollapsed = useSyncExternalStore(
    subscribe,
    () => responsiveCollapsed,
    () => responsiveCollapsed,
  );
  return preferredCollapsed || forcedCollapsed;
}

export function useRailResponsiveCollapsed() {
  return useSyncExternalStore(
    subscribe,
    () => responsiveCollapsed,
    () => responsiveCollapsed,
  );
}

export function useRailAnimating() {
  return useSyncExternalStore(
    subscribe,
    () => animating,
    () => animating,
  );
}

// 放在同时包含侧栏与对话列的布局容器上：--shell-sidebar-width 驱动侧栏宽度和对话列宽度公式，
// 仅在用户开合时过渡，过渡结束（或被取消）后收尾。
export function useSidebarWidthProps(expandedWidthPx: number) {
  const collapsed = useRailCollapsed();
  const animatingNow = useRailAnimating();
  const finish = (event: TransitionEvent<HTMLElement>) => {
    if (event.target === event.currentTarget && event.propertyName === "--shell-sidebar-width") {
      finishRailAnimation();
    }
  };
  return {
    "data-sidebar-animating": animatingNow || undefined,
    style: {
      "--shell-sidebar-width": collapsed ? "0px" : `${expandedWidthPx}px`,
      "--shell-sidebar-expanded-width": `${expandedWidthPx}px`,
    } as CSSProperties,
    onTransitionCancel: finish,
    onTransitionEnd: finish,
  };
}

export function useRailDrawerOpen() {
  return useSyncExternalStore(
    subscribe,
    () => drawerOpen,
    () => drawerOpen,
  );
}
