import type { ComponentProps } from "react";

import { CommandDialog as BaseCommandDialog } from "@/components/ui/command";
import { DialogContent as BaseDialogContent, DialogFooter as BaseDialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// 产品弹窗样式在业务层统一，保留 shadcn 的焦点、关闭和 Portal 行为。
export function DialogContent({ className, ...props }: ComponentProps<typeof BaseDialogContent>) {
  return <BaseDialogContent className={cn("pudding-dialog-content", className)} {...props} />;
}

export function CommandDialog({ className, ...props }: ComponentProps<typeof BaseCommandDialog>) {
  return <BaseCommandDialog className={cn("pudding-dialog-content", className)} {...props} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<typeof BaseDialogFooter>) {
  return <BaseDialogFooter className={cn("border-0 bg-transparent", className)} {...props} />;
}

export function DialogCancelButton({ variant = "ghost", type = "button", ...props }: ComponentProps<typeof Button>) {
  return <Button data-dialog-cancel type={type} variant={variant} {...props} />;
}

export {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
