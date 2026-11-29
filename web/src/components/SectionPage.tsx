import type { ComponentProps, ReactNode } from "react";

import { ArrowLeft } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// 概览、资源库与详情页共用内容外框；桌面内容宽 1120px，左右各留 40px。
export function SectionPage({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("@container/section-page pudding-section-page mx-auto w-full max-w-[1200px] px-6 py-(--section-page-padding) sm:px-10", className)} {...props} />;
}

// 页面内容标题，与承载桌面窗口工具栏的 PageHeader 分开。
export function SectionPageHeader({
  actions,
  back,
  badges,
  className,
  description,
  icon,
  title,
}: {
  actions?: ReactNode;
  back?: { label: ReactNode; onBack: () => void };
  badges?: ReactNode;
  className?: string;
  description?: ReactNode;
  icon?: ReactNode;
  title: ReactNode;
}) {
  const header = (
    <header className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-2", !back && className)}>
      <div className="flex min-w-0 max-w-full flex-auto items-start gap-3">
        {icon ? <div className="flex size-10 shrink-0 items-center justify-center [&>*]:size-10">{icon}</div> : null}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="min-w-0 break-words text-[28px] leading-9 font-semibold tracking-tight">{title}</h2>
            {badges ? <div className="flex flex-wrap items-center gap-2">{badges}</div> : null}
          </div>
        </div>
      </div>
      {actions ? <div className="flex min-h-9 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      {description ? <div className={cn("min-w-0 basis-full text-sm leading-6 text-muted-foreground", icon && "pl-13")}>
        <div className="max-w-3xl">{description}</div>
      </div> : null}
    </header>
  );

  if (!back) {
    return header;
  }

  return (
    <div className={cn("flex flex-col gap-3.5", className)}>
      <Button
        data-section-back
        type="button"
        variant="ghost"
        size="sm"
        onClick={back.onBack}
        className="-ml-3 h-8 w-fit gap-1.5 px-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-3.5" />
        <span>{back.label}</span>
      </Button>
      {header}
    </div>
  );
}

export const sectionCardClassName = "rounded-xl border border-border/70 bg-card";
export const sectionCardHoverClassName = "transition-colors duration-150 hover:border-foreground/20";
export const sectionListClassName = `${sectionCardClassName} divide-y divide-border/50 overflow-hidden`;
