export type HostFocusSnapshot = {
  element: HTMLElement;
  contentSelection?: Range;
  textSelection?: {
    start: number;
    end: number;
    direction: "backward" | "forward" | "none";
  };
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
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    if (typeof element.selectionStart === "number" && typeof element.selectionEnd === "number") {
      snapshot.textSelection = {
        start: element.selectionStart,
        end: element.selectionEnd,
        direction: element.selectionDirection || "none",
      };
    }
  } else if (element.isContentEditable) {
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
    // Follow the user's choice while the guest is preparing its click. Read
    // the final selection on blur so typing can continue until mouse-down.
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
  snapshot.element.focus({ preventScroll: true });
  if (snapshot.textSelection && (snapshot.element instanceof HTMLInputElement || snapshot.element instanceof HTMLTextAreaElement)) {
    const textLength = snapshot.element.value.length;
    snapshot.element.setSelectionRange(
      Math.max(0, Math.min(snapshot.textSelection.start, textLength)),
      Math.max(0, Math.min(snapshot.textSelection.end, textLength)),
      snapshot.textSelection.direction,
    );
  } else if (snapshot.contentSelection?.commonAncestorContainer.isConnected) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(snapshot.contentSelection);
  }
}

function isEditableHostElement(element: HTMLElement) {
  const tagName = element.tagName.toLowerCase();
  return tagName === "input" || tagName === "textarea" || tagName === "select" || element.isContentEditable;
}
