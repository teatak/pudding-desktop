import { cn } from "@/lib/utils";

export function UpdateDot({ label, className }: { label: string; className?: string }) {
  return <span role="img" aria-label={label} data-update-dot
    className={cn("block size-2.5 shrink-0 rounded-full border-2 border-background bg-destructive", className)} />;
}
