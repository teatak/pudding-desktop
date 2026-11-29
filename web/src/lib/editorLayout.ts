/** Coalesce measured sizes without forcing another document layout in the frame. */
export function observeEditorLayout(host: HTMLElement, layout: (size: { width: number; height: number }) => void) {
  let frame = 0;
  let width = 0;
  let height = 0;
  let lastWidth = 0;
  let lastHeight = 0;
  const observer = new ResizeObserver(([entry]) => {
    width = Math.round(entry.contentRect.width);
    height = Math.round(entry.contentRect.height);
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      // Retained, hidden tabs have no viewport. Keep their last useful layout.
      if (width <= 0 || height <= 0 || (width === lastWidth && height === lastHeight)) return;
      lastWidth = width;
      lastHeight = height;
      layout({ width, height });
    });
  });
  observer.observe(host);
  return () => {
    observer.disconnect();
    if (frame) cancelAnimationFrame(frame);
  };
}
