import type { ComponentProps, ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/Spinner";
import { cn } from "@/lib/utils";

export type StatusTone = "neutral" | "success" | "info" | "warning" | "danger";

const tones: Record<StatusTone, string> = {
  neutral: "border-border/60 bg-muted/50 text-muted-foreground",
  success: "border-success/20 bg-success/10 text-emerald-700 dark:text-emerald-400",
  info: "border-info/20 bg-info/10 text-info",
  warning: "border-warning/20 bg-warning/10 text-amber-700 dark:text-amber-400",
  danger: "border-destructive/20 bg-destructive/10 text-destructive",
};

// Display only: each resource owns its status and localized label.
export function StatusBadge({ children, className, icon, busy, tone = "neutral", ...props }: Omit<ComponentProps<"span">, "children"> & {
  children: ReactNode;
  icon?: ReactNode;
  busy?: boolean;
  tone?: StatusTone;
}) {
  return (
    <Badge variant="outline" data-status-tone={tone} className={cn("h-auto min-h-5 gap-1 rounded-full px-2 py-0.5 text-xs leading-4 font-medium", tones[tone], className)} {...props}>
      {busy ? <Spinner className="size-3" /> : icon ? <span aria-hidden="true" className="inline-flex shrink-0 [&>svg]:size-3">{icon}</span> : null}
      {children}
    </Badge>
  );
}
