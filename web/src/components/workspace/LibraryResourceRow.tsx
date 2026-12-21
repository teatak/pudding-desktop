import type { StudioIcon as StudioIconValue } from "@/contracts/studio";
import { useState, type ReactNode } from "react";
import { BrowserFavicon } from "@/browser/BrowserFavicon";
import {
  AppDropdownMenuContent,
  AppDropdownMenuItem,
} from "@/components/AppMenu";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import {
  Globe,
  Info,
  Star,
  MoreHorizontalIcon as MoreHorizontal,
} from "@/components/icons";
import { ShellActionButton } from "@/components/ShellActionButton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/AppDialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { formatRelative } from "@/lib/time";

export function LibraryResourceIcon({
  entry,
  compact = false,
}: {
  entry: {
    kind: "studio" | "web";
    itemKind?: string;
    icon?: StudioIconValue;
    iconColor?: string;
    url?: string;
    faviconURL?: string;
  };
  compact?: boolean;
}) {
  const iconClass = compact ? "size-3.5" : "size-4";
  if (entry.kind === "studio") {
    return (
      <StudioItemIcon
        size={compact ? "xs" : "md"}
        kind={entry.itemKind}
        icon={entry.icon}
        iconColor={entry.iconColor}
        roundGlyph
        className={compact ? undefined : "size-7"}
      />
    );
  }
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted/60 dark:bg-muted/40 text-muted-foreground",
        compact ? "size-5" : "size-7",
      )}
    >
      <BrowserFavicon
        pageURL={entry.url!}
        faviconURL={entry.faviconURL}
        className={iconClass}
        fallback={
          <Globe className={cn(iconClass, "text-muted-foreground")} />
        }
      />
    </span>
  );
}

export function LibraryResourceRow({
  title,
  description,
  icon,
  date,
  dateLabel,
  available = true,
  disabled = false,
  details,
  actions,
  onOpen,
  layout = "row",
  starred = false,
}: {
  layout?: "row" | "shortcut" | "card" | "visit";
  starred?: boolean;
  title: string;
  description: string;
  icon: ReactNode;
  date: string;
  dateLabel: string;
  available?: boolean;
  disabled?: boolean;
  details: { label: string; value: string }[];
  actions: ReactNode;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const [showDetails, setShowDetails] = useState(false);
  const exactTime = new Date(date).toLocaleString(locale);
  return (
    <div
      data-library-row
      className={cn(
        // 整行/整张卡片都是打开区域（见打开按钮的 after 覆盖层）；悬停与侧栏、标签共用交互底色。
        "group relative flex min-w-0 items-center gap-2.5 transition-colors hover:bg-(--interactive-hover) has-[:focus-visible]:bg-(--interactive-hover) has-[[aria-haspopup=menu][aria-expanded=true]]:bg-(--interactive-hover)",
        layout === "row" && "min-h-14 px-3 py-2.5",
        layout === "shortcut" && "w-full gap-1 rounded-lg border border-border/50 bg-muted/20 hover:border-border/80 px-1 py-0.5",
        layout === "card" && "min-h-14 w-full gap-1 rounded-xl border border-border/80 py-2 pr-1.5 pl-2.5 hover:border-border",
        layout === "visit" && "min-h-9 rounded-md px-2 py-1",
      )}
    >
      <button
        data-library-open
        type="button"
        title={title}
        className={cn(
          "flex min-w-0 flex-1 items-center rounded-md text-left after:absolute after:inset-0 disabled:opacity-50",
          layout === "shortcut" ? "min-h-9 gap-2 px-1 py-1.5" : "min-h-10 gap-2.5 p-0",
          layout === "visit" && "min-h-7",
        )}
        disabled={!available || disabled}
        onClick={onOpen}
      >
        {icon}
        <span className="min-w-0 flex-1">
          <span className={cn("flex items-center gap-1.5 text-[13px] leading-tight font-medium", layout === "visit" && "font-normal")}>
            <span className="truncate">{title}</span>
            {starred ? (
              <Star
                aria-label={t("workspace.favorite")}
                className="size-3 shrink-0 fill-current text-amber-500"
              />
            ) : null}
          </span>
          {layout !== "visit" && (layout !== "shortcut" || !available) ? (
            <span className="mt-0.5 block truncate text-xs leading-tight text-muted-foreground">
              {available ? description : t("workspace.sourceUnavailable")}
            </span>
          ) : null}
        </span>
        {layout === "visit" && (
          <span className="hidden w-24 shrink-0 truncate text-xs text-muted-foreground @min-[36rem]:block">{description}</span>
        )}
      </button>
      <div className="relative z-10 grid min-w-6 shrink-0 items-center justify-items-end">
        {layout === "row" || layout === "visit" ? (
          <time
            dateTime={date}
            aria-label={`${dateLabel} ${exactTime}`}
            className="col-start-1 row-start-1 whitespace-nowrap text-right text-xs tabular-nums text-muted-foreground group-hover:invisible group-has-[:focus-visible]:invisible group-has-[[aria-haspopup=menu][aria-expanded=true]]:invisible"
          >
            {formatRelative(date, locale)}
          </time>
        ) : null}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* 外框按钮的悬停是半透明叠加，叠在卡片/行的悬停底色上仍看得出；展开时保持选中底色。 */}
            <ShellActionButton
              size="icon-xs"
              className="col-start-1 row-start-1 text-muted-foreground opacity-0 transition-none group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 aria-expanded:opacity-100"
              aria-label={`${t("workspace.resourceActions")} ${title}`}
            >
              <MoreHorizontal className="size-3.5" />
            </ShellActionButton>
          </DropdownMenuTrigger>
          <AppDropdownMenuContent align="end">
            <AppDropdownMenuItem onSelect={() => setShowDetails(true)}>
              <Info />
              {t("workspace.resourceDetails")}
            </AppDropdownMenuItem>
            {actions}
          </AppDropdownMenuContent>
        </DropdownMenu>
      </div>
      <Dialog open={showDetails} onOpenChange={setShowDetails}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="pr-6 break-words">{title}</DialogTitle>
            <DialogDescription>
              {t("workspace.resourceDetails")}
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-3 text-sm">
            {[...details, { label: dateLabel, value: exactTime }]
              .filter((detail) => detail.value)
              .map((detail) => (
                <div key={detail.label} className="contents">
                  <dt className="text-muted-foreground">{detail.label}</dt>
                  <dd className="select-text whitespace-pre-wrap break-all">
                    {detail.value}
                  </dd>
                </div>
              ))}
          </dl>
        </DialogContent>
      </Dialog>
    </div>
  );
}
