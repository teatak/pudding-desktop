import type { ComponentProps } from "react";

import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { floatingItemClassName, floatingSurfaceClassName } from "@/lib/floatingStyles";

const contentClassName = cn(floatingSurfaceClassName, "min-w-40 w-max p-1.5");
const itemClassName = floatingItemClassName;
const radioItemClassName = cn(floatingItemClassName, "pr-8");
const labelClassName = "min-h-[26px] gap-2 px-2 py-0.5 text-[13px] leading-5 font-normal text-muted-foreground";
const separatorClassName = "mx-1 my-1 bg-foreground/10";

export function AppDropdownMenuContent({ className, ...props }: ComponentProps<typeof DropdownMenuContent>) {
  return <DropdownMenuContent collisionPadding={8} className={cn(contentClassName, className)} data-app-floating-content="" {...props} />;
}

export function AppDropdownMenuItem({ className, ...props }: ComponentProps<typeof DropdownMenuItem>) {
  return <DropdownMenuItem className={cn(itemClassName, className)} {...props} />;
}

export function AppDropdownMenuRadioItem({ className, ...props }: ComponentProps<typeof DropdownMenuRadioItem>) {
  return <DropdownMenuRadioItem className={cn(radioItemClassName, className)} {...props} />;
}

export function AppDropdownMenuLabel({ className, ...props }: ComponentProps<typeof DropdownMenuLabel>) {
  return <DropdownMenuLabel className={cn(labelClassName, className)} {...props} />;
}

export function AppDropdownMenuSeparator({ className, ...props }: ComponentProps<typeof DropdownMenuSeparator>) {
  return <DropdownMenuSeparator className={cn(separatorClassName, className)} {...props} />;
}

export function AppDropdownMenuSubContent({ className, ...props }: ComponentProps<typeof DropdownMenuSubContent>) {
  return <DropdownMenuSubContent className={cn(contentClassName, className)} data-app-floating-content="" {...props} />;
}

export function AppDropdownMenuSubTrigger({ className, ...props }: ComponentProps<typeof DropdownMenuSubTrigger>) {
  return <DropdownMenuSubTrigger className={cn(itemClassName, className)} {...props} />;
}

export function AppContextMenuContent({ className, ...props }: ComponentProps<typeof ContextMenuContent>) {
  return <ContextMenuContent collisionPadding={8} className={cn(contentClassName, className)} data-app-floating-content="" {...props} />;
}

export function AppContextMenuItem({ className, ...props }: ComponentProps<typeof ContextMenuItem>) {
  return <ContextMenuItem className={cn(itemClassName, className)} {...props} />;
}

export function AppContextMenuSeparator({ className, ...props }: ComponentProps<typeof ContextMenuSeparator>) {
  return <ContextMenuSeparator className={cn(separatorClassName, className)} {...props} />;
}

export function AppContextMenuSubContent({ className, ...props }: ComponentProps<typeof ContextMenuSubContent>) {
  return <ContextMenuSubContent className={cn(contentClassName, className)} data-app-floating-content="" {...props} />;
}

export function AppContextMenuSubTrigger({ className, ...props }: ComponentProps<typeof ContextMenuSubTrigger>) {
  return <ContextMenuSubTrigger className={cn(itemClassName, className)} {...props} />;
}
