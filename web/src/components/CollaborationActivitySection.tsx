import { useRevealSessionWorkspace } from "@/hooks/useSessionWorkspacePresentation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/lib/notifications";

import { setSubtaskArchived, stopCollaboration } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Archive, ArrowLeft, History, RotateCcw, ChevronDown, ChevronUp, Square } from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import { ActivityHeading, ActivityMore, activityPreviewCount } from "@/components/ActivityGroup";
import { Spinner } from "@/components/Spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ChildSession } from "@/contracts/api";
import { useI18n } from "@/i18n";
import { getSessionAvatarMeta } from "@/lib/sessionAvatar";
import { cn } from "@/lib/utils";
import { dismissInputFlow, useInputFlowStore } from "@/state/inputFlowStore";
import { childWorkspaceTabKey, openWorkspaceTab } from "@/state/workspaceStore";

function CollaborationAvatarStack({
  children,
}: {
  children: ChildSession[];
}) {
  const maxAvatars = 5;
  const displayed = children.slice(0, maxAvatars);
  const remaining = children.length - maxAvatars;

  return (
    <div aria-hidden="true" className="flex items-center -space-x-1.5 overflow-hidden py-0.5 pl-0.5">
      {displayed.map((child) => {
        const { Icon, theme } = getSessionAvatarMeta(child.session.id);

        return (
          <span
            key={child.session.id}
            className={cn(
              "relative flex size-6 shrink-0 items-center justify-center rounded-full ring-2 ring-background",
              theme.bgClass,
              theme.textClass,
            )}
          >
            <Icon className="size-3.5" />
            {child.status === "running" ? (
              <span className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full bg-primary ring-1 ring-background animate-pulse" />
            ) : null}
          </span>
        );
      })}
      {remaining > 0 ? (
        <span
          className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background"
        >
          +{remaining}
        </span>
      ) : null}
    </div>
  );
}

export function CollaborationActivitySection({
  children: allChildren,
  sessionID,
  token,
  presentation,
  searching = false,
}: {
  children: ChildSession[];
  sessionID: string;
  token: string;
  presentation: "rail" | "overview";
  searching?: boolean;
}) {
  const { t } = useI18n();
  const revealWorkspace = useRevealSessionWorkspace(sessionID);
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const archivedChildren = allChildren.filter((child) => child.archivedAt);
  const children = showArchived ? archivedChildren : allChildren.filter((child) => !child.archivedAt);
  const queryClient = useQueryClient();
  const archive = useMutation({
    mutationFn: ({ childID, archived }: { childID?: string; archived: boolean }) => setSubtaskArchived(token, sessionID, childID, archived),
    onSuccess: (result) => {
      queryClient.setQueryData(queryKeys.children(sessionID), result);
      void queryClient.invalidateQueries({ queryKey: queryKeys.children(sessionID) });
    },
    onError: () => {
      toast.error(t("collaboration.archiveFailed"));
      void queryClient.invalidateQueries({ queryKey: queryKeys.children(sessionID) });
    },
  });
  const inputRequests = useInputFlowStore((state) => state.requests);
  const waitingInputIDs = new Set(inputRequests.map((request) => request.sessionID));
  const stop = useMutation({
    mutationFn: async () => {
      const requests = useInputFlowStore.getState().requests.filter(
        (request) => allChildren.some((child) => child.session.id === request.sessionID),
      );
      await stopCollaboration(token, sessionID);
      return requests;
    },
    onSuccess: (requests) => {
      requests.forEach(dismissInputFlow);
      void queryClient.invalidateQueries({ queryKey: queryKeys.children(sessionID) });
    },
    onError: () => toast.error(t("collaboration.stopFailed")),
  });
  const approvals = children.reduce((total, child) => total + child.pendingApprovals, 0);
  const inputCount = children.filter((child) => child.pendingUserInputs > 0 || waitingInputIDs.has(child.session.id)).length;
  const busy = allChildren.some((child) => child.status === "running" || child.status === "queued" || child.session.backgroundProcessCount > 0);
  const done = children.filter((child) => child.status === "completed").length;
  const count = showArchived
    ? t("collaboration.archivedCount").replace("{count}", String(children.length))
    : t("collaboration.count").replace("{done}", String(done)).replace("{total}", String(children.length));
  const attention = [
    approvals ? t("collaboration.approvalCount").replace("{count}", String(approvals)) : "",
    inputCount ? t("collaboration.inputCount").replace("{count}", String(inputCount)) : "",
  ].filter(Boolean).join(" · ");
  const summary = [count, attention].filter(Boolean).join(" · ");
  const restingCompleted = (child: ChildSession) => child.status === "completed"
    && !child.pendingApprovals
    && !waitingInputIDs.has(child.session.id)
    && !child.pendingUserInputs
    && child.session.backgroundProcessCount === 0;
  const restingCompletedCount = children.filter(restingCompleted).length;
  const collapsible = presentation === "overview" && !searching && (showArchived ? children.length > 0 : restingCompletedCount > 3);
  const rank = (child: ChildSession) => child.pendingApprovals || child.pendingUserInputs || waitingInputIDs.has(child.session.id)
    ? 0 : child.status === "running" || child.status === "queued" ? 1 : 2;
  const ordered = [...children].sort((a, b) => rank(a) - rank(b));
  const visibleChildren = presentation === "rail"
    ? ordered.slice(0, expanded ? children.length : activityPreviewCount)
    : collapsible && !expanded
    ? (showArchived ? [] : ordered.filter((child) => !restingCompleted(child)))
    : ordered;

  const listRef = useRef<HTMLOListElement>(null);
  const [canScrollUp, setCanScrollUp] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    setHasOverflow(el.scrollHeight > el.clientHeight + 2);
    setCanScrollUp(el.scrollTop > 2);
    setCanScrollDown(el.scrollTop + el.clientHeight < el.scrollHeight - 2);
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    updateScrollState();
    const ro = new ResizeObserver(updateScrollState);
    ro.observe(el);
    return () => ro.disconnect();
  }, [visibleChildren.length, updateScrollState]);

  const maskStyle = useMemo(() => {
    if (presentation === "overview" || !hasOverflow) return undefined;
    if (canScrollUp && canScrollDown) {
      return {
        maskImage: "linear-gradient(to bottom, transparent 0px, black 24px, black calc(100% - 24px), transparent 100%)",
        WebkitMaskImage: "linear-gradient(to bottom, transparent 0px, black 24px, black calc(100% - 24px), transparent 100%)",
      };
    }
    if (canScrollUp) {
      return {
        maskImage: "linear-gradient(to bottom, transparent 0px, black 24px, black 100%)",
        WebkitMaskImage: "linear-gradient(to bottom, transparent 0px, black 24px, black 100%)",
      };
    }
    if (canScrollDown) {
      return {
        maskImage: "linear-gradient(to bottom, black 0px, black calc(100% - 24px), transparent 100%)",
        WebkitMaskImage: "linear-gradient(to bottom, black 0px, black calc(100% - 24px), transparent 100%)",
      };
    }
    return undefined;
  }, [presentation, hasOverflow, canScrollUp, canScrollDown]);

  if (!allChildren.length) return null;
  if (presentation !== "overview" && !children.length) return null;

  const archiveAction = (child: ChildSession, className?: string) => child.archivedAt || child.canArchive ? (
    <span className={cn("flex shrink-0", className)}>
      <Tooltip>
        <TooltipTrigger asChild>
          <ShellActionButton
            size="icon-sm"
            className="shrink-0 text-muted-foreground"
            aria-label={`${t(child.archivedAt ? "collaboration.restore" : "collaboration.archive")} · ${child.taskTitle}`}
            aria-busy={archive.isPending && archive.variables?.childID === child.session.id}
            disabled={archive.isPending}
            onClick={() => archive.mutate({ childID: child.session.id, archived: !child.archivedAt })}
          >
            {archive.isPending && archive.variables?.childID === child.session.id
              ? <Spinner className="size-3.5" />
              : child.archivedAt ? <RotateCcw className="size-3.5" /> : <Archive className="size-3.5" />}
          </ShellActionButton>
        </TooltipTrigger>
        <TooltipContent>{t(child.archivedAt ? "collaboration.restore" : "collaboration.archive")}</TooltipContent>
      </Tooltip>
    </span>
  ) : null;

  const archivedLabel = t(showArchived ? "collaboration.hideArchived" : "collaboration.showArchived").replace("{count}", String(archivedChildren.length));
  const archiveControls = <>
    {!searching && !showArchived && children.some((child) => child.canArchive) ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <ShellActionButton size="icon-xs" className="text-muted-foreground" disabled={archive.isPending}
            aria-label={t("collaboration.archiveCompleted")}
            onClick={() => archive.mutate({ archived: true })}>
            <Archive className="size-3.5" />
          </ShellActionButton>
        </TooltipTrigger>
        <TooltipContent>{t("collaboration.archiveCompleted")}</TooltipContent>
      </Tooltip>
    ) : null}
    {archivedChildren.length || showArchived ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <ShellActionButton size={showArchived ? "icon-xs" : "xs"}
            className="text-muted-foreground" aria-pressed={showArchived} aria-label={archivedLabel}
            onClick={() => setShowArchived((value) => !value)}>
            {showArchived ? <ArrowLeft className="size-3.5" /> : <History className="size-3.5" />}
            {!showArchived ? <span className="text-[11px] tabular-nums">{archivedChildren.length}</span> : null}
          </ShellActionButton>
        </TooltipTrigger>
        <TooltipContent>{archivedLabel}</TooltipContent>
      </Tooltip>
    ) : null}
  </>;

  return <section
    aria-label={`${t("collaboration.title")} · ${summary}`}
    data-collaboration-progress={sessionID}
    className="flex shrink-0 min-w-0 flex-col"
  >
    <div className={cn("shrink-0", presentation === "overview" && visibleChildren.length > 0 && "pb-2.5")}>
      {presentation === "overview" ? (
        <div className="flex min-h-8 w-full items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="shrink-0 text-sm font-medium">{t(showArchived ? "collaboration.archivedTitle" : "collaboration.title")}</h2>
            {collapsible ? (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={t(showArchived
                  ? (expanded ? "collaboration.collapseArchived" : "collaboration.expandArchived")
                  : (expanded ? "collaboration.hideCompleted" : "collaboration.showCompleted"))}
                className="group/collab-toggle flex min-w-0 cursor-default select-none items-center gap-1 overflow-hidden rounded-full py-0.5 pl-0.5 pr-2 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-1 focus-visible:ring-ring dark:hover:bg-muted/40"
                onClick={() => setExpanded((value) => !value)}
              >
                <div className="hidden @min-[24rem]:block">
                  <CollaborationAvatarStack children={children} />
                </div>
                <span className="text-muted-foreground transition-colors group-hover/collab-toggle:text-foreground">
                  {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                </span>
              </button>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {showArchived || children.length > 0 ? (
              <span className="rounded-full bg-muted/60 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                {count}
              </span>
            ) : null}
            {archiveControls}
            {busy && !searching ? <Tooltip>
              <TooltipTrigger asChild>
                <ShellActionButton
                  size="icon"
                  className="size-6 cursor-default rounded-md text-muted-foreground hover:text-foreground"
                  aria-label={t("collaboration.stop")}
                  disabled={stop.isPending}
                  onClick={() => stop.mutate()}
                >
                  {stop.isPending ? <Spinner className="size-3" /> : <Square aria-hidden="true" className="size-3! fill-current" />}
                </ShellActionButton>
              </TooltipTrigger>
              <TooltipContent>{t("collaboration.stop")}</TooltipContent>
            </Tooltip> : null}
          </div>
        </div>
      ) : (
        <div className="mx-1.5 flex items-center">
          <h2 className="flex min-w-0 flex-1">
            <ActivityHeading title={t("collaboration.title")} count={count} open={open} onToggle={() => setOpen(!open)} />
          </h2>
          <div className="flex shrink-0 items-center gap-1.5">
            {busy ? <Tooltip>
              <TooltipTrigger asChild>
                <ShellActionButton
                  size="icon"
                  className="size-6 cursor-default rounded-md text-muted-foreground hover:text-foreground"
                  aria-label={t("collaboration.stop")}
                  disabled={stop.isPending}
                  onClick={() => stop.mutate()}
                >
                  {stop.isPending ? <Spinner className="size-3" /> : <Square aria-hidden="true" className="size-3! fill-current" />}
                </ShellActionButton>
              </TooltipTrigger>
              <TooltipContent>{t("collaboration.stop")}</TooltipContent>
            </Tooltip> : null}
          </div>
        </div>
      )}
      {attention ? <p className={cn("mt-1 text-[11px] text-warning", presentation === "rail" && "px-4")}>{attention}</p> : null}
    </div>
    {!children.length && showArchived ? <p className="px-2 pb-2 text-xs text-muted-foreground">{t("collaboration.archivesEmpty")}</p> : null}
    {visibleChildren.length > 0 ? (
      <div hidden={presentation === "rail" && !open} className={cn(presentation === "rail" && "pt-0.5")}>
        {visibleChildren.length > 0 ? (
          <ol
            ref={listRef}
            style={maskStyle}
            onScroll={presentation !== "overview" ? updateScrollState : undefined}
            className={cn(
              presentation === "overview"
                ? "grid grid-cols-1 gap-2.5 @min-[32rem]:grid-cols-2"
                : "flex max-h-64 flex-col gap-0.5 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            )}
          >
            {visibleChildren.map((child) => {
              const { Icon: ChildIcon, theme: childTheme } = getSessionAvatarMeta(child.session.id);
              const needsAttention = child.pendingApprovals > 0 || child.pendingUserInputs > 0 || waitingInputIDs.has(child.session.id);
              const status = child.pendingApprovals ? "pendingApproval" : (child.pendingUserInputs > 0 || waitingInputIDs.has(child.session.id)) ? "pendingInput" : child.status;
              const statusLabel = t(`collaboration.${status}`);
              const statusClass = needsAttention ? "text-warning" : child.status === "failed" ? "text-destructive" : "text-muted-foreground";
              const title = child.taskTitle || t("collaboration.task");
              const openLabel = `${t("collaboration.openConversation")} · ${title} · ${statusLabel}`;
              const isCompleted = child.status === "completed" && !needsAttention;
              const subtitle = isCompleted
                ? (child.summary && child.summary !== title ? child.summary : statusLabel)
                : statusLabel;
              const onOpen = () => revealWorkspace(() => openWorkspaceTab(sessionID, childWorkspaceTabKey(child.session.id)));
              if (presentation === "overview") {
                return (
                  <li key={child.session.id} className="group/subtask flex min-w-0 items-center rounded-lg border border-border/50 bg-muted/20 transition-colors hover:border-border/80 hover:bg-accent/40">
                    <button
                      type="button"
                      aria-label={openLabel}
                      data-child-session-id={child.session.id}
                      onClick={onOpen}
                      className="flex h-auto min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-3 py-2.5 text-left cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className={cn(
                        "relative flex shrink-0 items-center justify-center size-7 rounded-md",
                        childTheme.bgClass,
                        childTheme.textClass,
                      )}>
                        <ChildIcon aria-hidden="true" className="size-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-[13px] leading-tight">{title}</span>
                        <span className={cn("flex items-center gap-1.5 text-[11px] mt-0.5 leading-tight", statusClass)}>
                          {child.status === "running" && !needsAttention ? <Spinner className="size-3 shrink-0" /> : null}
                          <span className="truncate">{subtitle}</span>
                        </span>
                      </span>
                    </button>
                    {archiveAction(child, "mr-2 opacity-0 pointer-events-none transition-opacity group-hover/subtask:opacity-100 group-hover/subtask:pointer-events-auto group-focus-within/subtask:opacity-100 group-focus-within/subtask:pointer-events-auto [@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto")}
                  </li>
                );
              }

              const row = (
              <ShellActionButton
                aria-label={openLabel}
                data-child-session-id={child.session.id}
                className="mx-1.5 h-auto min-h-11 min-w-0 flex-1 cursor-default self-stretch justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left"
                size="sm"
                onClick={onOpen}
              >
                <span className={cn(
                  "relative flex size-6 shrink-0 items-center justify-center rounded-md",
                  childTheme.bgClass,
                  childTheme.textClass,
                )}>
                  <ChildIcon aria-hidden="true" className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium leading-tight text-xs">{title}</span>
                  <span className={cn("flex items-center gap-1.5 text-[11px] mt-0.5 leading-tight", statusClass)}>
                    {child.status === "running" && !needsAttention ? <Spinner className="size-3 shrink-0" /> : null}
                    <span className="truncate">{subtitle !== statusLabel ? statusLabel + " · " + subtitle : statusLabel}</span>
                  </span>
                </span>
              </ShellActionButton>
              );
              return <li key={child.session.id} className="group/subtask flex min-w-0 items-center">
                {row}
              </li>;
            })}
          </ol>
        ) : null}
        {presentation === "rail" && <ActivityMore count={children.length} expanded={expanded} onToggle={() => setExpanded(!expanded)} />}
      </div>
    ) : null}
  </section>;
}
