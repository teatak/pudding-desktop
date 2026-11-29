export type ConversationMode = "docked" | "compact" | "full";
export type ConversationPosition = { right: number; bottom: number };
export type ConversationSize = { width: number; height: number };
export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export type ConversationLayout = {
  presentation?: "floating" | "inline";
  mode: ConversationMode;
  expanded: "compact" | "full";
  position: ConversationPosition;
  dockY: number;
  size?: ConversationSize;
};
export const MIN_CONVERSATION_WIDTH = 280;
export const MIN_CONVERSATION_HEIGHT = 260;

export const defaultConversationLayout: ConversationLayout = {
  mode: "docked",
  expanded: "compact",
  position: { right: 16, bottom: 16 },
  dockY: 0.92,
  size: { width: MIN_CONVERSATION_WIDTH, height: MIN_CONVERSATION_HEIGHT },
};
export const clamp = (value: number, min: number, max: number) => Math.min(Math.max(min, max), Math.max(min, value));

export function clampConversationPosition(position: ConversationPosition, viewport: { width: number; height: number }, panel: { width: number; height: number }): ConversationPosition {
  return {
    right: clamp(position.right, 8, viewport.width - panel.width - 8),
    bottom: clamp(position.bottom, 8, viewport.height - panel.height - 8),
  };
}

export function parseConversationLayout(value: unknown): ConversationLayout | undefined {
  if (!value || typeof value !== "object") return;
  const data = value as ConversationLayout;
  if (!["docked", "compact", "full"].includes(data.mode) || !["compact", "full"].includes(data.expanded)
    || !Number.isFinite(data.position?.right) || !Number.isFinite(data.position?.bottom) || !Number.isFinite(data.dockY)) return;
  return { mode: data.mode, expanded: data.expanded, presentation: data.presentation === "inline" ? "inline" : "floating",
    position: { right: Math.max(8, data.position.right), bottom: Math.max(8, data.position.bottom) },
    dockY: clamp(data.dockY, 0, 1),
    size: {
      width: Math.max(MIN_CONVERSATION_WIDTH, Number.isFinite(data.size?.width) ? data.size!.width : MIN_CONVERSATION_WIDTH),
      height: Math.max(MIN_CONVERSATION_HEIGHT, Number.isFinite(data.size?.height) ? data.size!.height : MIN_CONVERSATION_HEIGHT),
    },
  };
}

export function resizeConversation(position: ConversationPosition, size: ConversationSize, viewport: ConversationSize, edge: ResizeEdge, dx: number, dy: number) {
  let left = viewport.width - position.right - size.width, right = viewport.width - position.right;
  let top = viewport.height - position.bottom - size.height, bottom = viewport.height - position.bottom;
  const minWidth = Math.min(280, viewport.width - 16), minHeight = Math.min(260, viewport.height - 16);
  if (edge.includes("w")) left = clamp(left + dx, 8, right - minWidth);
  if (edge.includes("e")) right = clamp(right + dx, left + minWidth, viewport.width - 8);
  if (edge.includes("n")) top = clamp(top + dy, 8, bottom - minHeight);
  if (edge.includes("s")) bottom = clamp(bottom + dy, top + minHeight, viewport.height - 8);
  return { position: { right: viewport.width - right, bottom: viewport.height - bottom },
    size: { width: right - left, height: bottom - top } };
}
