import { useLayoutEffect, type RefObject } from "react";

export function useVerticalScrollMask(ref: RefObject<HTMLElement | null>, fadeHeight: number) {
  useLayoutEffect(() => {
    const viewport = ref.current;
    if (!viewport) return;
    const update = () => {
      const top = viewport.scrollTop > 1;
      const bottom = viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1;
      viewport.style.maskImage = top || bottom
        ? `linear-gradient(to bottom, ${top ? "transparent" : "black"}, black ${fadeHeight}px, black calc(100% - ${fadeHeight}px), ${bottom ? "transparent" : "black"})`
        : "none";
    };
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    // The content can grow or shrink while the viewport stays at its maximum height.
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => {
      viewport.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [ref, fadeHeight]);
}
