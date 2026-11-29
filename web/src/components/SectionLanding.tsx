import type { ComponentProps, ReactNode } from "react";

import { ArrowUpRight } from "@/components/icons";
import { SectionPage, SectionPageHeader, sectionCardClassName, sectionCardHoverClassName, sectionListClassName } from "@/components/SectionPage";
import { cn } from "@/lib/utils";

// 画布、定时任务、项目未选中条目时的首页，三处同一版式：标题、说明，下面是一排卡片与列表，最后是脚注。
export type LandingAccent = "violet" | "teal" | "blue" | "amber" | "rose" | "slate";

const accentClasses: Record<LandingAccent, { icon: string; focus: string; hover: string }> = {
  violet: {
    icon: "text-violet-500 dark:text-violet-400",
    focus: "focus-visible:border-violet-400 focus-visible:ring-violet-400/30",
    hover: "group-hover:text-violet-500 dark:group-hover:text-violet-400",
  },
  teal: {
    icon: "text-teal-500 dark:text-teal-400",
    focus: "focus-visible:border-teal-400 focus-visible:ring-teal-400/30",
    hover: "group-hover:text-teal-500 dark:group-hover:text-teal-400",
  },
  blue: {
    icon: "text-blue-500 dark:text-blue-400",
    focus: "focus-visible:border-blue-400 focus-visible:ring-blue-400/30",
    hover: "group-hover:text-blue-500 dark:group-hover:text-blue-400",
  },
  amber: {
    icon: "text-amber-500 dark:text-amber-400",
    focus: "focus-visible:border-amber-400 focus-visible:ring-amber-400/30",
    hover: "group-hover:text-amber-500 dark:group-hover:text-amber-400",
  },
  rose: {
    icon: "text-rose-500 dark:text-rose-400",
    focus: "focus-visible:border-rose-400 focus-visible:ring-rose-400/30",
    hover: "group-hover:text-rose-500 dark:group-hover:text-rose-400",
  },
  slate: {
    icon: "text-muted-foreground",
    focus: "focus-visible:border-slate-400 focus-visible:ring-slate-400/30",
    hover: "group-hover:text-slate-500",
  },
};

export function SectionLanding({
  actions,
  badges,
  children,
  description,
  footnote,
  title,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  // 标题右侧的页面操作，例如创建项目。
  actions?: ReactNode;
  badges?: ReactNode;
  children: ReactNode;
  description: ReactNode;
  footnote?: ReactNode;
  title: ReactNode;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" {...props}>
      <SectionPage>
        <SectionPageHeader title={title} description={description} actions={actions} badges={badges} />
        <div className="mt-(--section-page-gap) grid gap-(--section-page-gap)">{children}</div>
        {footnote ? <div className="mt-6 text-xs text-muted-foreground">{footnote}</div> : null}
      </SectionPage>
    </div>
  );
}

// 首页的卡片行：窄窗口时自动换行，最宽一行四张；卡片不足一行时保持同样列宽，不拉伸。
export function LandingCardGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4">{children}</div>;
}

// 首页卡片：上半部是示意图，下半部是图标、标题与说明；图标已画在示意图里时可以省略。
export function LandingCard({
  accent,
  className,
  description,
  icon,
  preview,
  title,
  ...props
}: Omit<ComponentProps<"button">, "title" | "children"> & {
  accent: LandingAccent;
  description: ReactNode;
  icon?: ReactNode;
  preview: ReactNode;
  title: ReactNode;
}) {
  const colors = accentClasses[accent];
  return (
    <button
      type="button"
      className={cn(
        "group grid grid-rows-[8rem_1fr] overflow-hidden p-0 text-left focus-visible:outline-none focus-visible:ring-2",
        sectionCardClassName,
        sectionCardHoverClassName,
        colors.focus,
        className,
      )}
      {...props}
    >
      {preview}
      <span className="flex min-w-0 flex-col p-4 pb-5">
        <span className={cn("grid items-start gap-2.5", icon ? "grid-cols-[auto_minmax(0,1fr)_auto]" : "grid-cols-[minmax(0,1fr)_auto]")}>
          {icon ? <span className={cn("mt-1 flex shrink-0 [&>svg]:size-4", colors.icon)}>{icon}</span> : null}
          <span className="truncate text-base leading-6 font-semibold">{title}</span>
          <ArrowUpRight className={cn("mt-1 size-4 text-muted-foreground/50 transition-colors", colors.hover)} />
        </span>
        <span className="mt-2 line-clamp-2 text-sm leading-5 text-muted-foreground">{description}</span>
      </span>
    </button>
  );
}

// 「从零开始」一类卡片的示意图：虚线框里一个加号。
export function LandingBlankPreview({ className }: { className?: string } = {}) {
  return (
    <div aria-hidden className={cn("flex h-32 items-center justify-center bg-muted/55", className)}>
      <div className="flex size-16 items-center justify-center rounded-2xl border border-dashed border-foreground/20 bg-background/60 text-2xl font-light text-muted-foreground">+</div>
    </div>
  );
}

// 首页的简洁卡片：图标、标题与一行说明，没有示意图。
export function LandingTile({
  className,
  description,
  icon,
  iconClassName,
  title,
  ...props
}: Omit<ComponentProps<"button">, "title" | "children"> & {
  description: ReactNode;
  icon: ReactNode;
  // 图标自带底色时（如画布图标）去掉默认的灰底。
  iconClassName?: string;
  title: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex min-w-0 items-center gap-3 px-4 py-3.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        sectionCardClassName,
        sectionCardHoverClassName,
        className,
      )}
      {...props}
    >
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground [&>svg]:size-6", iconClassName)}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">{title}</span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{description}</span>
      </span>
    </button>
  );
}

// 首页的简洁卡片行。
export function LandingTileGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4">{children}</div>;
}

// 首页的分区：可选的小标题加内容。
export function LandingSection({ children, title, ...props }: Omit<ComponentProps<"section">, "title"> & { title?: ReactNode }) {
  return (
    <section className="grid gap-4" {...props}>
      {title ? <h3 className="text-base font-semibold">{title}</h3> : null}
      {children}
    </section>
  );
}

// 首页的列表区：小标题加一组行，行样式与详情页列表一致。
export function LandingList({ children, title }: { children: ReactNode; title: ReactNode }) {
  return (
    <LandingSection title={title}>
      <div className={sectionListClassName}>{children}</div>
    </LandingSection>
  );
}

export function LandingListRow({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex w-full min-w-0 items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-(--interactive-hover) focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
        className,
      )}
      {...props}
    />
  );
}
