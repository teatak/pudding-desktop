import { useLayoutEffect, useRef, type ReactNode } from "react";
import { CommandList } from "@/components/ui/command";

export function RequestTargetList({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const update = () => {
      const top = list.scrollTop > 1;
      const bottom = list.scrollTop + list.clientHeight < list.scrollHeight - 1;
      list.style.maskImage = top || bottom
        ? `linear-gradient(to bottom, ${top ? "transparent" : "black"}, black 12px, black calc(100% - 12px), ${bottom ? "transparent" : "black"})`
        : "none";
    };
    update();
    list.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(list);
    // cmdk's content sizer also changes when search filters the visible rows.
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    return () => {
      list.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);

  return (
    // Three and a half 3rem rows, including the three gaps between them.
    <CommandList ref={ref} className="mt-1 max-h-[calc(10.5rem+3*var(--menu-item-gap))]">
      {children}
    </CommandList>
  );
}
