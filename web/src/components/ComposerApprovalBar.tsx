import { isCancelledError, useQueryClient } from "@tanstack/react-query";
import { Check, FileText, Folder, FolderOpen, ShieldCheck, X, type LucideIcon } from "@/components/icons";
import { useEffect, useState } from "react";
import { toast } from "@/lib/notifications";

import { APIError, approveApproval, denyApproval } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AppIcon } from "@/components/AppIcon";
import { ChoiceMenu, type ChoiceMenuItem } from "@/components/ChoiceMenu";
import { ComposerFloatingPanel } from "@/components/ComposerFloatingPanel";
import { GitCommitDiffDialog, type GitCommitApproval } from "@/components/GitCommitDiffDialog";
import { PatchDiffDialog, type PatchApproval } from "@/components/PatchDiffDialog";
import { Spinner } from "@/components/Spinner";
import { DiffLineCounts } from "@/components/diff/DiffLineCounts";
import { MarkdownCodeBlock } from "@/components/transcript/TurnParts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toolApproval } from "@/contracts/api";
import { useDesktopApplicationIdentity } from "@/hooks/useDesktopApplicationIdentity";
import { useApprovalDiagnostics } from "@/hooks/useApprovalDiagnostics";
import { useI18n } from "@/i18n";
import { ANTIGRAVITY_EXIT_PLAN_MODE, antigravityPlanMarkdown } from "@/lib/acpToolPresentation";
import { pickDirectories } from "@/lib/desktopBridge";
import { pathBasename } from "@/lib/displayPath";
import { cn } from "@/lib/utils";
import { commandApprovalReasonLabels, commandReuseMissReasonLabel } from "@/lib/commandApprovalReasons";
import { fileCopyApprovalFromPayload } from "@/lib/fileCopyApproval";
import { syncSessionProjectState } from "@/lib/sessionProjectState";
import { toolDisplayName } from "@/lib/toolPresentation";
import type { AssistantOverlayPart } from "@/state/overlayStore";

type ComposerApproval = Extract<AssistantOverlayPart, { type: "approval" }>;
type ApprovalMenuAction = `agent:${string}` | "remember-agent" | "approve-session" | "approve-turn" | "deny" | "review-git" | "review-patch";

export function ComposerApprovalBar({
  approval,
  sourceTitle,
  pendingCount,
  preview = false,
  token,
}: {
  approval?: ComposerApproval;
  sourceTitle?: string;
  pendingCount?: number;
  preview?: boolean;
  token: string;
}) {
  const queryClient = useQueryClient();
  const diagnosticsEnabled = useApprovalDiagnostics(token);
  const { t } = useI18n();
  const [pendingAction, setPendingAction] = useState<"turn" | "session" | "deny" | `agent:${string}` | null>(null);
  const [selectedProjectDirs, setSelectedProjectDirs] = useState<string[]>([]);
  const [pickingProjectDir, setPickingProjectDir] = useState(false);
  const [viewingPatchApproval, setViewingPatchApproval] = useState<PatchApproval | null>(null);
  const [viewingGitCommit, setViewingGitCommit] = useState<GitCommitApproval | null>(null);
  useEffect(() => {
    setSelectedProjectDirs([]);
    setViewingPatchApproval(null);
    setViewingGitCommit(null);
  }, [approval?.approvalID]);
  if (!approval) {
    return null;
  }
  const current = approval;
  const isAgentPermission = current.approvalKind === "agent_permission";
  const agentPermission = isAgentPermission ? agentPermissionFromPayload(current.payload) : null;
  const pushGrant = agentPermission?.gitPushGrant;
  const agentGrant = pushGrant ?? agentPermission?.scriptGrant;
  const isToolCallApproval = current.approvalKind === "tool_call";
  const assistantTaskApproval = isToolCallApproval ? assistantTaskApprovalFromPayload(current.payload) : null;
  const assistantProjectApproval = isToolCallApproval ? assistantProjectApprovalFromPayload(current.payload) : null;
  const targetMode = approvalTargetMode(current.payload);
  const title = assistantTaskApproval
    ? t("assistantTaskApproval.title")
    : assistantProjectApproval
    ? t("assistantProjectApproval.title")
    : approvalTitle(current, targetMode, agentPermission?.source ?? "", t);
  const pending = pendingAction !== null;
  const isCodeApproval = targetMode === "code";
  const payloadProjectDirs = projectDirsFromPayload(current.payload);
  const hasPayloadProjectDirs = payloadProjectDirs.length > 0;
  const projectDirs = hasPayloadProjectDirs ? payloadProjectDirs : selectedProjectDirs;
  const suggestedDirName = suggestedProjectDirName(current.payload);
  const toolCallApproval = toolCallFromPayload(current.payload);
  const commandSessionGrant = isToolCallApproval ? commandSessionGrantFromPayload(current.payload) : null;
  const sandboxGrant = commandSessionGrant?.kind === "sandbox_command";
  const hostScriptGrant = commandSessionGrant?.kind === "host_script";
  const commandReasons = commandApprovalReasonLabels(current.payload, t, diagnosticsEnabled);
  const reuseMissReason = diagnosticsEnabled ? commandReuseMissReasonLabel(current.payload, t) : null;
  const patchApproval = patchApprovalFromPayload(current.payload);
  const gitCommitApproval = gitCommitFromPayload(current.payload);
  const fileCopyApproval = fileCopyApprovalFromPayload(current.payload);
  const isComputerAppApproval = isToolCallApproval && toolCallApproval.scope === "computer" && Boolean(toolCallApproval.appID);
  const rawAgentReason = agentPermission
    ? agentPermission.summary || current.reason || agentPermission.title
    : "";
  const agentPrefix = agentPermission?.source === "Codex" ? "codex"
    : agentPermission?.source === "Antigravity" ? "antigravity" : "acp";
  const nativeTool = agentPermission?.toolName;
  const approvalReason = agentPermission
    ? toolDisplayName(nativeTool && !nativeTool.startsWith(agentPrefix + ".") ? `${agentPrefix}.${nativeTool}` : nativeTool, rawAgentReason, t)
    : fileCopyApproval?.externalAccess
    ? t("transcript.copyApprovalExternal")
    : isToolCallApproval
    ? patchApproval && toolCallApproval.operation === "file_patch"
      ? filePatchApprovalReason(patchApproval, toolCallApproval.scope, t)
      : toolCallReason(toolCallApproval.operation, toolCallApproval.execution, toolCallApproval.hostAccessReason, t) || current.reason
    : current.reason;
  const showToolPaths =
    isToolCallApproval &&
    toolCallApproval.paths.length > 0 &&
    !isComputerAppApproval &&
    !patchApproval &&
    !gitCommitApproval &&
    !fileCopyApproval &&
    !assistantProjectApproval;

  async function resolveApproval(action: "turn" | "session" | "deny", optionID?: string) {
    if (pending || preview) {
      return;
    }
    setPendingAction(optionID && action === "turn" ? `agent:${optionID}` : action);
    const selectedOption = optionID && agentPermission
      ? agentPermission.options.find((option) => option.optionId === optionID)
      : undefined;
    const isReject = action === "deny" || Boolean(selectedOption?.kind.startsWith("reject"));
    try {
      if (action === "deny") {
        await denyApproval(token, current.sessionID, current.approvalID);
      } else {
        const response = await approveApproval(token, current.sessionID, current.approvalID, action, isCodeApproval ? projectDirs : [], optionID);
        if (isCodeApproval) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.sessionDirectories(current.sessionID) });
          void queryClient.invalidateQueries({ queryKey: ["session", current.sessionID, "project"] });
        }
        if (commandSessionGrant || isCodeApproval || (agentGrant && action === "session")) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.commandApprovals(current.sessionID) });
        }
        if (isComputerAppApproval) void queryClient.invalidateQueries({ queryKey: queryKeys.computerAppGrants(current.sessionID) });
        if (action === "session" && !isToolCallApproval && !isAgentPermission) {
          await syncSessionProjectState(queryClient, token, current.sessionID, response.session);
        }
      }
      setViewingPatchApproval(null);
      setViewingGitCommit(null);
    } catch (error) {
      let key = isReject ? "transcript.approvalDenyFailed" : "transcript.approvalApproveFailed";
      if (error instanceof APIError) {
        if (error.code === "approval_context_changed") key = "transcript.approvalContextChanged";
        else if (error.code === "approval_scope_unsupported") key = "transcript.approvalScopeUnsupported";
        else if (error.status === 404) key = "transcript.approvalUnavailable";
        else if (error.status === 401 || error.status === 403) key = "transcript.approvalAccessFailed";
      }
      // The pending query may remove this panel before a failed request returns
      // (another client decided, or the response was lost). Keep feedback visible.
      toast.error(t(key));
    } finally {
      // SSE can replace this read repeatedly. Await its current replacement,
      // without cancelling it again or resubmitting the approval decision.
      for (let cancelRefetch = true; ; cancelRefetch = false) {
        try {
          await queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "session" && (query.queryKey[2] === "approvals" || query.queryKey[2] === "children") }, { throwOnError: true, cancelRefetch });
          break;
        } catch (error) {
          if (isCancelledError(error)) continue;
          toast.error(t("transcript.approvalRefreshFailed"));
          break;
        }
      }
      setPendingAction(null);
    }
  }

  async function pickProjectDirs() {
    if (pending || pickingProjectDir || hasPayloadProjectDirs || preview) {
      return;
    }
    setPickingProjectDir(true);
    try {
      const dirs = await pickProjectDirectories(t);
      if (dirs.length > 0) {
        setSelectedProjectDirs((prev) => dedupeStrings([...prev, ...dirs]));
      }
    } catch {
      toast.error(t("transcript.approvalProjectDirPickFailed"));
    } finally {
      setPickingProjectDir(false);
    }
  }

  function removeProjectDir(dir: string) {
    setSelectedProjectDirs((prev) => prev.filter((item) => item !== dir));
  }

  const approvalMenuItems: Array<ChoiceMenuItem<ApprovalMenuAction>> = [];
  if (agentPermission) {
    for (const option of agentPermission.options) {
      const actionValue: ApprovalMenuAction = `agent:${option.optionId}`;
      const label = agentPermissionOptionLabel(option, t);
      approvalMenuItems.push({
        id: actionValue,
        value: actionValue,
        label,
        render: () => (
          <ApprovalMenuOption
            description={agentPermissionOptionDescription(option.kind, t)}
            icon={agentPermissionOptionIcon(option.kind)}
            label={label}
            loading={pendingAction === actionValue}
          />
        ),
      });
      if (agentGrant && option.optionId === agentGrant.optionID) {
        const rememberLabel = t(pushGrant ? "commandApproval.rememberPush" : "commandApproval.allowHostScriptSession");
        const description = pushGrant
          ? t("commandApproval.rememberPushDescription")
            .replace("{target}", pushGrant.target)
            .replace("{repo}", () => pathBasename(pushGrant.repository))
          : t("commandApproval.allowAgentScriptDescription");
        approvalMenuItems.push({
          id: "remember-agent",
          value: "remember-agent",
          label: rememberLabel,
          render: () => (
            <ApprovalMenuOption
              description={description}
              icon={ShieldCheck}
              label={rememberLabel}
              loading={pendingAction === "session"}
            />
          ),
        });
      }
    }
  } else if (isToolCallApproval && !isComputerAppApproval) {
    const approveAction: ApprovalMenuAction = "approve-turn";
    const approveLabel = approvalToolActionLabel(toolCallApproval.operation, patchApproval, Boolean(gitCommitApproval), t);
    approvalMenuItems.push({
      id: approveAction,
      label: approveLabel,
      value: approveAction,
      render: () => (
        <ApprovalMenuOption
          description={t("transcript.approvalAllowToolCallDesc")}
          icon={Check}
          label={approveLabel}
          loading={pendingAction === "turn"}
        />
      ),
    });
    if (commandSessionGrant) {
      const sessionLabel = t(
        sandboxGrant
          ? "commandApproval.allowSession"
          : hostScriptGrant
            ? "commandApproval.allowHostScriptSession"
            : "transcript.approvalAllowPreviewSession",
      );
      const sessionDescription = t(
        sandboxGrant
          ? "commandApproval.allowSessionDescription"
          : hostScriptGrant
            ? "commandApproval.allowHostScriptSessionDescription"
            : "transcript.approvalAllowPreviewSessionDesc",
      );
      approvalMenuItems.push({
        id: "approve-session",
        label: sessionLabel,
        value: "approve-session",
        render: () => (
          <ApprovalMenuOption
            description={sessionDescription}
            icon={ShieldCheck}
            label={sessionLabel}
            loading={pendingAction === "session"}
          />
        ),
      });
    }
    if (patchApproval) {
      approvalMenuItems.push({
        id: "review-patch",
        label: t("transcript.approvalPatchReview"),
        value: "review-patch",
        render: () => <ApprovalMenuOption description={t("transcript.approvalReviewDesc")} icon={FileText} label={t("transcript.approvalPatchReview")} />,
      });
    }
    if (gitCommitApproval) {
      approvalMenuItems.push({
        id: "review-git",
        label: t("transcript.approvalGitCommitReview"),
        value: "review-git",
        render: () => <ApprovalMenuOption description={t("transcript.approvalReviewDesc")} icon={FileText} label={t("transcript.approvalGitCommitReview")} />,
      });
    }
  } else if (!isToolCallApproval) {
    approvalMenuItems.push(
      {
        id: "approve-turn",
        label: t("transcript.approvalAllowTurn"),
        value: "approve-turn",
        render: () => (
          <ApprovalMenuOption
            description={t("transcript.approvalAllowTurnDesc")}
            icon={Check}
            label={t("transcript.approvalAllowTurn")}
            loading={pendingAction === "turn"}
          />
        ),
      },
      {
        id: "approve-session",
        label: t("transcript.approvalAllowSession"),
        value: "approve-session",
        render: () => (
          <ApprovalMenuOption
            description={t("transcript.approvalAllowSessionDesc")}
            icon={ShieldCheck}
            label={t("transcript.approvalAllowSession")}
            loading={pendingAction === "session"}
          />
        ),
      },
    );
  }
  if (!isComputerAppApproval && !agentPermission) {
    approvalMenuItems.push({
      id: "deny",
      label: approvalDenyLabel(toolCallApproval.operation, patchApproval, Boolean(gitCommitApproval), t),
      value: "deny",
      render: () => (
        <ApprovalMenuOption
          description={t("transcript.approvalDenyDesc")}
          icon={X}
          label={approvalDenyLabel(toolCallApproval.operation, patchApproval, Boolean(gitCommitApproval), t)}
          loading={pendingAction === "deny"}
        />
      ),
    });
  }
  for (const item of approvalMenuItems) {
    item.className = "min-h-11 px-2.5 py-2";
  }

  function selectApprovalAction(action: ApprovalMenuAction) {
    if (action.startsWith("agent:")) { void resolveApproval("turn", action.slice(6)); return; }
    switch (action) {
      case "remember-agent":
        if (agentGrant) void resolveApproval("session", agentGrant.optionID);
        return;
      case "approve-turn":
        void resolveApproval("turn");
        return;
      case "approve-session":
        void resolveApproval("session");
        return;
      case "deny":
        void resolveApproval("deny");
        return;
      case "review-patch":
        if (patchApproval) {
          setViewingPatchApproval(patchApproval);
        }
        return;
      case "review-git":
        if (gitCommitApproval) {
          setViewingGitCommit(gitCommitApproval);
        }
        return;
    }
  }

  return (
    <ComposerFloatingPanel
      className={cn(
        "text-xs",
        isComputerAppApproval
          ? "overflow-y-auto"
          : "flex max-h-[calc(100dvh-12rem)] flex-col gap-2 overflow-hidden bg-popover backdrop-blur-none",
      )}
      data-approval-panel
      onKeyDown={(event) => {
        if (isComputerAppApproval && event.key === "Escape") {
          event.preventDefault();
          void resolveApproval("deny");
        }
      }}
    >
      {sourceTitle ? <p className="text-xs text-muted-foreground">{t("collaboration.source").replace("{title}", sourceTitle)} · {t("collaboration.approvalCount").replace("{count}", String(pendingCount || 1))}</p> : null}
      {isComputerAppApproval ? (
        <ComputerApprovalTarget
          appID={toolCallApproval.appID}
          approveDescription={t("transcript.approvalAllowComputerAppDesc")}
          approveLabel={t("transcript.approvalAllowComputerApp")}
          denyDescription={t("transcript.approvalDenyDesc")}
          denyLabel={t("transcript.approvalRejectComputerApp")}
          pendingAction={pendingAction}
          onApprove={() => void resolveApproval("session")}
          onDeny={() => void resolveApproval("deny")}
        />
      ) : (
        <div data-approval-header className="flex min-w-0 shrink-0 items-center gap-2 text-foreground">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 py-0.5 text-sm font-medium leading-5 text-foreground">{title}</span>
          {agentPermission?.source ? (
            <span data-approval-source className="shrink-0 rounded-full border border-border/70 bg-background/60 px-1.5 py-0.5 text-[11px] font-normal leading-none text-muted-foreground">
              {agentPermission.source}
            </span>
          ) : null}
        </div>
      )}
      <div
        className={cn(!isComputerAppApproval && "-mx-2 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-2 [scrollbar-color:var(--border)_transparent] [scrollbar-width:thin]")}
        data-approval-body
      >
        {!isComputerAppApproval && approvalReason ? <div className="text-sm leading-5 text-foreground/85">{approvalReason}</div> : null}
        {agentPermission ? (
          <>
            {agentPermission.policyReason && (
              <p className="text-xs text-muted-foreground">{t(`transcript.audit.policy.${agentPermission.policyReason}`)}</p>
            )}
            {agentPermission.plan ? (
              <div className="pudding-markdown">
                <MarkdownCodeBlock allowHtmlImages={false} sessionID={current.sessionID} text={agentPermission.plan} token={token} />
              </div>
            ) : null}
            {agentPermission.command || agentPermission.cwd || agentPermission.paths.length > 0 ? (
              <ApprovalCommandAndPathsBox
                command={agentPermission.command || undefined}
                cwds={agentPermission.cwd ? [agentPermission.cwd] : []}
                pathKind="file"
                paths={agentPermission.paths}
              />
            ) : null}
            {agentPermission.extraDetails ? (
              <pre data-agent-permission-details className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/70 bg-background/70 px-2.5 py-1.5 font-mono text-[11px] leading-4 text-foreground/90">
                {agentPermission.extraDetails}
              </pre>
            ) : null}
            <details data-agent-permission-original className="text-xs text-muted-foreground">
              <summary>{t("transcript.codeRawData")}</summary>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px]">
                {JSON.stringify({ tool: agentPermission.toolName, title: agentPermission.title, summary: agentPermission.summary }, null, 2)}
              </pre>
            </details>
          </>
        ) : null}
        {assistantTaskApproval ? (
          <div data-assistant-task-approval className="space-y-2 rounded-md border border-border/70 bg-background/70 px-2 py-1.5 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              {assistantTaskApproval.projectName && <>
                <dt className="text-muted-foreground">{t("assistantTaskApproval.project")}</dt>
                <dd className="min-w-0 break-words">{assistantTaskApproval.projectName}</dd>
              </>}
              <dt className="text-muted-foreground">{t("assistantTaskApproval.conversation")}</dt>
              <dd className="min-w-0 break-words">{assistantTaskApproval.targetSessionTitle || t("session.untitled")}</dd>
            </dl>
            <div className="text-muted-foreground">{t("assistantTaskApproval.task")}</div>
            <div className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words">{assistantTaskApproval.taskPrompt}</div>
          </div>
        ) : null}
        {assistantProjectApproval ? (
          <div data-assistant-project-approval className="space-y-2 rounded-md border border-border/70 bg-background/70 px-2 py-1.5 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">{t("assistantProjectApproval.name")}</dt>
              <dd className="min-w-0 break-words">{assistantProjectApproval.projectName}</dd>
              {assistantProjectApproval.approvalMode && <>
                <dt className="text-muted-foreground">{t("assistantProjectApproval.policy")}</dt>
                <dd className="min-w-0 break-words">{projectApprovalPolicyLabel(assistantProjectApproval.approvalMode, t)}</dd>
              </>}
              <dt className="text-muted-foreground">{t("assistantProjectApproval.directories")}</dt>
              <dd className="min-w-0 space-y-1">
                {assistantProjectApproval.rootDirs.length > 0 ? (
                  assistantProjectApproval.rootDirs.map((dir) => <code key={dir} className="block break-all font-mono text-[11px] leading-4">{dir}</code>)
                ) : (
                  <span className="text-muted-foreground">{t("assistantProjectApproval.noDirectories")}</span>
                )}
              </dd>
            </dl>
          </div>
        ) : null}
        {commandReasons.length > 0 || reuseMissReason ? (
          <div className="space-y-0.5 text-[11px] leading-4 text-muted-foreground/75">
            {commandReasons.length > 0 ? (
              <ul data-command-approval-reasons>
                {commandReasons.map((reason) => <li key={reason}>{reason}</li>)}
              </ul>
            ) : null}
            {reuseMissReason ? <p data-command-reuse-miss>{t("commandApproval.reuse.detail").replace("{reason}", reuseMissReason)}</p> : null}
          </div>
        ) : null}
        {agentPermission?.scriptGrant ? (
          <p className="break-all text-[11px] leading-4 text-muted-foreground/80">
            {agentPermission.scriptGrant.scriptPath} · {agentPermission.scriptGrant.cwd}
          </p>
        ) : null}
        {commandSessionGrant ? (
          <p className="break-all text-[11px] leading-4 text-muted-foreground/80">
            {hostScriptGrant
              ? `${String(commandSessionGrant.scriptPath)} · ${String(commandSessionGrant.cwd)}`
              : `${String(commandSessionGrant.executable)} · ${String(commandSessionGrant.cwd)}`}
          </p>
        ) : null}
        {isToolCallApproval && (toolCallApproval.command || showToolPaths) ? (
          <ApprovalCommandAndPathsBox
            command={toolCallApproval.command || undefined}
            pathKind={toolCallApproval.command ? "folder" : "file"}
            paths={showToolPaths ? toolCallApproval.paths : []}
          />
        ) : null}
        {isToolCallApproval && toolCallApproval.additionalProjectDirs.length > 0 ? (
          <div data-command-directory-approval className="grid gap-1 rounded-md border border-border/70 px-2 py-1.5 text-xs">
            <p>{t(sandboxGrant ? "commandApproval.reusableCommandDirectories" : "commandApproval.oneCallDirectories")}</p>
            {toolCallApproval.additionalProjectDirs.map((dir) => <code key={dir} className="break-all">{dir}</code>)}
          </div>
        ) : null}
        {isToolCallApproval && fileCopyApproval ? (
          <div data-file-copy-approval className="grid gap-2 rounded-md border border-border/70 bg-background/70 px-2 py-1.5 text-xs">
            <div>{t("transcript.copyApprovalRead")}<code className="mt-1 block break-all">{fileCopyApproval.from}</code></div>
            <div>{t("transcript.copyApprovalWrite")}<code className="mt-1 block break-all">{fileCopyApproval.to}</code></div>
            {fileCopyApproval.recursive ? <p>{t("transcript.copyApprovalRecursive")}</p> : null}
            {fileCopyApproval.replacesTarget ? <p>{t("transcript.copyApprovalOverwrite")}</p> : null}
            {fileCopyApproval.externalDestination ? <p className="text-muted-foreground">{t("transcript.copyApprovalNoUndo")}</p> : null}
          </div>
        ) : null}
        {isToolCallApproval && !isComputerAppApproval && toolCallApproval.valuePreview !== undefined ? (
          <div className="max-h-20 overflow-auto rounded-md border border-border/70 bg-background/70 px-2 py-1.5 font-mono text-[11px] leading-4">
            <pre className="whitespace-pre-wrap break-words">{toolCallApproval.valuePreview}</pre>
          </div>
        ) : null}
        {isToolCallApproval && patchApproval ? (
          <div className="grid min-w-0 gap-1 text-[11px] text-muted-foreground" data-file-patch-approval>
            <div className="flex items-center gap-3">
              <span>{t("transcript.approvalPatchFiles").replace("{count}", String(patchApproval.fileCount))}</span>
              <DiffLineCounts additions={patchApproval.additions} deletions={patchApproval.deletions} className="text-[11px]" />
            </div>
            <div className="max-h-[calc(6rem+2px)] overflow-y-auto rounded-md border border-border/70 bg-background/70 px-2">
              {patchApproval.files.map((file) => (
                <div key={file.path} className="flex min-h-8 min-w-0 items-center gap-2">
                  <span className="shrink-0">{t(`transcript.codePatchOperation.${file.operation}`)}</span>
                  <code className="min-w-0 break-all font-mono text-foreground/90">{file.path}</code>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {isToolCallApproval && gitCommitApproval ? (
          <div className="flex min-w-0 items-center gap-3 text-[11px] text-muted-foreground">
            <span>{t("transcript.approvalPatchFiles").replace("{count}", String(gitCommitApproval.fileCount))}</span>
            <DiffLineCounts additions={gitCommitApproval.additions} deletions={gitCommitApproval.deletions} className="text-[11px]" />
            <span className="min-w-0 truncate">{gitCommitApproval.commitMessage}</span>
          </div>
        ) : null}
        {isCodeApproval ? (
          <div className="grid gap-1">
            <div className="text-[11px] font-medium text-muted-foreground">
              {t("transcript.approvalProjectDirs")}
              <p className="font-normal">{t("commandApproval.directoryScopes")}</p>
            </div>
            {projectDirs.length > 0 ? (
              <div className="grid gap-1 rounded-md border border-border/70 bg-background/70 px-2 py-1.5 font-mono text-[11px] leading-4">
                {projectDirs.map((dir) => (
                  <div key={dir} className="flex min-w-0 items-start gap-1">
                    <span className="min-w-0 flex-1 break-all">{dir}</span>
                    {!hasPayloadProjectDirs ? (
                      <button
                        aria-label={t("common.delete")}
                        className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground"
                        type="button"
                        onClick={() => removeProjectDir(dir)}
                      >
                        <X className="size-3" />
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {projectDirs.length === 0 ? (
              <div className="text-[11px] leading-4 text-muted-foreground">{t("transcript.approvalProjectDirsOptional")}</div>
            ) : null}
            {!hasPayloadProjectDirs ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  className="h-6 gap-1 rounded-full px-2 text-[11px]"
                  disabled={pending || pickingProjectDir}
                  size="sm"
                  type="button"
                  variant="secondary"
                  onClick={() => void pickProjectDirs()}
                >
                  {pickingProjectDir ? <Spinner className="size-3" /> : <FolderOpen className="size-3" />}
                  {t("transcript.approvalProjectDirChoose")}
                </Button>
                {suggestedDirName ? <span className="text-[11px] text-muted-foreground">{t("transcript.approvalProjectDirsSuggested").replace("{name}", suggestedDirName)}</span> : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {!isComputerAppApproval ? (
          <ChoiceMenu
            busy={pending}
            className="gap-1 overflow-visible pr-0"
            focusMode="when-idle"
            items={approvalMenuItems}
            maxHeightClassName="max-h-none"
            scrollViewportSelector="[data-approval-body]"
            onEscape={() => void resolveApproval("deny")}
            onSelect={selectApprovalAction}
          />
        ) : null}
      </div>
      <PatchDiffDialog
        applying={pendingAction === "turn"}
        approval={viewingPatchApproval}
        rejecting={pendingAction === "deny"}
        onApply={() => void resolveApproval("turn")}
        onOpenChange={(open) => !open && setViewingPatchApproval(null)}
        onReject={() => void resolveApproval("deny")}
      />
      <GitCommitDiffDialog
        approval={viewingGitCommit}
        committing={pendingAction === "turn"}
        rejecting={pendingAction === "deny"}
        onCommit={() => void resolveApproval("turn")}
        onOpenChange={(open) => !open && setViewingGitCommit(null)}
        onReject={() => void resolveApproval("deny")}
      />
    </ComposerFloatingPanel>
  );
}

function ApprovalCommandAndPathsBox({
  command,
  cwds = [],
  paths = [],
  pathKind = "file",
}: {
  command?: string;
  cwds?: string[];
  paths?: string[];
  pathKind?: "folder" | "file";
}) {
  const hasPaths = cwds.length > 0 || paths.length > 0;
  if (command && hasPaths) {
    return (
      <div
        data-approval-command
        className="overflow-hidden rounded-md border border-border/70 bg-background/70 font-mono text-[11px] leading-4"
      >
        <div className="max-h-28 overflow-auto px-2.5 py-2">
          <pre className="whitespace-pre-wrap break-words text-foreground">
            <span className="select-none text-muted-foreground">$ </span>
            {command}
          </pre>
        </div>
        <div data-approval-paths className="grid gap-1 border-t border-border/50 bg-background/40 px-2.5 py-1.5 text-muted-foreground">
          {cwds.map((dir) => (
            <div key={`cwd:${dir}`} className="flex min-w-0 items-start gap-1.5">
              <Folder aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-muted-foreground/80" />
              <span className="min-w-0 break-all">{dir}</span>
            </div>
          ))}
          {paths.map((itemPath) => (
            <div key={`path:${itemPath}`} className="flex min-w-0 items-start gap-1.5">
              {pathKind === "folder" ? (
                <Folder aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-muted-foreground/80" />
              ) : (
                <FileText aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-muted-foreground/80" />
              )}
              <span className="min-w-0 break-all">{itemPath}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (command) {
    return (
      <div
        data-approval-command
        className="max-h-28 overflow-auto rounded-md border border-border/70 bg-background/70 px-2.5 py-2 font-mono text-[11px] leading-4"
      >
        <pre className="whitespace-pre-wrap break-words text-foreground">
          <span className="select-none text-muted-foreground">$ </span>
          {command}
        </pre>
      </div>
    );
  }
  if (!hasPaths) {
    return null;
  }
  return (
    <div data-approval-paths className="grid gap-1 rounded-md border border-border/70 bg-background/70 px-2.5 py-1.5 font-mono text-[11px] leading-4 text-muted-foreground">
      {cwds.map((dir) => (
        <div key={`cwd:${dir}`} className="flex min-w-0 items-start gap-1.5">
          <Folder aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-muted-foreground/80" />
          <span className="min-w-0 break-all">{dir}</span>
        </div>
      ))}
      {paths.map((itemPath) => (
        <div key={`path:${itemPath}`} className="flex min-w-0 items-start gap-1.5">
          <FileText aria-hidden="true" className="mt-0.5 size-3 shrink-0 text-muted-foreground/80" />
          <span className="min-w-0 break-all">{itemPath}</span>
        </div>
      ))}
    </div>
  );
}

function ApprovalMenuOption({
  description,
  icon: Icon,
  label,
  loading = false,
}: {
  description?: string;
  icon: LucideIcon;
  label: string;
  loading?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span aria-hidden="true" className="mt-0.5 grid size-4 shrink-0 place-items-center text-muted-foreground">
        {loading ? <Spinner className="size-3.5" /> : <Icon className="size-3.5" />}
      </span>
      <span className="min-w-0 flex-1 break-words">
        <span className="block text-sm font-medium leading-5 text-foreground">{label}</span>
        {description ? <span className="block text-xs leading-5 text-muted-foreground">{description}</span> : null}
      </span>
    </div>
  );
}

function agentPermissionOptionIcon(kind: string): LucideIcon {
  switch (kind) {
    case "allow_once":
      return Check;
    case "allow_session":
    case "allow_always":
      return ShieldCheck;
    case "reject_once":
    case "reject_always":
      return X;
    default:
      return Check;
  }
}

function agentPermissionOptionLabel(option: { name: string; kind: string }, t: (key: string) => string) {
  const known: Record<string, { key: string; names: RegExp }> = {
    allow_once: { key: "allowOnce", names: /^(allow|approve)( once)?$/i },
    allow_session: { key: "allowSession", names: /^(allow|approve) for (this )?(session|conversation)$/i },
    allow_always: { key: "allowAlways", names: /^(allow always|always allow)$/i },
    reject_once: { key: "rejectOnce", names: /^(deny|reject)( once)?$/i },
    reject_always: { key: "rejectAlways", names: /^(deny always|always deny|reject always|always reject)$/i },
  };
  const display = known[option.kind];
  if (!display) return option.name;
  const label = t(`transcript.approvalAgentLabel.${display.key}`);
  // A client can offer several choices of the same kind with different scopes.
  // Keep custom wording so localization never hides those distinctions.
  return display.names.test(option.name.trim()) ? label : `${label} · ${option.name}`;
}

function agentPermissionOptionDescription(kind: string, t: (key: string) => string): string | undefined {
  switch (kind) {
    case "allow_once":
      return t("transcript.approvalAgentOption.allowOnce");
    case "allow_session":
      return t("transcript.approvalAgentOption.allowSession");
    case "allow_always":
      return t("transcript.approvalAgentOption.allowAlways");
    case "reject_once":
      return t("transcript.approvalAgentOption.rejectOnce");
    case "reject_always":
      return t("transcript.approvalAgentOption.rejectAlways");
    default:
      return undefined;
  }
}

function ComputerApprovalTarget({
  appID,
  approveDescription,
  approveLabel,
  denyDescription,
  denyLabel,
  pendingAction,
  onApprove,
  onDeny,
}: {
  appID: string;
  approveDescription: string;
  approveLabel: string;
  denyDescription: string;
  denyLabel: string;
  pendingAction: string | null;
  onApprove: () => void;
  onDeny: () => void;
}) {
  // Remote clients never fetch desktop identities. Only wait for an actual lookup.
  const { data: identity, isLoading } = useDesktopApplicationIdentity(appID);

  return (
    <div aria-busy={isLoading} className="flex min-w-0 flex-wrap items-center justify-end gap-2">
      <div className={cn("flex min-w-0 items-center gap-2", isLoading || identity?.name ? "flex-1" : "flex-auto")}>
        {isLoading ? (
          <Skeleton aria-hidden="true" className="size-8 shrink-0" />
        ) : (
          <AppIcon className="shrink-0" size="md" src={identity?.iconURL} />
        )}
        <div className={cn("min-w-0 text-sm font-medium", identity?.name ? "truncate" : "wrap-anywhere")} title={isLoading ? undefined : appID}>
          {isLoading ? <Skeleton aria-hidden="true" className="h-4 w-32 max-w-full" /> : identity?.name || appID}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          aria-label={approveLabel}
          disabled={isLoading || pendingAction !== null}
          size="sm"
          title={approveDescription}
          type="button"
          variant="secondary"
          onClick={onApprove}
        >
          {pendingAction === "session" ? <Spinner className="size-3.5" /> : <Check className="size-4" />}
          {approveLabel}
        </Button>
        <Button
          aria-label={denyLabel}
          disabled={pendingAction !== null}
          size="sm"
          title={denyDescription}
          type="button"
          variant="ghost"
          onClick={onDeny}
        >
          {pendingAction === "deny" ? <Spinner className="size-3.5" /> : <X className="size-4" />}
          {denyLabel}
        </Button>
      </div>
    </div>
  );
}

function approvalToolActionLabel(operation: string, patchApproval: PatchApproval | null, gitCommit: boolean, t: (key: string) => string) {
  if (patchApproval) {
    return t(patchApproval.files.every((file) => file.operation === "delete")
      ? "transcript.approvalFilePatchDelete"
      : "transcript.approvalFilePatch");
  }
  if (gitCommit) {
    return t("transcript.approvalGitCommit");
  }
  switch (operation) {
    case "assistant_task_dispatch":
      return t("assistantTaskApproval.approve");
    case "assistant_project_create":
      return t("assistantProjectApproval.approve");
    case "shell":
      return t("transcript.approvalRunCommand");
    case "process_start":
      return t("transcript.approvalStartProcess");
    default:
      return t("transcript.approvalAllowToolCall");
  }
}

function approvalDenyLabel(operation: string, patchApproval: PatchApproval | null, gitCommit: boolean, t: (key: string) => string) {
  if (operation === "assistant_task_dispatch") {
    return t("assistantTaskApproval.deny");
  }
  if (operation === "assistant_project_create") {
    return t("assistantProjectApproval.deny");
  }
  if (patchApproval) {
    return t(patchApproval.files.every((file) => file.operation === "delete")
      ? "transcript.approvalDoNotDelete"
      : "transcript.approvalDoNotApply");
  }
  if (gitCommit) {
    return t("transcript.approvalDoNotCommit");
  }
  if (operation === "shell" || operation === "process_start") {
    return t("transcript.approvalDoNotRun");
  }
  if (operation) {
    return t("transcript.approvalDoNotExecute");
  }
  return t("transcript.approvalDoNotAllow");
}

function approvalTargetMode(payload: unknown) {
  if (payload && typeof payload === "object" && "targetMode" in payload && typeof payload.targetMode === "string") {
    return payload.targetMode;
  }
  return "";
}

function projectDirsFromPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return [];
  }
  const data = payload as Record<string, unknown>;
  const dirs = Array.isArray(data.projectDirs) ? data.projectDirs : Array.isArray(data.rootDirs) ? data.rootDirs : [];
  return dedupeStrings(dirs.filter((value): value is string => typeof value === "string").map((value) => value.trim()).filter(Boolean));
}

function suggestedProjectDirName(payload: unknown) {
  if (payload && typeof payload === "object" && "suggestedDirName" in payload && typeof payload.suggestedDirName === "string") {
    return payload.suggestedDirName.trim();
  }
  return "";
}

function toolCallFromPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return { additionalProjectDirs: [] as string[], appID: "", command: "", execution: "", hostAccessReason: "", operation: "", paths: [] as string[], scope: "", valuePreview: undefined as string | undefined };
  }
  const data = payload as Record<string, unknown>;
  const appID = typeof data.appID === "string" ? data.appID.trim() : "";
  const operation = typeof data.operation === "string" ? data.operation.trim() : "";
  const scope = typeof data.scope === "string" ? data.scope.trim() : "";
  const command = typeof data.command === "string" ? data.command : "";
  const execution = data.execution === "host" || data.execution === "sandbox" ? data.execution : "";
  const hostAccessReason = typeof data.hostAccessReason === "string" ? data.hostAccessReason.trim() : "";
  const paths = Array.isArray(data.paths)
    ? data.paths.filter((value): value is string => typeof value === "string").map((value) => value.trim()).filter(Boolean)
    : [];
  const valuePreview = typeof data.valuePreview === "string" ? data.valuePreview : undefined;
  const additionalProjectDirs = Array.isArray(data.additionalProjectDirs) ? data.additionalProjectDirs.filter((dir): dir is string => typeof dir === "string") : [];
  return { additionalProjectDirs, appID, command, execution, hostAccessReason, operation, paths: dedupeStrings(paths), scope, valuePreview };
}

function assistantTaskApprovalFromPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  if (data.operation !== "assistant_task_dispatch" || typeof data.targetSessionTitle !== "string" || typeof data.taskPrompt !== "string") return null;
  return { projectName: typeof data.projectName === "string" ? data.projectName : undefined, targetSessionTitle: data.targetSessionTitle, taskPrompt: data.taskPrompt };
}

function assistantProjectApprovalFromPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  const projectName = typeof data.projectName === "string" ? data.projectName.trim() : "";
  if (data.operation !== "assistant_project_create" || !projectName) return null;
  const approvalMode = typeof data.approvalMode === "string" ? data.approvalMode.trim() : "";
  return { projectName, rootDirs: projectDirsFromPayload(payload), approvalMode };
}

function projectApprovalPolicyLabel(mode: string, t: (key: string) => string) {
  if (mode === "ask" || mode === "auto" || mode === "full") {
    return t(`composer.projectApproval.${mode}`);
  }
  return mode;
}

export function commandSessionGrantFromPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  if (data.toolName !== "builtin_command_run" || !data.sessionGrant || typeof data.sessionGrant !== "object") return null;
  const grant = data.sessionGrant as Record<string, unknown>;
  const sandbox = grant.kind === "sandbox_command" && data.execution === "sandbox" && grant.execution === "sandbox";
  const hostScript = grant.kind === "host_script" && data.execution === "host" && grant.execution === "host";
  const chrome = grant.kind === "chrome_headless_screenshot" && data.execution === "host" && grant.execution === "host";
  if (!sandbox && !hostScript && !chrome) return null;
  const requiredFields = sandbox
    ? ["executable", "cwd"]
    : hostScript
      ? ["executable", "scriptPath", "cwd"]
      : ["executable", "cwd", "inputPath", "outputDirectory", "profilePath"];
  for (const field of requiredFields) {
    if (typeof grant[field] !== "string" || !grant[field].trim()) return null;
  }
  return grant;
}

function patchApprovalFromPayload(payload: unknown): PatchApproval | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const data = payload as Record<string, unknown>;
  const projectRoot = typeof data.projectRoot === "string" ? data.projectRoot.trim() : "";
  const diff = typeof data.diff === "string" ? data.diff : "";
  if (!diff || !Array.isArray(data.files)) {
    return null;
  }
  const files = data.files.flatMap((value) => {
    if (!value || typeof value !== "object") {
      return [];
    }
    const file = value as Record<string, unknown>;
    const path = typeof file.path === "string" ? file.path.trim() : "";
    const operation: PatchApproval["files"][number]["operation"] | null =
      file.operation === "create" || file.operation === "update" || file.operation === "delete" ? file.operation : null;
    if (!path || !operation) {
      return [];
    }
    return [{
      additions: typeof file.additions === "number" ? file.additions : 0,
      deletions: typeof file.deletions === "number" ? file.deletions : 0,
      operation,
      path,
    }];
  });
  if (files.length === 0) {
    return null;
  }
  return {
    additions: typeof data.additions === "number" ? data.additions : 0,
    deletions: typeof data.deletions === "number" ? data.deletions : 0,
    diff,
    fileCount: typeof data.fileCount === "number" ? data.fileCount : files.length,
    files,
    projectRoot,
  };
}

function gitCommitFromPayload(payload: unknown): GitCommitApproval | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const data = payload as Record<string, unknown>;
  if (data.operation !== "git_commit" || typeof data.diff !== "string" || !Array.isArray(data.files)) {
    return null;
  }
  const files = data.files.flatMap((value) => {
    if (!value || typeof value !== "object") {
      return [];
    }
    const file = value as Record<string, unknown>;
    const path = typeof file.path === "string" ? file.path.trim() : "";
    if (!path) {
      return [];
    }
    return [{
      additions: typeof file.additions === "number" ? file.additions : 0,
      deletions: typeof file.deletions === "number" ? file.deletions : 0,
      path,
    }];
  });
  if (files.length === 0) {
    return null;
  }
  return {
    additions: typeof data.additions === "number" ? data.additions : 0,
    branch: typeof data.branch === "string" ? data.branch : "",
    commitMessage: typeof data.commitMessage === "string" ? data.commitMessage : "",
    deletions: typeof data.deletions === "number" ? data.deletions : 0,
    diff: data.diff,
    fileCount: typeof data.fileCount === "number" ? data.fileCount : files.length,
    files,
    repoRoot: typeof data.repoRoot === "string" ? data.repoRoot : "",
    truncated: data.truncated === true,
  };
}

function toolCallReason(operation: string, execution: string, hostAccessReason: string, t: (key: string) => string) {
  if (execution === "host") {
    const summary = operation === "process_start"
      ? t("transcript.approvalToolCall.process_startFullAccess")
      : t("transcript.approvalToolCall.commandFullAccess");
    return hostAccessReason ? `${summary} ${hostAccessReason}` : summary;
  }
  switch (operation) {
    case "assistant_task_dispatch":
      return t("assistantTaskApproval.reason");
    case "assistant_project_create":
      return t("assistantProjectApproval.reason");
    case "write":
    case "delete":
    case "move":
    case "copy":
    case "git_stage":
    case "git_unstage":
    case "git_commit":
    case "plugin_save":
    case "shell":
    case "process_start":
    case "computer_observe":
    case "computer_use_app":
    case "computer_quit_app":
    case "computer_press":
    case "computer_set_value":
    case "computer_select":
    case "computer_submit":
    case "computer_click":
    case "computer_drag":
    case "computer_focus":
    case "computer_select_text":
    case "computer_press_key":
    case "computer_type_text":
    case "computer_paste":
    case "computer_scroll":
    case "computer_actions":
      return t(`transcript.approvalToolCall.${operation}`);
    default:
      return "";
  }
}

function filePatchApprovalReason(approval: PatchApproval, scope: string, t: (key: string) => string) {
  const target = scope === "widget" ? "widget" : "project";
  const operation = approval.files.length === 1 ? approval.files[0].operation : "multiple";
  return t(`transcript.approvalFilePatchReason.${target}.${operation}`)
    .replace("{count}", String(approval.files.length));
}

function dedupeStrings(values: string[]) {
  return values.filter((value, index) => values.indexOf(value) === index);
}

async function pickProjectDirectories(t: (key: string) => string) {
  const dirs = await pickDirectories({
    buttonLabel: t("transcript.approvalProjectDirChoose"),
    message: t("transcript.approvalProjectDirChooseMessage"),
    title: t("transcript.approvalProjectDirChooseTitle"),
  });
  return dedupeStrings(dirs.map((dir) => dir.trim()).filter(Boolean));
}

function approvalTitle(approval: ComposerApproval, targetMode: string, source: string, t: (key: string) => string) {
  if (approval.approvalKind === "tool_call") {
    return t("transcript.approvalToolCallTitle");
  }
  if (approval.approvalKind === "agent_permission") {
    return source ? t("transcript.approvalToolCallTitle") : approval.title || t("transcript.approvalTitle");
  }
  if (approval.approvalKind === "capability") {
    const mode = targetMode ? t(`mode.${targetMode}`) : "";
    if (mode) {
      return t("transcript.approvalCapabilityTitle").replace("{mode}", mode);
    }
  }
  return approval.title || t("transcript.approvalTitle");
}

function takeFirstNonEmptyString(
  obj: Record<string, unknown>,
  keys: readonly string[],
  handled: Set<string>,
) {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) {
      handled.add(key);
      return value.trim();
    }
  }
  return "";
}

function hasNonEmptyContent(content: unknown): boolean {
  if (content === null || content === undefined) return false;
  if (Array.isArray(content)) return content.length > 0;
  if (typeof content === "string") return content.trim().length > 0;
  return true;
}

export function agentPermissionFromPayload(payload: unknown) {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  if (!Array.isArray(data.options)) return null;
  const source = typeof data.source === "string" ? data.source.trim() : "";
  const options = data.options.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const option = item as Record<string, unknown>;
    if (typeof option.optionId !== "string" || typeof option.name !== "string" || typeof option.kind !== "string") return [];
    return [{ optionId: option.optionId, name: option.name, kind: option.kind }];
  });
  const call = data.toolCall && typeof data.toolCall === "object" ? (data.toolCall as Record<string, unknown>) : null;
  const toolName = call && typeof call.name === "string" ? call.name.trim() : "";
  const toolKind = call && typeof call.kind === "string" ? call.kind.trim() : "";
  // Only Core can offer this scope. A command line or native option alone cannot.
  const grant = data.gitPushGrant as Record<string, unknown> | undefined;
  const once = options.filter((option) => option.kind === "allow_once");
  const gitPushGrant = source === "Antigravity" && toolName === "run_command"
    && once.length === 1 && once[0].optionId
    && typeof grant?.repository === "string" && grant.repository
    && typeof grant.remote === "string" && grant.remote && typeof grant.branch === "string" && grant.branch
    ? { repository: grant.repository, target: `${grant.remote}/${grant.branch}`, optionID: once[0].optionId }
    : null;
  const title = call && typeof call.title === "string" ? call.title.trim() : "";
  const rawInput = call?.rawInput;
  const rawObj =
    rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : null;
  const handled = new Set<string>();
  const plan = source === "Antigravity" && (toolName === "exit_plan_mode" || toolName === ANTIGRAVITY_EXIT_PLAN_MODE)
    ? antigravityPlanMarkdown(rawObj)
    : undefined;
  if (plan) handled.add("plan");
  const summary = rawObj ? takeFirstNonEmptyString(rawObj, ["toolSummary"], handled) : "";
  const command = rawObj ? takeFirstNonEmptyString(rawObj, ["CommandLine", "command", "cmd"], handled) : "";
  const script = data.sessionGrant as Record<string, unknown> | undefined;
  const scriptGrant = !gitPushGrant && command && once.length === 1 && once[0].optionId
    && !options.some(option => option.kind === "allow_session")
    && script?.kind === "host_script" && script.execution === "host"
    && typeof script.scriptPath === "string" && script.scriptPath && typeof script.cwd === "string" && script.cwd
    ? { scriptPath: script.scriptPath, cwd: script.cwd, optionID: once[0].optionId }
    : null;
  const cwd = rawObj ? takeFirstNonEmptyString(rawObj, ["Cwd", "cwd", "workingDirectory", "workdir"], handled) : "";
  const rawPaths: string[] = [];
  if (rawObj) {
    for (const key of ["Path", "path", "TargetFile", "targetFile", "file_path", "filePath", "DirectoryPath", "SearchPath"]) {
      const value = rawObj[key];
      if (typeof value === "string" && value.trim()) {
        handled.add(key);
        rawPaths.push(value.trim());
      }
    }
    if (Array.isArray(rawObj.paths)) {
      const strings = rawObj.paths
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean);
      if (strings.length === rawObj.paths.length) {
        handled.add("paths");
      }
      rawPaths.push(...strings);
    }
  }
  if (Array.isArray(call?.content)) {
    for (const item of call.content) {
      if (item && typeof item === "object") {
        const entry = item as Record<string, unknown>;
        if (entry.type === "diff" && typeof entry.path === "string" && entry.path.trim()) {
          rawPaths.push(entry.path.trim());
        }
      }
    }
  }
  const paths = dedupeStrings(rawPaths).filter((itemPath) => itemPath !== cwd);

  const extraPayload: Record<string, unknown> = {};
  if (rawObj) {
    const remaining: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rawObj)) {
      if (!handled.has(key) && value !== undefined) {
        remaining[key] = value;
      }
    }
    if (Object.keys(remaining).length > 0) {
      extraPayload.input = remaining;
    }
  } else if (rawInput !== null && rawInput !== undefined) {
    extraPayload.input = rawInput;
  }
  if (hasNonEmptyContent(call?.content)) {
    extraPayload.content = call?.content;
  }
  const extraKeys = Object.keys(extraPayload);
  const extraDetails =
    extraKeys.length === 0
      ? ""
      : extraKeys.length === 1 && "input" in extraPayload
      ? JSON.stringify(extraPayload.input, null, 2)
      : JSON.stringify(extraPayload, null, 2);

  return {
    source,
    gitPushGrant,
    scriptGrant,
    policyReason: toolApproval.shape.reason.safeParse(data.approvalReason).data,
    toolName,
    toolKind,
    title,
    summary,
    plan,
    command,
    cwd,
    paths,
    extraDetails,
    details: extraDetails,
    options,
  };
}
