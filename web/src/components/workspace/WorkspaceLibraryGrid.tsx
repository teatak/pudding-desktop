import { useLayoutEffect, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { activityPreviewCount } from "@/components/ActivityGroup";
import { AppTooltip } from "@/components/AppTooltip";
import { ChevronDown, Star } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { WorkspacePresentation } from "@/state/workspaceStore";
import { formatShortcutAge, libraryGridColumns, libraryGridGap } from "./libraryPresentation";

// 共用内容区宽度，按各自的列数截取两行，键盘导航也只遍历可见卡片。
export function useLibraryColumns(contentRef: RefObject<HTMLDivElement | null>, presentation: WorkspacePresentation) {
  const [columns, setColumns] = useState(() => libraryGridColumns(888));
  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    const update = () => {
      const width = content.clientWidth;
      if (!width) return;
      const next = libraryGridColumns(width);
      setColumns(prev => prev.shortcuts === next.shortcuts && prev.activity === next.activity && prev.studio === next.studio ? prev : next);
    };
    // 进出专注模式时在首帧绘制前重测，避免新宽度下短暂显示旧列数。
    update();
    const observer = new ResizeObserver(update);
    observer.observe(content);
    return () => observer.disconnect();
  }, [contentRef, presentation]);
  return columns;
}

export function LibraryExpandButton({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  const { t } = useI18n();
  return (
    <Button type="button" size="xs" variant="ghost" aria-expanded={expanded} onClick={onToggle}
      className="-mr-2 ml-auto gap-1 text-xs font-normal text-muted-foreground">
      {t(expanded ? "session.showLess" : "workspace.viewAll")}
      <ChevronDown className={cn("size-3.5", expanded && "rotate-180")} aria-hidden />
    </Button>
  );
}

export function WorkspaceLibraryGrid({ kind, title, count, columns, expanded, onToggle, children }: {
  kind: "shortcuts" | "favorites" | "studio" | "outputs";
  title: string;
  count: number;
  columns: number;
  expanded: boolean;
  onToggle: () => void;
  children: (limit: number) => ReactNode;
}) {
  const outputs = kind === "outputs";
  const limit = outputs ? activityPreviewCount : columns * 2;
  const shortcuts = kind === "shortcuts";
  return (
    <section aria-label={title} data-overview-outputs={outputs || undefined}
      data-library-shortcuts={shortcuts || kind === "favorites" || undefined}
      data-library-favorites={kind === "favorites" || undefined} data-library-studio={kind === "studio" || undefined}>
      <div className="mb-2 flex min-h-7 items-center gap-2">
        <h2 className={cn("font-semibold", shortcuts ? "text-[17px]" : "text-[15px]")}>{title}</h2>
        {!shortcuts && <span className="text-xs tabular-nums text-muted-foreground">{count}</span>}
        {count > limit && <LibraryExpandButton expanded={expanded} onToggle={onToggle} />}
      </div>
      <div className="grid"
        style={{ gap: outputs ? 2 : libraryGridGap, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {children(expanded ? count : limit)}
      </div>
    </section>
  );
}

export const shortcutSurfaceClassName = "rounded-xl transition-colors hover:bg-item-hover focus-visible:bg-item-hover";

export function LibraryTime({ timestamp, className }: { timestamp: number; className?: string }) {
  const { locale, t } = useI18n();
  if (!Number.isFinite(timestamp)) return null;
  return <time dateTime={new Date(timestamp).toISOString()} className={className}>
    {formatShortcutAge(Date.now() - timestamp, new Intl.RelativeTimeFormat(locale), t("workspace.overview.justNow"))}
  </time>;
}

export function WorkspaceShortcutButton({ icon, label, openedAt, starred, children, className, ...props }: ComponentProps<"button"> & {
  icon: ReactNode;
  label: string;
  openedAt?: number;
  starred?: boolean;
}) {
  const { t } = useI18n();
  return (
    <AppTooltip content={<span>{label} · {openedAt !== undefined && Number.isFinite(openedAt) && (
      <><LibraryTime timestamp={openedAt} /> · </>
    )}{children}</span>}>
      <button type="button" {...props}
        className={cn("flex w-full min-w-0 flex-col items-center justify-center rounded-xl px-1 py-2.5 focus-visible:ring-2 focus-visible:ring-ring", className)}>
        <span className="relative grid size-11 shrink-0 place-items-center">
          {icon}
          {starred && (
            <span className="absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full bg-background">
              <Star role="img" aria-label={t("workspace.library.saved")} className="size-3 fill-current text-info opacity-75 dark:opacity-100" />
            </span>
          )}
        </span>
        <span className="mt-[7px] max-w-full truncate text-[13px] leading-4.5 font-medium">{label}</span>
      </button>
    </AppTooltip>
  );
}
