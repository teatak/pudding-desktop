import { pluginIconURL, skillIconURL, type PluginDefinition, type Skill } from "@/api/client";
import { type ComposerMentionKind, type ComposerMentionReference } from "@/components/composerMentionReferences";
import { pluginDisplayDescription, pluginDisplayName } from "@/components/PluginIdentity";
import { pluginIDAliases } from "@/lib/pluginIDs";
import type { StudioItem } from "@/contracts/studio";
import { pluginCatalogByInstalledID, type PluginRegistryItem } from "@/lib/pluginCatalog";

export function buildComposerMentionReferences({
  plugins,
  skills,
  catalogPlugins = [],
  studioItems = [],
  includeSessions = false,
  locale,
  t,
  token,
}: {
  plugins: PluginDefinition[];
  skills: Skill[];
  catalogPlugins?: PluginRegistryItem[];
  studioItems?: StudioItem[];
  includeSessions?: boolean;
  locale: string;
  t: (key: string) => string;
  token: string;
}): ComposerMentionReference[] {
  const catalogByID = pluginCatalogByInstalledID(catalogPlugins, plugins);
  return [
    {
      kind: "action",
      id: "files",
      label: t("composer.attach"),
      description: t("composer.mentionAttachDesc"),
      insertText: "",
      actionID: "files",
    },
    {
      kind: "action",
      id: "folder",
      label: t("composer.attachFolder"),
      description: t("composer.mentionFolderDesc"),
      insertText: "",
      actionID: "folder",
    },
    {
      kind: "action",
      id: "screenshot",
      label: t("composer.screenshot"),
      description: t("composer.mentionScreenshotDesc"),
      insertText: "",
      actionID: "screenshot",
    },
    {
      kind: "action",
      id: "photo",
      label: t("composer.photo"),
      description: t("composer.mentionPhotoDesc"),
      insertText: "",
      actionID: "photo",
    },
    ...(includeSessions ? [{
      kind: "session" as const,
      id: "sessions",
      label: t("composer.mentionSessions"),
      description: t("composer.mentionSessionSearch"),
      insertText: "",
      submenu: "sessions" as const,
    }] : []),
    ...plugins.map((plugin) => pluginToMentionReference(
      plugin,
      token,
      pluginDisplayName(plugin, t, locale, catalogByID.get(plugin.id)),
      pluginDisplayDescription(plugin, t, locale, catalogByID.get(plugin.id)),
    )),
    // 顺序与菜单分组一致（插件、页面、表格、小组件、技能），上下键按这个顺序移动。
    ...(["page", "sheet", "widget"] as const)
      .flatMap((kind) => studioItems.filter((item) => item.kind === kind))
      .map((item) => studioToMentionReference(item, t)),
    ...skills.map((skill) => skillToMentionReference(skill, token)),
  ];
}

// 所有 @ 引用统一为 @<类型>/<ID>(<名称>)：ID 原样交给工具使用；括号里是菜单里显示的名称，只为阅读，
// 与 ID 相同时省略。名称里的换行等空白压成一个空格，引用不会断成多行。
// 模型侧的含义：通用格式与 plugin、skill 写在 core 的系统提示词（User Mentions），widget 写在小组件创作插件的说明里。
function mentionInsertText(kind: ComposerMentionKind, id: string, label: string) {
  const name = label.replace(/\s+/g, " ").trim();
  return `@${kind}/${id}${name && name !== id ? `(${name})` : ""}`;
}

// 小组件引用的含义写在小组件创作插件的说明里（mcp/widgetTools.ts），随 Available Plugins 进入系统提示词。
function studioToMentionReference(item: StudioItem, t: (key: string) => string): ComposerMentionReference {
  return {
    kind: item.kind,
    id: item.id,
    label: item.name,
    description: t("studio.title"),
    searchText: item.name,
    insertText: mentionInsertText(item.kind, item.id, item.name),
    itemIcon: item.icon,
    itemIconColor: item.iconColor,
  };
}

function pluginToMentionReference(plugin: PluginDefinition, token: string, name: string, description: string): ComposerMentionReference {
  return {
    kind: "plugin",
    id: plugin.id,
    label: name || plugin.id,
    description: description || name,
    searchText: [plugin.name, ...(plugin.source === "builtin" ? pluginIDAliases(plugin.id) : [])].join(" "),
    insertText: mentionInsertText("plugin", plugin.id, name || plugin.id),
    pluginID: plugin.id,
    pluginSource: plugin.source,
    pluginIcon: plugin.icon,
    iconURL: pluginIconURL(token, plugin),
  };
}

function skillToMentionReference(skill: Skill, token: string): ComposerMentionReference {
  return {
    kind: "skill",
    id: skill.id,
    label: skill.name || skill.id,
    description: skill.description || skill.name,
    insertText: mentionInsertText("skill", skill.id, skill.name || skill.id),
    iconURL: skillIconURL(token, skill),
  };
}

