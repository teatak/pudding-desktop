import { useEffect, useState, type CSSProperties, type RefObject } from "react";

const FADE_WIDTH = 14;
const OVERFLOW_EPSILON = 1;

function maskImageForEdges(left: boolean, right: boolean) {
  if (left && right) {
    return `linear-gradient(to right, transparent 0, black ${FADE_WIDTH}px, black calc(100% - ${FADE_WIDTH}px), transparent 100%)`;
  }
  if (left) {
    return `linear-gradient(to right, transparent 0, black ${FADE_WIDTH}px)`;
  }
  if (right) {
    return `linear-gradient(to right, black calc(100% - ${FADE_WIDTH}px), transparent 100%)`;
  }
  return undefined;
}

export function useHorizontalScrollMask<T extends HTMLElement>(ref: RefObject<T | null>, contentKey?: string) {
  const [maskImage, setMaskImage] = useState<string>();

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const updateMask = () => {
      const overflow = element.scrollWidth - element.clientWidth > OVERFLOW_EPSILON;
      const left = overflow && element.scrollLeft > OVERFLOW_EPSILON;
      const right = overflow && element.scrollLeft + element.clientWidth < element.scrollWidth - OVERFLOW_EPSILON;
      const nextMaskImage = maskImageForEdges(left, right);
      setMaskImage((current) => (current === nextMaskImage ? current : nextMaskImage));
    };
    updateMask();
    element.addEventListener("scroll", updateMask, { passive: true });
    const observer = new ResizeObserver(updateMask);
    observer.observe(element);
    for (const child of element.children) {
      observer.observe(child);
    }
    return () => {
      element.removeEventListener("scroll", updateMask);
      observer.disconnect();
    };
  }, [ref, contentKey]);

  const style: CSSProperties | undefined = maskImage
    ? { maskImage, WebkitMaskImage: maskImage }
    : undefined;

  return style;
}
