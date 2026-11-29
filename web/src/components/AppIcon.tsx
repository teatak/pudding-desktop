import type { CSSProperties } from "react";
import type { IconSpec } from "@/contracts/icon";
import { IdentityIcon, type IdentityIconShape, type IdentityIconSize } from "@/components/IdentityIcon";
import { cn } from "@/lib/utils";

export type { IconSpec as PluginIconSpec } from "@/contracts/icon";
type PluginIconSpec = IconSpec;

export function AppIcon({ className, icon, shape = "rounded", size = "md", src }: {
  className?: string; icon?: IconSpec; shape?: IdentityIconShape; size?: IdentityIconSize; src?: string;
}) {
  const hasIconColor = Boolean(icon?.color?.light?.trim() || icon?.color?.dark?.trim());
  const hasIconBackground = Boolean(icon?.background?.light?.trim() || icon?.background?.dark?.trim());
  return <IdentityIcon
    className={cn("pudding-app-icon", src && !hasIconBackground && "bg-transparent", className)}
    data-has-background={hasIconBackground ? "true" : undefined}
    data-has-color={hasIconColor ? "true" : undefined}
    data-light-background={needsAppIconLightBorder(icon) ? "true" : undefined}
    fallback="app" fallbackClassName="bg-muted" fit="contain"
    monochrome={hasIconColor} shape={shape} size={size} src={src}
    style={appIconCSSVariables(icon)}
  />;
}

function appIconCSSVariables(icon: PluginIconSpec | undefined): CSSProperties | undefined {
  const style: CSSProperties & Record<string, string> = {};
  const colorLight = icon?.color?.light?.trim() || icon?.color?.dark?.trim() || "";
  const colorDark = icon?.color?.dark?.trim() || icon?.color?.light?.trim() || "";
  const backgroundLight = icon?.background?.light?.trim() || icon?.background?.dark?.trim() || "";
  const backgroundDark = icon?.background?.dark?.trim() || icon?.background?.light?.trim() || "";
  if (colorLight) {
    style["--app-icon-color"] = colorLight;
    style["--app-icon-color-dark"] = colorDark || colorLight;
  }
  if (backgroundLight) {
    style["--app-icon-background"] = backgroundLight;
    style["--app-icon-background-dark"] = backgroundDark || backgroundLight;
  }
  return Object.keys(style).length > 0 ? style : undefined;
}

function needsAppIconLightBorder(icon: PluginIconSpec | undefined): boolean {
  const background = icon?.background?.light?.trim().toLowerCase().replace(/\s+/g, "");
  return (
    background === "white" ||
    background === "#fff" ||
    background === "#ffffff" ||
    background === "#ffffffff" ||
    background === "rgb(255,255,255)" ||
    background === "rgba(255,255,255,1)"
  );
}
