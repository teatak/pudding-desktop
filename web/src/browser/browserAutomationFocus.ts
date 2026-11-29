export type HostFocusSnapshot = {
  element: HTMLElement;
  contentSelection?: Range;
  textSelection?: {
    start: number;
    end: number;
    direction: "backward" | "forward" | "none";
  };
};

export function captureHostFocusSnapshot(): HostFocusSnapshot | null {
  const element = document.activeElement;
  if (
    !(element instanceof HTMLElement) ||
    element === document.body ||
    element === document.documentElement ||
    element.tagName.toLowerCase() === "webview"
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

export function watchHostFocusInteraction(webview: HTMLElement, invalidate: () => void) {
  const ownerDocument = webview.ownerDocument;
  const onInteraction = (event: Event) => {
    // Guest focus and input belong to the automation lease. Host interaction
    // means the user has chosen where to work, even if it focuses no control.
    if (!event.composedPath().includes(webview)) invalidate();
  };
  ownerDocument.addEventListener("pointerdown", onInteraction, true);
  ownerDocument.addEventListener("focusin", onInteraction, true);
  ownerDocument.addEventListener("keydown", onInteraction, true);
  return () => {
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
  if (activeElement !== snapshot.element && activeElement instanceof HTMLElement && isEditableHostElement(activeElement)) {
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
