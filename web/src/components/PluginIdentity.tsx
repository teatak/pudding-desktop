import { BlocksPlus, BookOpen, BotMessageSquare, BrowserAction, FileText, Globe, Layers, MousePointerClick, PluginIcon, ScanLine, Search, Sheet, SquareMousePointer } from "@/components/icons";

import { type PluginDefinition } from "@/api/client";
import { AppIcon, type PluginIconSpec } from "@/components/AppIcon";
import { IdentityIcon, type IdentityIconShape, type IdentityIconSize } from "@/components/IdentityIcon";
import { localizedText, type PluginRegistryItem } from "@/lib/pluginCatalog";

import { currentPluginID } from "@/lib/pluginIDs";

type Translate = (key: string) => string;

// 浏览与检索、内容创作、协作与交互；切换语言不会打乱内置能力的位置。
const builtinSidebarOrder = [
  "browser", "web-search-fetch", "computer-use", "capture", "artifact",
  "page-authoring", "sheet-authoring", "widget-authoring", "skill-authoring", "plugin-authoring",
  "subsession", "widget-interaction",
];

export function comparePluginSidebarEntries(
  a: { plugin: Pick<PluginDefinition, "id" | "source">; name: string },
  b: { plugin: Pick<PluginDefinition, "id" | "source">; name: string },
  locale: string,
) {
  if (a.plugin.source === "builtin" && b.plugin.source === "builtin") {
    const rank = (id: string) => {
      const index = builtinSidebarOrder.indexOf(currentPluginID(id));
      return index < 0 ? builtinSidebarOrder.length : index;
    };
    const difference = rank(a.plugin.id) - rank(b.plugin.id);
    if (difference) return difference;
  }
  return a.name.localeCompare(b.name, locale, { numeric: true, sensitivity: "base" })
    || a.plugin.id.localeCompare(b.plugin.id, "en");
}

export function pluginDisplayName(plugin: PluginDefinition, t: Translate, locale: string, catalogPlugin?: PluginRegistryItem) {
  if (plugin.source !== "builtin") {
    return localizedText(catalogPlugin?.title, locale) || plugin.name;
  }
  const id = currentPluginID(plugin.id);
  if (id === "web-search-fetch") return t("plugins.builtin.web.name");
  if (id === "artifact") return t("plugins.builtin.artifacts.name");
  if (id === "page-authoring" || id === "note-authoring") return t("plugins.builtin.pageAuthoring.name");
  if (id === "sheet-authoring") return t("plugins.builtin.sheetAuthoring.name");
  if (id === "subsession") return t("plugins.builtin.collaboration.name");
  if (id === "browser") {
    return t("plugins.builtin.browser.name");
  }
  if (id === "widget-authoring") {
    return t("plugins.builtin.widgetAuthoring.name");
  }
  if (id === "widget-interaction") {
    return t("plugins.builtin.widgetInteraction.name");
  }
  if (id === "skill-authoring") {
    return t("plugins.builtin.skillAuthoring.name");
  }
  if (id === "plugin-authoring") {
    return t("plugins.builtin.pluginAuthoring.name");
  }
  if (id === "capture") {
    const hasCamera = (plugin.tools && plugin.tools.length > 0)
      ? plugin.tools.some((tool) => tool.name === "builtin_camera_capture")
      : true;
    return hasCamera ? t("plugins.builtin.capture.name") : t("plugins.builtin.capture.screenshotOnlyName");
  }
  if (id === "computer-use") {
    return t("plugins.builtin.computer-use.name" as any);
  }
  return plugin.name;
}

export function pluginDisplayDescription(plugin: PluginDefinition, t: Translate, locale: string, catalogPlugin?: PluginRegistryItem) {
  if (plugin.source !== "builtin") {
    return localizedText(catalogPlugin?.description, locale) || plugin.description || "";
  }
  const id = currentPluginID(plugin.id);
  if (id === "web-search-fetch") return t("plugins.builtin.web.desc");
  if (id === "artifact") return t("plugins.builtin.artifacts.desc");
  if (id === "page-authoring" || id === "note-authoring") return t("plugins.builtin.pageAuthoring.desc");
  if (id === "sheet-authoring") return t("plugins.builtin.sheetAuthoring.desc");
  if (id === "subsession") return t("plugins.builtin.collaboration.desc");
  if (id === "browser") {
    return t("plugins.builtin.browser.desc");
  }
  if (id === "widget-authoring") {
    return t("plugins.builtin.widgetAuthoring.desc");
  }
  if (id === "widget-interaction") {
    return t("plugins.builtin.widgetInteraction.desc");
  }
  if (id === "skill-authoring") {
    return t("plugins.builtin.skillAuthoring.desc");
  }
  if (id === "plugin-authoring") {
    return t("plugins.builtin.pluginAuthoring.desc");
  }
  if (id === "capture") {
    const hasCamera = (plugin.tools && plugin.tools.length > 0)
      ? plugin.tools.some((tool) => tool.name === "builtin_camera_capture")
      : true;
    return hasCamera ? t("plugins.builtin.capture.desc") : t("plugins.builtin.capture.screenshotOnlyDesc");
  }
  if (id === "computer-use") {
    return t("plugins.builtin.computer-use.desc" as any);
  }
  return plugin.description || "";
}

const widgetTopics = new Set(["widget-data", "widget-collaboration", "widget-host", "widget-diagnostics"]);

export function pluginSkillDisplayName(
  pluginID: string | undefined,
  skill: { id?: string; name?: string; path?: string },
  t: Translate,
): string {
  const ownerID = currentPluginID(pluginID || skill.id || "");
  if (ownerID === "web-search-fetch") return t("plugins.builtin.web.name");
  if (ownerID === "artifact") {
    return t("plugins.builtin.artifacts.name");
  }
  if (ownerID === "page-authoring" || ownerID === "note-authoring") return t("plugins.builtin.pageAuthoring.name");
  if (ownerID === "sheet-authoring") return t("plugins.builtin.sheetAuthoring.name");
  if (pluginID === "widget-interaction" || skill.id === "widget-interaction") {
    return t("plugins.builtin.widgetInteraction.name");
  }
  if (pluginID === "widget-authoring" && skill.id && widgetTopics.has(skill.id)) {
    return t(`plugins.builtin.widgetAuthoring.${skill.id}.name`);
  }
  if (skill.id === "widget-code" || (pluginID === "widget-authoring" && !skill.id)) {
    return t("plugins.builtin.widgetAuthoring.skillName");
  }
  if (pluginID === "computer-use" || skill.id === "computer-use") {
    return t("plugins.builtin.computer-use.skillName");
  }
  if (pluginID === "plugin-authoring" || skill.id === "plugin-creator") {
    return t("plugins.builtin.pluginAuthoring.skillName");
  }
  if (pluginID === "skill-authoring" || skill.id === "skill-creator") {
    return t("plugins.builtin.skillAuthoring.skillName");
  }
  if (pluginID === "browser" || skill.id === "browser") {
    return t("plugins.builtin.browser.skillName");
  }
  if (ownerID === "subsession") {
    return t("plugins.builtin.collaboration.name");
  }
  return skill.name || skill.id || skill.path || "";
}

export function pluginSkillDisplayDescription(
  pluginID: string | undefined,
  skill: { id?: string; description?: string; path?: string },
  t: Translate,
): string {
  const ownerID = currentPluginID(pluginID || skill.id || "");
  if (ownerID === "web-search-fetch") return t("plugins.builtin.web.desc");
  if (ownerID === "artifact") {
    return t("plugins.builtin.artifacts.desc");
  }
  if (ownerID === "page-authoring" || ownerID === "note-authoring") return t("plugins.builtin.pageAuthoring.desc");
  if (ownerID === "sheet-authoring") return t("plugins.builtin.sheetAuthoring.desc");
  if (pluginID === "widget-interaction" || skill.id === "widget-interaction") {
    return t("plugins.builtin.widgetInteraction.desc");
  }
  if (pluginID === "widget-authoring" && skill.id && widgetTopics.has(skill.id)) {
    return t(`plugins.builtin.widgetAuthoring.${skill.id}.desc`);
  }
  if (skill.id === "widget-code" || (pluginID === "widget-authoring" && !skill.id)) {
    return t("plugins.builtin.widgetAuthoring.skillDesc");
  }
  if (pluginID === "computer-use" || skill.id === "computer-use") {
    return t("plugins.builtin.computer-use.skillDesc");
  }
  if (pluginID === "plugin-authoring" || skill.id === "plugin-creator") {
    return t("plugins.builtin.pluginAuthoring.skillDesc");
  }
  if (pluginID === "skill-authoring" || skill.id === "skill-creator") {
    return t("plugins.builtin.skillAuthoring.skillDesc");
  }
  if (pluginID === "browser" || skill.id === "browser") {
    return t("plugins.builtin.browser.skillDesc");
  }
  if (ownerID === "subsession") {
    return t("plugins.builtin.collaboration.desc");
  }
  return skill.description || skill.path || "";
}

export function BuiltinPluginIcon({ className, pluginID, shape = "rounded", size = "md" }: { className?: string; pluginID: string; shape?: IdentityIconShape; size?: IdentityIconSize }) {
  const Icon = builtinPluginIcon(pluginID);
  return (
    <IdentityIcon
      aria-hidden="true"
      className={`pudding-app-icon ${builtinPluginIconClass(pluginID)} ${className ?? ""}`}
      shape={shape}
      size={size}
    >
      <Icon className="size-[76%]" strokeWidth={2.2} />
    </IdentityIcon>
  );
}

function builtinPluginIcon(pluginID: string) {
  pluginID = currentPluginID(pluginID);
  if (pluginID === "web-search-fetch") return Search;
  if (pluginID === "browser") return BrowserAction;
  if (pluginID === "artifact") return Layers;
  if (pluginID === "page-authoring" || pluginID === "note-authoring") return FileText;
  if (pluginID === "sheet-authoring") return Sheet;
  if (pluginID === "widget-authoring") return BlocksPlus;
  if (pluginID === "widget-interaction") return SquareMousePointer;
  if (pluginID === "subsession") return BotMessageSquare;
  if (pluginID === "skill-authoring") return BookOpen;
  if (pluginID === "plugin-authoring") return PluginIcon;
  if (pluginID === "capture") return ScanLine;
  if (pluginID === "computer-use") return MousePointerClick;
  return Globe;
}

export function builtinPluginIconClass(pluginID: string) {
  pluginID = currentPluginID(pluginID);
  if (pluginID === "subsession" || pluginID === "sheet-authoring") {
    return "bg-[#E8F3EE] text-[#42745B] shadow-none ring-1 ring-inset ring-[#42745B]/12 dark:bg-[#42745B]/20 dark:text-[#9FCAB3] dark:ring-[#80B299]/18";
  }
  if (pluginID === "artifact") {
    return "bg-[#E0F2FE] text-[#0284C7] shadow-none ring-1 ring-inset ring-[#0284C7]/12 dark:bg-[#0369A1]/20 dark:text-[#7DD3FC] dark:ring-[#38BDF8]/18";
  }
  if (pluginID === "widget-authoring" || pluginID === "page-authoring" || pluginID === "note-authoring") {
    return "bg-[#EEE9FF] text-[#714CF2] shadow-none ring-1 ring-inset ring-[#714CF2]/12 dark:bg-[#6C4DE6]/20 dark:text-[#B9AAFF] dark:ring-[#8A71F2]/18";
  }
  if (pluginID === "widget-interaction") {
    return "bg-[#EEF2FF] text-[#4F46E5] shadow-none ring-1 ring-inset ring-[#4F46E5]/12 dark:bg-[#4338CA]/20 dark:text-[#A5B4FC] dark:ring-[#6366F1]/18";
  }
  if (pluginID === "skill-authoring") {
    return "bg-[#F7EAF8] text-[#98409E] shadow-none ring-1 ring-inset ring-[#98409E]/12 dark:bg-[#8A3D8F]/20 dark:text-[#D899DC] dark:ring-[#A75BAC]/18";
  }
  if (pluginID === "plugin-authoring") {
    return "bg-[#E6F8F4] text-[#008C77] shadow-none ring-1 ring-inset ring-[#008C77]/12 dark:bg-[#087F6D]/20 dark:text-[#69D4C1] dark:ring-[#159B86]/18";
  }
  if (pluginID === "capture") {
    return "bg-[#FFF0F5] text-[#C43D70] shadow-none ring-1 ring-inset ring-[#C43D70]/12 dark:bg-[#B43A68]/20 dark:text-[#F08DB1] dark:ring-[#D65C88]/18";
  }
  if (pluginID === "computer-use") {
    return "bg-[#FFF2E5] text-[#D57312] shadow-none ring-1 ring-inset ring-[#D57312]/12 dark:bg-[#C76A16]/20 dark:text-[#F3A55F] dark:ring-[#E18839]/18";
  }
  return "bg-[#EAF3FF] text-[#2D7CF0] shadow-none ring-1 ring-inset ring-[#2D7CF0]/12 dark:bg-[#2672E8]/20 dark:text-[#7DB5FF] dark:ring-[#4E8DEE]/18";
}

export function PluginIdentityIcon({
  className,
  plugin,
  icon,
  iconSrc,
  shape = "rounded",
  size = "md",
}: {
  className?: string;
  plugin: PluginDefinition;
  icon?: PluginIconSpec;
  iconSrc?: string;
  shape?: IdentityIconShape;
  size?: IdentityIconSize;
}) {
  const resolvedIcon = icon ?? plugin.icon;
  return plugin.source === "builtin" ? (
    <BuiltinPluginIcon className={className} pluginID={plugin.id} shape={shape} size={size} />
  ) : (
    <AppIcon className={className} icon={resolvedIcon} shape={shape} size={size} src={iconSrc} />
  );
}
