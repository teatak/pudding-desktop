import type { StudioIcon as StudioIconValue } from "@/contracts/studio";
export type ComposerMentionActionID = "files" | "folder" | "photo" | "screenshot";
export type ComposerMentionKind = "action" | "plugin" | "skill" | "page" | "note" | "sheet" | "widget" | "session";
export type ComposerMentionPluginIcon = {
  svg?: string;
  color?: {
    light?: string;
    dark?: string;
  };
  background?: {
    light?: string;
    dark?: string;
  };
};

export type ComposerMentionReference = {
  kind: ComposerMentionKind;
  id: string;
  label: string;
  description: string;
  searchText?: string;
  insertText: string;
  actionID?: ComposerMentionActionID;
  pluginID?: string;
  pluginSource?: "builtin" | "installed";
  pluginIcon?: ComposerMentionPluginIcon;
  iconURL?: string;
  itemIcon?: StudioIconValue;
  itemIconColor?: string;
  keepOpen?: boolean;
  submenu?: "sessions";
};

export type ComposerMentionTrigger = {
  start: number;
  end: number;
  query: string;
};

export function findComposerMentionTrigger(text: string, cursor: number): ComposerMentionTrigger | null {
  const end = Math.max(0, Math.min(cursor, text.length));
  let start = end;
  while (start > 0 && !/\s/.test(text[start - 1] ?? "")) {
    start -= 1;
  }
  const token = text.slice(start, end);
  if (!token.startsWith("@")) {
    return null;
  }
  if (token.slice(1).includes("@")) {
    return null;
  }
  return { start, end, query: token.slice(1) };
}

export function filterComposerMentionReferences(
  references: ComposerMentionReference[],
  query: string,
): ComposerMentionReference[] {
  const raw = query.trim().toLowerCase();
  if (raw === "") {
    return references;
  }

  const slash = raw.indexOf("/");
  if (slash >= 0) {
    const rawNamespace = raw.slice(0, slash);
    const namespace = rawNamespace === "table" ? "sheet" : (rawNamespace === "doc" || rawNamespace === "note") ? "page" : rawNamespace;
    const term = raw.slice(slash + 1);
    return references.filter((reference) => {
      if (reference.kind !== namespace) {
        return false;
      }
      if (term === "") {
        return true;
      }
      return (
        reference.id.toLowerCase().includes(term) ||
        reference.label.toLowerCase().includes(term) ||
        reference.description.toLowerCase().includes(term) ||
        (reference.searchText?.toLowerCase().includes(term) ?? false)
      );
    });
  }

  if (
    raw === "plugin" ||
    raw === "skill" ||
    raw === "session" ||
    raw === "widget" ||
    raw === "page" ||
    raw === "note" ||
    raw === "doc" ||
    raw === "sheet" ||
    raw === "table"
  ) {
    const target = raw === "table" ? "sheet" : (raw === "doc" || raw === "note") ? "page" : raw;
    return references.filter((reference) => reference.kind === target);
  }

  return references.filter((reference) => referenceMatchesQuery(reference, raw));
}

// 所有 @ 引用统一为 @<类型>/<ID>(<名称>)：ID 原样交给工具使用；括号里是菜单里显示的名称，只为阅读，
// 与 ID 相同时省略。名称里的换行等空白压成一个空格，引用不会断成多行。
// 模型侧的含义：通用格式与 plugin、skill 写在 core 的系统提示词（User Mentions），widget 写在小组件创作插件的说明里。
export function mentionInsertText(kind: ComposerMentionKind, id: string, label: string) {
  const name = label.replace(/\s+/g, " ").trim();
  return `@${kind}/${id}${name && name !== id ? `(${name})` : ""}`;
}

export function buildSessionMentionReferences({ sessions, projects, currentSessionID, currentProjectID, noProjectLabel }: {
  sessions: Array<{ id: string; title: string; projectID?: string; archivedAt?: string; lastActivityAt: string }>;
  projects: Array<{ id: string; name: string }>;
  currentSessionID?: string;
  currentProjectID?: string;
  noProjectLabel: string;
}): ComposerMentionReference[] {
  const projectNames = new Map(projects.map(project => [project.id, project.name]));
  const activeProjectID = currentProjectID || "";
  // GET /sessions already excludes child sessions and the private assistant.
  return sessions.filter(session => session.id !== currentSessionID && !session.archivedAt)
    .sort((left, right) => {
      const projectOrder = Number((right.projectID || "") === activeProjectID)
        - Number((left.projectID || "") === activeProjectID);
      return projectOrder || Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt) || left.id.localeCompare(right.id);
    })
    .map(session => {
      const label = session.title.trim() || session.id;
      const projectName = session.projectID ? projectNames.get(session.projectID) || session.projectID : noProjectLabel;
      return {
        kind: "session", id: session.id, label, description: projectName,
        searchText: `${label} ${projectName}`,
        insertText: mentionInsertText("session", session.id, label),
      };
    });
}

function referenceMatchesQuery(reference: ComposerMentionReference, query: string) {
  return (
    reference.id.toLowerCase().includes(query) ||
    reference.label.toLowerCase().includes(query) ||
    reference.description.toLowerCase().includes(query) ||
    (reference.searchText?.toLowerCase().includes(query) ?? false) ||
    reference.kind.toLowerCase().includes(query)
  );
}

