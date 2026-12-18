import {
  BookOpen, BookOpenCheck, BotMessageSquare, Braces, Check, Clock3,
  FileCheck, FilePenLine, Globe, Image, Keyboard, ListChecks,
  ListTree, MessageSquareMore, MessageSquarePlus, MessagesSquare, NotebookPen, NotebookText, Plug, Search,
  SearchCode, ShieldCheck, SquareTerminal, Target, Users,
  type LucideIcon,
} from "@/components/icons";

const acpPrefix = /^(?:antigravity|qoder|qoder-cn|acp|acp_[a-z0-9]+)\./;

export function isACPTool(name: string) {
  return acpPrefix.test(name);
}

export function isACPQuestion(name: string | undefined) {
  return name === "acp.ask_question" || name === "antigravity.ask_question";
}

type ACPToolDisplay = {
  icon: LucideIcon;
  nameKey: string;
  targetFields?: readonly string[];
  commandResult?: boolean;
};

// Display only: native names/arguments are never aliases for Pudding tools.
// Checked against agy 1.5.16; includes tools available to custom agents and
// older sessions. Keep names, icons and target extraction in the same catalog.
const nativeTools: Record<string, ACPToolDisplay> = {
  read_file: { icon: BookOpenCheck, nameKey: "transcript.toolFileRead", targetFields: ["Path", "path"] },
  view_file: { icon: BookOpenCheck, nameKey: "transcript.toolFileRead", targetFields: ["AbsolutePath"] },
  view_file_outline: { icon: Braces, nameKey: "transcript.toolCodeSymbols", targetFields: ["AbsolutePath"] },
  view_code_item: { icon: Braces, nameKey: "transcript.toolAgentCodeItem", targetFields: ["File"] },
  write_file: { icon: FilePenLine, nameKey: "transcript.toolFileWrite", targetFields: ["Path", "TargetFile"] },
  write_to_file: { icon: FilePenLine, nameKey: "transcript.toolFileWrite", targetFields: ["TargetFile"] },
  edit_file: { icon: FileCheck, nameKey: "transcript.toolFilePatch", targetFields: ["TargetFile", "Path"] },
  replace_file_content: { icon: FileCheck, nameKey: "transcript.toolFilePatch", targetFields: ["TargetFile"] },
  multi_replace_file_content: { icon: FileCheck, nameKey: "transcript.toolFilePatch", targetFields: ["TargetFile"] },
  list_dir: { icon: ListTree, nameKey: "transcript.toolFileList", targetFields: ["DirectoryPath"] },
  find_by_name: { icon: Search, nameKey: "transcript.toolFileSearch", targetFields: ["Pattern", "SearchDirectory"] },
  grep_search: { icon: SearchCode, nameKey: "transcript.toolAgentSearchContent", targetFields: ["Query", "SearchPath"] },
  code_search: { icon: SearchCode, nameKey: "transcript.toolAgentSearchContent", targetFields: ["Query"] },
  run_command: { icon: SquareTerminal, nameKey: "transcript.toolCommandRun", commandResult: true },
  command_status: { icon: SquareTerminal, nameKey: "transcript.toolAgentCommandStatus", targetFields: ["CommandId"], commandResult: true },
  send_command_input: { icon: Keyboard, nameKey: "transcript.toolAgentCommandInput", targetFields: ["CommandId"] },
  manage_task: { icon: ListChecks, nameKey: "transcript.toolAgentTask", targetFields: ["TaskId"] },
  search_web: { icon: Search, nameKey: "transcript.toolWebSearch", targetFields: ["Query", "query"] },
  read_url_content: { icon: Globe, nameKey: "transcript.toolWebFetch", targetFields: ["Url"] },
  view_content_chunk: { icon: BookOpen, nameKey: "transcript.toolAgentContentChunk", targetFields: ["DocumentId"] },
  open_browser_url: { icon: Globe, nameKey: "transcript.toolBrowserOpen", targetFields: ["Url"] },
  browser_subagent: { icon: Globe, nameKey: "transcript.toolAgentBrowser", targetFields: ["TaskName"] },
  generate_image: { icon: Image, nameKey: "transcript.toolAgentImage", targetFields: ["ImageName"] },
  notebook_edit: { icon: FilePenLine, nameKey: "transcript.toolAgentNotebook", targetFields: ["NotebookPath"] },
  ask_question: { icon: MessageSquareMore, nameKey: "transcript.toolRequestUserInput" },
  ask_permission: { icon: ShieldCheck, nameKey: "transcript.toolRequestCapability" },
  ask_custom_permission: { icon: ShieldCheck, nameKey: "transcript.toolRequestCapability" },
  list_permissions: { icon: ShieldCheck, nameKey: "transcript.toolAgentPermissions" },
  define_subagent: { icon: BotMessageSquare, nameKey: "transcript.toolAgentDefine", targetFields: ["Name"] },
  invoke_subagent: { icon: BotMessageSquare, nameKey: "transcript.toolAgentInvoke", targetFields: ["TypeName", "Role"] },
  manage_subagents: { icon: Users, nameKey: "transcript.toolAgentManage" },
  send_message: { icon: MessageSquarePlus, nameKey: "transcript.toolAgentSend", targetFields: ["Recipient"] },
  manage_inbox: { icon: MessagesSquare, nameKey: "transcript.toolAgentInbox" },
  list_resources: { icon: ListTree, nameKey: "transcript.toolAgentResources", targetFields: ["ServerName", "server_name"] },
  read_resource: { icon: BookOpen, nameKey: "transcript.toolAgentResource", targetFields: ["Uri", "uri"] },
  call_mcp_tool: { icon: Plug, nameKey: "transcript.toolPluginMCP", targetFields: ["ToolName", "tool_name"] },
  search_marketplace: { icon: Search, nameKey: "transcript.toolAgentMarketplace", targetFields: ["query"] },
  lookup_skill: { icon: BookOpen, nameKey: "transcript.toolSkillRead", targetFields: ["name"] },
  skill_search: { icon: Search, nameKey: "transcript.toolAgentSkillSearch", targetFields: ["Query", "query"] },
  update_focus: { icon: Target, nameKey: "transcript.toolAgentFocus" },
  update_steps: { icon: ListChecks, nameKey: "transcript.toolAgentSteps" },
  run_workflow: { icon: Braces, nameKey: "transcript.toolAgentWorkflow", targetFields: ["ScriptPath", "Description"] },
  swarm: { icon: Users, nameKey: "transcript.toolAgentSwarm", targetFields: ["name"] },
  schedule: { icon: Clock3, nameKey: "transcript.toolAgentSchedule", targetFields: ["CronExpression"] },
  wait: { icon: Clock3, nameKey: "transcript.toolAgentWait" },
  wait_5_seconds: { icon: Clock3, nameKey: "transcript.toolAgentWait" },
  finish: { icon: Check, nameKey: "transcript.toolAgentFinish" },
  enter_plan_mode: { icon: NotebookPen, nameKey: "transcript.toolAgentEnterPlanMode", targetFields: ["reason", "summary"] },
  exit_plan_mode: { icon: NotebookText, nameKey: "transcript.toolAgentExitPlanMode" },
};

export const acpToolDisplayMetadata: Record<string, ACPToolDisplay> = {
  ...Object.fromEntries(Object.entries(nativeTools).map(([name, display]) => [`antigravity.${name}`, display])),
  "acp.ask_question": nativeTools.ask_question,
  "codex.commandExecution": { ...nativeTools.run_command, targetFields: ["command"] },
  "codex.fileChange": nativeTools.edit_file,
  "codex.mcpToolCall": nativeTools.call_mcp_tool,
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export const ANTIGRAVITY_EXIT_PLAN_MODE = "antigravity.exit_plan_mode";

export function antigravityPlanMarkdown(input: unknown, result?: unknown): string | undefined {
  // A saved result can be displayed without the original tool call.
  for (const args of [input, record(result)?.rawInput]) {
    const plan = record(args)?.plan;
    if (typeof plan === "string" && plan.trim()) return plan;
  }
  return undefined;
}

const pathFields = new Set(["Path", "path", "AbsolutePath", "File", "TargetFile", "DirectoryPath", "SearchDirectory", "SearchPath", "NotebookPath", "ScriptPath"]);

function compact(value: unknown, keepEnd = false) {
  if (typeof value !== "string") return "";
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length <= 72) return text;
  return keepEnd ? `…${text.slice(-71)}` : `${text.slice(0, 71)}…`;
}

export function markdownToolSummary(markdown: string) {
  const firstLine = markdown.split(/\r?\n/)
    .map(line => line.trim().replace(/^#+\s*/, "").replace(/^[-*]\s+/, ""))
    .find(Boolean);
  return compact(firstLine);
}

export function acpToolSummary(name: string, args: unknown, output: unknown, t: (key: string) => string): string | undefined {
  if (!isACPTool(name) && !name.startsWith("codex.")) return undefined;
  const display = acpToolDisplayMetadata[name];
  const exitCode = name === "codex.commandExecution" ? record(output)?.exitCode : record(output)?.exit_code;
  if (name === "codex.fileChange") {
    const changes = record(output)?.changes ?? record(args)?.changes;
    if (Array.isArray(changes)) {
      const path = compact(record(changes[0])?.path, true);
      if (path) return path;
    }
  }
  if (display?.commandResult && typeof exitCode === "number" && Number.isInteger(exitCode) && exitCode >= 0) {
    return t("transcript.codeExitCode").replace("{code}", String(exitCode));
  }
  const input = record(args);
  const steps = input?.steps;
  if (name === "antigravity.update_steps" && Array.isArray(steps) && steps.length > 0 && steps.every(step => typeof record(step)?.status === "string")) {
    return t("transcript.toolAgentStepsProgress")
      .replace("{done}", String(steps.filter(step => step.status === "done").length))
      .replace("{total}", String(steps.length));
  }
  if (name === ANTIGRAVITY_EXIT_PLAN_MODE && typeof input?.plan === "string") {
    const planSummary = markdownToolSummary(input.plan);
    if (planSummary) return planSummary;
  }
  for (const field of display?.targetFields ?? []) {
    const target = compact(input?.[field], pathFields.has(field));
    if (target) return target;
  }
  // Unknown/new tools may supply a human summary. Do not expose arbitrary
  // payload fields or count ACP content blocks as records returned by a tool.
  if (!display) {
    const summary = compact(input?.toolSummary);
    if (summary) return summary;
  }
  // A completed call can merely launch a background task. This is deliberately
  // not a success/completion claim about the underlying command or operation.
  return t("transcript.toolAgentReturned");
}
