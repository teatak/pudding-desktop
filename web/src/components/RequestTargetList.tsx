import { useRef, type ReactNode } from "react";
import { CommandList } from "@/components/ui/command";
import { useVerticalScrollMask } from "@/hooks/useVerticalScrollMask";

export function RequestTargetList({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useVerticalScrollMask(ref, 12);

  return (
    // Three and a half 3rem rows, including the three gaps between them.
    <CommandList ref={ref} className="mt-1 max-h-[calc(10.5rem+3*var(--menu-item-gap))]">
      {children}
    </CommandList>
  );
}
