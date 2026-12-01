import { AssistantTaskSourceBadge } from "@/components/assistant/AssistantTaskSourceBadge";
import {
  type PointerEvent as ReactPointerEvent,
  type TransitionEvent as ReactTransitionEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { Session } from "@/api/client";
import {
  AppContextMenuContent as ContextMenuContent,
  AppDropdownMenuContent as DropdownMenuContent,
} from "@/components/AppMenu";
import {
  Archive,
  Clock3,
  Ellipsis,
  SquareTerminal,
} from "@/components/icons";
import { SessionMenuActions, useSessionMenuGroups, type SessionMenuActionID } from "@/components/SessionMenuActions";
import { Spinner } from "@/components/Spinner";
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { RailIconAction } from "@/components/session-rail/RailIconAction";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHasHoverInput } from "@/hooks/use-hover-input";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { formatRelative } from "@/lib/time";
import { cn } from "@/lib/utils";

type SessionItemProps = {
  session: Session;
  scheduledTaskCount: number;
  selected: boolean;
  running: boolean;
  completed: boolean;
  waitingForReply: boolean;
  archivePending: boolean;
  hasProjects: boolean;
  projectChangePending: boolean;
  suppressInteractiveState: boolean;
  dragging: boolean;
  onSelect: () => void;
  onOpenSplit: () => void;
  onDirectories: () => void;
  onCommandApprovals: () => void;
  onExternalAgents: () => void;
  onAppGrants: () => void;
  onOpenProjectPicker: () => void;
  onPinChange: (pinned: boolean) => void;
  onRemoveProject: () => Promise<void>;
  onArchive: () => void;
  onRename: (title: string) => Promise<void>;
  onPointerDragStart: (clientX: number, clientY: number) => void;
  onPointerDragMove: (clientX: number, clientY: number) => void;
  onPointerDragEnd: (clientX: number, clientY: number) => void;
  onPointerDragCancel: () => void;
};

function updateTitleMask(event: ReactTransitionEvent<HTMLSpanElement>) {
  if (event.nativeEvent.propertyName === "transform") {
    event.currentTarget.toggleAttribute("data-session-title-scrolling", event.type === "transitionstart");
  }
}

export function SessionItem({
  session,
  scheduledTaskCount,
  selected,
  running,
  completed,
  waitingForReply,
  archivePending,
  hasProjects,
  projectChangePending,
  suppressInteractiveState,
  dragging,
  onSelect,
  onOpenSplit,
  onDirectories,
  onCommandApprovals,
  onExternalAgents,
  onAppGrants,
  onOpenProjectPicker,
  onPinChange,
  onRemoveProject,
  onArchive,
  onRename,
  onPointerDragStart,
  onPointerDragMove,
  onPointerDragEnd,
  onPointerDragCancel,
}: SessionItemProps) {
  const { t, locale } = useI18n();
  const capabilities = useClientCapabilities();
  const actionsAlwaysVisible = !useHasHoverInput();
  const [openMenu, setOpenMenu] = useState<"dropdown" | "context" | null>(null);
  const actionsOpen = openMenu !== null;
  const revealActions = capabilities.sessionManagement && !actionsAlwaysVisible && !suppressInteractiveState;
  const actionVisibility = cn(
    (actionsAlwaysVisible || actionsOpen) && "opacity-100",
    revealActions && "group-focus-within/menu-item:opacity-100 group-hover/menu-item:opacity-100",
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.title);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const title = session.title || t("session.untitled");
  const titleRef = useRef<HTMLSpanElement>(null);
  const [titleHovered, setTitleHovered] = useState(false);
  const [titleFocused, setTitleFocused] = useState(false);
  const revealTitle = (titleHovered || titleFocused) && !editing && !dragging && !suppressInteractiveState;
  const scheduledTaskLabel = t("schedule.sessionCount").replace("{count}", String(scheduledTaskCount));
  const inputRef = useRef<HTMLInputElement>(null);
  const browserMenuCommandRef = useRef<SessionMenuActionID | null>(null);
  const pointerDragRef = useRef<{
    pointerID: number;
    startX: number;
    startY: number;
    dragging: boolean;
    cleanup?: () => void;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const menuGroups = useSessionMenuGroups({
    session, surface: "sidebar", running, hasProjects, projectChangePending, archivePending,
  });

  useLayoutEffect(() => {
    const text = titleRef.current;
    const viewport = text?.parentElement;
    if (!revealTitle || !text || !viewport) return;

    const measure = () => {
      const overflow = Math.max(0, text.scrollWidth - viewport.clientWidth);
      text.style.setProperty("--session-title-overflow", String(overflow));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(text);
    return () => observer.disconnect();
  }, [revealTitle]);

  useEffect(() => {
    if (!editing) {
      setDraft(session.title);
    }
  }, [editing, session.title]);

  useEffect(() => {
    if (!editing) {
      return;
    }
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  function selectSession() {
    onSelect();
  }

  function startEditing() {
    if (!capabilities.sessionManagement) return;
    setTitleHovered(false);
    setTitleFocused(false);
    setDraft(session.title);
    setEditing(true);
  }

  function runSessionMenuCommand(command: SessionMenuActionID) {
    if (!capabilities.sessionManagement) return;
    if ((command === "directories" || command === "command-approvals" || command === "app-grants") && !capabilities.configuration) return;
    switch (command) {
      case "archive":
        onArchive();
        return;
      case "move-project":
        onOpenProjectPicker();
        return;
      case "remove-project":
        void onRemoveProject().catch(() => undefined);
        return;
      case "toggle-pin":
        onPinChange(!session.pinned);
        return;
      case "open-split":
        onOpenSplit();
        return;
      case "rename":
        startEditing();
        return;
      case "directories":
        onDirectories();
        return;
      case "command-approvals":
        onCommandApprovals();
        return;
      case "external-agents":
        onExternalAgents();
        return;
      case "app-grants":
        onAppGrants();
    }
  }

  function flushBrowserMenuCommand() {
    const command = browserMenuCommandRef.current;
    browserMenuCommandRef.current = null;
    if (command) {
      runSessionMenuCommand(command);
    }
  }

  function setMenuOpen(surface: "dropdown" | "context", open: boolean) {
    setOpenMenu((current) => open ? surface : current === surface ? null : current);
  }

  function actionsButton() {
    return (
      <RailIconAction
        data-sidebar-session-menu={session.id}
        aria-expanded={actionsOpen}
        aria-haspopup="menu"
        aria-label={t("session.actions")}
        className={cn(
          "absolute inset-y-0 right-8 my-auto text-muted-foreground",
          actionVisibility,
        )}
        data-state={actionsOpen ? "open" : "closed"}
        type="button"
      >
        <Ellipsis className="size-3.5!" />
      </RailIconAction>
    );
  }

  function cancelEditing() {
    if (savingRef.current) return;
    setDraft(session.title);
    setEditing(false);
  }

  async function saveEditing() {
    if (!capabilities.sessionManagement || savingRef.current) return;
    const nextTitle = draft.trim();
    if (!nextTitle || nextTitle === session.title) {
      cancelEditing();
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      await onRename(nextTitle);
      setEditing(false);
    } catch {
      // The mutation reports the failure; keep the draft available for retry.
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!capabilities.sessionManagement || event.button !== 0 || event.pointerType === "touch") {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    pointerDragRef.current = {
      pointerID: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerID !== event.pointerId) {
      return;
    }
    const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (!drag.dragging && distance < 6) {
      return;
    }
    if (!drag.dragging) {
      drag.dragging = true;
      bindWindowPointerDrag(event.pointerId);
      event.currentTarget.setPointerCapture(event.pointerId);
      onPointerDragStart(event.clientX, event.clientY);
    }
    event.preventDefault();
    onPointerDragMove(event.clientX, event.clientY);
  }

  function finishPointerDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerID !== event.pointerId) {
      return;
    }
    pointerDragRef.current = null;
    drag.cleanup?.();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!drag.dragging) {
      return;
    }
    event.preventDefault();
    suppressClickRef.current = true;
    onPointerDragEnd(event.clientX, event.clientY);
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);
  }

  function cancelPointerDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerID !== event.pointerId) {
      return;
    }
    pointerDragRef.current = null;
    drag.cleanup?.();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onPointerDragCancel();
  }

  function releasePointerFocus(event: ReactPointerEvent<HTMLButtonElement>) {
    setTitleHovered(false);
    if (document.activeElement === event.currentTarget && !event.currentTarget.matches(":focus-visible")) {
      event.currentTarget.blur();
    }
  }

  function bindWindowPointerDrag(pointerID: number) {
    const drag = pointerDragRef.current;
    if (!drag || drag.cleanup) {
      return;
    }
    const handleMove = (event: PointerEvent) => {
      if (event.pointerId !== pointerID || !pointerDragRef.current?.dragging) {
        return;
      }
      event.preventDefault();
      onPointerDragMove(event.clientX, event.clientY);
    };
    const handleEnd = (event: PointerEvent) => {
      const current = pointerDragRef.current;
      if (event.pointerId !== pointerID || !current) {
        return;
      }
      pointerDragRef.current = null;
      current.cleanup?.();
      if (current.dragging) {
        event.preventDefault();
        suppressClickRef.current = true;
        onPointerDragEnd(event.clientX, event.clientY);
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
      } else {
        onPointerDragCancel();
      }
    };
    drag.cleanup = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleEnd);
      window.removeEventListener("pointercancel", handleEnd);
    };
    window.addEventListener("pointermove", handleMove, { passive: false });
    window.addEventListener("pointerup", handleEnd);
    window.addEventListener("pointercancel", handleEnd);
  }

  const sessionItem = (
    <SidebarMenuItem
      className={cn(
        "transition-opacity",
        !editing && "grid grid-cols-[auto_minmax(0,1fr)_auto] items-center",
        suppressInteractiveState && "pointer-events-none",
        dragging && "opacity-40",
      )}
      data-session-dragging={dragging || undefined}
    >
      {editing ? (
        <SidebarMenuButton asChild className="h-[30px] px-2 py-1" isActive>
          <div className="cursor-text">
            <span aria-hidden="true" className="w-4 shrink-0" />
            <Input
              ref={inputRef}
              aria-label={t("session.rename")}
              className="h-5 min-w-0 flex-1 rounded-none border-0 bg-transparent px-0 py-0 text-sm shadow-none ring-0 focus-visible:border-0 focus-visible:ring-0 md:text-sm dark:bg-transparent"
              placeholder={t("session.untitled")}
              value={draft}
              readOnly={saving}
              aria-busy={saving}
              onBlur={() => { void saveEditing(); }}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void saveEditing();
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  cancelEditing();
                }
              }}
            />
          </div>
        </SidebarMenuButton>
      ) : (
        <SidebarMenuButton
          data-slot="sidebar-menu-button"
          asChild
          className={cn(
            "col-span-full row-start-1 grid h-[30px] grid-cols-subgrid px-2 py-1 focus-visible:bg-sidebar-accent focus-visible:text-sidebar-accent-foreground focus-visible:ring-inset",
            suppressInteractiveState
              ? "hover:bg-transparent hover:text-sidebar-foreground active:bg-transparent active:text-sidebar-foreground"
              : "group-hover/menu-item:bg-sidebar-accent group-hover/menu-item:text-sidebar-accent-foreground group-focus-within/menu-item:bg-sidebar-accent group-focus-within/menu-item:text-sidebar-accent-foreground",
            actionsOpen && !selected && "bg-sidebar-accent text-sidebar-accent-foreground",
          )}
          isActive={selected}
        >
          <button
            data-rail-session-action
            data-session-item-id={session.id}
            data-session-id={session.id}
            type="button"
            onFocus={(event) => setTitleFocused(event.currentTarget.matches(":focus-visible"))}
            onBlur={() => setTitleFocused(false)}
            onPointerEnter={(event) => setTitleHovered(event.pointerType !== "touch")}
            onClick={(event) => {
              if (suppressClickRef.current) {
                event.preventDefault();
                event.stopPropagation();
                return;
              }
              selectSession();
            }}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              startEditing();
            }}
            onPointerCancel={cancelPointerDrag}
            onPointerDown={handlePointerDown}
            onPointerLeave={releasePointerFocus}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointerDrag}
          >
            {/* 标题前的 16px 位：有定时任务时放时钟标记，否则留空，标题左缘始终与画布项名称对齐。 */}
            {session.assistantTaskActive ? <AssistantTaskSourceBadge iconOnly /> : scheduledTaskCount > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    role="img"
                    aria-label={scheduledTaskLabel}
                    className="flex size-4 shrink-0 items-center justify-center text-muted-foreground/50"
                  >
                    <Clock3 className="size-3.5!" aria-hidden="true" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{scheduledTaskLabel}</TooltipContent>
              </Tooltip>
            ) : (
              <span aria-hidden="true" className="w-4 shrink-0" />
            )}
            <span
              className="min-w-0 overflow-hidden font-medium"
              onTransitionStart={updateTitleMask}
              onTransitionEnd={updateTitleMask}
              onTransitionCancel={updateTitleMask}
            >
              <span ref={titleRef} className="pudding-session-title block w-max max-w-full truncate" data-reveal={revealTitle || undefined}>
                {title}
              </span>
            </span>
          </button>
        </SidebarMenuButton>
      )}
      {!editing ? (
        <>
          <SidebarMenuBadge
            className={cn(
              "static col-start-3 row-start-1 min-w-0 px-0 text-[11px] font-normal text-sidebar-foreground/32! peer-hover/menu-button:text-sidebar-foreground/45! peer-data-active/menu-button:text-sidebar-foreground/45!",
              capabilities.sessionManagement && actionsAlwaysVisible ? "mr-16" : "mr-2",
              revealActions && "group-focus-within/menu-item:w-12 group-focus-within/menu-item:opacity-0 group-hover/menu-item:w-12 group-hover/menu-item:opacity-0",
              actionsOpen && !actionsAlwaysVisible && "w-12",
              actionsOpen && "opacity-0",
            )}
          >
            {waitingForReply ? (
              <span data-session-attention="waiting" aria-label={t("notification.attentionRequired")} className="size-2 rounded-full bg-warning" />
            ) : running ? (
              <span aria-label={t("session.processing")} className="flex items-center justify-center">
                <Spinner className="size-3" />
              </span>
            ) : session.backgroundProcessCount > 0 ? (
              <span
                aria-label={t("session.backgroundTasks").replace("{count}", String(session.backgroundProcessCount))}
                className="flex items-center gap-1 whitespace-nowrap"
              >
                <SquareTerminal className="size-3" />
                <span className="tabular-nums">{session.backgroundProcessCount}</span>
              </span>
            ) : completed ? (
              <span aria-label={t("session.completed")} className="size-2 rounded-full bg-success" />
            ) : (
              formatRelative(session.lastActivityAt || session.createdAt, locale)
            )}
          </SidebarMenuBadge>
          {capabilities.sessionManagement ? <><DropdownMenu open={openMenu === "dropdown"} onOpenChange={(open) => setMenuOpen("dropdown", open)}>
            <DropdownMenuTrigger asChild>{actionsButton()}</DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                flushBrowserMenuCommand();
              }}
            >
              <SessionMenuActions sessionID={session.id} groups={menuGroups} onSelect={(id) => { browserMenuCommandRef.current = id; }} />
            </DropdownMenuContent>
          </DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <RailIconAction
                aria-label={t("session.archive")}
                className={cn(
                  "absolute inset-y-0 right-1 my-auto text-muted-foreground",
                  actionVisibility,
                )}
                disabled={archivePending}
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onArchive();
                }}
              >
                <Archive className="size-3.5!" />
              </RailIconAction>
            </TooltipTrigger>
            <TooltipContent side="right" sideOffset={4}>
              {t("session.archive")}
            </TooltipContent>
          </Tooltip></> : null}
        </>
      ) : null}
    </SidebarMenuItem>
  );

  if (!capabilities.sessionManagement) return sessionItem;
  return (
    <ContextMenu open={openMenu === "context"} onOpenChange={(open) => setMenuOpen("context", open)}>
      <ContextMenuTrigger asChild>{sessionItem}</ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          flushBrowserMenuCommand();
        }}
      >
        <SessionMenuActions sessionID={session.id} groups={menuGroups} context onSelect={(id) => { browserMenuCommandRef.current = id; }} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
