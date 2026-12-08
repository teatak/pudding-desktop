import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type RefObject } from "react";

import {
  type ComposerMentionActionID,
  filterComposerMentionReferences,
  findComposerMentionTrigger,
  type ComposerMentionReference,
  type ComposerMentionTrigger,
} from "@/components/composerMentionReferences";

export type ComposerMentionState = {
  open: boolean;
  manualOpen: boolean;
  filtered: ComposerMentionReference[];
  activeIndex: number;
  query: string;
  submenu: "sessions" | null;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  back: () => void;
  menuRef: RefObject<HTMLDivElement | null>;
  onMenuBlur: (event: FocusEvent<HTMLDivElement>) => void;
  setActiveIndex: (index: number) => void;
  close: () => void;
  openManual: () => void;
  select: (reference: ComposerMentionReference) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => boolean;
  notifyChange: (newValue: string, oldValue: string, cursor: number) => void;
  notifyCursor: (cursor: number) => void;
};

export function useComposerMentions({
  references,
  sessionReferences = [],
  text,
  setText,
  textAreaRef,
  onAction,
}: {
  references: ComposerMentionReference[];
  sessionReferences?: ComposerMentionReference[];
  text: string;
  setText: (text: string) => void;
  textAreaRef: RefObject<HTMLTextAreaElement | null>;
  onAction?: (actionID: ComposerMentionActionID) => void;
}): ComposerMentionState {
  const [cursor, setCursor] = useState(0);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [manualTrigger, setManualTrigger] = useState<ComposerMentionTrigger | null>(null);
  const [submenu, setSubmenu] = useState<"sessions" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const menuRef = useRef<HTMLDivElement | null>(null);
  const userClosedRef = useRef(false);
  const textTrigger = useMemo(() => findComposerMentionTrigger(text, cursor), [cursor, text]);
  const trigger = manualTrigger || textTrigger;
  const filtered = useMemo(
    () => submenu === "sessions" ? filterComposerMentionReferences(sessionReferences, `session/${searchQuery}`)
      : trigger ? filterComposerMentionReferences(references, trigger.query) : [],
    [references, sessionReferences, trigger, submenu, searchQuery],
  );

  useEffect(() => {
    if (manualTrigger) {
      return;
    }
    if (!textTrigger) {
      setOpen(false);
      setSubmenu(null);
      userClosedRef.current = false;
      return;
    }
    if (userClosedRef.current) {
      return;
    }
    setOpen(true);
    setActiveIndex(0);
  }, [manualTrigger, textTrigger]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(Math.max(0, filtered.length - 1));
    }
  }, [activeIndex, filtered.length]);

  const setSelection = (position: number) => {
    window.requestAnimationFrame(() => {
      const textArea = textAreaRef.current;
      if (!textArea) {
        return;
      }
      textArea.focus({ preventScroll: true });
      textArea.setSelectionRange(position, position);
      setCursor(position);
    });
  };

  const notifyChange = (newValue: string, oldValue: string, nextCursor: number) => {
    setCursor(nextCursor);
    setManualTrigger(null);
    setSubmenu(null);
    if (newValue.length - oldValue.length > 2) {
      setOpen(false);
      userClosedRef.current = true;
      return;
    }
    const nextTrigger = findComposerMentionTrigger(newValue, nextCursor);
    if (!nextTrigger) {
      userClosedRef.current = false;
      setOpen(false);
      return;
    }
    if (!userClosedRef.current) {
      setOpen(true);
      setActiveIndex(0);
    }
  };

  const notifyCursor = (nextCursor: number) => {
    setCursor(nextCursor);
  };

  const close = () => {
    setManualTrigger(null);
    setSubmenu(null);
    setOpen(false);
    // `close` is used when the textarea loses focus. That is not an explicit
    // dismissal of the current mention, so it must not suppress the next `@`
    // typed after focus returns. Escape still records an explicit dismissal
    // in `onKeyDown` below.
    userClosedRef.current = false;
  };

  const visibleOpen = open && (Boolean(submenu) || filtered.length > 0);

  const openManual = () => {
    if (visibleOpen) {
      close();
      return;
    }
    const textArea = textAreaRef.current;
    const position = Math.max(0, Math.min(textArea?.selectionStart ?? cursor, text.length));
    setCursor(position);
    setManualTrigger({ start: position, end: position, query: "" });
    setSubmenu(null);
    setOpen(true);
    setActiveIndex(0);
    userClosedRef.current = false;
    setSelection(position);
  };

  const replaceTrigger = (replacement: string, keepOpen = false) => {
    if (!trigger) {
      return;
    }
    const next = text.slice(0, trigger.start) + replacement + text.slice(trigger.end);
    const nextCursor = trigger.start + replacement.length;
    setText(next);
    setManualTrigger(null);
    setSubmenu(null);
    setOpen(keepOpen);
    userClosedRef.current = !keepOpen;
    setSelection(nextCursor);
  };

  const select = (reference: ComposerMentionReference) => {
    if (reference.submenu === "sessions") {
      setSubmenu("sessions");
      setSearchQuery("");
      setActiveIndex(0);
      return;
    }
    if (reference.kind === "action" && reference.actionID) {
      replaceTrigger("");
      onAction?.(reference.actionID);
      return;
    }
    const suffix = reference.keepOpen || reference.insertText.endsWith("/") ? "" : " ";
    replaceTrigger(reference.insertText + suffix, Boolean(reference.keepOpen));
  };

  const back = () => {
    setSubmenu(null);
    setSearchQuery("");
    setActiveIndex(0);
    setSelection(cursor);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!visibleOpen) {
      return false;
    }
    if ((event.key === "Enter" || event.key === "Tab") && event.nativeEvent.isComposing) return true;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActiveIndex((index) => Math.min(index + 1, Math.max(0, filtered.length - 1)));
        return true;
      case "ArrowUp":
        event.preventDefault();
        setActiveIndex((index) => Math.max(0, index - 1));
        return true;
      case "Enter":
      case "Tab": {
        if (filtered.length === 0) {
          // Searching or loading an empty session list must never submit the form.
          if (submenu) { event.preventDefault(); return true; }
          return false;
        }
        event.preventDefault();
        const reference = filtered[activeIndex] ?? filtered[0];
        if (reference) {
          select(reference);
        }
        return true;
      }
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        if (submenu) {
          back();
          return true;
        }
        setManualTrigger(null);
        setOpen(false);
        userClosedRef.current = true;
        return true;
      default:
        return false;
    }
  };

  return {
    open: visibleOpen,
    manualOpen: Boolean(manualTrigger) && visibleOpen,
    filtered,
    activeIndex,
    query: trigger?.query ?? "",
    submenu,
    searchQuery,
    setSearchQuery: (query) => { setSearchQuery(query); setActiveIndex(0); },
    back,
    menuRef,
    onMenuBlur: (event) => {
      const target = event.relatedTarget as Node | null;
      if (target !== textAreaRef.current && !event.currentTarget.contains(target)) close();
    },
    setActiveIndex,
    close,
    openManual,
    select,
    onKeyDown,
    notifyChange,
    notifyCursor,
  };
}

