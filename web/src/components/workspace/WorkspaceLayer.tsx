import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
// Keep conversation resources mounted while their workspace is hidden.
export function WorkspaceLayer({ target, children }: { target: HTMLElement | null; children: ReactNode }) {
  const [container] = useState(() => {
    const node = document.createElement("div");
    node.dataset.workspacePortal = "";
    node.className = "h-full min-h-0 min-w-0";
    return node;
  });
  useLayoutEffect(() => {
    if (!target) return;
    const focused = container.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    if (container.isConnected && target.moveBefore) target.moveBefore(container, null);
    else {
      target.appendChild(container);
      focused?.focus({ preventScroll: true });
    }
  }, [container, target]);
  useLayoutEffect(() => () => container.remove(), [container]);
  return createPortal(children, container);
}
