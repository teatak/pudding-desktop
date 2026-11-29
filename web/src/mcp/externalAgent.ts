import { z } from "zod";

export const externalAgentIdentitySchema = z.object({
  name: z.string(),
  title: z.string().optional(),
  iconPNGBase64: z.string().optional(),
});
const externalAgentMessageMetadata = z.object({ externalAgent: externalAgentIdentitySchema });

export function formatExternalAgentDisplayName(name: string, title?: string) {
  const label = (title?.trim() || name.trim()).replace(/\s+/gu, " ");
  // Gemini Desktop includes the MCP configuration name and an instance ID.
  if (/^gemini-[a-z0-9_.-]+-[0-9a-f]{6}-client$/i.test(label)) return "Gemini";
  const clientID = /^([a-z0-9]+(?:[-_][a-z0-9]+)*?)(?:[-_]mcp)?[-_]client$/i.exec(label);
  if (!clientID) return label;
  return clientID[1].split(/[-_]/).map(word => word[0].toUpperCase() + word.slice(1)).join(" ");
}

export function isExternalAgentTurn(clientMessageID?: string) {
  return clientMessageID?.startsWith("external-mcp:") === true;
}

export function readExternalAgentTask(text: string, metadata?: unknown) {
  const agent = externalAgentMessageMetadata.safeParse(metadata).data?.externalAgent;
  const separator = " · ";
  if (agent) {
    const prefix = agent.name + separator;
    return { ...agent, task: text.startsWith(prefix) ? text.slice(prefix.length) : text };
  }
  const boundary = text.indexOf(separator);
  return boundary < 0
    ? { name: "", task: text }
    : { name: text.slice(0, boundary), task: text.slice(boundary + separator.length) };
}
