import { createWidgetInteractionTools } from "./widgetInteractionTools";
import type { WidgetMCPRequest } from "@/lib/desktopBridge";

// Identity arrives on the trusted main-process channel, never in tool arguments.
export async function handleExternalWidgetMCP(token: string, request: WidgetMCPRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  const tools = createWidgetInteractionTools(token, { id: request.externalID, signal });
  if (request.method === "tools/list") return {
    tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
  };
  const tool = tools.find(tool => tool.name === request.params.name);
  if (!tool) throw new Error("Unknown widget tool");
  const args = request.params.arguments ?? {};
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(key => key.startsWith("_pudding_")))
    throw new Error("Invalid widget arguments; caller identity is assigned by Pudding");
  return tool.handler({ ...args, _pudding_session_id: request.externalID });
}
