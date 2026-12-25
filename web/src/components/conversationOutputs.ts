import { useQuery } from "@tanstack/react-query";
import type { Nodes } from "mdast";
import { useMemo } from "react";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { useShallow } from "zustand/react/shallow";

import { listOutputTurns, type Attachment, type ConversationTurn, type Message, type TurnFileChange } from "@/api/client";
import { projectRootsQuery } from "@/components/project/projectTreeRows";
import { chatLinkPath } from "@/components/project/projectMarkdownLinks";
import { isSystemFile, projectFileSupportsPreview } from "@/components/project/projectPreviewKinds";
import { queryKeys } from "@/api/queryKeys";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { resolveMarkdownLink } from "@/lib/markdownLinks";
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
  return projectFileSupportsPreview(path) || isSystemFile(path) || needsFileManager(path) || /\.(?:txt|html?)$/i.test(path);
}

const parser = unified().use(remarkParse);
type LinkedFile = { path: string; href: string };
// Reuse parsed links when merging live tools into the indexed list.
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

function deliveredAttachments(messages: Message[], tools: LiveTool[], linkedAttachments: Set<string>, onWrite: (id: string) => void) {
  const calls = new Map<string, string>();
  const standalone = new Set<Attachment>();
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
      if (part.type === "attachment") {
        standalone.add(part);
        delivered.push(part);
      }
      if (part.type === "tool_result") {
        const name = part.name || (part.id && calls.get(part.id));
        if (part.attachments?.length) collect(name, part.ok, part.attachments);
        const id = part.ok !== false && writtenStudioID(name, part.content);
        if (id) onWrite(id);
      }
    }
  }
  for (const tool of tools) {
    if (tool.phase !== "error" && tool.attachments?.length) collect(tool.name || calls.get(tool.callID), tool.resultOk, tool.attachments);
    const id = tool.phase === "ok" && tool.resultOk !== false && writtenStudioID(tool.name, tool.resultContent);
    if (id) onWrite(id);
  }
  return delivered
    .filter(item => !standalone.has(item) || !internal.has(attachmentIdentity(item)))
    .filter(item => item.url && (!item.origin || item.origin === "tool"));
}

const OUTPUT_TURN_LIMIT = 5;

function fileKey(path: string) {
  return "file:" + path.replaceAll("\\", "/");
}

function turnOutputs(turn: ConversationTurn | undefined, tools: LiveTool[], projectRoot?: string) {
  const items: ConversationOutput[] = [];
  const hidden: string[] = [];
  const createdAt = turn?.updatedAt ?? "";
  const messages = (turn?.messages ?? []).filter(message => message.role === "assistant" || message.role === "tool");
  const links = messages.filter(message => message.role === "assistant").flatMap(linkedFiles);
  const linkedAttachments = new Set(links.filter(link => /^\/sessions\/[^/]+\/attachments\//.test(link.path)).map(link => link.href));
  const attachments = deliveredAttachments(messages, tools, linkedAttachments, itemID => {
    items.push({ key: "studio:" + itemID, kind: "studio", itemID, createdAt });
  });
  for (const attachment of attachments.reverse()) {
    items.push({ key: "attachment:" + attachmentIdentity(attachment), kind: "attachment", attachment, createdAt: attachment.createdAt || createdAt });
  }
  if (!turn || turn.fileChangeState === "undone") return { items, hidden };
  const changes = turn.fileChanges ?? [];
  for (const change of changes) {
    const path = turnFileChangeFullPath(change);
    if (change.kind === "deleted") hidden.push(fileKey(path));
    if (change.originalPath) hidden.push(fileKey(turnFileChangeFullPath({ ...change, path: change.originalPath })));
    if (change.kind !== "deleted" && (isDocument(path) || change.binary)) {
      items.push({ key: fileKey(path), kind: "file", path, change, createdAt });
    }
  }
  for (const link of links.reverse()) {
    if (linkedAttachments.has(link.href)) continue;
    // Use the same base as a click in chat. Multiple roots have no implicit base.
    const resolved = projectRoot && resolveMarkdownLink(link.href, { kind: "directory", path: projectRoot });
    const key = fileKey(resolved && resolved.kind === "file" ? resolved.absolutePath : link.path);
    if (!hidden.includes(key)) items.push({ key, kind: "link", ...link, createdAt });
  }
  const review = turnFileDiffChanges(changes);
  if (review.length) items.push({ key: "changes", kind: "changes", turnID: turn.id, changes: review, createdAt });
  return { items, hidden };
}

export function conversationOutputs(turns: ConversationTurn[], liveTurnID?: string, tools: LiveTool[] = [], projectRoot?: string) {
  const items: ConversationOutput[] = [];
  const seen = new Set<string>();
  let count = 0;
  // Count producing turns before merging versions. A new empty turn costs no slot.
  function collect(turn: ConversationTurn | undefined, live: LiveTool[]) {
    const output = turnOutputs(turn, live, projectRoot);
    if (output.items.length) count++;
    for (const key of output.hidden) seen.add(key);
    for (const item of output.items) {
      const path = item.kind === "attachment" && item.attachment.sourcePath;
      const duplicate = seen.has(item.key) || (path && seen.has(fileKey(path)));
      seen.add(item.key);
      if (path) seen.add(fileKey(path));
      if (!duplicate) items.push(item);
    }
  }
  if (liveTurnID && liveTurnID !== turns.at(-1)?.id) collect(undefined, tools);
  for (let i = turns.length - 1; i >= 0 && count < OUTPUT_TURN_LIMIT; i--) {
    collect(turns[i], turns[i].id === liveTurnID ? tools : []);
  }
  return items;
}

// A candidate can be a web link, an inspection screenshot or an undone edit.
// Page only through the output index until five real deliveries are found.
export async function loadOutputTurns(token: string, sessionID: string, signal: AbortSignal) {
  const turns: ConversationTurn[] = [];
  let before: string | undefined;
  let count = 0;
  do {
    const page = await listOutputTurns(token, sessionID, before, signal);
    for (const turn of [...page.turns].reverse()) {
      const { items, hidden } = turnOutputs(turn, []);
      if (items.length || hidden.length) turns.push(turn);
      if (items.length && ++count === OUTPUT_TURN_LIMIT) return turns.reverse();
    }
    before = page.hasMore ? page.turns[0]?.id : undefined;
  } while (before);
  return turns.reverse();
}

function liveOutputParts(overlay?: AssistantOverlay): [string | undefined, ...LiveTool[]] {
  if (!overlay) return [undefined];
  const relevant = (part: AssistantOverlayPart): part is LiveTool =>
    part.type === "tool" && Boolean(part.attachments?.length || part.phase === "ok" && studioWrites.has(currentDisplayToolName(part.name) ?? ""));
  const previous = overlay.previousSegments?.flatMap(segment => segment.overlay.parts.filter(relevant)) ?? [];
  return [overlay.turnID, ...previous, ...overlay.parts.filter(relevant)];
}

export function useConversationOutputs(token: string, sessionID: string, enabled: boolean) {
  const query = useQuery({
    queryKey: queryKeys.outputTurns(sessionID),
    enabled: enabled && Boolean(sessionID && hasAPIAuthentication(token)),
    queryFn: ({ signal }) => loadOutputTurns(token, sessionID, signal),
    staleTime: 30_000,
  });
  const turns = enabled ? query.data : undefined;
  const needsBase = useMemo(() => turns?.some(turn => turn.messages.some(message =>
    message.role === "assistant" && linkedFiles(message).some(link => !/^(?:\/|[a-z]:[\\/])/i.test(link.path))
  )), [turns]);
  const { data: projectRoot } = useQuery({
    ...projectRootsQuery(token, sessionID),
    enabled: Boolean(needsBase && sessionID && hasAPIAuthentication(token)),
    select: data => {
      const roots = data.roots.filter(root => !root.temporary);
      return roots.length === 1 ? roots[0].path : undefined;
    },
  });
  const live = useOverlayStore(useShallow(state => liveOutputParts(enabled
    ? Object.values(state.assistants).find(item => item.sessionID === sessionID && item.status === "streaming")
    : undefined)));
  return useMemo(() => {
    const [turnID, ...tools] = live;
    return conversationOutputs(turns ?? [], turnID, tools, projectRoot);
  }, [turns, live, projectRoot]);
}
