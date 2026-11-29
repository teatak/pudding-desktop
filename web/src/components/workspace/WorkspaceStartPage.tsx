import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function WorkspaceStartPage({ icon, title, children, contentClassName }: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  contentClassName?: string;
}) {
  return (
    <section aria-label={title} className="absolute inset-0 z-[1] overflow-y-auto bg-[var(--workspace-background)]">
      <div className={cn("min-h-full px-6", icon ? "grid grid-cols-1 grid-rows-[1fr_auto_1.5fr] items-center justify-items-center py-12" : "flex items-center justify-center py-6")}>
        <div className={cn("w-full max-w-lg text-center", icon && "row-start-2", contentClassName)}>
          {icon ? <div aria-hidden="true" className="mb-6 flex h-20 items-center justify-center">{icon}</div> : null}
          <h2 className="text-xl font-medium tracking-tight text-muted-foreground">{title}</h2>
          <div className={cn("empty:hidden", icon ? "mt-7" : "mt-5")}>{children}</div>
        </div>
      </div>
    </section>
  );
}
