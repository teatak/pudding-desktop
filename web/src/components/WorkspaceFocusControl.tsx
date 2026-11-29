import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppPopoverContent } from "@/components/AppPopover";
import { AppTooltip } from "@/components/AppTooltip";
import { PanelRight } from "@/components/icons";
import { FocusModeButton } from "@/components/FocusModeButton";
import { ShellActionButton } from "@/components/ShellActionButton";
import { useWorkspaceActivityPreview } from "@/components/WorkspaceActivityPreview";
import { FloatingLayerScope } from "@/components/ui/floating-layer";
import { Popover, PopoverAnchor } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { setWorkspacePresentation, useWorkspacePresentation } from "@/state/workspaceStore";

export function WorkspaceFocusControl({ sessionID }: { sessionID: string }) {
  const { t } = useI18n();
  const presentation = useWorkspacePresentation(sessionID);
  const focused = presentation === "focused";
  const hidden = presentation === "hidden";
  const toggleLabel = t(hidden ? "workspace.open" : "workspace.collapse");
  const preview = useWorkspaceActivityPreview();
  const source = preview?.source;
  const available = hidden && preview?.sessionID === sessionID && source?.sessionID === sessionID;
  const [previewSessionID, setPreviewSessionID] = useState<string>();
  const open = available && previewSessionID === sessionID;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const overTrigger = useRef(false);
  const overContent = useRef(false);
  const restoringTriggerFocus = useRef(false);
  const openTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clearTimers = useCallback(() => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
  }, []);
  const close = useCallback(() => {
    clearTimers();
    overTrigger.current = false;
    overContent.current = false;
    setPreviewSessionID(undefined);
  }, [clearTimers]);
  const scheduleClose = useCallback(() => {
    clearTimers();
    closeTimer.current = setTimeout(() => {
      if (overTrigger.current || overContent.current || contentRef.current?.contains(document.activeElement)
        || triggerRef.current?.matches(":focus-visible")) return;
      setPreviewSessionID(undefined);
    }, 200);
  }, [clearTimers]);

  useLayoutEffect(() => {
    close();
    return clearTimers;
  }, [sessionID, source, available, close, clearTimers]);

  // A pending hover has no registered floating layer yet, so it must also be
  // cancelled when the native window loses focus.
  useLayoutEffect(() => {
    window.addEventListener("blur", close);
    return () => window.removeEventListener("blur", close);
  }, [close]);

  const registerTarget = preview?.registerTarget;
  const attachContent = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    contentRef.current = element;
    const unregister = registerTarget?.(sessionID, element);
    const enter = () => { overContent.current = true; clearTimers(); };
    const leave = () => { overContent.current = false; scheduleClose(); };
    // The card is portalled from Conversation, so its React events do not pass
    // through this Popover. Native listeners keep hover and focus inside it.
    element.addEventListener("pointerenter", enter);
    element.addEventListener("pointerleave", leave);
    element.addEventListener("focusin", clearTimers);
    element.addEventListener("focusout", scheduleClose);
    return () => {
      element.removeEventListener("pointerenter", enter);
      element.removeEventListener("pointerleave", leave);
      element.removeEventListener("focusin", clearTimers);
      element.removeEventListener("focusout", scheduleClose);
      if (contentRef.current === element) contentRef.current = null;
      overContent.current = false;
      unregister?.();
    };
  }, [registerTarget, sessionID, clearTimers, scheduleClose]);

  return (
    <div className="pudding-workspace-focus-control flex items-center gap-(--rail-controls-gap)">
      {!hidden && <FocusModeButton focused={focused} onClick={() => setWorkspacePresentation(sessionID, focused ? "standard" : "focused")} />}
      <FloatingLayerScope scopeKey={sessionID}>
        <Popover open={open} onOpenChange={(next) => { if (!next) close(); }}>
          <AppTooltip content={toggleLabel} open={available ? false : undefined}>
            <PopoverAnchor asChild>
              <ShellActionButton
                ref={triggerRef}
                data-workspace-toggle
                aria-label={toggleLabel}
                aria-expanded={!hidden}
                className="pudding-toolbar-icon-button p-0 transition-colors active:not-aria-[haspopup]:translate-y-0"
                onPointerEnter={(event) => {
                  if (event.pointerType === "touch" || !available) return;
                  overTrigger.current = true;
                  clearTimers();
                  openTimer.current = setTimeout(() => setPreviewSessionID(sessionID), 200);
                }}
                onPointerLeave={() => { overTrigger.current = false; scheduleClose(); }}
                onFocus={(event) => {
                  if (!restoringTriggerFocus.current && available && event.currentTarget.matches(":focus-visible")) {
                    clearTimers();
                    setPreviewSessionID(sessionID);
                  }
                }}
                onBlur={scheduleClose}
                onKeyDown={(event) => { if (event.key === "Escape") close(); }}
                onClick={() => {
                  close();
                  setWorkspacePresentation(sessionID, hidden ? "standard" : "hidden");
                }}
              >
                <PanelRight className="size-4" />
              </ShellActionButton>
            </PopoverAnchor>
          </AppTooltip>
          <AppPopoverContent
            ref={attachContent}
            hidden={!available}
            aria-label={t("workspace.activityPreview")}
            data-workspace-activity-preview=""
            side="bottom"
            align="end"
            sideOffset={8}
            collisionPadding={12}
            className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[calc(var(--pudding-activity-rail-wide-width)-1rem)] max-w-[calc(100vw-2rem)] rounded-xl bg-transparent p-0 shadow-none ring-0"
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              const restoreFocus = contentRef.current?.contains(document.activeElement);
              close();
              if (restoreFocus) {
                restoringTriggerFocus.current = true;
                triggerRef.current?.focus({ preventScroll: true });
                restoringTriggerFocus.current = false;
              }
            }}
            onInteractOutside={(event) => {
              // Radix's React capture also cannot see the source portal.
              if (event.target instanceof Node && contentRef.current?.contains(event.target)) event.preventDefault();
            }}
          />
        </Popover>
      </FloatingLayerScope>
    </div>
  );
}
