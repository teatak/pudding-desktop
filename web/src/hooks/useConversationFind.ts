import { useCallback, useEffect, useMemo, useState } from "react";
import { activateConversationFindRegion, closeFind, openActiveContentPageFind, openFind } from "@/browser/pageFindTarget";
import { onDesktopMenuCommand } from "@/lib/desktopBridge";

type ConversationSlot = "primary" | "split" | `workspace:${string}`;
let activeSlot: ConversationSlot = "primary";

// The same focus ownership and Find target serve main, split and Studio chats.
export function useConversationFind(slot: ConversationSlot, sessionID?: string, enabled = true) {
  const [isOpen, setOpen] = useState(false);
  const [focusSignal, setFocusSignal] = useState(0);
  const target = useMemo(() => ({
    id: `conversation:${slot}:${sessionID || "empty"}`,
    open: () => { setOpen(true); setFocusSignal(signal => signal + 1); },
    close: () => setOpen(false),
  }), [slot, sessionID]);
  const activate = useCallback(() => {
    activeSlot = slot;
    activateConversationFindRegion();
  }, [slot]);
  const open = useCallback(() => {
    if (!enabled || !sessionID) return;
    activate();
    openFind(target);
  }, [activate, enabled, sessionID, target]);
  const onOpenChange = useCallback((next: boolean) => {
    if (next) open();
    else closeFind(target.id);
  }, [open, target.id]);

  useEffect(() => {
    if (!enabled) closeFind(target.id);
    return () => closeFind(target.id);
  }, [enabled, target.id]);
  useEffect(() => {
    if (!enabled) return;
    if (slot.startsWith("workspace:")) activeSlot = slot;
    return () => {
      if (activeSlot === slot) activeSlot = "primary";
    };
  }, [enabled, slot]);
  useEffect(() => {
    if (!enabled) return;
    const keydown = (event: KeyboardEvent) => {
      if (activeSlot !== slot || event.defaultPrevented || !sessionID || event.altKey ||
          (!event.metaKey && !event.ctrlKey) || event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      if (!openActiveContentPageFind()) open();
    };
    window.addEventListener("keydown", keydown);
    const unsubscribe = onDesktopMenuCommand(command => {
      if (command === "search-conversation" && activeSlot === slot && !openActiveContentPageFind()) open();
    });
    return () => { window.removeEventListener("keydown", keydown); unsubscribe(); };
  }, [enabled, open, sessionID, slot]);
  return { isOpen, focusSignal, open, onOpenChange, activate };
}
