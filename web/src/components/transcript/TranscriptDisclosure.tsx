import { ChevronRight, CircleAlert } from "@/components/icons";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type AnimationEvent,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type ReactNode,
  type ToggleEvent,
  type TransitionEvent,
} from "react";

import { cn } from "@/lib/utils";

import { TranscriptItemMeasureContext } from "./TranscriptItemMeasureContext";

const disclosureRowClassName = "group/disclosure grid h-6 grid-cols-[18px_minmax(0,1fr)] items-center gap-1 pr-1 pointer-coarse:h-8";

type TranscriptDisclosureProps = {
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  contentClassName?: string;
  failure?: string;
  warning?: string;
  icon: ReactNode;
  iconClassName?: string;
  open?: boolean;
  shimmerTitle?: boolean;
  summary?: ReactNode;
  summaryTabIndex?: number;
  title: ReactNode;
  truncateTitleFirst?: boolean;
  onSummaryClick?: MouseEventHandler<HTMLElement>;
  onSummaryKeyDown?: KeyboardEventHandler<HTMLElement>;
  onToggle?: (event: ToggleEvent<HTMLDetailsElement>) => void;
};

export function TranscriptActivityIcon({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn("relative z-[1] inline-flex h-6 w-[18px] shrink-0 items-center justify-center [&_svg]:size-3.5! [&_[data-slot=identity-icon]]:size-4! [&_[data-slot=spinner]]:size-3!", className)}>
      {children}
    </span>
  );
}

function syncActivitySweep(element: HTMLSpanElement) {
  if (typeof element.getAnimations !== "function" || typeof CSSAnimation === "undefined") return;
  for (const animation of element.getAnimations()) {
    if (animation instanceof CSSAnimation && animation.animationName === "pudding-transcript-title-sweep") {
      // Every active label samples the same document clock, even after a remount.
      animation.startTime = 0;
    }
  }
}

export function TranscriptActivityLabel({ active, children, className }: { active?: boolean; children: ReactNode; className?: string }) {
  const labelRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (active && labelRef.current) syncActivitySweep(labelRef.current);
  }, [active]);
  function handleAnimationStart(event: AnimationEvent<HTMLSpanElement>) {
    // Also resync when a motion preference change enables the CSS animation.
    if (event.animationName === "pudding-transcript-title-sweep") syncActivitySweep(event.currentTarget);
  }
  return (
    <span ref={labelRef} className={className} data-transcript-activity-label={active || undefined} onAnimationStart={active ? handleAnimationStart : undefined}>
      {children}
    </span>
  );
}

export function TranscriptDisclosure({
  action,
  children,
  className,
  contentClassName,
  failure,
  warning,
  icon,
  iconClassName,
  open,
  shimmerTitle,
  summary,
  summaryTabIndex = -1,
  title,
  truncateTitleFirst,
  onSummaryClick,
  onSummaryKeyDown,
  onToggle,
}: TranscriptDisclosureProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const expandable = children != null;
  const resolvedOpen = open ?? localOpen;
  const [mounted, setMounted] = useState(resolvedOpen);
  const [visualOpen, setVisualOpen] = useState(resolvedOpen);
  const detailsOpen = resolvedOpen || mounted;
  const measureItem = useContext(TranscriptItemMeasureContext);
  const previousLayoutRef = useRef({ expandable, open: resolvedOpen, mounted });

  useEffect(() => {
    if (!expandable) {
      setMounted(false);
      setVisualOpen(false);
      return;
    }
    // In a touch scroller, animating the row height can leave WebKit painting
    // earlier positions of the text and tables below the disclosure.
    const instant =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce), (pointer: coarse)").matches;
    if (instant || typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
      setMounted(resolvedOpen);
      setVisualOpen(resolvedOpen);
      return;
    }
    if (resolvedOpen) {
      setMounted(true);
      let frame2 = 0;
      const frame1 = window.requestAnimationFrame(() => {
        frame2 = window.requestAnimationFrame(() => {
          setVisualOpen(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(frame1);
        window.cancelAnimationFrame(frame2);
      };
    }
    setVisualOpen(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [expandable, resolvedOpen]);

  useLayoutEffect(() => {
    const previous = previousLayoutRef.current;
    previousLayoutRef.current = { expandable, open: resolvedOpen, mounted };
    if (
      !measureItem ||
      (previous.expandable === expandable &&
        previous.open === resolvedOpen &&
        previous.mounted === mounted)
    ) {
      return;
    }
    queueMicrotask(measureItem);
  }, [expandable, measureItem, mounted, resolvedOpen]);

  function handleBodyTransitionEnd(event: TransitionEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.propertyName !== "grid-template-rows") {
      return;
    }
    if (!resolvedOpen) {
      setMounted(false);
    }
    if (measureItem) {
      queueMicrotask(measureItem);
    }
  }

  const row = (
    <>
      <TranscriptActivityIcon className={iconClassName}>{icon}</TranscriptActivityIcon>
      <span className="flex min-w-0 items-center gap-1.5">
        <TranscriptActivityLabel active={shimmerTitle} className="flex min-w-0 items-center gap-1.5">
          <span className={cn("truncate", !truncateTitleFirst && "shrink-0")}>{title}</span>
          {summary != null ? (
            <span className={cn("min-w-0 truncate text-muted-foreground", truncateTitleFirst && "max-w-1/2 shrink-0")}>
              {summary}
            </span>
          ) : null}
        </TranscriptActivityLabel>
        {failure || warning ? (
          <span aria-label={failure || warning} role="img">
            <CircleAlert aria-hidden="true" className={cn("size-3.5 shrink-0", failure ? "text-destructive" : "text-warning")} />
          </span>
        ) : null}
        {expandable ? (
          <span className="shrink-0">
            <ChevronRight className={cn("size-3.5 transition-transform duration-200 ease-out", resolvedOpen && "rotate-90")} />
          </span>
        ) : null}
        {action != null ? (
          <span className="inline-flex shrink-0 items-center" data-transcript-header-action onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
            {action}
          </span>
        ) : null}
      </span>
    </>
  );

  if (!expandable) {
    return (
      <div className={cn(disclosureRowClassName, "w-full text-[13px] leading-[1.5] text-foreground/70", className)}>
        {row}
      </div>
    );
  }

  return (
    <details
      className={cn("min-w-0 max-w-full overflow-hidden text-[13px] leading-[1.5] text-foreground/70", className)}
      open={detailsOpen}
      onToggle={(event) => {
        // Our render can queue a toggle event while the exit animation keeps the element open.
        if (event.currentTarget.open !== detailsOpen) onToggle?.(event);
      }}
    >
      <summary
        className={cn(disclosureRowClassName, "w-fit max-w-full cursor-default list-none outline-none hover:text-foreground focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset pointer-coarse:w-full pointer-coarse:touch-manipulation [&::-webkit-details-marker]:hidden")}
        tabIndex={summaryTabIndex}
        onClick={(event) => {
          onSummaryClick?.(event);
          if (open === undefined && !event.defaultPrevented) {
            // Native <details> toggles before its asynchronous toggle event.
            // Commit local state first so layout measurement runs before paint.
            event.preventDefault();
            setLocalOpen((current) => !current);
          }
        }}
        onKeyDown={(event) => {
          onSummaryKeyDown?.(event);
          if (open === undefined && !event.defaultPrevented && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            setLocalOpen((current) => !current);
          }
        }}
      >
        {row}
      </summary>
      {mounted ? (
        <div
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
            visualOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
          onTransitionEnd={handleBodyTransitionEnd}
        >
          <div className="min-h-0 min-w-0 overflow-hidden">
            <div className={cn("min-w-0 max-w-full py-1", contentClassName)}>{children}</div>
          </div>
        </div>
      ) : null}
    </details>
  );
}
