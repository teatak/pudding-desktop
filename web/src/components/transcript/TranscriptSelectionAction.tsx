import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { ChatColumn } from "@/components/ChatColumn";
import { isEditableTarget } from "@/hooks/useScopedSelectAll";
import { useI18n } from "@/i18n";
import { isReferenceSelectionShortcut, referenceSelectionShortcut, shortcutKeycapClassName } from "@/lib/keyboardShortcuts";

type SelectionAction = { text: string; first: DOMRect; last: DOMRect };

export function TranscriptSelectionAction({ conversationRef, composerRef, onQuote }: {
  conversationRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLDivElement | null>;
  onQuote: (text: string) => void;
}) {
  const { t } = useI18n();
  const [action, setAction] = useState<SelectionAction>();
  const columnRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const canQuote = useCallback(() => !!composerRef.current?.querySelector("[data-composer-text-input]:enabled"), [composerRef]);

  useEffect(() => {
    const conversation = conversationRef.current!;
    let selecting = false;
    const dismiss = () => setAction(undefined);
    const update = () => {
      if (selecting) return;
      const selection = window.getSelection();
      if (selection?.rangeCount !== 1 || selection.isCollapsed || !conversation.contains(selection.anchorNode)) return dismiss();
      const range = selection.getRangeAt(0);
      // A reply can contain tool rows between paragraphs. Keep the whole range in one text body.
      const common = range.commonAncestorContainer;
      const element = common instanceof Element ? common : common.parentElement;
      const body = element?.closest("[data-transcript-viewport] [data-transcript-message-text]");
      if (!body || body.closest("[data-compact-message-id]") || isEditableTarget(document.activeElement) || !canQuote()) return dismiss();
      const text = selection.toString();
      if (!text.trim()) return dismiss();
      const rects = range.getClientRects();
      if (!rects.length) return dismiss();
      setAction({ text, first: rects[0], last: rects[rects.length - 1] });
    };
    // Wait for the drag to finish, including when the pointer leaves this pane.
    const start = (event: PointerEvent) => {
      if (buttonRef.current?.contains(event.target as Node)) return;
      dismiss();
      selecting = event.target instanceof Element && conversation.contains(event.target) &&
        !!event.target.closest("[data-transcript-viewport]");
    };
    const finish = () => {
      if (!selecting) return;
      selecting = false;
      update();
    };
    const cancel = () => {
      selecting = false;
      dismiss();
    };
    document.addEventListener("pointerdown", start, true);
    document.addEventListener("pointerup", finish, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("selectionchange", update);
    window.addEventListener("blur", cancel);
    return () => {
      document.removeEventListener("pointerdown", start, true);
      document.removeEventListener("pointerup", finish, true);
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
    if (!action) return;
    const column = columnRef.current!.getBoundingClientRect();
    const button = buttonRef.current!;
    const gap = 6;
    const above = action.first.top - column.top - button.offsetHeight - gap;
    const below = action.last.bottom - column.top + gap;
    // Anchor to the highlighted line even when a short quote wraps at the edge.
    const line = above >= gap ? action.first : action.last;
    const left = line.left + (line.width - button.offsetWidth) / 2 - column.left;
    const maxTop = column.height - button.offsetHeight - gap;
    button.style.left = Math.max(0, Math.min(left, column.width - button.offsetWidth)) + "px";
    button.style.top = Math.max(gap, Math.min(above >= gap ? above : below, maxTop)) + "px";
  }, [action]);

  if (!action) return null;
  const shortcut = referenceSelectionShortcut();
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 bottom-[var(--pudding-composer-overlay-height)]">
      <ChatColumn innerRef={columnRef} className="relative h-full">
        <button
          ref={buttonRef}
          data-transcript-selection-action
          type="button"
          aria-keyshortcuts={shortcut.aria}
          aria-label={t("project.browserReferenceSelection")}
          className="pointer-events-auto absolute inline-flex h-8 max-w-full items-center gap-1.5 rounded-md border border-border bg-popover px-3 text-xs font-medium text-popover-foreground shadow-lg hover:bg-interactive-hover"
          onPointerDown={(event) => event.preventDefault()}
          onClick={add}
        >
          <span>{t("project.browserReferenceSelectionShort")}</span>
          <kbd className={shortcutKeycapClassName}>{shortcut.label}</kbd>
        </button>
      </ChatColumn>
    </div>
  );
}
