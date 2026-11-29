import type { ComponentProps } from "react";

import { DialogContent } from "@/components/AppDialog";
import { AlertDialogContent } from "@/components/ConfirmationDialog";
import { cn } from "@/lib/utils";
import "./SectionDialog.css";

const contentClassName = "section-dialog max-h-[calc(100svh-2rem)] gap-5 overflow-y-auto rounded-xl p-6";

// Presentation only; the existing dialog primitives still own focus and dismissal.
export function SectionDialogContent({ className, ...props }: ComponentProps<typeof DialogContent>) {
  return <DialogContent className={cn(contentClassName, "sm:max-w-lg", className)} {...props} />;
}

export function SectionAlertDialogContent({ className, ...props }: ComponentProps<typeof AlertDialogContent>) {
  return <AlertDialogContent className={cn(contentClassName, className)} {...props} />;
}
