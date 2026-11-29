import { useEffect, useState, type ComponentProps, type ReactElement, type ReactNode, type RefObject } from "react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

// 提示不承载交互；离开触发器即关闭，避免 Radix 的鼠标过渡区阻止相邻提示打开。
export function AppTooltipProvider(props: Omit<ComponentProps<typeof TooltipProvider>, "disableHoverableContent">) {
  return <TooltipProvider {...props} disableHoverableContent />;
}

export function AppTooltip({ children, content, open, side = "bottom" }: {
  children: ReactElement; content: ReactNode; open?: boolean; side?: ComponentProps<typeof TooltipContent>["side"];
}) {
  return (
    <Tooltip open={open}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} className="break-words">{content}</TooltipContent>
    </Tooltip>
  );
}

// Measure on hover or keyboard focus; only an open tooltip observes later resizes.
export function TruncatedTooltip({ children, content, textRef, side = "right" }: {
  children: ReactElement; content: string; textRef: RefObject<HTMLElement | null>; side?: ComponentProps<typeof TooltipContent>["side"];
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = textRef.current;
    if (!open || !element) return;
    const observer = new ResizeObserver(() => {
      if (element.scrollWidth <= element.clientWidth) setOpen(false);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, textRef, content]);
  return <Tooltip open={open} onOpenChange={next => {
    const element = textRef.current;
    setOpen(Boolean(next && element && element.scrollWidth > element.clientWidth));
  }}>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent side={side} collisionPadding={8} className="max-w-[min(20rem,var(--radix-tooltip-content-available-width))] break-words">{content}</TooltipContent>
  </Tooltip>;
}
