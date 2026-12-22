import type { Nodes } from "mdast";
import { useMemo } from "react";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { useShallow } from "zustand/react/shallow";

import type { Attachment, ConversationTurn, Message, TurnFileChange } from "@/api/client";
import { chatLinkPath } from "@/components/project/projectMarkdownLinks";
import { projectFileSupportsPreview } from "@/components/project/projectPreviewKinds";
import { LATEST_TURNS_LIMIT, useTranscriptTurnsQuery } from "@/components/transcript/useTranscriptTurns";
import { attachmentIdentity, toolAttachmentsRenderInside } from "@/lib/toolAttachments";
import { currentDisplayToolName } from "@/lib/toolPresentation";
import { turnFileChangeFullPath, turnFileDiffChanges } from "@/lib/turnFileChanges";
import { useOverlayStore, type AssistantOverlay, type AssistantOverlayPart } from "@/state/overlayStore";

type LiveTool = Extract<AssistantOverlayPart, { type: "tool" }>;
export type ConversationOutput = { key: string; createdAt: string } & (
  | { kind: "studio"; itemID: string }
  | { kind: "file"; path: string; change: TurnFileChange }
  | { kind: "link"; path: string; href: string }
  | { kind: "attachment"; attachment: Attachment }
  | { kind: "changes"; turnID: string; changes: TurnFileChange[] }
);

export function needsFileManager(path: string) {
  return /\.(?:docx?|xlsx?|pptx?|odt|ods|odp|rtf|zip)$/i.test(path);
}

function isDocument(path: string) {
  return projectFileSupportsPreview(path) || needsFileManager(path) || /\.(?:txt|html?)$/i.test(path);
}

const parser = unified().use(remarkParse);
type LinkedFile = { path: string; href: string };
// Unchanged history keeps its message objects across updates and paging.
const messageLinks = new WeakMap<Message, LinkedFile[]>();

// Only follow explicit links in assistant prose. Code examples and arbitrary
// file paths in tool output aren't deliveries.
function linkedFiles(message: Message) {
  const cached = messageLinks.get(message);
  if (cached) return cached;
  const files: LinkedFile[] = [];
  function visit(node: Nodes) {
    if (node.type === "link" || node.type === "image") {
      const path = chatLinkPath(node.url);
      if (path && isDocument(path)) files.push({ path, href: node.url });
    }
    if ("children" in node) node.children.forEach(visit);
  }
  for (const part of message.parts) {
    if (part.type === "text" && part.text.includes("](")) visit(parser.parse(part.text));
  }
  messageLinks.set(message, files);
  return files;
}

const studioWrites = new Set(["widget_commit", "builtin_page_create", "builtin_page_edit", "builtin_sheet_create", "builtin_sheet_edit"]);

// An open tab and its source session describe access and ownership, not a write.
// Page edit leases (begin/renew/cancel) also succeed but have no new revision.
function writtenStudioID(name: string | undefined, content: string | undefined) {
  const tool = currentDisplayToolName(name);
  if (!tool || !studioWrites.has(tool) || !content) return;
  try {
    const result = JSON.parse(content);
    if (!result || result.ok === false) return;
    const id = tool === "widget_commit"
      ? result.revisionHash && result.widget?.id
      : result.revisionID && result.itemID;
    if (typeof id === "string" && id) return id;
  } catch {
    // Incomplete tool output cannot establish a write.
  }
}

function deliveredAttachments(messages: Message[], tools: LiveTool[], linkedAttachments: Set<string>, onWrite?: (id: string) => void) {
  const calls = new Map<string, string>();
  const standalone: Attachment[] = [];
  const delivered: Attachment[] = [];
  const internal = new Set<string>();
  function collect(name: string | undefined, ok: boolean | undefined, attachments: Attachment[]) {
    for (const item of attachments) {
      if (ok === false || (toolAttachmentsRenderInside(name) && !linkedAttachments.has(item.url))) {
        internal.add(attachmentIdentity(item));
      } else {
        delivered.push(item);
      }
    }
  }
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "tool_use" && part.id && part.name) calls.set(part.id, part.name);
      if (part.type === "attachment") standalone.push(part);
      if (part.type === "tool_result") {
        const name = part.name || (part.id && calls.get(part.id));
        if (part.attachments?.length) collect(name, part.ok, part.attachments);
        const id = onWrite && part.ok !== false && writtenStudioID(name, part.content);
        if (id) onWrite(id);
      }
    }
  }
  for (const tool of tools) {
    if (tool.attachments?.length) collect(tool.name || calls.get(tool.callID), tool.resultOk, tool.attachments);
    const id = onWrite && tool.phase === "ok" && tool.resultOk !== false && writtenStudioID(tool.name, tool.resultContent);
    if (id) onWrite(id);
  }
  return [...delivered, ...standalone.filter(item => !internal.has(attachmentIdentity(item)))]
    .filter(item => item.url && (!item.origin || item.origin === "tool"));
}

export function conversationOutputs(
  turns: ConversationTurn[], liveTurnID?: string, tools: LiveTool[] = [],
): ConversationOutput[] {
  const items: ConversationOutput[] = [];
  const seen = new Set<string>();
  const append = (item: ConversationOutput) => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    items.push(item);
  };
  // Only the latest turn can promote a library item. Loading older pages of
  // history or reopening an old widget must not resurface its creation.
  const latestTurnID = liveTurnID || turns.at(-1)?.id;
  function addDeliveries(messages: Message[], live: LiveTool[], createdAt: string, latest: boolean, linkedAttachments = new Set<string>()) {
    const onWrite = latest ? (itemID: string) => append({ key: "studio:" + itemID, kind: "studio", itemID, createdAt }) : undefined;
    for (const attachment of deliveredAttachments(messages, live, linkedAttachments, onWrite)) {
      append({ key: "attachment:" + attachmentIdentity(attachment), kind: "attachment", attachment, createdAt: attachment.createdAt || createdAt });
      if (attachment.sourcePath) seen.add("file:" + attachment.sourcePath);
    }
  }
  const pendingTurn = liveTurnID && liveTurnID !== turns.at(-1)?.id;
  if (pendingTurn) addDeliveries([], tools, "", true);

  // Newest first. A later deletion or rename must also hide older links.
  const limit = pendingTurn ? LATEST_TURNS_LIMIT - 1 : LATEST_TURNS_LIMIT;
  for (const turn of turns.slice(-limit).reverse()) {
    const messages = turn.messages.filter(message => message.role === "assistant" || message.role === "tool");
    const createdAt = turn.updatedAt;
    const links = messages.filter(message => message.role === "assistant").flatMap(linkedFiles);
    const linkedAttachments = new Set(links.filter(link => /^\/sessions\/[^/]+\/attachments\//.test(link.path)).map(link => link.href));
    addDeliveries(messages, liveTurnID === turn.id ? tools : [], createdAt, turn.id === latestTurnID, linkedAttachments);
    if (turn.fileChangeState === "undone") continue;
    const changes = turn.fileChanges ?? [];
    for (const change of changes) {
      const path = turnFileChangeFullPath(change);
      const key = "file:" + path;
      if (change.kind === "deleted") seen.add(key);
      if (change.originalPath) seen.add("file:" + turnFileChangeFullPath({ ...change, path: change.originalPath }));
      if (change.kind !== "deleted" && (isDocument(path) || change.binary)) {
        append({ key, kind: "file", path, change, createdAt });
      }
    }
    for (const link of links) {
      if (linkedAttachments.has(link.href)) continue;
      append({ key: "file:" + link.path, kind: "link", ...link, createdAt });
    }
    // A review tab is keyed by turn. Keep its full set of diffable files,
    // including any text documents edited alongside the code.
    if (!seen.has("changes")) {
      const review = turnFileDiffChanges(changes);
      if (review.length) append({ key: "changes", kind: "changes", turnID: turn.id, changes: review, createdAt });
    }
  }
  return items;
}

function liveOutputParts(overlay?: AssistantOverlay): [string | undefined, ...LiveTool[]] {
  if (!overlay) return [undefined];
  const relevant = (part: AssistantOverlayPart): part is LiveTool =>
    part.type === "tool" && Boolean(part.attachments?.length || part.phase === "ok" && studioWrites.has(currentDisplayToolName(part.name) ?? ""));
  const previous = overlay.previousSegments?.flatMap(segment => segment.overlay.parts.filter(relevant)) ?? [];
  return [overlay.turnID, ...previous, ...overlay.parts.filter(relevant)];
}

export function useConversationOutputs(token: string, sessionID: string, enabled: boolean) {
  // Transcript owns history loading. Don't subscribe the whole conversation
  // to streamed tokens or issue a second history request for the rail.
  const history = useTranscriptTurnsQuery(token, sessionID, false);
  // Older pages are loaded for reading only. The newest page can grow as turns arrive.
  const turns = enabled ? history.data?.pages[0]?.turns : undefined;
  const live = useOverlayStore(useShallow(state => liveOutputParts(enabled
    ? Object.values(state.assistants).find(item => item.sessionID === sessionID && item.status === "streaming")
    : undefined)));
  return useMemo(() => {
    const [turnID, ...tools] = live;
    return conversationOutputs(turns ?? [], turnID, tools);
  }, [turns, live]);
}
