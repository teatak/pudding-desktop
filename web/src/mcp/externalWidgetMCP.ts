import { createWidgetInteractionTools } from "./widgetInteractionTools";
import type { WidgetMCPRequest } from "@/lib/desktopBridge";

// Identity arrives on the trusted main-process channel, never in tool arguments.
export async function handleExternalWidgetMCP(token: string, request: WidgetMCPRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  const tools = createWidgetInteractionTools(token, { id: request.externalID, signal });
  if (request.method === "tools/list") return {
    tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
  };
  const name = request.params.name;
  const tool = tools.find(tool => tool.name === name);
  if (!tool) {
    const received = typeof name === "string" ? ` ${JSON.stringify(name)}` : "";
    throw new Error(`Unknown MCP tool${received}`);
  }
  const args = request.params.arguments ?? {};
  if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some(key => key.startsWith("_pudding_")))
    throw new Error("Invalid widget arguments; caller identity is assigned by Pudding");
  return tool.handler({ ...args, _pudding_session_id: request.externalID });
}
