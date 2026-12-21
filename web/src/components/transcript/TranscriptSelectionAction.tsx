import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { ChatColumn } from "@/components/ChatColumn";
import { isEditableTarget } from "@/hooks/useScopedSelectAll";
import { useI18n } from "@/i18n";
import { isReferenceSelectionShortcut, referenceSelectionShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";

type SelectionAction = { text: string; first: DOMRect; last: DOMRect };
const THIRD_CLICK_GRACE_MS = 200;

export function TranscriptSelectionAction({ conversationRef, composerRef, onQuote }: {
  conversationRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLDivElement | null>;
  onQuote: (text: string) => void;
}) {
  const { t } = useI18n();
  const [action, setAction] = useState<SelectionAction>();
  const [waitingForThirdClick, setWaitingForThirdClick] = useState(false);
  const columnRef = useRef<HTMLDivElement>(null);
  const actionRef = useRef<HTMLDivElement>(null);
  const canQuote = useCallback(() => !!composerRef.current?.querySelector("[data-composer-text-input]:enabled"), [composerRef]);

  useEffect(() => {
    const conversation = conversationRef.current!;
    let selecting = false;
    let releaseFrame = 0;
    let wordTimer = 0;
    const dismiss = () => setAction(undefined);
    const update = () => {
      if (selecting) return;
      const selection = window.getSelection();
      if (selection?.rangeCount !== 1 || selection.isCollapsed || !conversation.contains(selection.anchorNode)) return dismiss();
      const range = selection.getRangeAt(0).cloneRange();
      const start = range.startContainer;
      const element = start instanceof Element ? start : start.parentElement;
      const body = element?.closest("[data-transcript-message-text]");
      if (!body || body.closest("[data-compact-message-id]") || !body.closest("[data-transcript-viewport]")?.contains(range.endContainer)) return dismiss();
      if (isEditableTarget(document.activeElement) || !canQuote()) return dismiss();
      let text = selection.toString();
      // Chromium can end a triple-click at the start of the next tool row.
      // Ignore the paragraph break, but reject any actual text outside the body.
      if (!body.contains(range.endContainer)) {
        const tail = range.cloneRange();
        tail.setStartAfter(body);
        if (tail.toString().trim()) return dismiss();
        range.setEnd(body, body.childNodes.length);
        text = text.replace(/\n+$/, "");
      }
      if (!text.trim()) return dismiss();
      const rects = range.getClientRects();
      if (!rects.length) return dismiss();
      setAction({ text, first: rects[0], last: rects[rects.length - 1] });
    };
    const clearPending = () => {
      window.cancelAnimationFrame(releaseFrame);
      window.clearTimeout(wordTimer);
    };
    const cancel = () => {
      clearPending();
      selecting = false;
      setWaitingForThirdClick(false);
      dismiss();
    };
    const start = (event: PointerEvent) => {
      if (actionRef.current?.contains(event.target as Node)) return;
      cancel();
      selecting = event.target instanceof Element && conversation.contains(event.target) &&
        !!event.target.closest("[data-transcript-viewport]");
    };
    const finish = () => {
      if (!selecting) return;
      // Chromium still exposes the old selection on pointerup when clicking
      // inside it. Read once after the mouse's default action has run.
      releaseFrame = window.requestAnimationFrame(() => {
        selecting = false;
        update();
      });
    };
    const deferWord = () => {
      if (!selecting) return;
      // A third click selects the paragraph. Defer only the word's button
      // so the quote shortcut stays available during this interval.
      setWaitingForThirdClick(true);
      wordTimer = window.setTimeout(() => setWaitingForThirdClick(false), THIRD_CLICK_GRACE_MS);
    };
    document.addEventListener("pointerdown", start, true);
    document.addEventListener("pointerup", finish, true);
    document.addEventListener("dblclick", deferWord, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("selectionchange", update);
    window.addEventListener("blur", cancel);
    return () => {
      clearPending();
      document.removeEventListener("pointerdown", start, true);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("dblclick", deferWord, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("selectionchange", update);
      window.removeEventListener("blur", cancel);
    };
  }, [canQuote, conversationRef]);

  const add = useCallback(() => {
    if (!action || !canQuote()) return;
    window.getSelection()?.removeAllRanges();
    setAction(undefined);
    onQuote(action.text);
  }, [action, canQuote, onQuote]);

  useEffect(() => {
    if (!action) return;
    const conversation = conversationRef.current!;
    const dismiss = () => setAction(undefined);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") return dismiss();
      if (event.defaultPrevented || isEditableTarget(event.target) || !isReferenceSelectionShortcut(event)) return;
      event.preventDefault();
      add();
    };
    document.addEventListener("keydown", onKeyDown);
    conversation.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      conversation.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [action, add, conversationRef]);

  // Stay in the reading column, clear of the toolbar, composer and side panel.
  useLayoutEffect(() => {
    if (!action || waitingForThirdClick) return;
    const column = columnRef.current!.getBoundingClientRect();
    const surface = actionRef.current!;
    const { width, height } = surface.getBoundingClientRect();
    const gap = 6;
    const above = action.first.top - column.top - height - gap;
    const below = action.last.bottom - column.top + gap;
    // Anchor to the highlighted line even when a short quote wraps at the edge.
    const line = above >= gap ? action.first : action.last;
    const left = line.left + (line.width - width) / 2 - column.left;
    const maxTop = column.height - height - gap;
    surface.style.left = Math.max(0, Math.min(left, column.width - width)) + "px";
    surface.style.top = Math.max(gap, Math.min(above >= gap ? above : below, maxTop)) + "px";
  }, [action, waitingForThirdClick]);

  if (!action || waitingForThirdClick) return null;
  const shortcut = referenceSelectionShortcut();
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 bottom-[var(--pudding-composer-overlay-height)]">
      <ChatColumn innerRef={columnRef} className="relative h-full">
        <div
          ref={actionRef}
          className="pointer-events-auto absolute inline-flex w-max max-w-full rounded-full border border-border bg-popover text-xs font-medium text-popover-foreground shadow-lg"
          onPointerDown={(event) => event.preventDefault()}
        >
          <button
            data-transcript-selection-action
            type="button"
            aria-keyshortcuts={shortcut.aria}
            aria-label={t("project.browserReferenceSelection")}
            className="pudding-round-action inline-flex h-8 max-w-full items-center gap-1.5 px-3 hover:bg-interactive-hover"
            onClick={add}
          >
            <span className="truncate">{t("project.browserReferenceSelectionShort")}</span>
            <kbd className={shortcutKeycapClassName}>{shortcut.label}</kbd>
          </button>
        </div>
      </ChatColumn>
    </div>
  );
}
