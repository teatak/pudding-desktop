import {
  approvalMode,
  approvalModel,
  executionModel,
  localAgentCatalog,
  localAgentModel,
  localAgentQuota,
  createSessionRequest,
  scheduledTask,
  scheduledTaskRun,
  scheduledTasksResponse,
  scheduledTaskRunsResponse,
  createScheduledTaskRequest,
  patchScheduledTaskRequest,
  userInputRequest,
  userInputReply,
  listBuiltinToolsResponse,
  commandShellStatus,
  type CommandShellStatus,
  approveApprovalResponse,
  listComputerAppGrantsResponse,
  listBrowserMCPSessionsResponse,
  listPluginConnectionsResponse,
  listStudioMountsResponse,
  listLibraryResponse,
  putLibraryFavoriteRequest,
  type LibraryFavoriteInput,
  listPluginsResponse,
  listSkillsResponse,
  compactResponse,
  conflictResponse,
  listModelsResponse,
  createProviderRequest,
  listPendingApprovalsResponse,
  listProvidersResponse,
  listProjectsResponse,
  sessionDirectoriesResponse,
  updateSessionDirectoriesRequest,
  listQueuedInputsResponse,
  listSessionsResponse,
  listChildSessionsResponse,
  searchMessagesInSessionRequest,
  searchMessagesInSessionResponse,
  searchSessionMessagesRequest,
  searchSessionMessagesResponse,
  listTurnsResponse,
  message,
  turnOutlineResponse,
  mergeProjectRequest,
  patchQueuedInputRequest,
  reorderQueuedInputsRequest,
  patchProviderRequest,
  patchProjectRequest,
  projectBrowserRootsResponse,
  projectEntry,
  projectEntryMutation,
  projectFile,
  projectGitDiff,
  projectGitBranches,
  projectGitBranchRequest,
  projectGitCommitDiff,
  projectGitCommitLog,
  projectGitCommitRequest,
  projectGitUndoCommitRequest,
  projectGitGenerateCommitMessageRequest,
  projectGitGenerateCommitMessageResponse,
  projectGitPathsRequest,
  projectGitResolveConflictsRequest,
  projectGitRootRequest,
  projectGitStatus,
  projectSearchResponse,
  projectTreeResponse,
  createProjectEntryRequest,
  renameProjectEntryRequest,
  transferProjectEntryRequest,
  saveProjectFileRequest,
  probeProviderModelsRequest,
  providerProfile,
  project,
  queuedInput,
  session,
  sessionUsage,
  settingsResponse,
  attachment,
  submitRequest,
  submitResponse,
  retryTurnRequest,
  steerRequest,
  steerQueuedInputRequest,
  steerResponse,
  conversationTurn,
  turnFileChange,
  turnFileChangeActionResponse,
  dailyUsageResponse,
  desktopAboutResponse,
  userPromptResponse,
  pluginDefinition,
  pluginConnection,
  pluginSessionLoginResponse,
  pluginConnectionBindings,
  pluginMCPConfigRequest,
  pluginMCPConfigResponse,
  pluginMCPOverride,
  pluginMCPOverrideResponse,
  pluginMCPStatusResponse,
  studioMount,
  pluginSkillDetail,
  audioBindingRequest,
  audioBindingResponse,
  audioBindingsResponse,
  audioConfig,
  audioConfigResponse,
  audioRuntimeStatus,
  clearASRRecordingsResponse,
  createProjectRequest,
  browserOpenRequest,
  listBrowserHistoryResponse,
  browserSyncRequest,
  browserTab,
  installPluginRequest,
  importMCPPluginsResponse,
  listBrowserTabsResponse,
  listBackgroundProcessesResponse,
  backgroundProcessLog,
  startPluginOAuthRequest,
  startPluginOAuthResponse,
  completePluginOAuthRequest,
  type PluginConnection,
  type ApproveApprovalResponse,
  type PluginDefinition,
  type PluginMCPEndpointStatus,
  type PluginMCPOverride,
  type PluginMCPOverrideResponse,
  type PluginMCPStatusResponse,
  type PluginMCPTool,
  type PluginSkillDetail,
  type AudioBindings,
  type AudioInputMode,
  type AudioConfig,
  type AudioConfigResponse,
  type AudioRuntimeStatus,
  type ClearASRRecordingsResponse,
  type Attachment,
  type BuiltinTool,
  type BrowserActionResult,
  type BrowserObservation,
  type BrowserMCPSession,
  type BrowserScreenshot,
  type BrowserHistoryEntry,
  type BrowserTab,
  type BackgroundProcess,
  type BackgroundProcessLog,
  type StudioMount,
  type ContentPart,
  type DailyModelUsageStat,
  type DailyUsageStat,
  type DesktopAboutSection,
  type LocalFolder,
  type Message,
  type PendingApproval,
  type ConversationTurn,
  type TurnOutlineEntry,
  type TurnFileChange,
  type TurnFileChangeActionResponse,
  type ProviderModel,
  type ProviderProfile,
  type Project,
  type ProjectBrowserRoot as CoreProjectBrowserRoot,
  type ProjectEntryMutation,
  type ProjectFile,
  type ProjectGitDiff,
  type ProjectGitBranch,
  type ProjectGitBranches,
  type ProjectGitCommitDiff,
  type ProjectGitCommitLog,
  type ProjectGitCommitLogEntry,
  type ProjectGitStatus,
  type ProjectGitStatusFile,
  type ProjectSearchMatch,
  type ProjectSearchResponse,
  type ProjectReference,
  type ProjectTreeEntry,
  type ProjectTreeResponse,
  type QueuedInput,
  type Session,
  type SessionUsage,
  type Skill,
  type WebToolsConfig,
} from "@/contracts/api";
import { z } from "zod";

import { externalAgentIdentitySchema } from "@/mcp/externalAgent";
import { apiAuthenticationHeaders, usesCookieAuthentication } from "@/state/apiTransport";
import { apiURL } from "@/state/apiBase";
import { runtimeRequestHeaders } from "@/state/runtime";

export class APIError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail?: string,
    public readonly retryAfterMS?: number,
    public readonly currentRevision?: number,
    public readonly currentHeadRevision?: string,
    public readonly currentDraftHash?: string,
  ) {
    super(detail || code);
  }
}

const cloneSessionRequest = z.object({
  throughMessageID: z.string().min(1),
  titleSuffix: z.string().min(1),
});

const sessionPatchRequest = z.object({
  codexAccountID: z.string().min(1).optional(),
  executionModel: executionModel.optional(),
  approvalMode: approvalMode.optional(),
  approvalModel: approvalModel.optional(),
  title: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  activeMode: z.enum(["chat", "work", "code"]).optional(),
  modeLease: z.enum(["none", "session"]).optional(),
  projectID: z.string().optional(),
  pinned: z.boolean().optional(),
  pinnedOrder: z.number().optional(),
});
export type SubmitResult = z.infer<typeof submitResponse>;
export type SubmitPayload = z.input<typeof submitRequest>;
export type CompactResult = z.infer<typeof compactResponse>;
export type UserPrompt = z.infer<typeof userPromptResponse>;
export type { AudioConfig, AudioConfigResponse, AudioInputMode, AudioRuntimeStatus, ClearASRRecordingsResponse };
export type PluginConnectionPayload = {
  clearSecretFields?: string[];
  pluginID: string;
  name?: string;
  authMethodID?: string;
  authType: "none" | "bearer" | "token" | "basic" | "header" | "oauth2" | "token_exchange" | "session";
  token?: string;
  prefix?: string;
  header?: string;
  username?: string;
  password?: string;
  fields?: Record<string, string>;
  endpointURLs?: Record<string, string>;
  endpointInsecureTLS?: Record<string, boolean>;
};
export type { PluginMCPOverride, PluginMCPOverrideResponse };
export type ProjectBrowserRoot = CoreProjectBrowserRoot & { previousPaths?: Record<string, string> };
export type {
  ProjectEntryMutation,
  ProjectFile,
  ProjectGitBranch,
  ProjectGitBranches,
  ProjectGitDiff,
  ProjectGitCommitDiff,
  ProjectGitCommitLog,
  ProjectGitCommitLogEntry,
  ProjectGitStatus,
  ProjectGitStatusFile,
  ProjectSearchMatch,
  ProjectSearchResponse,
  ProjectTreeEntry,
  ProjectTreeResponse,
};

function authHeaders(token: string) {
  return {
    ...apiAuthenticationHeaders(token),
    ...runtimeRequestHeaders(),
  };
}

async function readJSON(response: Response) {
  if (response.status === 204) {
    return null;
  }
  return response.json();
}

export async function fetchAPI(token: string, path: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(apiURL(path), {
    ...init,
    credentials: usesCookieAuthentication() ? "same-origin" : init?.credentials,
    headers: {
      ...authHeaders(token),
      ...init?.headers,
    },
  });
  if (response.status === 401 && usesCookieAuthentication()) window.dispatchEvent(new Event("pudding-remote-auth-expired"));
  if (!response.ok) {
    const payload = await readJSON(response);
    const parsedConflict = conflictResponse.safeParse(payload);
    const code = parsedConflict.success
      ? parsedConflict.data.error
      : typeof payload?.error === "string"
        ? payload.error
        : response.statusText;
    const detail = typeof payload?.detail === "string" ? payload.detail : undefined;
    throw new APIError(
      response.status,
      code,
      detail,
      typeof payload?.retryAfterMS === "number" ? payload.retryAfterMS : undefined,
      typeof payload?.currentRevision === "number" ? payload.currentRevision : undefined,
      typeof payload?.currentHeadRevision === "string" ? payload.currentHeadRevision : undefined,
      typeof payload?.currentDraftHash === "string" ? payload.currentDraftHash : undefined,
    );
  }
  return response;
}

export async function request<T>(
  token: string,
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<T> {
  const response = await fetchAPI(token, path, {
    ...init, headers: { "Content-Type": "application/json", ...init?.headers },
  });
  return schema.parse(await readJSON(response));
}

export function listSessions(token: string): Promise<{ sessions: Session[] }> {
  return request(token, "/sessions", listSessionsResponse);
}

export function listArchivedSessions(token: string, query = ""): Promise<{ sessions: Session[] }> {
  const params = new URLSearchParams({ scope: "archived" });
  if (query.trim()) {
    params.set("query", query.trim());
  }
  return request(token, `/sessions?${params.toString()}`, listSessionsResponse);
}

export function searchSessionMessages(
  token: string,
  body: z.infer<typeof searchSessionMessagesRequest>,
  signal?: AbortSignal,
): Promise<{ messages: Message[]; matchTerms: string[] }> {
  return request(token, "/sessions/search", searchSessionMessagesResponse, {
    method: "POST",
    body: JSON.stringify(searchSessionMessagesRequest.parse(body)),
    signal,
  });
}

export function searchMessagesInSession(
  token: string,
  sessionID: string,
  body: z.infer<typeof searchMessagesInSessionRequest>,
): Promise<{ messages: Message[]; matchTerms: string[] }> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/messages/search`,
    searchMessagesInSessionResponse,
    {
      method: "POST",
      body: JSON.stringify(searchMessagesInSessionRequest.parse(body)),
    },
  );
}

export function listProjects(token: string): Promise<{ projects: Project[] }> {
  return request(token, "/projects", listProjectsResponse);
}

export function getProject(token: string, projectID: string): Promise<Project> {
  return request(token, `/projects/${encodeURIComponent(projectID)}`, project);
}

type ProjectBrowserRoots = { projectID: string; roots: ProjectBrowserRoot[]; temporary?: boolean };

export async function listProjectBrowserRoots(token: string, sessionID: string): Promise<ProjectBrowserRoots> {
  const result: ProjectBrowserRoots & {
    workspaceLinks?: { root: string; previousPaths: Record<string, string> };
  } = await request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/project/tree`,
    projectBrowserRootsResponse,
  );
  // An old link must never make a private Agent directory browsable.
  const links = result.workspaceLinks;
  if (links) {
    const root = result.roots.find(item => item.temporary && item.path === links.root);
    if (root) root.previousPaths = links.previousPaths;
  }
  return result;
}

export async function getSessionOutputImage(token: string, sessionID: string, path: string): Promise<File> {
  const query = new URLSearchParams({ path });
  const response = await fetchAPI(token, `/sessions/${encodeURIComponent(sessionID)}/output-image?${query}`);
  const image = await response.blob();
  return new File([image], path.split(/[\\/]/).pop()!, { type: image.type });
}

export function getProjectEntry(token: string, sessionID: string, rootID: string, path: string) {
  const query = new URLSearchParams({ rootID, path });
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/entry?${query}`, projectEntry);
}

export function listProjectTree(
  token: string,
  sessionID: string,
  rootID: string,
  path: string,
): Promise<ProjectTreeResponse> {
  const query = new URLSearchParams({ rootID, path });
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/project/tree?${query.toString()}`,
    projectTreeResponse,
  );
}

export function searchProjectFiles(
  token: string,
  sessionID: string,
  query: string,
  signal?: AbortSignal,
): Promise<ProjectSearchResponse> {
  const params = new URLSearchParams({ q: query, limit: "200" });
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/project/search?${params.toString()}`,
    projectSearchResponse,
    { signal },
  );
}

export function getProjectFile(token: string, sessionID: string, rootID: string, path: string): Promise<ProjectFile> {
  const query = new URLSearchParams({ rootID, path });
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/project/file?${query.toString()}`,
    projectFile,
  );
}

export function getProjectGitStatus(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  const query = new URLSearchParams({ rootID });
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/project/git/status?${query.toString()}`,
    projectGitStatus,
  );
}

export function getProjectGitDiff(
  token: string,
  sessionID: string,
  rootID: string,
  path: string,
  staged: boolean,
): Promise<ProjectGitDiff> {
  const query = new URLSearchParams({ rootID, path, staged: String(staged) });
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/project/git/diff?${query.toString()}`,
    projectGitDiff,
  );
}

export function getProjectGitBranches(token: string, sessionID: string, rootID: string): Promise<ProjectGitBranches> {
  const query = new URLSearchParams({ rootID });
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/project/git/branches?${query.toString()}`,
    projectGitBranches,
  );
}

export function initializeProjectGit(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/init`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitRootRequest.parse({ rootID })),
  });
}

export function stageProjectGit(token: string, sessionID: string, rootID: string, paths: string[]): Promise<ProjectGitStatus> {
  return mutateProjectGitPaths(token, sessionID, "stage", rootID, paths);
}

export function unstageProjectGit(token: string, sessionID: string, rootID: string, paths: string[]): Promise<ProjectGitStatus> {
  return mutateProjectGitPaths(token, sessionID, "unstage", rootID, paths);
}

export function discardProjectGit(token: string, sessionID: string, rootID: string, paths: string[]): Promise<ProjectGitStatus> {
  return mutateProjectGitPaths(token, sessionID, "discard", rootID, paths);
}

function mutateProjectGitPaths(
  token: string,
  sessionID: string,
  operation: "stage" | "unstage" | "discard",
  rootID: string,
  paths: string[],
): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/${operation}`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitPathsRequest.parse({ paths, rootID })),
  });
}

export function commitProjectGit(
  token: string,
  sessionID: string,
  rootID: string,
  message: string,
  stageAll = false,
  recovery?: { clientRequestID: string; expectedRevision: string },
  amend = false,
): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/commit`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitCommitRequest.parse({ message, rootID, stageAll, ...(amend ? { amend: true } : {}), ...recovery })),
  });
}

export function undoProjectGitCommit(
  token: string,
  sessionID: string,
  rootID: string,
  recovery?: { clientRequestID: string; expectedRevision: string },
): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/commit/undo`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitUndoCommitRequest.parse({ rootID, ...recovery })),
  });
}

export function getProjectGitLog(
  token: string,
  sessionID: string,
  rootID: string,
  limit = 10,
) {
  const params = new URLSearchParams({ rootID, limit: String(limit) });
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/log?${params.toString()}`, projectGitCommitLog);
}

export function getProjectGitCommitDiff(
  token: string,
  sessionID: string,
  rootID: string,
  hash: string,
) {
  const params = new URLSearchParams({ rootID, hash });
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/commit/diff?${params.toString()}`, projectGitCommitDiff);
}

export function getProjectGitCommitFileDiff(
  token: string,
  sessionID: string,
  rootID: string,
  hash: string,
  path: string,
  originalPath?: string,
) {
  const params = new URLSearchParams({ rootID, hash, path });
  if (originalPath) {
    params.set("originalPath", originalPath);
  }
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/commit/file-diff?${params.toString()}`, projectGitDiff);
}

export function generateProjectGitCommitMessage(
  token: string,
  sessionID: string,
  rootID: string,
  provider: string,
  model: string,
  language?: string,
  codexAccountID?: string,
): Promise<{ message: string }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/commit/draft`, projectGitGenerateCommitMessageResponse, {
    method: "POST",
    body: JSON.stringify(projectGitGenerateCommitMessageRequest.parse({ rootID, provider, model, language, codexAccountID })),
  });
}

export function fetchProjectGit(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  return mutateProjectGitRoot(token, sessionID, "fetch", rootID);
}

export function pullProjectGit(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  return mutateProjectGitRoot(token, sessionID, "pull", rootID);
}

export function pushProjectGit(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  return mutateProjectGitRoot(token, sessionID, "push", rootID);
}

export function syncProjectGit(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  return mutateProjectGitRoot(token, sessionID, "sync", rootID);
}

export function publishProjectGit(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  return mutateProjectGitRoot(token, sessionID, "publish", rootID);
}

function mutateProjectGitRoot(
  token: string,
  sessionID: string,
  operation: "fetch" | "pull" | "push" | "publish" | "sync",
  rootID: string,
): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/${operation}`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitRootRequest.parse({ rootID })),
  });
}

export function createProjectGitBranch(token: string, sessionID: string, rootID: string, name: string, recovery?: { clientRequestID: string; expectedRevision: string }): Promise<ProjectGitStatus> {
  return mutateProjectGitBranch(token, sessionID, "", rootID, name, recovery);
}

export function switchProjectGitBranch(token: string, sessionID: string, rootID: string, name: string): Promise<ProjectGitStatus> {
  return mutateProjectGitBranch(token, sessionID, "switch", rootID, name);
}

export function renameProjectGitBranch(token: string, sessionID: string, rootID: string, name: string): Promise<ProjectGitStatus> {
  return mutateProjectGitBranch(token, sessionID, "rename", rootID, name);
}

export function deleteProjectGitBranch(token: string, sessionID: string, rootID: string, name: string): Promise<ProjectGitStatus> {
  return mutateProjectGitBranch(token, sessionID, "delete", rootID, name);
}

export function mergeProjectGit(token: string, sessionID: string, rootID: string, name: string): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/merge`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitBranchRequest.parse({ name, rootID })),
  });
}

export function abortProjectGitMerge(token: string, sessionID: string, rootID: string): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/merge/abort`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitRootRequest.parse({ rootID })),
  });
}

export function resolveProjectGitConflicts(
  token: string,
  sessionID: string,
  rootID: string,
  paths: string[],
  strategy: "ours" | "theirs",
): Promise<ProjectGitStatus> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/conflicts/resolve`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitResolveConflictsRequest.parse({ paths, rootID, strategy })),
  });
}

function mutateProjectGitBranch(
  token: string,
  sessionID: string,
  operation: "" | "delete" | "rename" | "switch",
  rootID: string,
  name: string,
  recovery?: { clientRequestID: string; expectedRevision: string },
): Promise<ProjectGitStatus> {
  const suffix = operation ? `/${operation}` : "";
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/git/branches${suffix}`, projectGitStatus, {
    method: "POST",
    body: JSON.stringify(projectGitBranchRequest.parse({ name, rootID, ...recovery })),
  });
}

export function createProjectFile(
  token: string,
  sessionID: string,
  body: { rootID: string; parentPath: string; name: string; content: string },
): Promise<ProjectEntryMutation> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/file`, projectEntryMutation, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function createProjectEntry(
  token: string,
  sessionID: string,
  body: z.infer<typeof createProjectEntryRequest>,
): Promise<ProjectEntryMutation> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/entries`, projectEntryMutation, {
    method: "POST",
    body: JSON.stringify(createProjectEntryRequest.parse(body)),
  });
}

export function renameProjectEntry(
  token: string,
  sessionID: string,
  body: z.infer<typeof renameProjectEntryRequest>,
): Promise<ProjectEntryMutation> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/entries`, projectEntryMutation, {
    method: "PATCH",
    body: JSON.stringify(renameProjectEntryRequest.parse(body)),
  });
}

export function copyProjectEntry(
  token: string,
  sessionID: string,
  body: z.infer<typeof transferProjectEntryRequest>,
): Promise<ProjectEntryMutation> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/entries/copy`, projectEntryMutation, {
    method: "POST",
    body: JSON.stringify(transferProjectEntryRequest.parse(body)),
  });
}

export function moveProjectEntry(
  token: string,
  sessionID: string,
  body: z.infer<typeof transferProjectEntryRequest>,
): Promise<ProjectEntryMutation> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/entries/move`, projectEntryMutation, {
    method: "POST",
    body: JSON.stringify(transferProjectEntryRequest.parse(body)),
  });
}

export function saveProjectFile(
  token: string,
  sessionID: string,
  body: z.infer<typeof saveProjectFileRequest>,
): Promise<ProjectFile> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/project/file`, projectFile, {
    method: "PUT",
    body: JSON.stringify(saveProjectFileRequest.parse(body)),
  });
}

export async function deleteProjectEntry(token: string, sessionID: string, rootID: string, path: string): Promise<void> {
  const query = new URLSearchParams({ rootID, path });
  await request(token, `/sessions/${encodeURIComponent(sessionID)}/project/entries?${query.toString()}`, z.null(), {
    method: "DELETE",
  });
}

export function projectResourceURL(token: string, sessionID: string, rootID: string, path: string) {
  const encodedPath = path
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
  const href = apiURL(
    `/sessions/${encodeURIComponent(sessionID)}/project/resources/${encodeURIComponent(rootID)}/${encodedPath}`,
  );
  if (!token || usesCookieAuthentication()) {
    return href;
  }
  try {
    const url = new URL(href, window.location.href);
    url.searchParams.set("token", token);
    return url.toString();
  } catch {
    return `${href}?token=${encodeURIComponent(token)}`;
  }
}

export function createProject(
  token: string,
  body: z.infer<typeof createProjectRequest>,
): Promise<Project> {
  return request(token, "/projects", project, {
    method: "POST",
    body: JSON.stringify(createProjectRequest.parse(body)),
  });
}

export function updateProject(
  token: string,
  projectID: string,
  body: z.infer<typeof patchProjectRequest>,
): Promise<Project> {
  return request(token, `/projects/${encodeURIComponent(projectID)}`, project, {
    method: "PATCH",
    body: JSON.stringify(patchProjectRequest.parse(body)),
  });
}

export function mergeProjects(
  token: string,
  targetProjectID: string,
  body: z.infer<typeof mergeProjectRequest>,
): Promise<Project> {
  return request(token, `/projects/${encodeURIComponent(targetProjectID)}/merge`, project, {
    method: "POST",
    body: JSON.stringify(mergeProjectRequest.parse(body)),
  });
}

export async function deleteProject(token: string, projectID: string): Promise<void> {
  await request(token, `/projects/${encodeURIComponent(projectID)}`, z.null(), {
    method: "DELETE",
  });
}

export function createSession(
  token: string,
  body: z.infer<typeof createSessionRequest>,
): Promise<Session> {
  return request(token, "/sessions", session, {
    method: "POST",
    body: JSON.stringify(createSessionRequest.parse(body)),
  });
}

export function cloneSessionAtMessage(
  token: string,
  sessionID: string,
  throughMessageID: string,
  titleSuffix: string,
): Promise<Session> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/clone`, session, {
    method: "POST",
    body: JSON.stringify(cloneSessionRequest.parse({ throughMessageID, titleSuffix })),
  });
}

export function getSession(token: string, sessionID: string): Promise<Session> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}`, session);
}

export function updateSession(
  token: string,
  sessionID: string,
  body: z.infer<typeof sessionPatchRequest>,
): Promise<Session> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}`, session, {
    method: "PATCH",
    body: JSON.stringify(sessionPatchRequest.parse(body)),
  });
}

export async function deleteSession(token: string, sessionID: string): Promise<void> {
  await request(token, `/sessions/${encodeURIComponent(sessionID)}`, z.null(), {
    method: "DELETE",
  });
}

export function archiveSession(token: string, sessionID: string): Promise<Session> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/archive`, session, {
    method: "POST",
  });
}

export function restoreSession(token: string, sessionID: string): Promise<Session> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/restore`, session, {
    method: "POST",
  });
}

export function unloadSessionPlugin(token: string, sessionID: string, pluginID: string): Promise<Session> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/plugins/${encodeURIComponent(pluginID)}`,
    session,
    { method: "DELETE" },
  );
}

// Compact responses omit only text identical to the single tool result.
// Restore it before validation so cached messages and older daemons work unchanged.
const turnHeaders = { Accept: "application/json; format=compact-turns" };
const turnResponse = conversationTurn.extend({
  messages: z.array(z.preprocess((value) => {
    const msg = value as Partial<Message> | null;
    if (msg?.kind !== "tool_result" || msg.text !== undefined || msg.parts?.length !== 1) return value;
    const part = msg.parts[0];
    return part?.type === "tool_result" ? { ...msg, text: part.content } : value;
  }, message)),
});
const turnsResponse = listTurnsResponse.extend({ turns: z.array(turnResponse) });

export function listOutputTurns(token: string, sessionID: string, before: string | undefined, signal: AbortSignal) {
  const suffix = before ? `?before=${encodeURIComponent(before)}` : "";
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/output-turns${suffix}`, turnsResponse, { signal });
}

export function listTurns(
  token: string,
  sessionID: string,
  params: { before?: string; limit?: number } = {},
): Promise<{ turns: ConversationTurn[]; hasMore: boolean }> {
  const query = new URLSearchParams();
  if (params.before) {
    query.set("before", params.before);
  }
  if (params.limit) {
    query.set("limit", String(params.limit));
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/turns${suffix}`, turnsResponse, { headers: turnHeaders });
}

export function getTurn(token: string, sessionID: string, turnID: string): Promise<ConversationTurn> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/turns/${encodeURIComponent(turnID)}`,
    turnResponse,
    { headers: turnHeaders },
  );
}

export type { TurnOutlineEntry };

export function getTurnOutline(token: string, sessionID: string, signal?: AbortSignal) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/turn-outline`, turnOutlineResponse, { signal });
}

export function getTurnFileChange(token: string, sessionID: string, turnID: string, changeID: string): Promise<TurnFileChange> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/turns/${encodeURIComponent(turnID)}/file-changes/${encodeURIComponent(changeID)}`,
    turnFileChange,
  );
}

export function undoTurnFileChanges(token: string, sessionID: string, turnID: string, expectedRevision: number): Promise<TurnFileChangeActionResponse> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/turns/${encodeURIComponent(turnID)}/file-changes/undo`,
    turnFileChangeActionResponse,
    { method: "POST", body: JSON.stringify({ expectedRevision }) },
  );
}

export function redoTurnFileChanges(token: string, sessionID: string, turnID: string, expectedRevision: number): Promise<TurnFileChangeActionResponse> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/turns/${encodeURIComponent(turnID)}/file-changes/redo`,
    turnFileChangeActionResponse,
    { method: "POST", body: JSON.stringify({ expectedRevision }) },
  );
}

export function getSessionUsage(token: string, sessionID: string): Promise<SessionUsage> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/usage`, sessionUsage);
}

export function getDailyUsage(token: string, days = 365): Promise<{ days: DailyUsageStat[] }> {
  return request(token, `/usage/daily?days=${encodeURIComponent(String(days))}`, dailyUsageResponse);
}

export function listQueuedInputs(token: string, sessionID: string): Promise<{ queuedInputs: QueuedInput[] }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/queued-inputs`, listQueuedInputsResponse);
}

export function getAudioBindings(token: string, sessionID: string): Promise<{ bindings: AudioBindings }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/audio/bindings`, audioBindingsResponse);
}

export function listBrowserTabs(token: string, sessionID: string): Promise<{ tabs: BrowserTab[]; processMode?: "headless" | "webview" | "external" }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs`, listBrowserTabsResponse);
}

export function createBrowserTab(token: string, sessionID: string): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs`, browserTab, {
    method: "POST",
  });
}

export function listBackgroundProcesses(token: string, sessionID: string): Promise<{ processes: BackgroundProcess[] }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/processes`, listBackgroundProcessesResponse);
}

export function getBackgroundProcess(
  token: string,
  sessionID: string,
  processID: string,
  tailBytes = 65_536,
): Promise<BackgroundProcessLog> {
  const params = new URLSearchParams({ tail_bytes: String(tailBytes) });
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/processes/${encodeURIComponent(processID)}?${params.toString()}`,
    backgroundProcessLog,
  );
}

export async function stopBackgroundProcess(token: string, sessionID: string, processID: string): Promise<void> {
  await request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/processes/${encodeURIComponent(processID)}`,
    z.null(),
    { method: "DELETE" },
  );
}

export function openBrowserURL(
  token: string,
  sessionID: string,
  body: z.infer<typeof browserOpenRequest>,
): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/open`, browserTab, {
    method: "POST",
    body: JSON.stringify(browserOpenRequest.parse(body)),
  });
}

export async function listBrowserHistory(
  token: string,
  sessionID: string,
  query = "",
  limit = 20,
): Promise<{ history: BrowserHistoryEntry[] }> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (query.trim()) {
    params.set("q", query.trim());
  }
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/browser/history?${params.toString()}`,
    listBrowserHistoryResponse,
  );
}

export async function deleteBrowserHistoryEntry(token: string, sessionID: string, historyID: string): Promise<void> {
  await request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/browser/history/${encodeURIComponent(historyID)}`,
    z.null(),
    { method: "DELETE" },
  );
}

export async function clearBrowserHistory(token: string, sessionID: string): Promise<void> {
  await request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/history`, z.null(), { method: "DELETE" });
}

export function openBrowserTab(
  token: string,
  sessionID: string,
  tabID: string,
  body: z.infer<typeof browserOpenRequest>,
): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/open`, browserTab, {
    method: "POST",
    body: JSON.stringify(browserOpenRequest.parse(body)),
  });
}

export function syncBrowserTab(
  token: string,
  sessionID: string,
  tabID: string,
  body: z.infer<typeof browserSyncRequest>,
): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/sync`, browserTab, {
    method: "POST",
    body: JSON.stringify(browserSyncRequest.parse(body)),
  });
}

export function adoptBrowserTab(token: string, sessionID: string, tabID: string): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/adopt`, browserTab, {
    method: "POST",
  });
}

export function backBrowserTab(token: string, sessionID: string, tabID: string): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/back`, browserTab, {
    method: "POST",
  });
}

export function forwardBrowserTab(token: string, sessionID: string, tabID: string): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/forward`, browserTab, {
    method: "POST",
  });
}

export function reloadBrowserTab(token: string, sessionID: string, tabID: string): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/reload`, browserTab, {
    method: "POST",
  });
}

export function recoverBrowserTab(token: string, sessionID: string, tabID: string): Promise<BrowserTab> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/recover`, browserTab, {
    method: "POST",
  });
}

export async function releaseBrowserTab(token: string, sessionID: string, tabID: string): Promise<void> {
  await request(token, `/sessions/${encodeURIComponent(sessionID)}/browser/tabs/${encodeURIComponent(tabID)}/release`, z.null(), {
    method: "POST",
  });
}

export function bindAudioInput(
  token: string,
  sessionID: string,
  enabled: boolean,
  mode?: AudioInputMode,
): Promise<{ ok: boolean; bindings: AudioBindings }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/audio/input`, audioBindingResponse, {
    method: "POST",
    body: JSON.stringify(audioBindingRequest.parse({ enabled, mode })),
  });
}

export type AudioRuntimeProfile = "voice" | "live";

function audioRuntimePath(profile: AudioRuntimeProfile, action = "") {
  return `/settings/audio/runtime${action}${profile === "live" ? "?profile=live" : ""}`;
}

export function getAudioRuntime(token: string, profile: AudioRuntimeProfile = "voice"): Promise<AudioRuntimeStatus> {
  return request(token, audioRuntimePath(profile), audioRuntimeStatus);
}

export function startAudioRuntimeInstall(token: string, profile: AudioRuntimeProfile = "voice"): Promise<AudioRuntimeStatus> {
  return request(token, audioRuntimePath(profile, "/install"), audioRuntimeStatus, {
    method: "POST",
  });
}

export function cancelAudioRuntimeInstall(token: string, profile: AudioRuntimeProfile = "voice"): Promise<AudioRuntimeStatus> {
  return request(token, audioRuntimePath(profile, "/cancel"), audioRuntimeStatus, {
    method: "POST",
  });
}

export function listStudioMounts(token: string, sessionID: string): Promise<{ items: StudioMount[] }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/studio/mounts`, listStudioMountsResponse);
}

export function listLibrary(token: string, sessionID: string) {
 return request(token, `/sessions/${encodeURIComponent(sessionID)}/library`, listLibraryResponse);
}
export function putLibraryFavorite(token:string, sessionID:string, input:LibraryFavoriteInput) {
 return request(token, `/sessions/${encodeURIComponent(sessionID)}/library/favorites`, z.null(), {method:"POST",body:JSON.stringify(putLibraryFavoriteRequest.parse(input))});
}
export function deleteLibraryFavorite(token:string, sessionID:string, id:string) {
 return request(token, `/sessions/${encodeURIComponent(sessionID)}/library/favorites/${encodeURIComponent(id)}`, z.null(), {method:"DELETE"});
}

export function openStudioItem(token: string, sessionID: string, resourceID: string): Promise<StudioMount> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/studio/items/${encodeURIComponent(resourceID)}/open`, studioMount, {method:"POST"});
}

export function updateQueuedInput(
  token: string,
  sessionID: string,
  clientMessageID: string,
  body: z.infer<typeof patchQueuedInputRequest>,
): Promise<QueuedInput> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/queued-inputs/${encodeURIComponent(clientMessageID)}`, queuedInput, {
    method: "PATCH",
    body: JSON.stringify(patchQueuedInputRequest.parse(body)),
  });
}

export function reorderQueuedInputs(token: string, sessionID: string, clientMessageIDs: string[]) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/queued-inputs/reorder`, listQueuedInputsResponse, {
    method: "POST",
    body: JSON.stringify(reorderQueuedInputsRequest.parse({ clientMessageIDs })),
  });
}

export function getUserInputRequest(token: string, sessionID: string, requestID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/input-requests/${encodeURIComponent(requestID)}`, userInputRequest);
}

export function actOnUserInput(token: string, sessionID: string, requestID: string, action: "dismiss" | "answer", answer?: {text: string; parts: ContentPart[]}) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/input-requests/${encodeURIComponent(requestID)}`, userInputReply, {
    method: "POST", body: JSON.stringify({action, ...answer}),
  });
}

export function submitMessage(
  token: string,
  sessionID: string,
  body: SubmitPayload,
): Promise<SubmitResult> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/submit`, submitResponse, {
    method: "POST",
    body: JSON.stringify(submitRequest.parse(body)),
  });
}

export function steerTurn(
  token: string,
  sessionID: string,
  turnID: string,
  body: SubmitPayload,
): Promise<z.infer<typeof steerResponse>> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/turns/${encodeURIComponent(turnID)}/steer`,
    steerResponse,
    {
      method: "POST",
      body: JSON.stringify(steerRequest.parse(body)),
    },
  );
}

export function retryTurn(token: string, sessionID: string, turnID: string, clientMessageID: string): Promise<SubmitResult> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/turns/${encodeURIComponent(turnID)}/retry`, submitResponse, {
    method: "POST",
    body: JSON.stringify(retryTurnRequest.parse({ clientMessageID })),
  });
}

export function steerQueuedInput(
  token: string,
  sessionID: string,
  clientMessageID: string,
  turnID: string,
): Promise<z.infer<typeof steerResponse>> {
  return request(
    token,
    `/sessions/${encodeURIComponent(sessionID)}/queued-inputs/${encodeURIComponent(clientMessageID)}/steer`,
    steerResponse,
    {
      method: "POST",
      body: JSON.stringify(steerQueuedInputRequest.parse({ turnID })),
    },
  );
}

export async function uploadAttachment(token: string, sessionID: string, file: File, options?: { origin?: "temp"; sourcePath?: string }): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file);
  if (options?.origin) {
    form.append("origin", options.origin);
  }
  if (options?.sourcePath) {
    form.append("sourcePath", options.sourcePath);
  }
  const response = await fetch(apiURL(`/sessions/${encodeURIComponent(sessionID)}/attachments`), {
    method: "POST",
    credentials: usesCookieAuthentication() ? "same-origin" : undefined,
    headers: authHeaders(token),
    body: form,
  });
  const payload = await readJSON(response);
  if (response.status === 401 && usesCookieAuthentication()) window.dispatchEvent(new Event("pudding-remote-auth-expired"));
  if (!response.ok) {
    const code = typeof payload?.error === "string" ? payload.error : response.statusText;
    const detail = typeof payload?.detail === "string" ? payload.detail : undefined;
    throw new APIError(response.status, code, detail);
  }
  return attachment.parse(payload);
}

const desktopScreenshotResponse = z.object({
  attachments: z.array(attachment),
});

export async function captureDesktopScreenshot(token: string, sessionID: string): Promise<Attachment[]> {
  const result = await request(token, `/sessions/${encodeURIComponent(sessionID)}/desktop/screenshot`, desktopScreenshotResponse, {
    method: "POST",
  });
  return result.attachments;
}

export function captureDesktopPhoto(token: string, sessionID: string): Promise<Attachment> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/desktop/photo`, attachment, {
    method: "POST",
  });
}

export async function revealDesktopPath(token: string, path: string): Promise<void> {
  await request(token, "/desktop/reveal-file", z.object({ ok: z.boolean() }), {
    method: "POST",
    body: JSON.stringify({ path }),
  });
}

export async function cancelTurn(token: string, sessionID: string): Promise<void> {
  await request(token, `/sessions/${encodeURIComponent(sessionID)}/cancel`, z.object({ status: z.string() }), {
    method: "POST",
  });
}

export function compactSession(token: string, sessionID: string, body: { hint?: string; clientMessageID?: string } = {}): Promise<CompactResult> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/compact`, compactResponse, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function listPendingApprovals(token: string, sessionID: string): Promise<{ approvals: PendingApproval[] }> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/approvals`, listPendingApprovalsResponse);
}

export function getSessionDirectories(token: string, sessionID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/directories`, sessionDirectoriesResponse);
}

export function setSessionDirectories(token: string, sessionID: string, rootDirs: string[]) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/directories`, sessionDirectoriesResponse, {
    method: "PUT", body: JSON.stringify(updateSessionDirectoriesRequest.parse({ rootDirs })),
  });
}

const commandApprovalStatus = z.object({
  diagnosticsEnabled: z.boolean().default(false),
  projectDirs: z.array(z.string()),
  grantCount: z.number().int().nonnegative(),
  reusedCount: z.number().int().nonnegative(),
  approvalReasons: z.record(z.string(), z.number().int().nonnegative()),
  reuseMissReasons: z.record(z.string(), z.number().int().nonnegative()).default({}),
});

export function getCommandApprovals(token: string, sessionID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/command-approvals`, commandApprovalStatus);
}

export function revokeCommandApprovals(token: string, sessionID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/command-approvals`, commandApprovalStatus, { method: "DELETE" });
}

export function listComputerAppGrants(token: string, sessionID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/computer-app-grants`, listComputerAppGrantsResponse);
}

export async function revokeComputerAppGrant(token: string, sessionID: string, appID: string): Promise<void> {
  await request(token, `/sessions/${encodeURIComponent(sessionID)}/computer-app-grants/${encodeURIComponent(appID)}`, z.null(), { method: "DELETE" });
}

export function approveApproval(
  token: string,
  sessionID: string,
  approvalID: string,
  scope: "turn" | "session" = "turn",
  projectDirs: string[] = [],
  optionID?: string,
): Promise<ApproveApprovalResponse> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/approvals/${encodeURIComponent(approvalID)}/approve`, approveApprovalResponse, {
    method: "POST",
    body: JSON.stringify({ scope, projectDirs, optionID }),
  });
}

export async function denyApproval(token: string, sessionID: string, approvalID: string, reason = ""): Promise<void> {
  await request(token, `/sessions/${encodeURIComponent(sessionID)}/approvals/${encodeURIComponent(approvalID)}/deny`, z.object({ status: z.string() }), {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function listProviderModels(token: string, name: string): Promise<z.infer<typeof listModelsResponse>> {
  return request(token, `/providers/${encodeURIComponent(name)}/models`, listModelsResponse);
}

export function syncProviderModels(token: string, name: string): Promise<z.infer<typeof providerProfile>> {
  return request(token, `/providers/${encodeURIComponent(name)}/sync`, providerProfile, {
    method: "POST",
  });
}

export function probeProviderModels(
  token: string,
  body: z.infer<typeof probeProviderModelsRequest>,
): Promise<z.infer<typeof listModelsResponse>> {
  return request(token, "/providers/models", listModelsResponse, {
    method: "POST",
    body: JSON.stringify(probeProviderModelsRequest.parse(body)),
  });
}

export function getSettings(token: string): Promise<{ settings: Record<string, string> }> {
  return request(token, "/settings", settingsResponse);
}

export function resetSettings(token: string): Promise<{ settings: Record<string, string> }> {
  return request(token, "/settings", settingsResponse, { method: "DELETE" });
}

export function getDesktopAbout(token: string): Promise<{ sections: DesktopAboutSection[] }> {
  return request(token, "/desktop/about", desktopAboutResponse);
}

export function getAudioConfig(token: string): Promise<AudioConfigResponse> {
  return request(token, "/settings/audio", audioConfigResponse);
}

export function resetAudioConfig(token: string): Promise<AudioConfigResponse> {
  return request(token, "/settings/audio", audioConfigResponse, { method: "DELETE" });
}

export function getUserPrompt(token: string): Promise<UserPrompt> {
  return request(token, "/settings/user-prompt", userPromptResponse);
}

export function getCommandShellStatus(token: string): Promise<CommandShellStatus> {
  return request(token, "/tools/command-shell", commandShellStatus);
}

export function listBuiltinTools(token: string): Promise<{ tools: BuiltinTool[] }> {
  return request(token, "/tools/builtin", listBuiltinToolsResponse);
}

export function listBrowserMCPSessions(token: string): Promise<{ sessions: BrowserMCPSession[] }> {
  return request(token, "/mcp/browser-sessions", listBrowserMCPSessionsResponse);
}

export function listPlugins(token: string): Promise<{ plugins: PluginDefinition[] }> {
  return request(token, "/plugins", listPluginsResponse);
}

export function installPluginPackage(token: string, body: z.infer<typeof installPluginRequest>): Promise<PluginDefinition> {
  return request(token, "/plugins/install", pluginDefinition, {
    method: "POST",
    body: JSON.stringify(installPluginRequest.parse(body)),
  });
}

export function importMCPPlugins(token: string, configJSON: string, name?: string): Promise<{ plugins: PluginDefinition[] }> {
  return request(token, "/plugins/mcp", importMCPPluginsResponse, {
    method: "POST",
    body: JSON.stringify(pluginMCPConfigRequest.parse({ configJSON, name })),
  });
}

export function getMCPPluginConfig(token: string, id: string): Promise<{ configJSON: string }> {
  return request(token, `/plugins/${encodeURIComponent(id)}/mcp-config`, pluginMCPConfigResponse);
}

export function putMCPPluginConfig(token: string, id: string, configJSON: string, name?: string): Promise<PluginDefinition> {
  return request(token, `/plugins/${encodeURIComponent(id)}/mcp-config`, pluginDefinition, {
    method: "PUT",
    body: JSON.stringify(pluginMCPConfigRequest.parse({ configJSON, name })),
  });
}

export async function deletePlugin(token: string, id: string): Promise<void> {
  try {
    await request(token, `/plugins/${encodeURIComponent(id)}`, z.null(), {
      method: "DELETE",
    });
  } catch (error) {
    // DELETE is idempotent from the desktop client's perspective. A retry may
    // finish stale connection/session cleanup after the plugin directory was
    // already removed by the first attempt.
    if (!(error instanceof APIError) || error.status !== 404) {
      throw error;
    }
  }
}

export function setPluginEnabled(token: string, id: string, enabled: boolean): Promise<PluginDefinition> {
  return request(token, `/plugins/${encodeURIComponent(id)}/enabled`, pluginDefinition, {
    method: "PUT",
    body: JSON.stringify({ enabled }),
  });
}

export function listPluginConnections(token: string): Promise<{ connections: PluginConnection[] }> {
  return request(token, "/plugin-connections", listPluginConnectionsResponse);
}

export function getPluginConnectionBindings(token: string, pluginID: string) {
  return request(token, `/plugins/${encodeURIComponent(pluginID)}/connection-bindings`, pluginConnectionBindings);
}

export function patchPluginConnectionBindings(token: string, pluginID: string, bindings: Record<string, string>) {
  return request(token, `/plugins/${encodeURIComponent(pluginID)}/connection-bindings`, pluginConnectionBindings, {
    method: "PATCH", body: JSON.stringify({ bindings }),
  });
}

export function getPluginMCPStatus(token: string, pluginID: string): Promise<PluginMCPStatusResponse> {
  return request(token, `/plugins/${encodeURIComponent(pluginID)}/mcp`, pluginMCPStatusResponse);
}

export function getPluginMCPOverride(token: string, pluginID: string, endpointName: string): Promise<PluginMCPOverrideResponse> {
  return request(token, `/plugins/${encodeURIComponent(pluginID)}/mcp-overrides/${encodeURIComponent(endpointName)}`, pluginMCPOverrideResponse);
}

export function putPluginMCPOverride(token: string, pluginID: string, endpointName: string, body: PluginMCPOverride): Promise<PluginMCPOverrideResponse> {
  return request(token, `/plugins/${encodeURIComponent(pluginID)}/mcp-overrides/${encodeURIComponent(endpointName)}`, pluginMCPOverrideResponse, {
    method: "PUT",
    body: JSON.stringify(pluginMCPOverride.parse(body)),
  });
}

export async function deletePluginMCPOverride(token: string, pluginID: string, endpointName: string): Promise<void> {
  await request(token, `/plugins/${encodeURIComponent(pluginID)}/mcp-overrides/${encodeURIComponent(endpointName)}`, z.null(), {
    method: "DELETE",
  });
}

export function getPluginConnection(token: string, id: string): Promise<PluginConnection> {
  return request(token, `/plugin-connections/${encodeURIComponent(id)}`, pluginConnection);
}

export function putPluginConnection(token: string, id: string, body: PluginConnectionPayload): Promise<PluginConnection> {
  return request(token, `/plugin-connections/${encodeURIComponent(id)}`, pluginConnection, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function loginPluginConnection(token: string, id: string, body: {
  pluginID: string; name: string; authMethodID: string;
  endpointURLs: Record<string, string>; endpointInsecureTLS?: Record<string, boolean>; inputs: Record<string, string>;
}) {
  return request(token, `/plugin-connections/${encodeURIComponent(id)}/login`, pluginSessionLoginResponse, {
    method: "POST", body: JSON.stringify(body),
  });
}

export async function deletePluginConnection(token: string, id: string): Promise<void> {
  await request(token, `/plugin-connections/${encodeURIComponent(id)}`, z.null(), {
    method: "DELETE",
  });
}

export function startPluginOAuth(
  token: string,
  body: z.infer<typeof startPluginOAuthRequest>,
): Promise<z.infer<typeof startPluginOAuthResponse>> {
  return request(token, "/plugin-oauth/start", startPluginOAuthResponse, {
    method: "POST",
    body: JSON.stringify(startPluginOAuthRequest.parse(body)),
  });
}

export function completePluginOAuth(
  token: string,
  body: z.infer<typeof completePluginOAuthRequest>,
): Promise<PluginConnection> {
  return request(token, "/plugin-oauth/complete", pluginConnection, {
    method: "POST",
    body: JSON.stringify(completePluginOAuthRequest.parse(body)),
  });
}

export function getPluginSkill(token: string, pluginID: string, path: string): Promise<PluginSkillDetail> {
  const skillPath = `${pluginID}/${path}`.split("/").map(encodeURIComponent).join("/");
  return request(token, `/plugin-skills/${skillPath}`, pluginSkillDetail);
}

export function pluginIconURL(
  token: string,
  plugin: { id: string; icon?: { svg?: string }; packageSHA256?: string },
): string | undefined {
  const raw = plugin.icon?.svg?.trim().replace(/^\.\//, "");
  if (!raw) {
    return undefined;
  }
  if (raw.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    return undefined;
  }
  const path = `${plugin.id}/${raw}`.split("/").map(encodeURIComponent).join("/");
  const params = new URLSearchParams();
  if (token && !usesCookieAuthentication()) params.set("token", token);
  const packageSHA256 = plugin.packageSHA256?.trim();
  if (packageSHA256) {
    params.set("v", packageSHA256);
  }
  return apiURL(`/plugin-assets/${path}?${params.toString()}`);
}

export function listSkills(token: string): Promise<{ skills: Skill[] }> {
  return request(token, "/skills", listSkillsResponse);
}

export function skillIconURL(token: string, skill: { iconPath?: string }): string | undefined {
  const raw = skill.iconPath?.trim();
  if (!raw) {
    return undefined;
  }
  const path = raw.split("/").map(encodeURIComponent).join("/");
  return apiURL(`/skill-assets/${path}?token=${encodeURIComponent(token)}`);
}

export async function deleteSkill(token: string, id: string): Promise<void> {
  await request(token, `/skills/${encodeURIComponent(id)}`, z.null(), {
    method: "DELETE",
  });
}

export async function putSettings(token: string, settings: Record<string, string>): Promise<void> {
  await request(token, "/settings", z.null(), {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

export function putAudioConfig(token: string, body: AudioConfig): Promise<AudioConfigResponse> {
  return request(token, "/settings/audio", audioConfigResponse, {
    method: "PUT",
    body: JSON.stringify(audioConfig.parse(body)),
  });
}

export function clearASRRecordings(token: string, sessionID: string): Promise<ClearASRRecordingsResponse> {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/audio/asr-recordings`, clearASRRecordingsResponse, {
    method: "DELETE",
  });
}

export function putUserPrompt(token: string, content: string): Promise<UserPrompt> {
  return request(token, "/settings/user-prompt", userPromptResponse, {
    method: "PUT",
    body: JSON.stringify({ content }),
  });
}

export function listProviders(token: string) {
  return request(token, "/providers", listProvidersResponse);
}

const agentProfile = z.object({
  id: z.string(),
  displayName: z.string(),
  command: z.string(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean(),
});
export type AgentProfile = z.infer<typeof agentProfile>;
export type AgentInput = Omit<AgentProfile, "id">;

export function listAgents(token: string) {
  return request(token, "/desktop/agents", z.object({ agents: z.array(agentProfile) }));
}

export function saveAgent(token: string, input: AgentInput, id?: string) {
  const path = id ? `/desktop/agents/${encodeURIComponent(id)}` : "/desktop/agents";
  return request(token, path, agentProfile, { method: id ? "PATCH" : "POST", body: JSON.stringify(input) });
}

export async function deleteAgent(token: string, id: string) {
  await request(token, `/desktop/agents/${encodeURIComponent(id)}`, z.null(), { method: "DELETE" });
}

// Discovery metadata belongs to the local ACP endpoints. AGY uses its
// dedicated catalog, including when testing an unsaved profile.
export const acpCatalog = localAgentCatalog.extend({
  models: z.array(localAgentModel.extend({ costMultiplier: z.number().nonnegative().optional() })),
  currentModelId: z.string().optional(),
  sessionRestore: z.enum(["resume", "load", "history"]).optional(),
});
export type ACPCatalog = z.infer<typeof acpCatalog>;

export function testAgent(token: string, input: AgentInput, signal?: AbortSignal) {
  return request(token, "/desktop/agent-test", acpCatalog, { method: "POST", body: JSON.stringify(input), signal });
}

export function fetchRemoteAntigravityCatalog(token: string, signal?: AbortSignal) {
  return request(token, "/remote/models/antigravity", acpCatalog, { signal });
}

export function fetchACPCatalog(token: string, provider: string, signal?: AbortSignal, model?: string) {
  const query = new URLSearchParams({ provider });
  if (model) query.set("model", model);
  const path = usesCookieAuthentication() ? "/remote/models/acp" : "/desktop/acp-catalog";
  return request(token, `${path}?${query}`, acpCatalog, { signal });
}

const acpQuota = z.object({
  credits: z.array(z.object({
    kind: z.enum(["plan", "addon", "organization"]),
    remaining: z.number().nonnegative(),
    total: z.number().positive().optional(),
  })).min(1),
  expiresAt: z.iso.datetime({ offset: true }).optional(),
});
export type ACPCreditQuota = z.infer<typeof acpQuota>;

export async function fetchLocalAgentQuota(token: string, provider: string, { refresh = false, remote = false, signal }: { refresh?: boolean; remote?: boolean; signal?: AbortSignal } = {}) {
  if (provider !== "local_agent:antigravity") {
    const path = remote ? "/remote/quota/acp" : "/desktop/acp-quota";
    return request(token, `${path}?provider=${encodeURIComponent(provider)}`, acpQuota, { signal });
  }
  const base = remote ? "/remote/quota/antigravity" : "/desktop/local-agent-quota";
  const path = refresh ? `${base}?refresh=1` : base;
  return request(token, path, localAgentQuota, { signal });
}

export function createProvider(
  token: string,
  body: z.infer<typeof createProviderRequest>,
): Promise<ProviderProfile> {
  return request(token, "/providers", providerProfile, {
    method: "POST",
    body: JSON.stringify(createProviderRequest.parse(body)),
  });
}

export function patchProvider(
  token: string,
  name: string,
  body: z.infer<typeof patchProviderRequest>,
): Promise<ProviderProfile> {
  return request(token, `/providers/${encodeURIComponent(name)}`, providerProfile, {
    method: "PATCH",
    body: JSON.stringify(patchProviderRequest.parse(body)),
  });
}

export async function deleteProvider(token: string, name: string): Promise<void> {
  await request(token, `/providers/${encodeURIComponent(name)}`, z.null(), {
    method: "DELETE",
  });
}

export type { PluginConnection, PluginDefinition, PluginMCPEndpointStatus, PluginMCPStatusResponse, PluginMCPTool, PluginSkillDetail, Attachment, AudioBindings, BackgroundProcess, BackgroundProcessLog, BuiltinTool, CommandShellStatus, BrowserActionResult, BrowserHistoryEntry, BrowserMCPSession, BrowserObservation, BrowserScreenshot, BrowserTab, ContentPart, DailyModelUsageStat, DailyUsageStat, DesktopAboutSection, LocalFolder, Message, PendingApproval, ConversationTurn, Project, ProjectReference, ProviderModel, ProviderProfile, QueuedInput, Session, SessionUsage, Skill, TurnFileChange, WebToolsConfig };
export { createProjectRequest, createProviderRequest, mergeProjectRequest, patchProjectRequest, patchProviderRequest };

export function listChildSessions(token: string, sessionID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/children`, listChildSessionsResponse);
}
export function setSubtaskArchived(token: string, sessionID: string, childID: string | undefined, archived: boolean) {
  const childPath = childID ? `/${encodeURIComponent(childID)}` : "";
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/children${childPath}/${archived ? "archive" : "restore"}`, listChildSessionsResponse, { method: "POST" });
}
export async function stopCollaboration(token: string, sessionID: string): Promise<void> {
  await request(token, `/sessions/${encodeURIComponent(sessionID)}/collaboration/stop`, z.unknown(), { method: "POST" });
}

export type { ScheduledTask, ScheduledTaskView, ScheduledTaskRun, TaskSchedule } from "@/contracts/api";
export function listScheduledTasks(token: string) { return request(token, "/scheduled-tasks", scheduledTasksResponse); }
export function createScheduledTask(token: string, input: z.infer<typeof createScheduledTaskRequest>) { return request(token, "/scheduled-tasks", scheduledTask, { method: "POST", body: JSON.stringify(createScheduledTaskRequest.parse(input)) }); }
export function updateScheduledTask(token: string, id: string, input: z.infer<typeof patchScheduledTaskRequest>) { return request(token, `/scheduled-tasks/${encodeURIComponent(id)}`, scheduledTask, { method: "PATCH", body: JSON.stringify(patchScheduledTaskRequest.parse(input)) }); }
export function deleteScheduledTask(token: string, id: string, revision: number) { return request(token, `/scheduled-tasks/${encodeURIComponent(id)}`, scheduledTask, { method: "DELETE", body: JSON.stringify({revision}) }); }
export function runScheduledTask(token: string, id: string, requestID: string) { return request(token, `/scheduled-tasks/${encodeURIComponent(id)}/runs`, scheduledTaskRun, { method: "POST", body: JSON.stringify({requestID}) }); }
export function listScheduledTaskRuns(token: string, id: string, offset = 0) { return request(token, `/scheduled-tasks/${encodeURIComponent(id)}/runs?offset=${offset}`, scheduledTaskRunsResponse); }
export function getScheduledTaskRun(token: string, sessionID: string, runID: string) { return request(token, `/sessions/${encodeURIComponent(sessionID)}/scheduled-task-runs/${encodeURIComponent(runID)}`, scheduledTaskRun); }

export function listExternalAgents(token: string, sessionID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/mcp-agents`,
    z.object({ bindings: z.array(externalAgentIdentitySchema.extend({ id: z.string() })) }));
}
export function createAgentInvite(token: string, sessionID: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/mcp-agents`, z.object({ invite: z.string(), expiresAt: z.string() }), { method: "POST" });
}
export function revokeExternalAgent(token: string, sessionID: string, binding: string) {
  return request(token, `/sessions/${encodeURIComponent(sessionID)}/mcp-agents/${encodeURIComponent(binding)}`, z.object({ ok: z.boolean() }), { method: "DELETE" });
}
