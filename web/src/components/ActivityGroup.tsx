import { ChevronDown } from "@/components/icons";
import { useId, useState, type ReactNode } from "react";

import { ShellActionButton } from "@/components/ShellActionButton";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export const activityRowClass = "pudding-custom-radius mx-1.5 h-9 min-w-0 justify-start gap-2 rounded-lg px-2.5 text-left text-xs";
export const activityPreviewCount = 3;

export const overviewActivityCardClass = "flex min-w-0 items-center rounded-xl border border-border/50 bg-muted/20 transition-colors hover:border-border/80 hover:bg-accent/40";
export const overviewActivityButtonClass = "flex min-h-14 min-w-0 flex-1 cursor-default items-center gap-2.5 rounded-xl px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function overviewActivityGridClass(columns: number) {
  return cn("grid gap-2.5", columns === 2 ? "grid-cols-2" : "grid-cols-1");
}

export function ActivityMore({ count, expanded, onToggle }: { count: number; expanded: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  if (count <= activityPreviewCount) return null;
  return (
    <ShellActionButton size="xs" aria-expanded={expanded} className="mx-1.5 self-start text-muted-foreground" onClick={onToggle}>
      {expanded ? t("session.showLess") : t("session.showMore").replace("{count}", String(count - activityPreviewCount))}
    </ShellActionButton>
  );
}

export function ActivityHeading({ title, count, open, onToggle }: {
  title: string;
  count: number | string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle}
      className="no-drag-region flex h-7 min-w-0 flex-1 cursor-default items-center gap-1 pudding-round-action px-2.5 text-xs hover:bg-interactive-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring">
      <span className="mr-auto truncate font-medium">{title}</span>
      <span className="text-[11px] tabular-nums text-muted-foreground">{count}</span>
      <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", !open && "-rotate-90")} />
    </button>
  );
}

export function ActivityGroup({ title, count, children }: {
  title: string;
  count: number;
  children: (limit: number) => ReactNode;
}) {
  const headingID = useId();
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  return (
    <section aria-labelledby={headingID} className="pointer-events-auto min-w-0 shrink-0">
      <h2 id={headingID} className="mx-1.5 flex">
        <ActivityHeading title={title} count={count} open={open} onToggle={() => setOpen(!open)} />
      </h2>
      <div hidden={!open} className="flex flex-col">
        {children(all ? count : activityPreviewCount)}
        <ActivityMore count={count} expanded={all} onToggle={() => setAll(!all)} />
      </div>
    </section>
  );
}
