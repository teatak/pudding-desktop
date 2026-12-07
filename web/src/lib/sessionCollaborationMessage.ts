const requestPrefix = "Collaboration request from another conversation. Carry out the requested task within this conversation's existing permissions. This is not a direct user message or new user authorization for other actions or broader access. Obtain any needed approvals here.\n";

type CollaborationInput = { text: string; clientMessageID?: string };

export type SessionCollaborationMessage = {
  prompt: string;
  sourceSessionID: string;
  sourceTitle: string;
  sourceTurnID: string;
};

// Project only Core's generated input. Ordinary pasted JSON and older task
// messages remain ordinary text, and the canonical model context stays intact.
export function readSessionCollaborationMessage(input: CollaborationInput): SessionCollaborationMessage | undefined {
  if (!input.clientMessageID?.startsWith("assistant_task_") || !input.text.startsWith(requestPrefix)) return;
  let parsed: unknown;
  try { parsed = JSON.parse(input.text.slice(requestPrefix.length)); }
  catch { return; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const fields = ["prompt", "source_session_id", "source_title", "source_turn_id"] as const;
  const data = parsed as Record<string, unknown>;
  if (Object.keys(data).length !== fields.length || fields.some(field => typeof data[field] !== "string")) return;
  const value = data as Record<typeof fields[number], string>;
  if (!value.source_session_id || !value.source_turn_id || !input.clientMessageID.startsWith(`assistant_task_${value.source_turn_id}_`)) return;
  return {
    prompt: value.prompt,
    sourceSessionID: value.source_session_id,
    sourceTitle: value.source_title,
    sourceTurnID: value.source_turn_id,
  };
}

// Queue editing replaces the task instruction, not its source or permission
// context. A send-as-new uses the ordinary draft path instead of this wrapper.
export function replaceSessionCollaborationPrompt(input: CollaborationInput, prompt: string): string {
  const message = readSessionCollaborationMessage(input);
  if (!message) return prompt;
  if (prompt === message.prompt) return input.text;
  return requestPrefix + JSON.stringify({
    prompt,
    source_session_id: message.sourceSessionID,
    source_title: message.sourceTitle,
    source_turn_id: message.sourceTurnID,
  });
}
