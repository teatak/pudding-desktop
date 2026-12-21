import type { ComponentProps, ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function BrowserToolbarInput({
  leading,
  className,
  children,
  ...props
}: ComponentProps<typeof Input> & { leading?: ReactNode }) {
  return (
    <div className="group relative flex h-8 min-w-0 flex-1 items-center rounded-full border border-transparent bg-muted/70 transition-colors hover:bg-muted focus-within:border-ring focus-within:bg-muted">
      {leading && (
        <span className="pointer-events-none absolute inset-y-0 left-0 grid aspect-square place-items-center text-muted-foreground">
          {leading}
        </span>
      )}
      <Input
        {...props}
        className={cn(
          "h-7 min-w-0 flex-1 border-0 bg-transparent text-sm shadow-none focus-visible:ring-0 dark:bg-transparent",
          leading && "pl-8",
          className,
        )}
      />
      {children}
    </div>
  );
}
