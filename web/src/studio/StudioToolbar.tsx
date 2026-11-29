import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

// Content owns its controls; Studio supplies their stable chrome destination.
export const StudioToolbarContext = createContext<{ target: HTMLDivElement | null; active: boolean } | null>(null);

export function StudioToolbar({ children }: { children: ReactNode }) {
  const chrome = useContext(StudioToolbarContext);
  if (!chrome) return children;
  return chrome.active && chrome.target ? createPortal(children, chrome.target) : null;
}
