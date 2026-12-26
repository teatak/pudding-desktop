import { currentContentToolName } from "./contentToolCompat";
import { acpOperationDisplay, acpToolDisplayMetadata, isACPTool } from "./acpToolPresentation";
import {
  Archive,
  RotateCcw,
  ArrowLeft,
  ArrowRight,
  ArrowLeftRight,
  BadgeCheck,
  BookOpen,
  BookOpenCheck,
  BotMessageSquare,
  Braces,
  Camera,
  CircleAlert,
  CircleX,
  Clock3,
  CloudSun,
  Copy,
  Eye,
  FileCheck,
  FileInput,
  FileOutput,
  FilePenLine,
  FilePlus,
  FileSearch,
  FileText,
  Folders,
  GitBranch,
  GitCommitHorizontal,
  GitCompareArrows,
  Globe,
  Grid2X2Plus,
  History,
  Info,
  Keyboard,
  ListChecks,
  ListTree,
  LocateFixed,
  MessageSquareMore,
  MessageSquarePlus,
  MessageSquareText,
  Monitor,
  MousePointerClick,
  MousePointer2,
  MoveRight,
  MoveVertical,
  OctagonXIcon,
  PackagePlus,
  PanelTop,
  PanelsTopLeft,
  Paperclip,
  PenLine,
  Plug,
  RotateCw,
  Route,
  ScanLine,
  ScanSearch,
  ScanText,
  Search,
  SearchCode,
  ShieldCheck,
  Sheet,
  SquareFunction,
  SquareTerminal,
  TableProperties,
  TextCursorInput,
  Trash2,
  Waypoints,
  Wrench,
  PluginIcon,
  GraphQLIcon,
  type LucideIcon,
} from "@/components/icons";
import { StudioIcon } from "@/components/studio/StudioIcon";
import type { ToolDescriptionKey } from "@/i18n/toolDescriptions";

type Translate = (key: string) => string;

type ToolDisplayMetadata = {
  icon: LucideIcon | typeof PluginIcon | typeof GraphQLIcon;
  nameKey: string;
  descriptionKey?: ToolDescriptionKey;
};

export const PUDDING_HANDOFF_EXECUTION = "builtin_handoff_execution";
export const PUDDING_SUBMIT_REVIEW = "builtin_submit_review";

// UI-only metadata. Never send these descriptions to the model or MCP server.
export const toolDisplayMetadata: Record<string, ToolDisplayMetadata> = {
  ...acpToolDisplayMetadata,
  builtin_plan_update: { icon: ListChecks, nameKey: "transcript.toolAgentSteps" },
  [PUDDING_HANDOFF_EXECUTION]: { icon: FileOutput, nameKey: "transcript.toolHandoffExecution" },
  [PUDDING_SUBMIT_REVIEW]: { icon: FileInput, nameKey: "transcript.toolSubmitReview" },
  builtin_graphql_request: { icon: GraphQLIcon, nameKey: "transcript.toolGraphQLRequest", descriptionKey: "tools.description.builtin_graphql_request" },
  builtin_graphql_introspect: { icon: ScanSearch, nameKey: "transcript.toolGraphQLIntrospect", descriptionKey: "tools.description.builtin_graphql_introspect" },
  builtin_graphql_search: { icon: Search, nameKey: "transcript.toolGraphQLSearch", descriptionKey: "tools.description.builtin_graphql_search" },
  builtin_history_get_message: { icon: MessageSquareText, nameKey: "transcript.toolHistoryGetMessage", descriptionKey: "tools.description.builtin_history_get_message" },
  builtin_history_search: { icon: History, nameKey: "transcript.toolHistorySearch", descriptionKey: "tools.description.builtin_history_search" },
  builtin_plugin_load: { icon: PluginIcon, nameKey: "transcript.toolPluginLoad", descriptionKey: "tools.description.builtin_plugin_load" },
  builtin_plugin_unload: { icon: PluginIcon, nameKey: "transcript.toolPluginUnload", descriptionKey: "tools.description.builtin_plugin_unload" },
  builtin_plugin_save: { icon: PackagePlus, nameKey: "transcript.toolPluginSave", descriptionKey: "tools.description.builtin_plugin_save" },
  builtin_command_run: { icon: SquareTerminal, nameKey: "transcript.toolCommandRun", descriptionKey: "tools.description.builtin_command_run" },
  builtin_command_session: { icon: Keyboard, nameKey: "transcript.toolCommandSession", descriptionKey: "tools.description.builtin_command_session" },
  builtin_computer_list_apps: { icon: Monitor, nameKey: "transcript.toolComputerListApps", descriptionKey: "tools.description.builtin_computer_list_apps" },
  builtin_computer_use_app: { icon: Monitor, nameKey: "transcript.toolComputerUseApp", descriptionKey: "tools.description.builtin_computer_use_app" },
  builtin_computer_quit_app: { icon: CircleX, nameKey: "transcript.toolComputerQuitApp", descriptionKey: "tools.description.builtin_computer_quit_app" },
  builtin_computer_observe: { icon: Monitor, nameKey: "transcript.toolComputerObserve", descriptionKey: "tools.description.builtin_computer_observe" },
  builtin_computer_act: { icon: MousePointerClick, nameKey: "transcript.toolComputerAct", descriptionKey: "tools.description.builtin_computer_act" },
  builtin_code_symbols: { icon: Braces, nameKey: "transcript.toolCodeSymbols", descriptionKey: "tools.description.builtin_code_symbols" },
  builtin_code_definition: { icon: LocateFixed, nameKey: "transcript.toolCodeDefinition", descriptionKey: "tools.description.builtin_code_definition" },
  builtin_code_references: { icon: Waypoints, nameKey: "transcript.toolCodeReferences", descriptionKey: "tools.description.builtin_code_references" },
  builtin_code_diagnostics: { icon: CircleAlert, nameKey: "transcript.toolCodeDiagnostics", descriptionKey: "tools.description.builtin_code_diagnostics" },
  builtin_code_rename: { icon: TextCursorInput, nameKey: "transcript.toolCodeRename", descriptionKey: "tools.description.builtin_code_rename" },
  builtin_file_copy: { icon: Copy, nameKey: "transcript.toolFileCopy", descriptionKey: "tools.description.builtin_file_copy" },
  builtin_file_delete: { icon: Trash2, nameKey: "transcript.toolFileDelete", descriptionKey: "tools.description.builtin_file_delete" },
  builtin_file_list: { icon: ListTree, nameKey: "transcript.toolFileList", descriptionKey: "tools.description.builtin_file_list" },
  builtin_file_move: { icon: MoveRight, nameKey: "transcript.toolFileMove", descriptionKey: "tools.description.builtin_file_move" },
  builtin_file_patch: { icon: FileCheck, nameKey: "transcript.toolFilePatch", descriptionKey: "tools.description.builtin_file_patch" },
  builtin_file_read: { icon: BookOpenCheck, nameKey: "transcript.toolFileRead", descriptionKey: "tools.description.builtin_file_read" },
  builtin_temp_workspace: { icon: FileOutput, nameKey: "transcript.toolTempWorkspace", descriptionKey: "tools.description.builtin_temp_workspace" },
  builtin_attachment_export: { icon: FileOutput, nameKey: "transcript.toolAttachmentExport", descriptionKey: "tools.description.builtin_attachment_export" },
  builtin_attachment_present: { icon: Paperclip, nameKey: "transcript.toolAttachmentPresent", descriptionKey: "tools.description.builtin_attachment_present" },
  builtin_file_search: { icon: Search, nameKey: "transcript.toolFileSearch", descriptionKey: "tools.description.builtin_file_search" },
  builtin_file_slice: { icon: BookOpenCheck, nameKey: "transcript.toolFileRead", descriptionKey: "tools.description.builtin_file_slice" },
  builtin_file_stat: { icon: Info, nameKey: "transcript.toolFileStat", descriptionKey: "tools.description.builtin_file_stat" },
  builtin_file_write: { icon: FilePenLine, nameKey: "transcript.toolFileWrite", descriptionKey: "tools.description.builtin_file_write" },
  builtin_media_read: { icon: Paperclip, nameKey: "transcript.toolMediaRead", descriptionKey: "tools.description.builtin_media_read" },
  builtin_git_diff: { icon: GitCompareArrows, nameKey: "transcript.toolGitDiff", descriptionKey: "tools.description.builtin_git_diff" },
  builtin_git_log: { icon: History, nameKey: "transcript.toolGitLog", descriptionKey: "tools.description.builtin_git_log" },
  builtin_git_stage: { icon: FileInput, nameKey: "transcript.toolGitStage", descriptionKey: "tools.description.builtin_git_stage" },
  builtin_git_status: { icon: GitBranch, nameKey: "transcript.toolGitStatus", descriptionKey: "tools.description.builtin_git_status" },
  builtin_git_unstage: { icon: FileOutput, nameKey: "transcript.toolGitUnstage", descriptionKey: "tools.description.builtin_git_unstage" },
  builtin_git_commit: { icon: GitCommitHorizontal, nameKey: "transcript.toolGitCommit", descriptionKey: "tools.description.builtin_git_commit" },
  builtin_camera_capture: { icon: Camera, nameKey: "transcript.toolCameraCapture", descriptionKey: "tools.description.builtin_camera_capture" },
  builtin_desktop_screenshot: { icon: ScanLine, nameKey: "transcript.toolDesktopScreenshot", descriptionKey: "tools.description.builtin_desktop_screenshot" },
  builtin_browser_click: { icon: MousePointerClick, nameKey: "transcript.toolBrowserClick", descriptionKey: "tools.description.builtin_browser_click" },
  builtin_browser_back: { icon: ArrowLeft, nameKey: "transcript.toolBrowserBack", descriptionKey: "tools.description.builtin_browser_back" },
  builtin_browser_close: { icon: CircleX, nameKey: "transcript.toolBrowserClose", descriptionKey: "tools.description.builtin_browser_close" },
  builtin_browser_forward: { icon: ArrowRight, nameKey: "transcript.toolBrowserForward", descriptionKey: "tools.description.builtin_browser_forward" },
  builtin_browser_observe: { icon: FileSearch, nameKey: "transcript.toolBrowserObserve", descriptionKey: "tools.description.builtin_browser_observe" },
  builtin_browser_open: { icon: Globe, nameKey: "transcript.toolBrowserOpen", descriptionKey: "tools.description.builtin_browser_open" },
  builtin_browser_reload: { icon: RotateCw, nameKey: "transcript.toolBrowserReload", descriptionKey: "tools.description.builtin_browser_reload" },
  builtin_browser_screenshot: { icon: Camera, nameKey: "transcript.toolBrowserScreenshot", descriptionKey: "tools.description.builtin_browser_screenshot" },
  builtin_browser_scroll: { icon: MoveVertical, nameKey: "transcript.toolBrowserScroll", descriptionKey: "tools.description.builtin_browser_scroll" },
  builtin_browser_status: { icon: PanelTop, nameKey: "transcript.toolBrowserStatus", descriptionKey: "tools.description.builtin_browser_status" },
  builtin_browser_press_key: { icon: Keyboard, nameKey: "transcript.toolBrowserPressKey", descriptionKey: "tools.description.builtin_browser_press_key" },
  builtin_browser_dialog: { icon: MousePointer2, nameKey: "transcript.toolBrowserDialog", descriptionKey: "tools.description.builtin_browser_dialog" },
  builtin_browser_drag: { icon: MousePointer2, nameKey: "transcript.toolBrowserDrag", descriptionKey: "tools.description.builtin_browser_drag" },
  builtin_browser_hover: { icon: MousePointer2, nameKey: "transcript.toolBrowserHover", descriptionKey: "tools.description.builtin_browser_hover" },
  builtin_browser_wait: { icon: Clock3, nameKey: "transcript.toolBrowserWait", descriptionKey: "tools.description.builtin_browser_wait" },
  builtin_browser_select: { icon: MousePointerClick, nameKey: "transcript.toolBrowserSelect", descriptionKey: "tools.description.builtin_browser_select" },
  builtin_browser_type: { icon: Keyboard, nameKey: "transcript.toolBrowserType", descriptionKey: "tools.description.builtin_browser_type" },
  builtin_rest_request: { icon: ArrowLeftRight, nameKey: "transcript.toolRESTRequest", descriptionKey: "tools.description.builtin_rest_request" },
  builtin_skill_read: { icon: BookOpen, nameKey: "transcript.toolSkillRead", descriptionKey: "tools.description.builtin_skill_read" },
  builtin_skill_validate: { icon: BookOpenCheck, nameKey: "transcript.toolSkillValidate", descriptionKey: "tools.description.builtin_skill_validate" },
  builtin_time_get_current: { icon: Clock3, nameKey: "transcript.toolTimeCurrent", descriptionKey: "tools.description.builtin_time_get_current" },
  builtin_weather_get: { icon: CloudSun, nameKey: "transcript.toolWeatherGet", descriptionKey: "tools.description.builtin_weather_get" },
  builtin_web_fetch: { icon: ScanText, nameKey: "transcript.toolWebFetch", descriptionKey: "tools.description.builtin_web_fetch" },
  builtin_web_search: { icon: Search, nameKey: "transcript.toolWebSearch", descriptionKey: "tools.description.builtin_web_search" },
  builtin_request_user_input: { icon: MessageSquareMore, nameKey: "transcript.toolRequestUserInput", descriptionKey: "tools.description.builtin_request_user_input" },
  builtin_set_next_prompt: { icon: MessageSquarePlus, nameKey: "transcript.toolNextPrompt", descriptionKey: "tools.description.builtin_set_next_prompt" },
  builtin_scheduled_task: { icon: Clock3, nameKey: "schedule.title", descriptionKey: "tools.description.builtin_scheduled_task" },
  builtin_assistant_project: { icon: Folders, nameKey: "assistant.project", descriptionKey: "tools.description.builtin_assistant_project" },
  builtin_assistant_task_dispatch: { icon: History, nameKey: "assistant.taskDispatch" },
  builtin_assistant_task_list: { icon: History, nameKey: "assistant.taskList" },
  builtin_assistant_task_send: { icon: History, nameKey: "assistant.taskSend" },
  builtin_assistant_memory: { icon: History, nameKey: "assistant.memory", descriptionKey: "tools.description.builtin_assistant_memory" },
  builtin_assistant_user_name: { icon: TextCursorInput, nameKey: "assistant.updateUserName", descriptionKey: "tools.description.builtin_assistant_user_name" },
  builtin_assistant_rename: { icon: TextCursorInput, nameKey: "assistant.rename", descriptionKey: "tools.description.builtin_assistant_rename" },
  builtin_session_list: { icon: ListTree, nameKey: "transcript.toolSessionList", descriptionKey: "tools.description.builtin_session_list" },
  builtin_session_read: { icon: MessageSquareText, nameKey: "transcript.toolSessionRead", descriptionKey: "tools.description.builtin_session_read" },
  builtin_session_send: { icon: MessageSquarePlus, nameKey: "transcript.toolSessionSend", descriptionKey: "tools.description.builtin_session_send" },
  builtin_subagent_list: { icon: ListTree, nameKey: "transcript.toolCollaborationList", descriptionKey: "tools.description.builtin_subagent_list" },
  builtin_subagent_dispatch: { icon: BotMessageSquare, nameKey: "transcript.toolCollaborationDispatch", descriptionKey: "tools.description.builtin_subagent_dispatch" },
  builtin_subagent_send: { icon: MessageSquarePlus, nameKey: "transcript.toolCollaborationSend", descriptionKey: "tools.description.builtin_subagent_send" },
  builtin_subagent_wait: { icon: Clock3, nameKey: "transcript.toolCollaborationWait", descriptionKey: "tools.description.builtin_subagent_wait" },
  builtin_subagent_archive: { icon: Archive, nameKey: "collaboration.archive", descriptionKey: "tools.description.builtin_subagent_archive" },
  builtin_subagent_restore: { icon: RotateCcw, nameKey: "collaboration.restore", descriptionKey: "tools.description.builtin_subagent_restore" },
  builtin_subagent_stop: { icon: OctagonXIcon, nameKey: "transcript.toolCollaborationStop", descriptionKey: "tools.description.builtin_subagent_stop" },
  builtin_subagent_reset: { icon: RotateCcw, nameKey: "collaboration.resetContext", descriptionKey: "tools.description.builtin_subagent_reset" },
  builtin_artifact_list: { icon: ListTree, nameKey: "content.toolList", descriptionKey: "tools.description.builtin_artifact_list" },
  builtin_artifact_open: { icon: BookOpen, nameKey: "content.toolOpen", descriptionKey: "tools.description.builtin_artifact_open" },
  builtin_page_create: { icon: FilePlus, nameKey: "page.toolCreate", descriptionKey: "tools.description.builtin_page_create" },
  builtin_page_read: { icon: FileText, nameKey: "page.toolRead", descriptionKey: "tools.description.builtin_page_read" },
  builtin_page_edit: { icon: FilePenLine, nameKey: "page.toolEdit", descriptionKey: "tools.description.builtin_page_edit" },
  builtin_page_rename: { icon: PenLine, nameKey: "page.toolRename", descriptionKey: "tools.description.builtin_page_rename" },
  builtin_sheet_create: { icon: Grid2X2Plus, nameKey: "sheet.toolCreate", descriptionKey: "tools.description.builtin_sheet_create" },
  builtin_sheet_read: { icon: Sheet, nameKey: "sheet.toolRead", descriptionKey: "tools.description.builtin_sheet_read" },
  builtin_sheet_edit: { icon: TableProperties, nameKey: "sheet.toolEdit", descriptionKey: "tools.description.builtin_sheet_edit" },
  widget_list: { icon: ListTree, nameKey: "transcript.toolWidgetList", descriptionKey: "tools.description.widget_list" },
  widget_open: { icon: PanelsTopLeft, nameKey: "transcript.toolWidgetOpen", descriptionKey: "tools.description.widget_open" },
  widget_reload: { icon: RotateCw, nameKey: "transcript.toolWidgetReload", descriptionKey: "tools.description.widget_reload" },
  widget_read: { icon: FileText, nameKey: "transcript.toolWidgetRead", descriptionKey: "tools.description.widget_read" },
  widget_draft_open: { icon: FilePenLine, nameKey: "transcript.toolWidgetDraftOpen", descriptionKey: "tools.description.widget_draft_open" },
  widget_commit: { icon: GitCommitHorizontal, nameKey: "transcript.toolWidgetCommit", descriptionKey: "tools.description.widget_commit" },
  widget_preview: { icon: Eye, nameKey: "transcript.toolWidgetPreview", descriptionKey: "tools.description.widget_preview" },
  widget_targets: { icon: ScanSearch, nameKey: "transcript.toolWidgetTargets", descriptionKey: "tools.description.widget_targets" },
  widget_observe: { icon: FileSearch, nameKey: "transcript.toolWidgetObserve", descriptionKey: "tools.description.widget_observe" },
  widget_click: { icon: MousePointerClick, nameKey: "transcript.toolWidgetClick", descriptionKey: "tools.description.widget_click" },
  widget_type: { icon: Keyboard, nameKey: "transcript.toolWidgetType", descriptionKey: "tools.description.widget_type" },
  widget_scroll: { icon: MoveVertical, nameKey: "transcript.toolWidgetScroll", descriptionKey: "tools.description.widget_scroll" },
  widget_invoke: { icon: SquareFunction, nameKey: "transcript.toolWidgetInvoke", descriptionKey: "tools.description.widget_invoke" },
  widget_inspect: { icon: SearchCode, nameKey: "transcript.toolWidgetInspect", descriptionKey: "tools.description.widget_inspect" },
  widget_activate: { icon: BadgeCheck, nameKey: "transcript.toolWidgetActivate", descriptionKey: "tools.description.widget_activate" },
  canvas_chart: { icon: StudioIcon, nameKey: "transcript.toolCanvasChart" },
  workbench_save: { icon: StudioIcon, nameKey: "transcript.toolWidgetSave" },
  canvas_draft_read: { icon: StudioIcon, nameKey: "transcript.toolWidgetDraftRead" },
  canvas_draft_write: { icon: StudioIcon, nameKey: "transcript.toolWidgetDraftWrite" },
  canvas_draft_patch: { icon: StudioIcon, nameKey: "transcript.toolWidgetDraftPatch" },
  canvas_doc_read: { icon: StudioIcon, nameKey: "transcript.toolCanvasDocRead" },
  canvas_gallery: { icon: StudioIcon, nameKey: "transcript.toolCanvasGallery" },
  canvas_grid: { icon: StudioIcon, nameKey: "transcript.toolCanvasGrid" },
  canvas_grid_patch: { icon: StudioIcon, nameKey: "transcript.toolCanvasGridPatch" },
  canvas_item_clear: { icon: StudioIcon, nameKey: "transcript.toolCanvasItemClear" },
  canvas_item_inspect: { icon: StudioIcon, nameKey: "transcript.toolCanvasItemInspect" },
  canvas_item_list: { icon: StudioIcon, nameKey: "transcript.toolCanvasItemList" },
  canvas_item_remove: { icon: StudioIcon, nameKey: "transcript.toolCanvasItemRemove" },
  canvas_markdown: { icon: StudioIcon, nameKey: "transcript.toolCanvasMarkdown" },
  canvas_table: { icon: StudioIcon, nameKey: "transcript.toolCanvasTable" },
  canvas_timeline: { icon: StudioIcon, nameKey: "transcript.toolCanvasTimeline" },
  builtin_request_capability: { icon: ShieldCheck, nameKey: "transcript.toolRequestCapability", descriptionKey: "tools.description.builtin_request_capability" },
};

// Display existing canonical history; these are not callable-tool aliases.
const historicalToolNames: Record<string, string> = {
  builtin_exit_plan_mode: PUDDING_HANDOFF_EXECUTION,
  request_capability: "builtin_request_capability",
  builtin_app_load: "builtin_plugin_load",
  builtin_app_unload: "builtin_plugin_unload",
  builtin_app_save: "builtin_plugin_save",
  builtin_attachment_read_image: "builtin_media_read",
  // Subagent tool aliases are for historical calls. See Core docs/session-collaboration-plan.md.
  builtin_subsession_list: "builtin_subagent_list",
  builtin_subsession_dispatch: "builtin_subagent_dispatch",
  builtin_subsession_send: "builtin_subagent_send",
  builtin_subsession_wait: "builtin_subagent_wait",
  builtin_subsession_archive: "builtin_subagent_archive",
  builtin_subsession_restore: "builtin_subagent_restore",
  builtin_subsession_stop: "builtin_subagent_stop",
  builtin_subsession_reset: "builtin_subagent_reset",
  builtin_subtask_list: "builtin_subagent_list",
  builtin_subtask_dispatch: "builtin_subagent_dispatch",
  builtin_subtask_send: "builtin_subagent_send",
  builtin_subtask_wait: "builtin_subagent_wait",
  builtin_subtask_archive: "builtin_subagent_archive",
  builtin_subtask_restore: "builtin_subagent_restore",
  builtin_subtask_stop: "builtin_subagent_stop",
  builtin_collaboration_list: "builtin_subagent_list",
  builtin_collaboration_dispatch: "builtin_subagent_dispatch",
  builtin_collaboration_send: "builtin_subagent_send",
  builtin_collaboration_wait: "builtin_subagent_wait",
  builtin_collaboration_stop: "builtin_subagent_stop",
  builtin_studio_list: "builtin_artifact_list",
  builtin_studio_open: "builtin_artifact_open",
  canvas_open: "widget_open",
  workbench_list: "widget_list",
  workbench_read: "widget_read",
  workbench_preview: "widget_preview",
  workbench_inspect: "widget_inspect",
  workbench_activate: "widget_activate",
  canvas_list: "widget_list",
  canvas_read: "widget_read",
  canvas_save: "workbench_save",
  canvas_draft_open: "widget_draft_open",
  canvas_commit: "widget_commit",
  canvas_preview: "widget_preview",
  canvas_inspect: "widget_inspect",
  canvas_activate: "widget_activate",
};

export function currentDisplayToolName(name: string | undefined) {
  return name ? historicalToolNames[name] || currentContentToolName(name) : name;
}

function metadataFor(name: string | undefined) {
  const current = currentDisplayToolName(name);
  return current ? toolDisplayMetadata[current] : undefined;
}

// Older Antigravity transcripts include a connection ID in the host name.
const puddingHostServer = "pudding_host(?:_(?:[0-9a-f]{16}|[0-9a-hjkmnp-tv-z]{12}))?";
const puddingHostServerPattern = new RegExp(`^${puddingHostServer}$`);
const puddingHostToolNamePattern = new RegExp(String.raw`^mcp_${puddingHostServer}_(\w+)$`);

function recordArg(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
    } catch {
      return undefined;
    }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function hostToolKindForToolName(tool: unknown): "tools" | "call" | undefined {
  if (tool === "discover_tools" || tool === "pudding_tools") return "tools";
  if (tool === "run_tool" || tool === "pudding_call") return "call";
}

// The fully qualified MCP name can be the tool itself or the target of mcp_call.
function qualifiedHostToolKind(tool: unknown) {
  if (tool === "mcp__pudding_host__discover_tools") return "tools";
  if (tool === "mcp__pudding_host__run_tool") return "call";
}

// Presentation only: this identifies transport records, never grants permission
// or associates an ACP call with a particular business tool invocation.
export function puddingHostToolKind(name: string | undefined, args?: unknown, toolKind?: string): "tools" | "call" | undefined {
  if (name?.startsWith("codex.")) return hostToolKindForToolName(name.slice("codex.".length));
  if (!name || !isACPTool(name)) return undefined;
  const action = name.slice(name.indexOf(".") + 1);
  if (action.startsWith("mcp__")) return qualifiedHostToolKind(action);
  if (action === "mcp_call") return qualifiedHostToolKind(recordArg(args)?.toolName);
  if (action.startsWith("mcp_")) return hostToolKindForToolName(action.match(puddingHostToolNamePattern)?.[1]);
  if (action === "call_mcp_tool") {
    const input = recordArg(args);
    if (typeof input?.ServerName !== "string" || !puddingHostServerPattern.test(input.ServerName)) return undefined;
    return hostToolKindForToolName(input.ToolName);
  }
  // Some peers send only a title. Match Core's exact rawInput envelope for
  // these calls, never a title or an incidental toolName field alone.
  if (toolKind !== "other" || metadataFor(name)) return undefined;
  const input = recordArg(args);
  if (input && Object.keys(input).length === 2 && "arguments" in input) return qualifiedHostToolKind(input.toolName);
}

export function puddingHostToolArgs(name: string | undefined, args: unknown): Record<string, unknown> | undefined {
  const input = recordArg(args);
  if (!input) return undefined;
  if (name?.endsWith(".call_mcp_tool")) return recordArg(input.Arguments);
  if (name?.endsWith(".mcp_call") || qualifiedHostToolKind(input.toolName)) return recordArg(input.arguments);
  return input;
}

export function toolIcon(name: string | undefined, args?: unknown, toolKind?: string): LucideIcon | typeof PluginIcon {
  const hostTool = puddingHostToolKind(name, args, toolKind);
  if (hostTool === "tools") return BookOpen;
  if (hostTool === "call") return Plug;
  const metadata = metadataFor(name);
  if (metadata) return metadata.icon;
  if (name?.startsWith("builtin_sheet_")) return Sheet;
  if (name?.startsWith("builtin_page_") || name?.startsWith("builtin_note_") || name?.startsWith("builtin_doc_")) return FileText;
  if (name?.startsWith("builtin_artifact_") || name?.startsWith("builtin_studio_")) return PanelsTopLeft;
  if (name?.startsWith("widget_") || name?.startsWith("canvas_") || name?.startsWith("workbench_")) return StudioIcon;
  if (name?.startsWith("plugin_mcp__") || name?.startsWith("app_mcp__")) return Plug;
  return Wrench;
}

export function genericACPToolDisplay(name: string, args: unknown, toolKind?: string) {
  if ((!toolKind && !isACPTool(name)) || metadataFor(name) || puddingHostToolKind(name, args, toolKind)) return;
  return acpOperationDisplay(toolKind, name);
}

export function toolDisplayNameKey(name: string, args?: unknown, toolKind?: string) {
  const hostTool = puddingHostToolKind(name, args, toolKind);
  if (hostTool) return hostTool === "tools" ? "transcript.toolPuddingCatalog" : "transcript.toolPuddingCall";
  if (name === "builtin_scheduled_task") {
    const input = recordArg(args);
    switch (input?.action) {
      case "list": return "schedule.tool.list";
      case "create": return "schedule.tool.create";
      case "update":
        if (input.name == null && input.prompt == null && input.schedule == null) {
          if (input.enabled === false) return "schedule.tool.pause";
          if (input.enabled === true) return "schedule.tool.resume";
        }
        return "schedule.tool.update";
      case "run": return "schedule.tool.run";
      case "delete": return "schedule.tool.delete";
      case "delete_many": return "schedule.tool.deleteMany";
    }
  }
  if (name.startsWith("plugin_mcp__") || name.startsWith("app_mcp__")) return "transcript.toolPluginMCP";
  return metadataFor(name)?.nameKey;
}

export function toolDisplayName(name: string | undefined, fallback: string, t: Translate, args?: unknown, toolKind?: string) {
  if (!name) return fallback;
  const key = toolDisplayNameKey(name, args, toolKind);
  if (key) return t(key);
  const acp = isACPTool(name);
  const readable = (acp ? name.slice(name.indexOf(".") + 1) : name).replace(/^builtin_/, "").replace(/^mcp_/, "");
  return acp
    ? readable.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim() || fallback
    : readable.split("_").filter(Boolean).join(" ");
}

export function toolDisplayDescription(name: string | undefined, t: Translate) {
  const key = metadataFor(name)?.descriptionKey;
  return key ? t(key) : undefined;
}

export type PluginToolDisplayInput = {
  name: string;
  title?: string;
  description?: string;
  kind: "builtin" | "api" | "mcp";
};

export function pluginToolPresentation(tool: PluginToolDisplayInput, t: Translate) {
  const metadata = metadataFor(tool.name);
  // Keep the catalog's existing server-title priority and readable unknown names.
  const readable = tool.name.replace(/^builtin_/, "").replace(/^plugin_mcp__/, "").replace(/__[^_]+$/, "").replaceAll("_", " ").trim();
  const name = tool.title || (metadata ? t(metadata.nameKey) : readable ? readable.charAt(0).toUpperCase() + readable.slice(1) : tool.name);
  let icon = metadata?.icon;
  if (!icon && tool.name.startsWith("builtin_browser_")) icon = Globe;
  if (!icon && tool.name.startsWith("builtin_command_")) icon = SquareTerminal;
  if (!icon && tool.name.startsWith("widget_")) icon = StudioIcon;
  return {
    name,
    icon: icon || (tool.kind === "api" ? Route : Wrench),
    // MCP descriptions belong to the server, even if a name matches a built-in tool.
    description: tool.kind === "mcp" ? tool.description : toolDisplayDescription(tool.name, t) || tool.description,
  };
}

