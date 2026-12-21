import { deliverUserMessage } from "@/lib/messageDelivery";
import { useRunningExternalAgent } from "@/hooks/useRunningExternalAgent";
import { ExternalAgentIcon } from "@/components/ExternalAgentIcon";
import { ExternalAgentComposerShell, useExternalAgentComposerMask } from "@/components/ExternalAgentComposerShell";
import { formatExternalAgentDisplayName } from "@/mcp/externalAgent";
import { useComposerDrop, type DroppedFilesBatch } from "@/hooks/useComposerDrop";
import { useClientCapabilities, hasComposerModel } from "@/lib/clientCapabilities";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { AssistantSeasonalNotice } from "@/components/assistant/AssistantSeasonalNotice";
import { studioReferenceMessage, type StudioReference } from "@/lib/studioReferences";
import { prepareDraftText, prepareDraftUIContext } from "@/lib/prepareDraftText";
import { prepareStudioUIContext } from "@/studio/prepareUIContext";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  CircleGauge,
  MessageCirclePlus,
  NotebookText,
  PenLine,
} from "@/components/icons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type ChangeEvent,
} from "react";
import { useForm } from "react-hook-form";
import { toast } from "@/lib/notifications";
import { z } from "zod";

import {
  APIError,
  actOnUserInput,
  captureDesktopPhoto,
  captureDesktopScreenshot,
  getAudioBindings,
  listPendingApprovals,
  listPlugins,
  listSkills,
  submitMessage,
  updateSession,
  revealDesktopPath,
  type Attachment,
  type ContentPart,
  type ProjectReference,
  type Session,
} from "@/api/client";
import type { ChildSession } from "@/contracts/api";
import { queryKeys } from "@/api/queryKeys";
import { studioKeys, listStudioItems } from "@/studio/client";
import { readElectronBrowserSelection } from "@/browser/electronBridge";
import { ChatColumn } from "@/components/ChatColumn";
import { ComposerApprovalBar } from "@/components/ComposerApprovalBar";
import { CommandShellInstallNotice } from "@/components/CommandShellNotice";
import {
  ComposerAttachments,
  composerAttachmentImageSource,
  isImageAttachmentLike,
  revokeAttachmentPreview,
} from "@/components/ComposerAttachments";
import { buildComposerMentionReferences } from "@/components/composerMentionData";
import { usePluginCatalog } from "@/hooks/usePluginCatalog";
import { useSessionMentionReferences } from "@/hooks/useSessionMentionReferences";
import { ComposerTextArea, filterSlashCommands, parseSlashSubmitCommand, type ComposerTextAreaHandle, type SlashCommand, type SlashSubmitCommand } from "@/components/ComposerTextArea";
import { ComposerQueue } from "@/components/ComposerQueue";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { useQueuedInputs } from "@/hooks/useQueuedInputs";
import { hasActiveChildSessions } from "@/hooks/useChildSessions";
import { useCompactSession } from "@/hooks/useCompactSession";
import { useCancelTurn } from "@/hooks/useCancelTurn";
import { ComposerToolbar } from "@/components/ComposerToolbar";
import { composerTestPresentation } from "@/dev/composerTestState";
import { ImageLightbox, type ImageLightboxItem } from "@/components/ImageLightbox";
import { InputFlowPanel, type InputFlowSubmission } from "@/components/transcript/InputFlowToolPart";
import { AssistantComposerAvatar } from "@/components/assistant/AssistantAvatar";
import type { AssistantAppearance } from "@/api/assistant";
import { isStandardACP } from "@/lib/modelCatalog";
import { modelSelectionKey, type ResolvedModelSelection } from "@/lib/modelSelection";
import { resolveReasoningEffortForSelection } from "@/lib/reasoningEffort";
import { useComposerSelectionGuard } from "@/hooks/useComposerSelectionGuard";
import { useResolvedModelSelection } from "@/hooks/useResolvedModelSelection";
import { useI18n } from "@/i18n";
import { createPastedTextAttachmentFile, shouldAttachPastedText } from "@/lib/clipboardTextAttachment";
import { createAttachmentUploads } from "@/lib/attachmentUploads";
import { newClientID } from "@/lib/id";
import {
  createLocalFolderPath,
  pickLocalFolderPaths,
  type LocalFolderPath,
} from "@/lib/localFolders";
import { routeForNewChat, type AppSearch } from "@/lib/route";
import { replaceSessionCollaborationPrompt } from "@/lib/sessionCollaborationMessage";
import { getSubmitFailure } from "@/lib/submitFailure";
import { buildDraftSubmitParts, type DraftPartOrderItem } from "@/lib/submitParts";
import { cn } from "@/lib/utils";
import { isTurnPhaseActive, useOverlayStore } from "@/state/overlayStore";
import { selectConversationInputFlow, useInputFlowStore } from "@/state/inputFlowStore";
import { useSessionModelSettings } from "@/hooks/useSessionModelSettings";
import { useSessionDraftStore, queuedDraftKey, type DraftSubmission, type SessionDraftAttachment } from "@/state/sessionDraftStore";
import {
  getVisibleUIContext,
  setUIContextEnabled,
  type UIContextPart,
  useUIContextEnabled,
  useVisibleUIContext,
} from "@/state/uiContextStore";

const composerSchema = z.object({
  text: z.string(),
});

const draftAttachmentSessionID = "draft";

type ComposerProps = {
  active?: boolean;
  // 打开或切换会话时把焦点交给输入框；只有主对话区开启，分屏与工作区里的子任务对话不抢焦点。
  autoFocus?: boolean;
  focusSignal?: number;
  assistantAppearance?: AssistantAppearance;
  assistantConversation?: boolean;
  portalMenus?: boolean;
  parentSessionID?: string;
  children?: ChildSession[];
  droppedFiles?: DroppedFilesBatch | null;
  submitError?: string | null;
  token: string;
  session: Session;
  onSubmitError?: (message: string | null, cause?: unknown) => void;
  onSubmitStart?: () => void;
  prepareSubmission?: (submission: DraftSubmission) => Promise<{ text: string }>;
  onSubmitted?: (submission: DraftSubmission, result: { sessionID: string; turnID?: string }) => void;
  onReferenceRemoved?: (id: string) => void;
};

export type { DroppedFilesBatch } from "@/hooks/useComposerDrop";

type ComposerAttachment = SessionDraftAttachment;
type RunningDeliveryMode = "steer" | "queue";
const emptyComposerAttachments: ComposerAttachment[] = [];
const emptyLocalFolders: LocalFolderPath[] = [];
const emptyPartOrder: DraftPartOrderItem[] = [];
const emptyStudioReferences: StudioReference[] = [];
const emptyProjectReferences: ProjectReference[] = [];

async function captureBrowserSelection(sessionID: string, context: UIContextPart) {
  if (context.surface !== "browser" || context.resource !== "browser_tab" || !context.id) {
    return context;
  }
  const selection = await readElectronBrowserSelection(sessionID, context.id);
  const selectionText = selection.selectionText || context.selectionText?.trim() || "";
  return selectionText
    ? {
        ...context,
        selectionText,
      }
    : context;
}

export function Composer({
  active = true,
  autoFocus = false,
  focusSignal = 0,
  assistantAppearance,
  assistantConversation = false,
  portalMenus,
  parentSessionID,
  children = [],
  droppedFiles,
  submitError,
  token,
  session,
  onSubmitError,
  onSubmitStart,
  prepareSubmission,
  onSubmitted,
  onReferenceRemoved,
}: ComposerProps) {
  const sessionID = session.id;
  const queue = useQueuedInputs(token, sessionID, active);
  const editingID = useSessionDraftStore((state) => state.queueEdits[sessionID]);
  const draftKey = editingID ? queuedDraftKey(sessionID, editingID) : sessionID;
  const editingInput = queue.query.data?.queuedInputs.find((input) => input.clientMessageID === editingID);
  const endQueueEdit = useSessionDraftStore((state) => state.endQueueEdit);
  const queueEditMissing = Boolean(editingID && queue.query.isSuccess && !editingInput);
  const queryClient = useQueryClient();
  const capabilities = useClientCapabilities();
  const navigate = useNavigate({ from: "/" });
  const { locale, t } = useI18n();
  const compactRun = useOverlayStore((state) => state.compactRuns[sessionID]);
  const clearSessionDraft = useSessionDraftStore((state) => state.clear);
  const ensureSessionDraft = useSessionDraftStore((state) => state.ensure);
  const draftTextSetter = useSessionDraftStore((state) => state.setText);
  const setSessionDraftText = useCallback((_sessionID: string, value: Parameters<typeof draftTextSetter>[1]) => draftTextSetter(draftKey, value), [draftKey, draftTextSetter]);
  // 停止态双源:overlay 的 runningTurns(本地实时)|| session 快照的 running
  // (后端 turns 表派生)。中途刷新走 SSE tail 不回放 turn.started,若此时
  // provider 暂无 delta,overlay 不知道有 turn 在跑——session.running 兜底,
  // 保证停止按钮不丢(cancel 按 sessionID 取消,无需 turnID)。
  const runningTurnID = useOverlayStore((state) => state.runningTurns[sessionID]);
  const externalAgent = useRunningExternalAgent(token, sessionID, runningTurnID);
  const overlayRunning = Boolean(runningTurnID);
  const overlayPhaseActive = useOverlayStore((state) => isTurnPhaseActive(state.turnPhases[sessionID]));
  const hasActiveChild = hasActiveChildSessions(children);
  const approvalsQuery = useQuery({
    queryKey: queryKeys.approvals(sessionID), queryFn: () => listPendingApprovals(token, sessionID),
    enabled: active && Boolean(hasAPIAuthentication(token) && sessionID),
    refetchInterval: (query) =>
      session.running || overlayRunning || overlayPhaseActive || hasActiveChild || Boolean(query.state.data?.approvals.length)
        ? 3000
        : false,
  });
  const approvalSnapshot = approvalsQuery.data?.approvals[0];
  const livePendingApproval = approvalSnapshot ? {
    type: "approval" as const, approvalID: approvalSnapshot.id, sessionID: approvalSnapshot.sessionID,
    approvalKind: approvalSnapshot.approvalKind, callID: approvalSnapshot.callID,
    title: approvalSnapshot.title, reason: approvalSnapshot.reason, risk: approvalSnapshot.risk, payload: approvalSnapshot.payload,
  } : undefined;

  const livePendingInputFlow = useInputFlowStore((state) => selectConversationInputFlow(state.requests, sessionID, children.map((child) => child.session.id)));
  const testPresentation = useMemo(
    () => import.meta.env.DEV ? composerTestPresentation(sessionID) : undefined,
    [sessionID],
  );
  const pendingApproval = testPresentation ? testPresentation.approval : livePendingApproval;
  const pendingInputFlow = testPresentation ? testPresentation.inputFlow : livePendingInputFlow;
  const running = !testPresentation && (overlayRunning || session.running);
  const composerMask = useExternalAgentComposerMask(token, sessionID, Boolean(running), Boolean(externalAgent));
  const composerAgent = externalAgent ?? composerMask.maskedAgent;
  const inputDisabled = Boolean(composerAgent);
  const composerAgentName = composerAgent
    ? formatExternalAgentDisplayName(composerAgent.name, composerAgent.title) || "MCP"
    : "";
  const agentStatus = composerAgent && t(externalAgent ? "agent.executing" : "agent.composerConnected", {
    name: composerAgentName,
  });
  const agentHint = composerMask.maskedAgent
    ? t("agent.composerConnectedHint", { name: composerAgentName })
    : undefined;
  const suggestedPrompt = useOverlayStore((state) => state.nextPrompts[sessionID]?.text);
  const projectID = session.projectID || "";
  const audioBindingsQuery = useQuery({
    queryKey: queryKeys.audioBindings(),
    queryFn: () => getAudioBindings(token, sessionID),
    enabled: capabilities.voice && Boolean(token && sessionID),
  });
  const audioBindings = audioBindingsQuery.data?.bindings;
  const micActive = audioBindings?.inputOwner === sessionID;
  const selectedModel = useMemo<ResolvedModelSelection | null>(() => {
    if (!session.provider || !session.model) {
      return null;
    }
    return { provider: session.provider, model: session.model };
  }, [session.model, session.provider]);
  const resolvedModelDetails = useResolvedModelSelection(token, session);
  // Enter still queues. The shortcut and queued message action share the same target.
  const steerableTurnID = isStandardACP(session.provider) &&
    (!resolvedModelDetails?.localAgent?.canSteer || pendingApproval?.sessionID === sessionID || pendingInputFlow?.sessionID === sessionID)
    ? undefined : runningTurnID;
  const localAgentSession = (session.provider || resolvedModelDetails?.provider || "").startsWith("local_agent:");
  const [attachmentPreviewIndex, setAttachmentPreviewIndex] = useState<number | null>(null);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const [pickingAttachment, setPickingAttachment] = useState(false);
  const [pickingLocalFolder, setPickingLocalFolder] = useState(false);
  const uiContextEnabled = useUIContextEnabled();
  const visibleUIContext = useVisibleUIContext(sessionID);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const queueHeadSteerRef = useRef<HTMLButtonElement>(null);
  const submitPreparationRef = useRef(false);
  const form = useForm<z.infer<typeof composerSchema>>({
    resolver: zodResolver(composerSchema),
    defaultValues: { text: "" },
  });
  const draftText = useSessionDraftStore((state) => state.drafts[draftKey]?.text);
  const attachments = useSessionDraftStore((state) => state.drafts[draftKey]?.attachments ?? emptyComposerAttachments);
  const localFolders = useSessionDraftStore((state) => state.drafts[draftKey]?.localFolders ?? emptyLocalFolders);
  const partOrder = useSessionDraftStore((state) => state.drafts[draftKey]?.partOrder ?? emptyPartOrder);
  const projectReferences = useSessionDraftStore(
    (state) => state.drafts[draftKey]?.projectReferences ?? emptyProjectReferences,
  );
  const studioReferences = useSessionDraftStore((state) => state.drafts[draftKey]?.studioReferences ?? emptyStudioReferences);
  const setStudioReferences = useSessionDraftStore((state) => state.setStudioReferences);
  const draftAttachmentsSetter = useSessionDraftStore((state) => state.setAttachments);
  const setSessionDraftAttachments = useCallback((_sessionID: string, value: Parameters<typeof draftAttachmentsSetter>[1]) => draftAttachmentsSetter(draftKey, value), [draftKey, draftAttachmentsSetter]);
  const draftLocalFoldersSetter = useSessionDraftStore((state) => state.setLocalFolders);
  const setSessionDraftLocalFolders = useCallback((_sessionID: string, value: Parameters<typeof draftLocalFoldersSetter>[1]) => draftLocalFoldersSetter(draftKey, value), [draftKey, draftLocalFoldersSetter]);
  const draftPartOrderSetter = useSessionDraftStore((state) => state.setPartOrder);
  const setSessionDraftPartOrder = useCallback((_sessionID: string, value: Parameters<typeof draftPartOrderSetter>[1]) => draftPartOrderSetter(draftKey, value), [draftKey, draftPartOrderSetter]);
  const draftProjectReferencesSetter = useSessionDraftStore((state) => state.setProjectReferences);
  const setSessionDraftProjectReferences = useCallback((_sessionID: string, value: Parameters<typeof draftProjectReferencesSetter>[1]) => draftProjectReferencesSetter(draftKey, value), [draftKey, draftProjectReferencesSetter]);
  const selectionGuardRef = useComposerSelectionGuard<HTMLDivElement>();
  useEffect(() => {
    const draft = ensureSessionDraft(draftKey);
    form.reset({ text: draft.text });
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [draftKey, ensureSessionDraft, form]);
  useEffect(() => {
    // References and Studio requests can append while this composer stays open.
    // Own keystrokes already updated the form; leave their caret/IME untouched.
    const text = ensureSessionDraft(draftKey).text;
    if (form.getValues("text") !== text) form.setValue("text", text, { shouldDirty: true });
  }, [draftKey, draftText, ensureSessionDraft, form]);
  const [canSend, setCanSend] = useState(false);
  const [hasInput, setHasInput] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [draftSlashCommand, setDraftSlashCommand] = useState<SlashSubmitCommand | null>(null);
  const [menuHost, setMenuHost] = useState<HTMLDivElement | null>(null);
  const textAreaHandleRef = useRef<ComposerTextAreaHandle | null>(null);
  const uploadedAttachments = attachments.flatMap((item) => (item.status === "uploaded" && item.attachment ? [item.attachment] : []));
  const hasPendingAttachments = attachments.some((item) => item.status === "uploading");
  const hasFailedAttachments = attachments.some((item) => item.status === "error");
  const hasAttachments = attachments.length > 0;
  const hasLocalFolders = localFolders.length > 0;
  const hasProjectReferences = projectReferences.length > 0;
  const attachmentPreviewItems = useMemo(
    () =>
      attachments.flatMap((item): ImageLightboxItem[] => {
        const url = composerAttachmentImageSource(item, token);
        if (!url || !isImageAttachmentLike(item.attachment?.mime, item.name)) {
          return [];
        }
        return [{ id: item.id, name: item.name, size: item.size, url }];
      }),
    [attachments, token],
  );
  const attachmentPreviewIndexByID = useMemo(
    () => new Map(attachmentPreviewItems.map((item, index) => [item.id, index])),
    [attachmentPreviewItems],
  );
  const textField = form.register("text");
  const slashCommands: SlashCommand[] = [
    {
      command: "/compact",
      description: t("composer.commandCompactDesc"),
      hasArgs: true,
      icon: CircleGauge,
      id: "compact",
      label: t("composer.commandCompact"),
    },
    {
      command: "/clear",
      description: t("composer.commandClearDesc"),
      hasArgs: false,
      icon: MessageCirclePlus,
      id: "clear",
      label: t("composer.commandClear"),
    },
    {
      command: "/rename",
      description: t("composer.commandRenameDesc"),
      hasArgs: true,
      icon: PenLine,
      id: "rename",
      label: t("composer.commandRename"),
    },
    {
      command: "/summary",
      description: t("composer.commandSummaryDesc"),
      hasArgs: true,
      icon: NotebookText,
      id: "summary",
      label: t("composer.commandSummary"),
    },
  ];
  const availableSlashCommands = filterSlashCommands(slashCommands, {
    assistantConversation,
    localAgentSession,
  });
  const pluginsQuery = useQuery({
    queryKey: queryKeys.plugins(),
    queryFn: () => listPlugins(token),
    enabled: capabilities.configuration && Boolean(token),
    staleTime: 30_000,
  });
  const skillsQuery = useQuery({
    queryKey: queryKeys.skills(),
    queryFn: () => listSkills(token),
    enabled: capabilities.configuration && Boolean(token),
    staleTime: 30_000,
  });
  const catalogQuery = usePluginCatalog(token, Boolean(pluginsQuery.data?.plugins.some((plugin) => plugin.source === "installed")));
  // @ 菜单里的Studio 内容与 Studio 页共用同一份列表缓存。
  const studioItemsQuery = useQuery({
    queryKey: studioKeys.all,
    queryFn: () => listStudioItems(token),
    enabled: capabilities.configuration && Boolean(token),
    staleTime: 30_000,
  });
  const sessionMentionsEnabled = capabilities.sessionManagement && !parentSessionID && hasAPIAuthentication(token);
  const sessionMentions = useSessionMentionReferences(token, sessionMentionsEnabled, sessionID, projectID);
  const mentionReferences = useMemo(
    () => buildComposerMentionReferences({ plugins: pluginsQuery.data?.plugins ?? [], skills: skillsQuery.data?.skills ?? [], catalogPlugins: catalogQuery.data?.items, studioItems: studioItemsQuery.data?.items, includeSessions: sessionMentionsEnabled, locale, t, token }).filter(reference => capabilities.nativeActions || reference.actionID === "files"),
    [pluginsQuery.data?.plugins, skillsQuery.data?.skills, catalogQuery.data?.items, studioItemsQuery.data?.items, sessionMentionsEnabled, locale, t, token, capabilities.nativeActions],
  );
  const audioInputSupported = resolvedModelDetails
    ? resolvedModelDetails.modelConfig?.capabilities?.audio === true
    : undefined;
  const resolvedModelKey = resolvedModelDetails
    ? modelSelectionKey(resolvedModelDetails)
    : "";
  const reasoningEffort = resolvedModelKey && session.reasoningModelKey === resolvedModelKey ? session.reasoningEffort || "" : "";
  const effectiveReasoningEffort = resolveReasoningEffortForSelection(resolvedModelDetails, reasoningEffort);
  // Discovering an ACP default must not trigger a second save that blocks sending.
  const needsEffortSave = reasoningEffort !== effectiveReasoningEffort && (Boolean(reasoningEffort) || !isStandardACP(session.provider));
  const { update: updateModelSettings, pending: modelSettingsPending } = useSessionModelSettings(token, sessionID);
  const normalizationAttemptRef = useRef("");
  const setSessionReasoningEffort = useCallback(
    (selection: ResolvedModelSelection, value: string) => {
      void updateModelSettings({
        provider: selection.provider,
        model: selection.model,
        reasoningEffort: value,
      }).catch((error) => console.warn("failed to update reasoning effort", error));
    },
    [updateModelSettings],
  );
  useEffect(() => {
    if (!resolvedModelDetails || modelSettingsPending || !needsEffortSave) {
      return;
    }
    const attemptKey = JSON.stringify([sessionID, resolvedModelKey, reasoningEffort, effectiveReasoningEffort]);
    // A failed automatic save is retried by an explicit selection or submit.
    if (normalizationAttemptRef.current === attemptKey) {
      return;
    }
    normalizationAttemptRef.current = attemptKey;
    setSessionReasoningEffort(resolvedModelDetails, effectiveReasoningEffort);
  }, [sessionID, resolvedModelKey, reasoningEffort, effectiveReasoningEffort, needsEffortSave, resolvedModelDetails, modelSettingsPending, setSessionReasoningEffort]);

  const ensureSessionReasoning = useCallback(async () => {
    // Core checks ACP options on the actual session before accepting input.
    if (localAgentSession) return;
    if (!capabilities.modelSettings) return;
    if (!resolvedModelDetails) {
      throw new APIError(400, "no_model");
    }
    // Failed normalization leaves the server value in cache. An explicit
    // submission retries it before the server can reuse an unsupported value.
    if (reasoningEffort !== effectiveReasoningEffort) {
      await updateModelSettings({
        provider: resolvedModelDetails.provider,
        model: resolvedModelDetails.model,
        reasoningEffort: effectiveReasoningEffort,
      });
    }
  }, [localAgentSession, capabilities.modelSettings, resolvedModelDetails, reasoningEffort, effectiveReasoningEffort, updateModelSettings]);

  const clearSubmitError = useCallback(() => onSubmitError?.(null), [onSubmitError]);
  const resetSessionDraft = useCallback(() => {
    const draft = clearSessionDraft(draftKey);
    form.reset({ text: draft.text });
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, [clearSessionDraft, draftKey, form]);
  const { addFiles, retryAttachment } = useMemo(() => createAttachmentUploads({
    token, sessionID,
    setAttachments: (update) => setSessionDraftAttachments(sessionID, update),
    setPartOrder: (update) => setSessionDraftPartOrder(sessionID, update),
    onError: (item) => toast.error(`${item.name}: ${t(item.errorKey || "composer.uploadFailed")}`, { position: "top-center" }),
  }), [sessionID, setSessionDraftAttachments, setSessionDraftPartOrder, t, token]);
  const removeAttachment = useCallback((id: string) => {
    setSessionDraftAttachments(sessionID, (current) => {
      const removed = current.find((item) => item.id === id);
      if (removed) {
        revokeAttachmentPreview(removed);
      }
      return current.filter((item) => item.id !== id);
    });
    setSessionDraftPartOrder(sessionID, (current) => current.filter((item) => item.type !== "attachment" || item.id !== id));
  }, [sessionID, setSessionDraftAttachments, setSessionDraftPartOrder]);
  const addUploadedAttachments = useCallback((values: Attachment[]) => {
    if (values.length === 0) {
      return;
    }
    const items = values.map((attachment) => ({
      id: newClientID(),
      attachment,
      name: attachment.name,
      size: attachment.size,
      status: "uploaded" as const,
    }));
    setSessionDraftAttachments(sessionID, (current) => [...current, ...items]);
    setSessionDraftPartOrder(sessionID, (current) => [...current, ...items.map((item) => ({ type: "attachment" as const, id: item.id }))]);
  }, [sessionID, setSessionDraftAttachments, setSessionDraftPartOrder]);
  const captureScreenshot = useCallback(async () => {
    if (capturingScreenshot) {
      return;
    }
    setCapturingScreenshot(true);
    try {
      addUploadedAttachments(await captureDesktopScreenshot(token, sessionID));
      onSubmitError?.(null);
      window.requestAnimationFrame(() => textAreaRef.current?.focus({ preventScroll: true }));
    } catch (error) {
      if (error instanceof APIError && error.code === "screenshot_cancelled") {
        return;
      }
      toast.error(t("composer.screenshotFailed"));
    } finally {
      setCapturingScreenshot(false);
    }
  }, [addUploadedAttachments, capturingScreenshot, onSubmitError, sessionID, t, token]);
  const capturePhoto = useCallback(async () => {
    if (capturingPhoto) {
      return;
    }
    setCapturingPhoto(true);
    try {
      addUploadedAttachments([await captureDesktopPhoto(token, sessionID)]);
      onSubmitError?.(null);
      window.requestAnimationFrame(() => textAreaRef.current?.focus({ preventScroll: true }));
    } catch (error) {
      if (error instanceof APIError) {
        if (error.code === "camera_timeout") {
          toast.error(t("composer.photoTimeout"));
          return;
        }
        if (error.code === "camera_permission_denied") {
          toast.error(t("composer.photoPermissionDenied"));
          return;
        }
        if (error.code === "camera_unavailable" || error.code === "camera_unsupported") {
          toast.error(t("composer.photoUnavailable"));
          return;
        }
      }
      toast.error(t("composer.photoFailed"));
    } finally {
      setCapturingPhoto(false);
    }
  }, [addUploadedAttachments, capturingPhoto, onSubmitError, sessionID, t, token]);
  const addLocalFolderPaths = useCallback((paths: string[]) => {
    const folders = paths.flatMap((path) => {
      const folder = createLocalFolderPath(path);
      return folder ? [folder] : [];
    });
    if (folders.length === 0) {
      return;
    }
    const existing = new Set(localFolders.map((folder) => folder.path));
    const nextFolders = folders.filter((folder) => !existing.has(folder.path));
    if (nextFolders.length === 0) {
      return;
    }
    setSessionDraftLocalFolders(sessionID, (current) => {
      const currentPaths = new Set(current.map((folder) => folder.path));
      return [...current, ...nextFolders.filter((folder) => !currentPaths.has(folder.path))];
    });
    setSessionDraftPartOrder(sessionID, (current) => [...current, ...nextFolders.map((folder) => ({ type: "local_folder" as const, id: folder.id }))]);
  }, [localFolders, sessionID, setSessionDraftLocalFolders, setSessionDraftPartOrder]);
  const pickLocalFolder = useCallback(async () => {
    if (pickingLocalFolder) {
      return;
    }
    setPickingLocalFolder(true);
    try {
      addLocalFolderPaths(await pickLocalFolderPaths(t));
      window.requestAnimationFrame(() => textAreaRef.current?.focus({ preventScroll: true }));
    } catch {
      toast.error(t("composer.folderPickFailed"));
    } finally {
      setPickingLocalFolder(false);
    }
  }, [addLocalFolderPaths, pickingLocalFolder, t]);
  const removeLocalFolder = useCallback((id: string) => {
    setSessionDraftLocalFolders(sessionID, (current) => current.filter((folder) => folder.id !== id));
    setSessionDraftPartOrder(sessionID, (current) => current.filter((item) => item.type !== "local_folder" || item.id !== id));
  }, [sessionID, setSessionDraftLocalFolders, setSessionDraftPartOrder]);
  const removeProjectReference = useCallback((id: string) => {
    setSessionDraftProjectReferences(sessionID, (current) => current.filter((reference) => reference.id !== id));
    setSessionDraftPartOrder(sessionID, (current) =>
      current.filter((item) => item.type !== "project_reference" || item.id !== id),
    );
  }, [sessionID, setSessionDraftPartOrder, setSessionDraftProjectReferences]);
  const revealLocalPath = useCallback((path: string) => {
    if (!capabilities.nativeActions || !path.trim()) {
      return;
    }
    void revealDesktopPath(token, path).catch(() => toast.error(t("composer.revealFailed")));
  }, [capabilities.nativeActions, t, token]);
  const pickAttachment = useCallback(() => {
    if (pickingAttachment) {
      return;
    }
    setPickingAttachment(true);
    const clearPicking = () => {
      window.setTimeout(() => {
        setPickingAttachment(false);
      }, 200);
    };
    window.addEventListener("focus", clearPicking, { once: true });
    window.requestAnimationFrame(() => {
      fileInputRef.current?.click();
      textAreaRef.current?.focus({ preventScroll: true });
    });
  }, [pickingAttachment]);
  const handleAttachmentInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    setPickingAttachment(false);
    addFiles(Array.from(event.target.files || []));
    event.target.value = "";
  };
  const handleTextPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files || []);
    if (files.length > 0) {
      event.preventDefault();
      addFiles(files);
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    if (!shouldAttachPastedText(text)) {
      return;
    }
    event.preventDefault();
    addFiles([createPastedTextAttachmentFile(text)], { origin: "temp", uploadSessionID: draftAttachmentSessionID });
  };
  const openMentionMenuFromButton = useCallback(() => {
    textAreaHandleRef.current?.openMentionMenu();
  }, []);
  const showSubmitError = useCallback((message: string, cause?: unknown) => onSubmitError?.(message, cause), [onSubmitError]);
  const reportSubmitError = (error: unknown) => showSubmitError(getSubmitFailure(error, {
    noModel: t("composer.noModel"),
    providerConfig: t("composer.providerConfig"),
    submitFailed: t("composer.submitFailed"),
    turnRunning: t("composer.turnRunning"),
    steerBlocked: t("composer.steerBlocked"),
  }).message, error);
  const submitMutation = useMutation({
    mutationFn: async (
      value: {
        sessionID: string; draftKey: string; submission: DraftSubmission; editingID?: string;
        text: string; parts: ContentPart[]; reasoningEffort?: string;
        steerTurnID?: string; pendingStatus: "steering" | "queued" | "submitting";
      },
    ) => {
      const { sessionID, submission, draftKey, editingID, pendingStatus, steerTurnID, text, parts, reasoningEffort } = value;
      const drafts = useSessionDraftStore.getState();
      if (!editingID || !drafts.acknowledgeQueueEdit(sessionID, editingID, submission)) {
        drafts.acknowledgeSubmission(draftKey, submission);
      }
      return deliverUserMessage({
        token, queryClient, reasoningEffort,
        message: { sessionID, clientMessageID: submission.clientMessageID, status: pendingStatus, turnID: steerTurnID, text, parts, createdAt: new Date().toISOString() },
        onAccepted: result => onSubmitted?.(submission, { sessionID, turnID: result.turnID }),
      });
    },
    onSettled: () => {
      submitPreparationRef.current = false;
    },
  });
  const inputFlowSubmitMutation = useMutation({
    mutationFn: async (submission: InputFlowSubmission) => {
      return actOnUserInput(token, submission.request.sessionID, submission.request.id, "answer", {
        text: submission.text,
        parts: [submission.formResult, { type: "text" as const, text: submission.text }],
      });
    },
    onMutate: () => {
      onSubmitStart?.();
      clearSubmitError();
      onSubmitError?.(null);
    },
    onSuccess: async (_result, submission) => {
      const targetSessionID = submission.request.sessionID;
      useInputFlowStore.getState().clearDraft(submission.request);
      await Promise.all([
        // A queued reply may already have been withdrawn elsewhere by the time
        // its submit response arrives. Re-read the authority, not that old ack.
        queryClient.invalidateQueries({ queryKey: queryKeys.inputRequest(targetSessionID, submission.request.id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.queuedInputs(targetSessionID) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.turns(targetSessionID) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sessions() }),
      ]);
    },
    onError: (error, submission) => {
      if (error instanceof APIError && error.code === "turn_not_active") {
        useInputFlowStore.getState().acknowledgeAttention(submission.request);
        void queryClient.invalidateQueries({ queryKey: queryKeys.inputRequest(submission.request.sessionID, submission.request.id) });
      } else {
        useInputFlowStore.getState().addRequest(submission.request);
      }
      const failure = getSubmitFailure(error, {
        noModel: t("composer.noModel"),
        providerConfig: t("composer.providerConfig"),
        submitFailed: t("composer.submitFailed"),
        turnRunning: t("composer.turnRunning"),
        steerBlocked: t("composer.steerBlocked"),
      });
      showSubmitError(failure.message, error);
    },
  });
  const cancelMutation = useCancelTurn(token);
  const compactMutation = useCompactSession(token);
  const compactPending = compactMutation.isPending || Boolean(compactRun && !compactRun.error);
  const sendCompact = async (submission: DraftSubmission, hint: string) => {
    if (submitPreparationRef.current || compactPending) return;
    submitPreparationRef.current = true;
    onSubmitStart?.();
    clearSubmitError();
    try {
      await ensureSessionReasoning();
      compactMutation.mutate({ sessionID, draftKey, submission, hint });
    } catch (error) {
      reportSubmitError(error);
    } finally {
      submitPreparationRef.current = false;
    }
  };
  const systemSubmitMutation = useMutation({
    mutationFn: async ({ clientMessageID, text }: { clientMessageID: string; text: string }) => {
      await ensureSessionReasoning();
      return submitMessage(token, sessionID, {
        clientMessageID,
        kind: "system",
        text,
        reasoningEffort: effectiveReasoningEffort || undefined,
      });
    },
    onMutate: () => {
      clearSubmitError();
      onSubmitError?.(null);
      resetSessionDraft();
    },
    onSuccess: async () => {
      clearSubmitError();
      onSubmitError?.(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.queuedInputs(sessionID) });
      await queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
    },
    onError: (error) => {
      const failure = getSubmitFailure(error, {
        noModel: t("composer.noModel"),
        providerConfig: t("composer.providerConfig"),
        submitFailed: t("composer.summaryFailed"),
        turnRunning: t("composer.turnRunning"),
        steerBlocked: t("composer.steerBlocked"),
      });
      showSubmitError(failure.message, error);
    },
  });
  const renameMutation = useMutation({
    mutationFn: ({ title }: { title: string }) => updateSession(token, sessionID, { title }),
    onSuccess: async () => {
      clearSubmitError();
      onSubmitError?.(null);
      resetSessionDraft();
      await queryClient.invalidateQueries({ queryKey: queryKeys.sessions() });
    },
    onError: () => {
      showSubmitError(t("composer.renameFailed"));
    },
  });
  const sendEnabled =
    !inputDisabled && canSend &&
    !mentionMenuOpen &&
    !slashMenuOpen &&
    !submitMutation.isPending &&
    !modelSettingsPending &&
    !compactPending &&
    !systemSubmitMutation.isPending &&
    !renameMutation.isPending &&
    (localAgentSession || hasComposerModel(resolvedModelDetails) || Boolean(draftSlashCommand && draftSlashCommand.id !== "summary"));
  const stopEnabled = running && !cancelMutation.isPending;
  const showStopButton = (running || cancelMutation.isPending) && (!hasInput || Boolean(externalAgent));
  const showSendButton = !externalAgent && (
    !showStopButton ||
    (canSend && !submitMutation.isPending && !compactPending && !systemSubmitMutation.isPending && !renameMutation.isPending));

  const runClearCommand = useCallback(() => {
    clearSubmitError();
    onSubmitError?.(null);
    resetSessionDraft();
    void navigate({
      to: "/",
      search: (prev) => routeForNewChat(prev as AppSearch, projectID || undefined),
    });
  }, [clearSubmitError, navigate, onSubmitError, projectID, resetSessionDraft]);

  const submitDraftWithMode = async (
    value: z.infer<typeof composerSchema>,
    deliveryMode?: RunningDeliveryMode,
  ) => {
    if (inputDisabled) return;
    const text = studioReferenceMessage(value.text.trim(), studioReferences);
    const attachmentItemsToSubmit = attachments.filter((item) => item.status === "uploaded" && item.attachment);
    const attachmentsToSubmit = attachmentItemsToSubmit.flatMap((item) => (item.attachment ? [item.attachment] : []));
    const localFoldersToSubmit = localFolders;
    const projectReferencesToSubmit = projectReferences;
    if (
      (!text && attachmentsToSubmit.length === 0 && localFoldersToSubmit.length === 0 && projectReferencesToSubmit.length === 0) ||
      submitMutation.isPending ||
      modelSettingsPending ||
      compactPending ||
      systemSubmitMutation.isPending ||
      renameMutation.isPending ||
      submitPreparationRef.current ||
      hasPendingAttachments ||
      hasFailedAttachments
    ) {
      return;
    }
    if (editingID) {
      if (queryClient.isMutating({ mutationKey: queryKeys.queuedInputs(sessionID), exact: true })) return;
      if (editingInput) {
        const snapshot = ensureSessionDraft(draftKey);
        clearSubmitError();
        submitPreparationRef.current = true;
        try {
          const savedText = replaceSessionCollaborationPrompt(editingInput, await prepareDraftText(snapshot, prepareSubmission));
          const parts = buildDraftSubmitParts(savedText, snapshot.attachments, snapshot.localFolders, snapshot.partOrder, snapshot.projectReferences);
          // Preserve the context captured when this queued input was created.
          parts.push(...(editingInput.parts || []).filter((part) => part.type !== "text" && part.type !== "attachment" && part.type !== "local_folder" && part.type !== "project_reference"));
          await queue.mutation.mutateAsync({ type: "update", id: editingID, status: "queued", text: savedText, parts });
          useSessionDraftStore.getState().acknowledgeQueueEdit(sessionID, editingID, snapshot);
        } catch (error) {
          // Preparation or update failures leave the full edit draft available.
          reportSubmitError(error);
        } finally {
          submitPreparationRef.current = false;
        }
        return;
      }
      // Do not infer departure from a failed/unavailable queue query. A confirmed
      // missing item can only be sent through the explicit send-as-new UI below.
      if (!queueEditMissing) return;
    }
    const slashCommand =
      !editingID && attachmentsToSubmit.length === 0 && localFoldersToSubmit.length === 0 && projectReferencesToSubmit.length === 0 && studioReferences.length === 0
        ? parseSlashSubmitCommand(text, { allowCompact: !localAgentSession })
        : null;
    if (assistantConversation && (slashCommand?.id === "clear" || slashCommand?.id === "rename")) {
      showSubmitError(t("assistant.conversationCommandUnavailable"));
      return;
    }
    if (slashCommand?.id === "clear") {
      runClearCommand();
      return;
    }
    if (slashCommand?.id === "compact") {
      sendCompact(useSessionDraftStore.getState().prepareSubmission(draftKey), slashCommand.hint);
      return;
    }
    if (slashCommand?.id === "rename") {
      if (!slashCommand.title) {
        showSubmitError(t("composer.renameMissing"));
        return;
      }
      clearSubmitError();
      onSubmitError?.(null);
      renameMutation.mutate({ title: slashCommand.title });
      return;
    }
    if (slashCommand?.id === "summary") {
      systemSubmitMutation.mutate({
        clientMessageID: ensureSessionDraft(draftKey).clientMessageID,
        text: summaryPrompt(slashCommand.hint, t),
      });
      return;
    }
    clearSubmitError();
    onSubmitError?.(null);
    submitPreparationRef.current = true;
    try {
      if (!selectedModel) throw new APIError(400, "no_model");
      const submission = useSessionDraftStore.getState().prepareSubmission(draftKey);
      // Capture the visible resource before saving drafts or waiting on model
      // settings; a tab/focus change must not retarget this submission.
      const currentUIContext = uiContextEnabled ? getVisibleUIContext(sessionID) : undefined;
      const submittedText = await prepareDraftText(submission, prepareSubmission);
      const steerTurnID = deliveryMode === "steer" ? steerableTurnID : undefined;
      if (!steerTurnID) await ensureSessionReasoning();
      const capturedUIContext = await prepareDraftUIContext(submission, currentUIContext, async context => {
        await prepareStudioUIContext(context, token, queryClient, t("studio.ai.saveFirst"));
        return captureBrowserSelection(sessionID, context);
      });
      if (submitMutation.isPending || compactPending || systemSubmitMutation.isPending || renameMutation.isPending) {
        submitPreparationRef.current = false;
        return;
      }
      const inputParts = buildDraftSubmitParts(
        submittedText,
        submission.attachments,
        submission.localFolders,
        submission.partOrder,
        submission.projectReferences,
      );
      onSubmitStart?.();
      submitMutation.mutate({
        sessionID, draftKey, submission, steerTurnID, editingID,
        pendingStatus: steerTurnID ? "steering" : running || queue.inputs.some(input => !input.failure || input.queuedSteer) ? "queued" : "submitting",
        reasoningEffort: effectiveReasoningEffort || undefined,
        text: submittedText,
        parts: capturedUIContext ? [...inputParts, capturedUIContext] : inputParts,
      });
    } catch (error) {
      submitPreparationRef.current = false;
      reportSubmitError(error);
    }
  };
  const submitDraft = (value: z.infer<typeof composerSchema>) => submitDraftWithMode(value);

  const focusTextarea = useCallback(() => {
    window.requestAnimationFrame(() => {
      textAreaRef.current?.focus({ preventScroll: true });
    });
  }, []);
  useEffect(() => {
    if (!focusSignal) return;
    const frame = requestAnimationFrame(() => {
      const input = textAreaRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusSignal]);
  useEffect(() => {
    if (active && autoFocus && capabilities.autoFocusComposer) {
      textAreaRef.current?.focus({ preventScroll: true });
    }
  }, [active, autoFocus, capabilities.autoFocusComposer, sessionID]);
  useComposerDrop({ droppedFiles, addFiles, addUploadedAttachments, addLocalFolderPaths, focusTextarea });
  useEffect(() => {
    if (attachmentPreviewIndex !== null && attachmentPreviewIndex >= attachmentPreviewItems.length) {
      setAttachmentPreviewIndex(null);
    }
  }, [attachmentPreviewIndex, attachmentPreviewItems.length]);
  const composerTextArea = (
    <ComposerTextArea
      disabled={inputDisabled}
      menuHost={menuHost}
      portalMenus={portalMenus}
      ref={textAreaHandleRef}
      control={form.control}
      textField={textField}
      textAreaRef={textAreaRef}
      mentionReferences={mentionReferences}
      sessionMentions={sessionMentionsEnabled ? sessionMentions : undefined}
      slashCommands={editingID || !capabilities.sessionManagement ? [] : availableSlashCommands}
      nextPrompt={!running && !compactRun && !editingID && !submitMutation.isPending ? suggestedPrompt : undefined}
      placeholder={
        session.activeMode === "chat"
          ? t("composer.messagePlaceholder")
          : t("composer.modeMessagePlaceholder").replace(
              "{mode}",
              t(`mode.${session.activeMode}`),
            )
      }
      hasAttachments={hasAttachments}
      hasLocalFolders={hasLocalFolders}
      hasProjectReferences={hasProjectReferences}
      hasStudioReferences={studioReferences.length > 0}
      hasPendingAttachments={hasPendingAttachments}
      hasFailedAttachments={hasFailedAttachments}
      uploadedAttachmentsCount={uploadedAttachments.length}
      formSetValue={form.setValue}
      setSessionDraftText={setSessionDraftText}
      sessionID={sessionID}
      onCanSendChange={setCanSend}
      onHasContentChange={setHasInput}
      onAddMenuOpenChange={setAddMenuOpen}
      onMentionMenuOpenChange={setMentionMenuOpen}
      onSlashMenuOpenChange={setSlashMenuOpen}
      onDraftSlashCommandChange={setDraftSlashCommand}
      onAction={(actionID) => {
        if (actionID === "files") {
          pickAttachment();
          return;
        }
        if (actionID === "folder") {
          pickLocalFolder();
          return;
        }
        if (actionID === "screenshot") {
          captureScreenshot();
          return;
        }
        if (actionID === "photo") {
          capturePhoto();
        }
      }}
      onSlashCommandSelect={(command) => {
        if (!command.hasArgs) {
          runClearCommand();
        }
      }}
      onGuideQueueHead={() => queueHeadSteerRef.current?.click()}
      onEnter={(info) => {
        // Departure can race a save keystroke. Resending a retained edit as a
        // new message requires the explicit recovery button, never plain Enter.
        if (queueEditMissing || (info.guideNow && runningTurnID && !steerableTurnID)) return;
        const hasModel = Boolean(editingID) || Boolean(selectedModel) || Boolean(info.draftSlashCommand && info.draftSlashCommand.id !== "summary");
        const pending = submitMutation.isPending || compactPending || systemSubmitMutation.isPending || renameMutation.isPending;
        if (info.canSend && !info.mentionMenuOpen && !info.slashMenuOpen && !pending && hasModel) {
          void form.handleSubmit((value) =>
            submitDraftWithMode(value, info.guideNow && steerableTurnID ? "steer" : undefined),
          )();
        }
      }}
      onPaste={handleTextPaste}
      onClearError={clearSubmitError}
    />
  );

  return (
    <>
      <form
        className="pointer-events-none relative shrink-0 pb-4"
        onSubmit={form.handleSubmit(submitDraft)}
      >
      <ChatColumn
        className={cn(
          "pointer-events-auto relative",
          mentionMenuOpen || slashMenuOpen || pendingApproval || pendingInputFlow ? "z-40" : "z-10",
        )}
      >
        {assistantConversation && assistantAppearance && capabilities.configuration && <AssistantSeasonalNotice token={token} sessionID={sessionID} />}
        <div
          ref={selectionGuardRef}
          className="relative"
        >
          <ComposerQueue
            sessionID={sessionID}
            headSteerRef={queueHeadSteerRef}
            showHeadSteerShortcut={!hasInput && !externalAgent}
            inputs={queue.inputs}
            persistedIDs={new Set(queue.query.data?.queuedInputs.map((input) => input.clientMessageID))}
            busy={queue.mutation.isPending || submitMutation.isPending}
            reordering={queue.mutation.isPending && queue.mutation.variables?.type === "reorder"}
            editingID={editingID}
            token={token}
            turnID={steerableTurnID}
            onEdit={(id) => {
              if (queue.mutation.isPending || editingID || hasPendingAttachments || submitMutation.isPending) return;
              void queue.mutation.mutateAsync({ type: "update", id, status: "editing" }).then((result) => {
                if (result && "sessionID" in result && "clientMessageID" in result) {
                  useSessionDraftStore.getState().beginQueueEdit(sessionID, result);
                  requestAnimationFrame(focusTextarea);
                }
              }).catch(() => {});
            }}
            onDelete={(id) => queue.mutation.mutate({ type: "update", id, status: "cancelled" })}
            onSteer={(input, turnID) => queue.mutation.mutate({ type: "steer", input, turnID })}
            onReorder={(ids) => queue.mutation.mutate({ type: "reorder", ids })}
          />
          {pendingApproval ? (
            parentSessionID ? (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border bg-muted/50 p-3 text-xs" data-child-approval-wait>
                <span>{t("collaboration.waitingApproval")}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => document.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(parentSessionID)}"] [data-main-approval]`)?.scrollIntoView({ block: "nearest" })}>{t("collaboration.goToApproval")}</Button>
              </div>
            ) : (
              <div data-main-approval>
                <ComposerApprovalBar key={pendingApproval.approvalID} sourceTitle={children.find((child) => child.session.id === pendingApproval.sessionID)?.taskTitle ?? approvalSnapshot?.sourceTitle} pendingCount={approvalsQuery.data?.approvals.length} approval={pendingApproval} preview={Boolean(testPresentation?.approval)} token={token} />
              </div>
            )
          ) : pendingInputFlow ? (
            parentSessionID ? (
              <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border bg-muted/50 p-3 text-xs">
                <span>{t("collaboration.waitingInput")}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => document.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(parentSessionID)}"] [data-input-flow-panel]`)?.scrollIntoView({ block: "nearest" })}>{t("collaboration.goToInput")}</Button>
              </div>
            ) : <InputFlowPanel
              key={`${pendingInputFlow.sessionID}:${pendingInputFlow.id}`}
              request={pendingInputFlow}
              sourceLabel={pendingInputFlow.sessionID !== sessionID ? t("collaboration.source").replace("{title}", children.find((child) => child.session.id === pendingInputFlow.sessionID)!.taskTitle || t("collaboration.task")) : undefined}
              token={testPresentation?.inputFlow ? undefined : token}
              onSubmit={testPresentation?.inputFlow ? () => undefined : (submission) => inputFlowSubmitMutation.mutate(submission)}
            />
          ) : null}
          <CommandShellInstallNotice required={session.activeMode === "code"} token={token} />
          <ExternalAgentComposerShell
            shellRef={setMenuHost}
            micActive={micActive}
            maskedStatus={composerMask.maskedAgent && agentStatus}
            onActivity={composerMask.onActivity}
            onUnlock={() => {
              composerMask.unlock();
              focusTextarea();
            }}
          >
            <input
              ref={fileInputRef}
              className="sr-only"
              accept="image/*,audio/*,text/*,application/pdf,.txt,.md,.csv,.json,.xml,.yaml,.yml"
              multiple
              tabIndex={-1}
              type="file"
              onChange={handleAttachmentInputChange}
            />
            <div
              inert={inputDisabled || undefined}
              className={cn("min-w-0", inputDisabled && "pointer-events-none select-none opacity-40")}
            >
              <ComposerAttachments
                attachments={attachments}
                localFolders={localFolders}
                partOrder={partOrder}
                previewIndexByID={attachmentPreviewIndexByID}
                projectReferences={projectReferences}
                studioReferences={studioReferences}
                onRemoveStudioReference={(id) => {
                  setStudioReferences(draftKey, (current) => current.filter((reference) => reference.id !== id));
                  onReferenceRemoved?.(id);
                }}
                token={token}
                onPreview={setAttachmentPreviewIndex}
                onRemoveAttachment={removeAttachment}
                onRetryAttachment={retryAttachment}
                onRemoveLocalFolder={removeLocalFolder}
                onRemoveProjectReference={removeProjectReference}
                onRevealPath={revealLocalPath}
              />
            </div>
            <div data-composer-editor className="relative px-3 pt-3.5 pb-1.5">
              <div className="relative">
                <div className={inputDisabled ? "invisible" : undefined} inert={inputDisabled || undefined}>{composerTextArea}</div>
                {composerAgent && (
                  <div data-composer-agent-status role={externalAgent ? "status" : undefined}
                    className={cn(
                      "absolute inset-x-0 top-0 flex min-h-6 items-center gap-2 text-sm leading-6 text-foreground",
                      composerMask.maskedAgent && "pr-20",
                    )}>
                    <ExternalAgentIcon pngBase64={composerAgent.iconPNGBase64} className="size-7 shrink-0 rounded-md" />
                    <span className="shrink-0 font-medium">{agentStatus}</span>
                    {agentHint && (
                      <span className="min-w-0 truncate text-xs text-muted-foreground/75">{agentHint}</span>
                    )}
                  </div>
                )}
              </div>
            </div>
            {editingID && !externalAgent ? (
              <div
                className={cn(
                  "relative flex items-center justify-between gap-2 px-3 pb-3",
                  inputDisabled && "pointer-events-none select-none opacity-40",
                )}
                data-queue-editor
                inert={inputDisabled || undefined}
              >
                <span className="text-xs text-muted-foreground" role="status">{t(queueEditMissing ? "composer.queueEditMissing" : editingInput?.status === "queued" ? "composer.queueEditContinued" : "composer.queueEditing")}</span>
                <div className="flex gap-2">
                  <Button type="button" variant="ghost" size="sm" disabled={queue.mutation.isPending || submitMutation.isPending || hasPendingAttachments} onClick={() => {
                    if (submitPreparationRef.current) return;
                    if (queueEditMissing) { endQueueEdit(sessionID); return; }
                    if (!editingInput || queryClient.isMutating({ mutationKey: queryKeys.queuedInputs(sessionID), exact: true })) return;
                    const snapshot = ensureSessionDraft(draftKey);
                    void queue.mutation.mutateAsync({ type: "update", id: editingID, status: "queued" })
                      .then(() => useSessionDraftStore.getState().acknowledgeQueueEdit(sessionID, editingID, snapshot)).catch(() => {});
                  }}>{t(queueEditMissing ? "composer.discardQueueDraft" : "common.cancel")}</Button>
                  <Button type="submit" size="sm" disabled={!canSend || queue.mutation.isPending || submitMutation.isPending || (!editingInput && !queueEditMissing)}>
                    {queue.mutation.isPending || submitMutation.isPending ? <Spinner /> : null}{t(queueEditMissing ? "composer.sendQueueDraftAsNew" : "common.save")}
                  </Button>
                </div>
              </div>
            ) : <ComposerToolbar
              allowLocalAgents={capabilities.nativeActions || (!assistantConversation && !parentSessionID)}
              addBusy={capturingPhoto || capturingScreenshot || pickingAttachment || pickingLocalFolder}
              audioBindings={audioBindings}
              audioInputSupported={audioInputSupported}
              cancelPending={cancelMutation.isPending}
              compacting={compactPending}
              context={visibleUIContext}
              inputDisabled={inputDisabled}
              mentionMenuOpen={addMenuOpen}
              inheritsApprovalMode={Boolean(parentSessionID)}
              reasoningEffort={reasoningEffort}
              sendEnabled={sendEnabled}
              audioInputDisabled={!resolvedModelDetails || needsEffortSave}
              session={session}
              showSendButton={showSendButton}
              showStopButton={showStopButton}
              queueing={overlayRunning}
              steering={Boolean(steerableTurnID)}
              stopEnabled={stopEnabled}
              submitPending={
                submitMutation.isPending ||
                compactPending ||
                systemSubmitMutation.isPending ||
                renameMutation.isPending
              }
              token={token}
              uiContextEnabled={uiContextEnabled}
              onAddClick={openMentionMenuFromButton}
              onCancel={() => {
                if (stopEnabled) {
                  cancelMutation.mutate({ sessionID, turnID: runningTurnID, parentSessionID, childSessionIDs: children.map((child) => child.session.id) });
                }
              }}
              onModelPickerClose={focusTextarea}
              onReasoningChange={setSessionReasoningEffort}
              onUIContextEnabledChange={setUIContextEnabled}
            />}
          </ExternalAgentComposerShell>
          {assistantAppearance ? <AssistantComposerAvatar appearance={assistantAppearance}
            mood={submitError ? "error" : running ? "thinking" : "idle"} /> : null}
        </div>
      </ChatColumn>
      </form>
      <ImageLightbox images={attachmentPreviewItems} openIndex={attachmentPreviewIndex} onOpenIndexChange={setAttachmentPreviewIndex} />
    </>
  );
}

function summaryPrompt(hint: string, t: (key: string) => string) {
  if (hint) {
    return t("composer.summaryPromptWithHint").replace("{hint}", hint);
  }
  return t("composer.summaryPrompt");
}

