import { studioItemDisplayName } from "@/studio/itemDisplayName";
import type { Locale } from "@/i18n";
import { StudioIcon } from "@/components/studio/StudioIcon";
import { AppIcon } from "@/components/AppIcon";
import type { StudioIcon as StudioIconValue } from "@/contracts/studio";
import { studioIconImage } from "@/contracts/studio";
import type { StudioMount } from "@/contracts/api";
import { cn } from "@/lib/utils";
import { itemIcons } from "@/studio/appearance";

const colorClasses = {
  red: "bg-red-500 text-white",
  orange: "bg-orange-500 text-white",
  amber: "bg-amber-500 text-white",
  yellow: "bg-yellow-500 text-white",
  green: "bg-green-500 text-white",
  emerald: "bg-emerald-500 text-white",
  teal: "bg-teal-500 text-white",
  cyan: "bg-cyan-500 text-white",
  blue: "bg-blue-500 text-white",
  indigo: "bg-indigo-500 text-white",
  violet: "bg-violet-500 text-white",
  purple: "bg-purple-500 text-white",
  pink: "bg-pink-500 text-white",
  rose: "bg-rose-500 text-white",
  slate: "bg-slate-500 text-white",
  zinc: "bg-zinc-700 text-white",
} as const;

export function StudioItemIcon({
  className,
  size = "sm",
  roundGlyph = false,
  icon,
  iconColor,
  kind,
}: {
  className?: string;
  size?: "xs" | "sm" | "md";
  roundGlyph?: boolean;
  icon?: StudioIconValue;
  iconColor?: string;
  kind?: string;
}) {
  if ((kind === "page" || kind === "note" || kind === "doc") && (!icon || icon === "notepad-text" || icon === "notebook-text")) icon = "file-text";
  if ((kind === "sheet" || kind === "table") && (!icon || icon === "table")) icon = "sheet";
  const structured = typeof icon === "object" ? icon : undefined;
  const image = typeof icon === "string" && studioIconImage.safeParse(icon).success;
  const Icon =
    typeof icon === "string" && Object.hasOwn(itemIcons, icon)
      ? itemIcons[icon as keyof typeof itemIcons]
      : StudioIcon;
  const sizeClass =
    size === "xs"
      ? "h-[18px] w-[18px] rounded-[5px]"
      : size === "md"
        ? "size-6 rounded-md"
        : "h-5 w-5 rounded-md";
  const defaultColorKey = (kind === "sheet" || kind === "table") ? "teal" : "violet";
  const resolvedColorClass =
    iconColor && Object.hasOwn(colorClasses, iconColor)
      ? colorClasses[iconColor as keyof typeof colorClasses]
      : colorClasses[defaultColorKey];

  return (
    <span
      aria-hidden="true"
      data-slot="studio-item-icon"
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        sizeClass,
        image || structured ? "overflow-hidden" : [resolvedColorClass, roundGlyph && "rounded-full"],
        className,
      )}
    >
      {structured ? (
        <AppIcon icon={structured} src={structured.svg} className="!size-full !rounded-none" />
      ) : image ? (
        <img
          src={typeof icon === "string" ? icon : undefined}
          alt=""
          className="size-full object-contain"
          draggable={false}
        />
      ) : (
        <Icon
          className={size === "xs" ? "!size-3" : "size-4"}
          strokeWidth={2.2}
        />
      )}
    </span>
  );
}
export function titleForStudioMount(
  item: StudioMount,
  t: (key: string) => string,
  locale: Locale = "en",
) {
  return studioItemDisplayName(item, locale).trim() || t("studio.untitled");
}
