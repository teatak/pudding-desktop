import { createPatch } from "diff";
import {
  ArrowLeftRight, BookOpen, BookOpenCheck, BotMessageSquare, Braces, Check, Clock3,
  FileCheck, FilePenLine, Globe, Image, Keyboard, Lightbulb, ListChecks, MoveRight,
  ListTree, MessageSquareMore, MessageSquarePlus, MessagesSquare, NotebookPen, NotebookText, Plug, Search,
  SearchCode, ShieldCheck, SquareTerminal, Target, Trash2, Users, Wrench,
  type LucideIcon,
} from "@/components/icons";
import { diffLineLabels } from "@/components/diff/DiffLineCounts";
import { commandExitCode, commandExitLabel } from "./commandResult";
import { pathBasename } from "./displayPath";
import { parseUnifiedDiffFiles } from "./unifiedDiff";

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

// ACP kinds are display hints. Keep the original tool identity, permission
// handling and raw data independent of the compact transcript label.
const fileFields = ["path", "file_path", "filePath", "Path", "AbsolutePath", "TargetFile", "targetFile", "File"];
const commandFields = ["command", "cmd", "CommandLine", "commandLine"];
type ACPOperation = ACPToolDisplay & { kind: string };
const operations: ACPOperation[] = [
  { kind: "read", ...nativeTools.read_file, targetFields: fileFields },
  { kind: "edit", ...nativeTools.edit_file, targetFields: fileFields },
  { kind: "delete", icon: Trash2, nameKey: "transcript.toolFileDelete", targetFields: fileFields },
  { kind: "move", icon: MoveRight, nameKey: "transcript.toolFileMove", targetFields: ["source", "from", "from_path", "oldPath", ...fileFields] },
  { kind: "search", icon: SearchCode, nameKey: "transcript.toolAgentSearch", targetFields: ["query", "pattern", "Query", "Pattern"] },
  { kind: "execute", ...nativeTools.run_command, targetFields: commandFields },
  { kind: "fetch", ...nativeTools.read_url_content, targetFields: ["url", "Url", "uri"] },
  { kind: "think", icon: Lightbulb, nameKey: "transcript.thought" },
  { kind: "switch_mode", icon: ArrowLeftRight, nameKey: "transcript.toolAgentSwitchMode", targetFields: ["mode", "modeId", "mode_id"] },
  { kind: "mcp", ...nativeTools.call_mcp_tool, targetFields: ["toolName", "tool_name", "ToolName", "tool"] },
];
const operationByKind = new Map(operations.map(op => [op.kind, op]));
const unknownOperation: ACPOperation = { kind: "other", icon: Wrench, nameKey: "transcript.toolAgentCall" };

export function acpOperationDisplay(kind: string | undefined, name: string) {
  const tool = name.slice(name.indexOf(".") + 1);
  if ((!kind || kind === "other") && (tool === "mcp_call" || tool === "call_mcp_tool" || tool.startsWith("mcp__"))) kind = "mcp";
  return operationByKind.get(kind ?? "") ?? unknownOperation;
}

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

function firstField(input: Record<string, unknown> | undefined, fields: readonly string[] = []) {
  for (const field of fields) {
    const value = input?.[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function fileTarget(path: string) {
  return path.length > 40 ? pathBasename(path) : path;
}

// Codex reports one patch per path. Updates contain unified hunks, while
// additions and deletions contain the file text, including any leading +/-.
export function nativeFilePatch(args: unknown, result: unknown) {
  const output = record(result);
  if (output?.status && output.status !== "completed") return;
  const changes = output?.changes ?? record(args)?.changes;
  if (!Array.isArray(changes)) return;
  const files = changes.flatMap(value => {
    const change = record(value);
    if (typeof change?.path !== "string" || !change.path) return [];
    const kind = record(change.kind);
    const moved = firstField(kind, ["move_path", "movePath"]);
    const path = moved || change.path;
    const operation = kind?.type === "add" ? "create" : kind?.type === "delete" ? "delete" : "update";
    const text = typeof change.diff === "string" ? change.diff : "";
    const patch = !text || operation === "update" ? text
      : createPatch(path, operation === "delete" ? text : "", operation === "create" ? text : "");
    const [parsed] = parseUnifiedDiffFiles(patch);
    return [{
      path, originalPath: moved ? change.path : undefined, operation,
      additions: parsed?.additions ?? 0, deletions: parsed?.deletions ?? 0,
      hunks: parsed?.hunks ?? [], rawPatch: patch,
    }];
  });
  if (!files.length) return;
  return {
    files, fileCount: files.length, target: files.length === 1 ? fileTarget(files[0].path) : undefined,
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
  };
}

// Project only terminal fields. Native arguments, results and approval IDs
// stay on the original tool, including the full shell invocation.
export function nativeCommandPresentation(args: unknown, result?: unknown, output?: Record<string, unknown>) {
  const response = record(result);
  const source = record(args) ?? record(response?.rawInput);
  const input = {
    command: firstField(output, commandFields) || firstField(source, commandFields),
    cwd: firstField(output, ["cwd", "Cwd"]) || firstField(source, ["cwd", "Cwd"]),
  };
  if (!output) return { preview: compact(input.command), input, output: null };
  const actions = output.commandActions;
  const preview = Array.isArray(actions) && actions.length === 1 ? firstField(record(actions[0]), ["command"]) : "";
  const stdout = [output.aggregatedOutput, output.stdout, output.output].find(value => typeof value === "string");
  const text = stdout ?? (!output.stderr && Array.isArray(response?.content) ? response.content.flatMap(item => {
    const content = record(record(item)?.content);
    return content?.type === "text" && typeof content.text === "string" ? [content.text] : [];
  }).join("\n") : "");
  return {
    preview: compact(preview || input.command),
    input,
    output: {
      stdout: text, stderr: output.stderr, shell: output.shell, durationMs: output.durationMs,
      exitCode: commandExitCode(output),
    },
  };
}

export function acpOperationSummary(display: ACPOperation, name: string, args: unknown, result: unknown, t: (key: string) => string) {
  const input = record(args);
  const response = record(result);
  const output = record(response?.rawOutput);
  const title = name.slice(name.indexOf(".") + 1).trim().replace(/\s+/g, " ");
  let target = firstField(input, display.targetFields);
  let outcome = "";
  if (display.kind === "other") {
    // Humanize simple identifiers without stripping command flags or path separators.
    const preview = /^[\w ]+$/.test(title) ? title.replaceAll("_", " ") : title;
    const chars = Array.from(preview);
    return chars.length > 40 ? chars.slice(0, 37).join("") + "..." : preview;
  }
  if (display.kind === "execute") {
    outcome = commandExitLabel(commandExitCode(output), t);
  } else if (display.kind === "edit") {
    if (!target && Array.isArray(response?.content)) {
      target = firstField(record(response.content.find(item => record(item)?.type === "diff")), ["path"]);
    }
    const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) ? value : 0;
    outcome = diffLineLabels(count(output?.additions), count(output?.deletions)).filter(Boolean).join(" ");
  } else if (display.kind === "move") {
    const to = firstField(input, ["destination", "to", "to_path", "newPath"]);
    target = [target, to].filter(Boolean).map(fileTarget).join(" → ");
  } else if (display.kind === "fetch") {
    // Do not put URL credentials, signed query strings or fragments in the row.
    const url = URL.parse(target || title);
    return url && (url.protocol === "https:" || url.protocol === "http:") ? compact(url.host + url.pathname) : "";
  } else if (display.kind === "mcp") {
    target = (target || title).replace(/^mcp__[^\s]+?__/, "");
  } else if (display.kind === "think") {
    return "";
  }
  if (display.kind === "read" || display.kind === "edit" || display.kind === "delete") target = fileTarget(target);
  const preview = target || (title === display.kind ? "" : title);
  return [compact(preview), outcome].filter(Boolean).join(" · ");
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
  const exitCode = commandExitCode(record(output));
  if (name === "codex.fileChange") {
    const changes = record(output)?.changes ?? record(args)?.changes;
    if (Array.isArray(changes)) {
      if (changes.length > 1) return t("transcript.codeFiles").replace("{count}", String(changes.length));
      const path = compact(record(changes[0])?.path, true);
      if (path) return path;
    }
  }
  if (display?.commandResult && exitCode != null) {
    return commandExitLabel(exitCode, t);
  }
  const input = record(args);
  const steps = input?.steps;
  if (name === "antigravity.update_steps" && Array.isArray(steps) && steps.length > 0 && steps.every(step => typeof record(step)?.status === "string")) {
    return t("transcript.toolAgentStepsProgress")
      .replace("{done}", String(steps.filter(step => step.status === "done" || step.status === "completed").length))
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
