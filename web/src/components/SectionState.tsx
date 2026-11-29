import type { ComponentProps, ReactNode } from "react";

import { CircleAlert, CircleDashed } from "@/components/icons";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/Spinner";
import { sectionCardClassName } from "@/components/SectionPage";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

export function SectionEmptyState({ title, description, icon, action, compact = false, error = false, className, ...props }: Omit<ComponentProps<"div">, "title" | "children"> & {
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  error?: boolean;
}) {
  const glyph = icon ?? (compact ? null : error ? <CircleAlert /> : <CircleDashed />);
  return (
    <Empty role={error ? "alert" : undefined} className={cn(sectionCardClassName, "min-h-44 flex-none gap-4 border-dashed px-6 py-8", compact && "min-h-0 items-start gap-3 px-4 py-5 text-left", error && "border-destructive/20", className)} {...props}>
      <EmptyHeader className={cn("max-w-lg gap-2", compact && "items-start text-left")}>
        {glyph ? <EmptyMedia variant="icon" aria-hidden="true" className={cn("mb-0 size-10 rounded-lg bg-muted text-muted-foreground [&>svg]:size-5", error && "bg-destructive/10 text-destructive")}>{glyph}</EmptyMedia> : null}
        {title ? <EmptyTitle className="text-sm font-medium">{title}</EmptyTitle> : null}
        {description ? <EmptyDescription className={cn("break-words text-sm leading-6", error && "text-destructive")}>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent className={cn("gap-2", compact && "items-start")}>{action}</EmptyContent> : null}
    </Empty>
  );
}

export function SectionLoadingState({ label, compact = false, className, ...props }: ComponentProps<"div"> & {
  label?: string;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={cn(sectionCardClassName, "flex min-h-44 items-center justify-center gap-2 px-6 py-8 text-sm text-muted-foreground", compact && "min-h-0 px-4 py-5", className)} {...props}>
      <Spinner />
      <span>{label ?? t("common.loading")}</span>
    </div>
  );
}
