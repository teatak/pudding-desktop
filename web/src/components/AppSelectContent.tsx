import type { ComponentProps } from "react";

import { SelectContent, SelectItem } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { floatingItemClassName, floatingSurfaceClassName } from "@/lib/floatingStyles";

export function AppSelectItem({ className, ...props }: ComponentProps<typeof SelectItem>) {
  return <SelectItem className={cn(floatingItemClassName, "pr-8", className)} {...props} />;
}

export function AppSelectContent({
  className,
  position = "popper",
  side = "bottom",
  align = "start",
  ...props
}: ComponentProps<typeof SelectContent>) {
  return (
    <SelectContent
      align={align}
      className={cn(floatingSurfaceClassName, "no-drag-region p-1.5 [&_[data-slot=select-group]]:p-0", className)}
      position={position}
      side={side}
      {...props}
    />
  );
}
