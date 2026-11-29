import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function StudioTitleInput({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <div className="min-w-0 flex-1">
      <Input
        {...props}
        className={cn("field-sizing-content h-6 w-auto min-w-8 max-w-full truncate rounded-none border-0 px-0 py-0 font-medium shadow-none focus-visible:ring-0 dark:bg-transparent", className)}
      />
    </div>
  );
}
