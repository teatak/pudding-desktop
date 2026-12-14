import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, startTransition, useEffect, useRef, useState } from "react";

import { StudioIcon } from "@/components/studio/StudioIcon";
import {
  ArrowLeft,
  Download,
  MessagesSquare,
  RotateCw,
  Settings,
} from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Spinner } from "@/components/Spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAppSearch } from "@/hooks/useAppSearch";
import { useI18n } from "@/i18n";
import {
  type DesktopUpdateState,
  activateDesktopUpdate,
  downloadDesktopUpdate,
  getDesktopUpdateState,
  onDesktopUpdateState,
} from "@/lib/desktopBridge";
import {
  type AppSearch,
  isChatSpaceRoute,
  type RememberedActivityView,
  resolveStudioNavigationRoute,
  routeForActivityView,
  routeForChatSpace,
} from "@/lib/route";
import { cn } from "@/lib/utils";
import { useStudioTabsStore } from "@/state/studioTabsStore";
import { openSettings, useSettingsDialogStore } from "@/state/settingsDialogStore";
import { useClientCapabilities } from "@/lib/clientCapabilities";

type ActivityView = AppSearch["view"];

// 跨顶部空间切换器与侧栏入口共享离开前的路由记忆。
let lastChatRoute: AppSearch = {};
const lastActivityRoutes: Partial<Record<RememberedActivityView, AppSearch>> = {};

function rememberActivityRoute(current: AppSearch) {
  if (current.view === "settings") {
    return;
  }
  const chatRoute = routeForChatSpace(current);
  if (chatRoute) {
    lastChatRoute = chatRoute;
  }
  const remembered = routeForActivityView(current);
  if (remembered?.view && remembered.view !== "settings" && remembered.view !== "assistant") {
    lastActivityRoutes[remembered.view] = remembered;
  }
}

export function useActivityNavigation() {
  const navigate = useNavigate({ from: "/" });
  const search = useAppSearch();
  const lastSelectedStudioItemID = useStudioTabsStore((state) => state.lastSelectedID);

  useEffect(() => {
    rememberActivityRoute(search);
  }, [search]);

  function open(view: ActivityView) {
    if (view === undefined && isChatSpaceRoute(search)) {
      return;
    }
    if (view !== undefined && view === search.view) {
      if (view === "tasks" && search.task) {
        void navigate({ to: "/", search: { view: "tasks" } });
      } else if (view === "projects" && search.project) {
        void navigate({ to: "/", search: { view: "projects" } });
      } else if (view === "plugins" && (search.plugin || search.catalogPlugin)) {
        void navigate({ to: "/", search: { view: "plugins" } });
      }
      return;
    }
    rememberActivityRoute(search);
    void navigate({
      to: "/",
      search: view === undefined
        ? lastChatRoute
        : view === "studio"
          ? resolveStudioNavigationRoute(
              lastActivityRoutes.studio,
              useStudioTabsStore.getState().tabs,
              lastSelectedStudioItemID,
            )
          : view === "tasks" || view === "plugins" || view === "projects"
            ? lastActivityRoutes[view] ?? { view }
            : { view },
    });
  }

  return { search, open };
}

// 侧栏顶部一级空间切换：以「对话 / Studio」图标+文字双段滑动切换器形式呈现，三端与悬停抽屉统一。
export function PrimarySpaceSwitch({ className }: { className?: string }) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const { search, open } = useActivityNavigation();
  const currentSpace: "sessions" | "studio" = search.view === "studio" ? "studio" : "sessions";
  const [pendingSpace, setPendingSpace] = useState<{ from: "sessions" | "studio"; to: "sessions" | "studio" } | null>(null);
  const frameRef = useRef<{ first: number | null; second: number | null }>({ first: null, second: null });

  function cancelScheduledOpen() {
    if (frameRef.current.first !== null) {
      window.cancelAnimationFrame(frameRef.current.first);
      frameRef.current.first = null;
    }
    if (frameRef.current.second !== null) {
      window.cancelAnimationFrame(frameRef.current.second);
      frameRef.current.second = null;
    }
  }

  useEffect(() => cancelScheduledOpen, []);

  useEffect(() => {
    setPendingSpace((current) => (current && current.from !== currentSpace ? null : current));
  }, [currentSpace]);

  if (!capabilities.studio) {
    return null;
  }
  const displayedSpace = pendingSpace && pendingSpace.from === currentSpace ? pendingSpace.to : currentSpace;
  const entries: Array<{
    id: "sessions" | "studio";
    view: ActivityView;
    label: string;
    active: boolean;
    icon: ReactNode;
  }> = [
    {
      id: "sessions",
      view: undefined,
      label: t("mode.chat"),
      active: displayedSpace === "sessions",
      icon: <MessagesSquare />,
    },
    {
      id: "studio",
      view: "studio",
      label: t("studio.title"),
      active: displayedSpace === "studio",
      icon: <StudioIcon />,
    },
  ];
  const activeIndex = Math.max(0, entries.findIndex((entry) => entry.active));

  function handleSelect(entry: (typeof entries)[number]) {
    cancelScheduledOpen();
    if (entry.id === currentSpace) {
      setPendingSpace(null);
      open(entry.view);
      return;
    }
    setPendingSpace({ from: currentSpace, to: entry.id });
    // 先把滑块位移提交到合成器首帧，再低优先级触发重型页面路由切换，避免拖动卡在起点。
    frameRef.current.first = window.requestAnimationFrame(() => {
      frameRef.current.first = null;
      frameRef.current.second = window.requestAnimationFrame(() => {
        frameRef.current.second = null;
        startTransition(() => {
          open(entry.view);
        });
      });
    });
  }

  return (
    <nav
      aria-label={t("rail.navigation")}
      data-activity-entries
      className={cn(
        "pudding-space-switch no-drag-region relative z-30 grid h-8 min-w-0 flex-1 grid-cols-2 items-center rounded-(--rail-radius) bg-foreground/[0.065] p-[3px] dark:bg-white/[0.09]",
        className,
      )}
    >
      <span
        aria-hidden="true"
        data-space-switch-indicator
        className="pointer-events-none absolute inset-y-[3px] left-[3px] rounded-[calc(var(--rail-radius)-3px)] bg-background shadow-[0_1px_2px_oklch(0_0_0/10%)] transition-transform duration-150 ease-out will-change-transform dark:bg-white/[0.17] dark:shadow-[0_1px_2px_oklch(0_0_0/28%)]"
        style={{
          transform: `translateX(${activeIndex * 100}%)`,
          width: `calc((100% - 6px) / ${entries.length})`,
        }}
      />
      {entries.map((entry) => (
        <button
          key={entry.id}
          aria-current={entry.active ? "page" : undefined}
          className={cn(
            "no-drag-region relative z-10 inline-flex h-full min-w-0 items-center justify-center gap-1.5 rounded-[calc(var(--rail-radius)-3px)] px-1.5 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            entry.active
              ? "text-foreground dark:text-white"
              : "text-muted-foreground hover:text-foreground/80 dark:text-white/70 dark:hover:text-white",
          )}
          data-active={entry.active ? "true" : undefined}
          data-primary-space={entry.id}
          type="button"
          onClick={() => handleSelect(entry)}
        >
          {entry.icon}
          <span className="truncate">{entry.label}</span>
        </button>
      ))}
    </nav>
  );
}

// 侧栏底部工具条：左侧放置带文字的「设置」入口，右侧放置更新入口。
export function SidebarUtilityFooter() {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const iconClassName = "size-4";
  const settingsActive = useSettingsDialogStore((state) => state.open);

  if (!capabilities.nativeActions && !capabilities.configuration) {
    return null;
  }

  return (
    <div
      data-sidebar-footer
      className="flex h-11 shrink-0 items-center justify-between gap-2 px-2"
    >
      {capabilities.configuration ? (
        <ShellActionButton
          aria-expanded={settingsActive}
          aria-haspopup="dialog"
          aria-label={t("settings.title")}
          className={cn(
            "h-8 gap-2 rounded-md px-2 text-sm font-medium text-(--rail-item-foreground) hover:bg-(--sidebar-hover-background) hover:text-foreground",
            settingsActive && "bg-(--sidebar-selected-background) text-foreground hover:bg-(--sidebar-selected-background)",
          )}
          data-active={settingsActive ? "true" : undefined}
          data-sidebar-utility="settings"
          size="sm"
          onClick={() => openSettings()}
        >
          <Settings className={cn(iconClassName, "shrink-0")} />
          <span>{t("settings.title")}</span>
        </ShellActionButton>
      ) : null}
      <div className="ml-auto flex items-center gap-0.5">
        {capabilities.nativeActions ? <ActivityUpdateButton tooltipSide="top" /> : null}
      </div>
    </div>
  );
}

export function ActivityUpdateButton({ tooltipSide = "right" }: { tooltipSide?: "top" | "right" } = {}) {
  const { t } = useI18n();
  const [state, setState] = useState<DesktopUpdateState | null>(null);

  useEffect(() => {
    let active = true;
    let receivedEvent = false;
    const unsubscribe = onDesktopUpdateState((next) => {
      if (active) {
        receivedEvent = true;
        setState(next);
      }
    });
    void getDesktopUpdateState().then((next) => {
      if (active && !receivedEvent) {
        setState(next);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const store = state?.source === "store";
  const downloaded = state?.status === "downloaded";

  // Hide the automatic offer-to-download transition too, so the rail cannot
  // flash a download button before the silent download starts.
  if (state?.downloadMode === "automatic" && (state.status === "available" || state.status === "downloading")) {
    return null;
  }

  if (
    state?.status !== "available" &&
    state?.status !== "downloading" &&
    state?.status !== "downloaded" &&
    state?.status !== "preparing" &&
    state?.status !== "installing"
  ) {
    return null;
  }
  const available = state.status === "available";
  const downloading = state.status === "downloading";
  const preparing = state.status === "preparing";
  const installing = state.status === "installing" || preparing;
  const percent = state.percent ?? 0;
  const { version } = state;
  let label: string;
  if (available) {
    label = store ? t("update.storeAvailable") : version ? t("update.available", { version }) : t("update.update");
  } else if (downloading) {
    label = version ? t("update.downloadingVersion", { version, percent }) : t("update.downloading", { percent });
  } else if (preparing) {
    label = t("update.preparing");
  } else if (installing) {
    label = t(store ? "update.storeInstalling" : "update.restarting");
  } else if (store) {
    label = t("update.storeInstall");
  } else {
    label = version ? t("update.restartToVersion", { version }) : t("update.restart");
  }
  const icon = downloading ? (
    <svg
      aria-label={label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent}
      className="size-6 shrink-0 -rotate-90 rounded-full bg-info text-white"
      fill="none"
      role="progressbar"
      stroke="currentColor"
      strokeWidth="1.5"
      viewBox="0 0 24 24"
    >
      <circle className="opacity-20" cx="12" cy="12" r="6.25" />
      <circle
        className="transition-[stroke-dashoffset]"
        cx="12"
        cy="12"
        opacity={percent === 0 ? 0 : 1}
        pathLength="100"
        r="6.25"
        strokeDasharray="100"
        strokeDashoffset={100 - percent}
        strokeLinecap="round"
      />
    </svg>
  ) : (
    <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-info text-white" data-slot="update-icon">
      {installing ? <Spinner className="size-3.5" /> : available ? <Download className="size-4" /> : <RotateCw className="size-4" />}
    </span>
  );
  const trigger = downloading || installing ? (
    <div
      aria-label={label}
      className="flex size-9 items-center justify-center rounded-md text-info"
      role="status"
      tabIndex={0}
    >
      {icon}
    </div>
  ) : (
    <ShellActionButton
      aria-label={label}
      className="pudding-activity-rail-button size-9"
      size="icon"
      onClick={() => void (downloaded ? activateDesktopUpdate() : downloadDesktopUpdate())}
    >
      {icon}
    </ShellActionButton>
  );
  if (store && downloaded) {
    if (tooltipSide === "top") {
      return (
        <Tooltip open>
          <TooltipTrigger asChild>{trigger}</TooltipTrigger>
          <TooltipContent side="top" sideOffset={6} className="pointer-events-none flex items-center gap-2">
            {t("update.storeDownloadedHint")}
          </TooltipContent>
        </Tooltip>
      );
    }
    return (
      <div className="relative">
        {trigger}
        <div
          className="pointer-events-none absolute left-full top-1/2 z-50 ml-1 flex w-max max-w-sm -translate-y-1/2 items-center gap-2 rounded-md bg-foreground px-3 py-1.5 text-xs text-background"
          role="status"
        >
          <ArrowLeft aria-hidden="true" className="size-3.5 shrink-0" />
          {t("update.storeDownloadedHint")}
        </div>
      </div>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent side={tooltipSide} sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
}
