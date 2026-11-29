import type { ConversationTurn } from "@/api/client";

export const NEXT_PROMPT_TOOL = "builtin_set_next_prompt";
export const TURN_TOPIC_TOOL = "builtin_set_turn_topic";

// Keep the turn ID even when there is no suggestion, so an older snapshot
// cannot bring back the previous turn's placeholder.
export type NextPrompt = { turnID: string; text?: string; pendingSnapshot?: true };

export function parseNextPrompt(content: string | undefined): string | undefined {
  if (!content) return undefined;
  try {
    const value: unknown = JSON.parse(content);
    if (!value || typeof value !== "object" || !("text" in value) || typeof value.text !== "string") return undefined;
    const text = value.text.trim().replace(/\s+/gu, " ");
    return text && [...text].length <= 200 ? text : undefined;
  } catch {
    return undefined;
  }
}

type PromptPart = { type: string; name?: string; ok?: boolean; content?: string; text?: string };

// Only accept a suggestion in the terminal response. A later text response,
// user input, or another task tool invalidates an earlier suggestion.
export function nextPromptFromParts(parts: PromptPart[]): string | undefined {
  let suggestion: string | undefined;
  let seenResult = false;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.type === "thought") continue;
    if ((part.type === "tool_use" || part.type === "tool_result") && part.name === TURN_TOPIC_TOOL) continue;
    if (part.type === "tool_use" && part.name === NEXT_PROMPT_TOOL) continue;
    if (part.type === "tool_result" && part.name === NEXT_PROMPT_TOOL) {
      if (!seenResult) suggestion = part.ok ? parseNextPrompt(part.content) : undefined;
      seenResult = true;
      continue;
    }
    if (part.type === "text" && part.text?.trim()) return suggestion;
    return undefined;
  }
  return undefined;
}

export function nextPromptForTurn(turn: ConversationTurn | undefined): NextPrompt | undefined {
  if (!turn) return undefined;
  return {
    turnID: turn.id,
    text: turn.status === "completed"
      ? nextPromptFromParts(turn.messages.flatMap((message) => message.role === "user" ? [{ type: "user" }] : message.parts))
      : undefined,
  };
}
