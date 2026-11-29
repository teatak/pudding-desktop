import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { floatingLayers } from "@/lib/floatingLayers";

const Scope = createContext({ active: true });
const DismissedOutside = createContext<{ outside: { current: boolean }; hidden: boolean } | undefined>(undefined);

// Hiding a persistent Studio surface must also close its portalled menus,
// without remounting the Composer or discarding its draft.
export function FloatingLayerScope({ active = true, scopeKey, children }: { active?: boolean; scopeKey?: string; children: ReactNode }) {
  const parent = useContext(Scope);
  // A new owner invalidates open layers without remounting retained content.
  const scope = useMemo(() => ({ active: parent.active && active }), [parent, active, scopeKey]);
  return <Scope.Provider value={scope}>{children}</Scope.Provider>;
}

export function FloatingLayerFocus({ outside, hidden, children }: { outside: { current: boolean }; hidden: boolean; children: ReactNode }) {
  return <DismissedOutside.Provider value={{ outside, hidden }}>{children}</DismissedOutside.Provider>;
}

export const useFloatingLayerHidden = () => useContext(DismissedOutside)?.hidden || undefined;

export function useFloatingLayer({ open: controlled, defaultOpen = false, onOpenChange }: {
  open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void;
}, { shield = true, transient = true }: { shield?: boolean; transient?: boolean } = {}) {
  const scope = useContext(Scope);
  const [openedScope, setOpenedScope] = useState(scope);
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const [dismissed, setDismissed] = useState(false);
  const outside = useRef(false);
  const requested = controlled ?? localOpen;
  const [lastRequested, setLastRequested] = useState(requested);
  if (requested !== lastRequested) {
    setLastRequested(requested);
    // Keep forced closure hidden throughout Presence's exit. A later, new
    // open request can use this scope again, including controlled callers.
    if (requested) { outside.current = false; setDismissed(false); setOpenedScope(scope); }
  }
  const change = useRef(onOpenChange);
  change.current = onOpenChange;
  const setOpen = useCallback((next: boolean) => {
    if (next && !scope.active) return;
    if (next) { outside.current = false; setOpenedScope(scope); setDismissed(false); }
    setLocalOpen(next);
    change.current?.(next);
  }, [scope]);
  const dismiss = useCallback(() => {
    outside.current = true;
    // A controlled caller may decline closure while busy. A hidden surface or
    // deactivated window still cannot leave a menu over a different canvas.
    setDismissed(true);
    setLocalOpen(false);
    change.current?.(false);
  }, []);
  const invalidScope = !scope.active || scope !== openedScope;
  useLayoutEffect(() => { if (invalidScope && requested) dismiss(); }, [invalidScope, requested, dismiss]);
  const hidden = invalidScope || dismissed;
  const open = !hidden && requested;
  useLayoutEffect(() => open && transient ? floatingLayers.register(dismiss, shield) : undefined, [open, dismiss, shield, transient]);
  return { open, onOpenChange: setOpen, outside, hidden };
}

export function useFloatingLayerCloseAutoFocus(onCloseAutoFocus?: (event: Event) => void) {
  const outside = useContext(DismissedOutside);
  return (event: Event) => {
    // Scope changes and native window deactivation must not focus a hidden
    // input or pull focus back from the user's newly selected application.
    if (outside?.outside.current || outside?.hidden) event.preventDefault();
    else onCloseAutoFocus?.(event);
  };
}
