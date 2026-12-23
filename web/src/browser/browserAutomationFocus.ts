export type HostFocusSnapshot = {
  element: HTMLElement;
  contentSelection?: Range;
};

export function captureHostFocusSnapshot(target?: HTMLElement, element = document.activeElement): HostFocusSnapshot | null {
  if (
    !(element instanceof HTMLElement) ||
    element === document.body ||
    element === document.documentElement ||
    element === target
  ) {
    return null;
  }
  const snapshot: HostFocusSnapshot = { element };
  if (element.isContentEditable) {
    const selection = window.getSelection();
    if (selection?.rangeCount && element.contains(selection.anchorNode)) {
      snapshot.contentSelection = selection.getRangeAt(0).cloneRange();
    }
  }
  return snapshot;
}

export function watchHostFocusInteraction(
  webview: HTMLElement,
  updateSnapshot: (snapshot: HostFocusSnapshot | null) => void,
  trackHost = false,
) {
  const ownerDocument = webview.ownerDocument;
  let current = trackHost ? ownerDocument.activeElement : null;
  let restoreTimer: number | undefined;
  // Native mouse-down can transfer focus to the guest without a DOM focusin.
  // Chromium finishes updating activeElement after the blur event returns.
  const restoreAfterBlur = (event: Event) => {
    if (event.target !== current) return;
    const snapshot = captureHostFocusSnapshot(webview, current);
    if (!snapshot) return;
    updateSnapshot(snapshot);
    restoreTimer = window.setTimeout(() => {
      if (ownerDocument.activeElement === webview) restoreHostFocusSnapshot(snapshot);
    }, 0);
  };
  const onInteraction = (event: Event) => {
    if (event.composedPath().includes(webview)) return;
    // Follow the user's choice while the guest is preparing its click.
    if (event.target === current && event.type !== "focusin") return;
    window.clearTimeout(restoreTimer);
    current = trackHost && event.type === "focusin" ? ownerDocument.activeElement : null;
    updateSnapshot(null);
  };
  if (trackHost) ownerDocument.addEventListener("blur", restoreAfterBlur, true);
  ownerDocument.addEventListener("pointerdown", onInteraction, true);
  ownerDocument.addEventListener("focusin", onInteraction, true);
  ownerDocument.addEventListener("keydown", onInteraction, true);
  return () => {
    window.clearTimeout(restoreTimer);
    ownerDocument.removeEventListener("blur", restoreAfterBlur, true);
    ownerDocument.removeEventListener("pointerdown", onInteraction, true);
    ownerDocument.removeEventListener("focusin", onInteraction, true);
    ownerDocument.removeEventListener("keydown", onInteraction, true);
  };
}

export function restoreHostFocusSnapshot(snapshot: HostFocusSnapshot) {
  if (!snapshot.element.isConnected) {
    return;
  }
  const activeElement = document.activeElement;
  if (activeElement === snapshot.element || (activeElement instanceof HTMLElement && isEditableHostElement(activeElement))) {
    return;
  }
  // Release the other guest first. Otherwise the host can report the original
  // webview as active while keyboard input still goes to the background page.
  if (activeElement instanceof HTMLElement && activeElement.tagName === "WEBVIEW" && snapshot.element.tagName === "WEBVIEW") {
    activeElement.blur();
  }
  // Inputs retain their own selection. A queued keystroke can advance it
  // after blur, so replaying the selection captured on blur moves it back.
  snapshot.element.focus({ preventScroll: true });
  if (snapshot.contentSelection?.commonAncestorContainer.isConnected) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(snapshot.contentSelection);
  }
}

function isEditableHostElement(element: HTMLElement) {
  const tagName = element.tagName.toLowerCase();
  return tagName === "input" || tagName === "textarea" || tagName === "select" || element.isContentEditable;
}
