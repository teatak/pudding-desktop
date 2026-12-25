import { useCallOwnsAudio } from "@/state/assistantLiveStore";
import { useComposerDrop, type DroppedFilesBatch } from "@/hooks/useComposerDrop";
import { zodResolver } from "@hookform/resolvers/zod";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, ArrowUp, Bot, Cable, Upload, X, type LucideIcon } from "@/components/icons";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type ChangeEvent,
  type DragEvent,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { useForm } from "react-hook-form";
import { toast } from "@/lib/notifications";
import { z } from "zod";

import { Spinner } from "@/components/Spinner";

import {
  APIError,
  captureDesktopPhoto,
  captureDesktopScreenshot,
  createSession,
  getAudioBindings,
  getAudioRuntime,
  listPlugins,
  listSkills,
  updateSession,
  revealDesktopPath,
  type Attachment,
  type AudioInputMode,
  type ProviderProfile,
  type Session,
} from "@/api/client";
import type { AssistantAppearance } from "@/api/assistant";
import { queryKeys } from "@/api/queryKeys";
import { studioKeys, listStudioItems } from "@/studio/client";
import { deliverUserMessage } from "@/lib/messageDelivery";
import { AssistantComposerAvatar } from "@/components/assistant/AssistantAvatar";
import { ChatColumn } from "@/components/ChatColumn";
import { AgentDialog } from "@/components/settings/AgentSettings";
import { ChatWelcome, ChatWelcomePrompt } from "@/components/ChatWelcome";
import { ComposerAddButton } from "@/components/ComposerAddMenu";
import { ComposerSeasonalDecor } from "@/components/ComposerSeasonalDecor";
import {
  composerSendButtonClassName,
  composerShellClassName,
} from "@/components/composerControlStyles";
import { buildComposerMentionReferences } from "@/components/composerMentionData";
import { usePluginCatalog } from "@/hooks/usePluginCatalog";
import { ComposerMentionMenu } from "@/components/ComposerMentionMenu";
import { useComposerMentions } from "@/components/useComposerMentions";
import { useSessionMentionReferences } from "@/hooks/useSessionMentionReferences";
import { ImageLightbox, type ImageLightboxItem } from "@/components/ImageLightbox";
import { ModelReasoningPicker } from "@/components/ModelReasoningPicker";
import { AudioControlButtons, AudioRuntimeInstallDialog, audioAPIErrorMessage } from "@/components/SessionAudioControls";
import { modelSelectionKey, type ResolvedModelSelection } from "@/lib/modelSelection";
import { ProviderProfileEditorDialog } from "@/components/ProviderProfileEditorDialog";
import { ProviderCustomCard, ProviderPresetCreateDialog, ProviderPresetGrid } from "@/components/ProviderPresetCreateDialog";
import type { ApprovalMode, ApprovalModel, ExecutionModel } from "@/contracts/api";
import { DraftProjectName, ApprovalModePicker, SessionApprovalPicker } from "@/components/ProjectComposerControls";
import { resolveReasoningEffortForSelection } from "@/lib/reasoningEffort";
import { AppTooltip } from "@/components/AppTooltip";
import { agentSetupClientNames, ExternalAgentsDialog } from "@/components/session-rail/ExternalAgentsDialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useComposerSelectionGuard } from "@/hooks/useComposerSelectionGuard";
import { useImeCompositionGuard } from "@/hooks/useImeCompositionGuard";
import { useSessionEvents } from "@/hooks/useSessionEvents";
import { useResolvedModelSelection } from "@/hooks/useResolvedModelSelection";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { codexProfileID, isACPAgent, isStandardACP, resolveCatalogModel } from "@/lib/modelCatalog";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useI18n } from "@/i18n";
import { createPastedTextAttachmentFile, shouldAttachPastedText } from "@/lib/clipboardTextAttachment";
import { desktopBridge, openExternalURL } from "@/lib/desktopBridge";
import { createAttachmentUploads } from "@/lib/attachmentUploads";
import { ComposerAttachmentChip, LocalFolderChip, composerAttachmentImageSource, isImageAttachmentLike, revokeAttachmentPreview } from "@/components/ComposerAttachments";
import { newClientID } from "@/lib/id";
import { deleteSessionAndDrafts } from "@/lib/deleteSessionAndDrafts";
import {
  createLocalFolderPath,
  dataTransferHasFiles,
  droppedLocalItemsFromDataTransfer,
  pickLocalFolderPaths,
} from "@/lib/localFolders";
import type { AppSearch } from "@/lib/route";
import { fetchStarterPromptCatalog, localizeStarterPrompts, STARTER_PROMPTS_CACHE_TTL_MS } from "@/lib/starterPrompts";
import { getSubmitFailure } from "@/lib/submitFailure";
import { buildDraftSubmitParts, orderedDraftItems } from "@/lib/submitParts";
import { bundledCatalog, fetchUserMessageCatalog, localizeUserMessage, USER_MESSAGES_STALE_TIME_MS } from "@/lib/userMessages";
import { cn } from "@/lib/utils";
import { audioInputMutationKey, changeAudioInput } from "@/lib/audioInput";
import { useAutomaticTranscription } from "@/hooks/useAutomaticTranscription";
import { voiceRuntimeBlockMessageKey } from "@/lib/voiceRuntime";
import { getOrderedProviderPresets, type ProviderPreset } from "@/provider/presets";
import { widgetDraftKey, defaultDraftKey, emptyDraftContent, useDraftStore, type DraftModelValue, type DraftSubmission } from "@/state/draftStore";
import { isNewWidgetDraftTarget } from "@/studio/templates";
import { useOverlayStore } from "@/state/overlayStore";
import { useReasoningEffortPreferenceStore } from "@/state/reasoningEffortPreferenceStore";

const draftSchema = z.object({
  text: z.string(),
});

type DraftValue = z.infer<typeof draftSchema>;
type QuickSubmit = { id: number; text: string };

const draftAttachmentSessionID = "draft";
const emptyDraftModel: DraftModelValue = {};

export function draftModelStatus(catalog: ReturnType<typeof useModelCatalog>, value: DraftModelValue) {
  const acpAgent = isACPAgent(value.provider);
  if (catalog.remoteAgents && isStandardACP(value.provider) && !catalog.isSuccess) return "pending";
  if (acpAgent && !catalog.remoteAgents) {
    if (catalog.agentProfiles.isPending || catalog.agentProfiles.isError) return "pending";
    if (!catalog.agentProfiles.data.agents.some(profile => profile.id === value.provider && profile.enabled)) return "unavailable";
  }
  if (!acpAgent && value.provider !== codexProfileID && !catalog.isSuccess) return "pending";
  if (resolveCatalogModel(catalog.profiles, value)) return "available";
  if (acpAgent && catalog.selectedACP && (!catalog.selectedACP.isSuccess || catalog.selectedACP.isFetching)) return "pending";
  if (value.provider === codexProfileID && (!catalog.codex.account.isSuccess ||
    (catalog.codex.active?.planEnabled && !catalog.codex.models.isSuccess))) return "pending";
  return "unavailable";
}

function canCreateExternalAgentSession(
  capabilities: { configuration: boolean; sessionManagement: boolean },
  widgetDraft?: string,
) {
  return capabilities.configuration && !widgetDraft && capabilities.sessionManagement && Boolean(desktopBridge()?.widgetMCP?.config);
}

type DraftApprovalProps = {
  approvalMode: ApprovalMode;
  approvalModel?: ApprovalModel;
  onApprovalModeChange: (value: ApprovalMode) => void;
  onApprovalModelChange: (model?: ApprovalModel) => void;
};

export function DraftConversation({ token, projectID, widgetDraft, assistantSetup, onAgentSessionCreated, ...approval }: DraftApprovalProps & {
  token: string; projectID?: string; widgetDraft?: string;
  assistantSetup?: { title: string; appearance: AssistantAppearance };
  onAgentSessionCreated?: (id: string) => void;
}) {
  const { locale, t } = useI18n();
  const capabilities = useClientCapabilities();
  const draftKey = widgetDraft ? widgetDraftKey(widgetDraft) : defaultDraftKey;
  const [addingAgent, setAddingAgent] = useState(false);
  const [quickSubmit, setQuickSubmit] = useState<QuickSubmit | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<DroppedFilesBatch | null>(null);
  const modelValue = useDraftStore(state => state.drafts[draftKey]?.codexModel ?? state.model);
  const setModelValue = useCallback((value: DraftModelValue) => useDraftStore.getState().setModel(value, draftKey), [draftKey]);
  const droppedFilesNonceRef = useRef(0);
  const providersQuery = useModelCatalog(token, true, false, modelValue);
  const starterPromptsQuery = useQuery({
    queryKey: queryKeys.starterPrompts(),
    queryFn: () => fetchStarterPromptCatalog(),
    retry: false,
    staleTime: STARTER_PROMPTS_CACHE_TTL_MS,
    enabled: capabilities.configuration,
  });
  const userMessagesQuery = useQuery({
    queryKey: queryKeys.userMessages(),
    queryFn: () => fetchUserMessageCatalog(),
    retry: false,
    staleTime: USER_MESSAGES_STALE_TIME_MS,
    enabled: capabilities.configuration,
  });
  const profiles = providersQuery.profiles;
  const hasConfiguredModel = profiles.some((profile) => profile.models.some((model) => model.id));
  const modelStatus = draftModelStatus(providersQuery, modelValue);
  const draftModelIsValid = modelStatus === "available";
  const switchingAccount = useIsMutating({ mutationKey: ["draft-model-settings", draftKey], exact: true }) > 0;
  const composerModelValue = draftModelIsValid ? modelValue : emptyDraftModel;
  const catalogLoading = modelValue.provider === codexProfileID
    ? providersQuery.codex.account.isFetching || providersQuery.codex.models.isFetching
    : modelValue.provider?.startsWith("local_agent:")
      ? providersQuery.agentProfiles.isLoading || !!providersQuery.selectedACP?.isFetching || (isStandardACP(modelValue.provider) && providersQuery.isLoading)
      : providersQuery.isPending;
  const showPresetSetup = capabilities.configuration && providersQuery.isSuccess && !hasConfiguredModel &&
    !providersQuery.hasAgent && !providersQuery.agentProfiles.isLoading;
  const assistantAppearance = showPresetSetup ? assistantSetup?.appearance : undefined;
  const externalAgentAvailable = canCreateExternalAgentSession(capabilities, widgetDraft);
  const userMessagesPending = capabilities.configuration && userMessagesQuery.isPending;
  const starterPrompts = useMemo(
    () => localizeStarterPrompts(starterPromptsQuery.data?.items || [], locale),
    [locale, starterPromptsQuery.data?.items],
  );
  const userMessage = useMemo(
    () => capabilities.configuration
      ? userMessagesQuery.data ? localizeUserMessage(userMessagesQuery.data, locale, "draft") : null
      : localizeUserMessage(bundledCatalog, locale, "draft"),
    [capabilities.configuration, locale, userMessagesQuery.data],
  );
  const resetDragState = useCallback(() => {
    setDragActive(false);
  }, []);

  useEffect(() => {
    window.addEventListener("dragend", resetDragState);
    window.addEventListener("drop", resetDragState);
    window.addEventListener("blur", resetDragState);
    return () => {
      window.removeEventListener("dragend", resetDragState);
      window.removeEventListener("drop", resetDragState);
      window.removeEventListener("blur", resetDragState);
    };
  }, [resetDragState]);

  const handleDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setDragActive(true);
  }, []);

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDragActive(true);
  }, []);

  const handleDragLeave = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!dataTransferHasFiles(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const nextTarget = event.relatedTarget;
      if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) {
        return;
      }
      resetDragState();
    },
    [resetDragState],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!dataTransferHasFiles(event.dataTransfer)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      resetDragState();
      const dropped = droppedLocalItemsFromDataTransfer(event.dataTransfer);
      if (dropped.files.length > 0 || dropped.folderPaths.length > 0 || dropped.folderPathUnavailable) {
        droppedFilesNonceRef.current += 1;
        setDroppedFiles({ ...dropped, nonce: droppedFilesNonceRef.current });
      }
    },
    [resetDragState],
  );

  useEffect(() => {
    if (modelStatus === "unavailable" && (modelValue.provider || modelValue.model)) {
      setModelValue(emptyDraftModel);
    }
  }, [modelStatus, modelValue.model, modelValue.provider, setModelValue]);

  if (providersQuery.isPending && !hasConfiguredModel) {
    return <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden" />;
  }

  const title = showPresetSetup
    ? assistantSetup?.title ?? t(externalAgentAvailable ? "session.create" : "draft.setupTitle")
    : widgetDraft ? t(isNewWidgetDraftTarget(widgetDraft) ? "studio.createWithAI" : "studio.continueTitle")
    : userMessage?.title || t("draft.title");
  const description = showPresetSetup
    ? !externalAgentAvailable && t("draft.setupDescription")
    : !widgetDraft && (userMessage?.subtitle || userMessage?.link) ? (
      <span data-user-message-id={userMessage.id}>
        {userMessage.subtitle}
        {userMessage.link && (
          <>
            {userMessage.subtitle ? " " : null}
            <a
              className="text-foreground/75 underline decoration-border underline-offset-4 hover:text-foreground"
              href={userMessage.link.url}
              rel="noreferrer noopener"
              target="_blank"
              onClick={(event) => {
                event.preventDefault();
                void openExternalURL(event.currentTarget.href);
              }}
            >
              {userMessage.link.label}
            </a>
          </>
        )}
      </span>
    ) : null;

  return (
    <div
      className="pudding-draft-stage relative flex min-h-0 flex-1 flex-col overflow-hidden [&.file-drop-target-active_.pudding-drop-overlay]:opacity-100"
      data-assistant-appearance={assistantAppearance ? "" : undefined}
      data-file-drop-target={showPresetSetup ? undefined : ""}
      data-pudding-drop-target={showPresetSetup ? undefined : "draft"}
      onDragEnter={showPresetSetup ? undefined : handleDragEnter}
      onDragLeave={showPresetSetup ? undefined : handleDragLeave}
      onDragOver={showPresetSetup ? undefined : handleDragOver}
      onDrop={showPresetSetup ? undefined : handleDrop}
    >
      <ChatWelcome heading="h1" title={title} loading={!showPresetSetup && userMessagesPending} description={description}>
        {capabilities.configuration && !widgetDraft && !showPresetSetup && (starterPromptsQuery.isPending || starterPrompts.length > 0) ? (
          <div aria-busy={starterPromptsQuery.isPending} className="mt-6 flex flex-wrap justify-center gap-2">
            {starterPromptsQuery.isPending ? (
              <>
                <Skeleton aria-hidden="true" className="h-7 w-44 rounded-full" />
                <Skeleton aria-hidden="true" className="h-7 w-36 rounded-full" />
                <Skeleton aria-hidden="true" className="h-7 w-52 rounded-full" />
              </>
            ) : starterPrompts.map((item, index) => (
              <ChatWelcomePrompt key={item.id} onClick={() => setQuickSubmit({ id: Date.now() + index, text: item.prompt })}>
                {item.label}
              </ChatWelcomePrompt>
            ))}
          </div>
        ) : null}
        <div className={showPresetSetup
          ? "mt-5 grid grid-cols-1 gap-2 empty:hidden @2xl:grid-cols-2"
          : "mt-8 flex flex-col items-center gap-2 empty:hidden"}>
          {showPresetSetup && capabilities.nativeActions && !widgetDraft && (
            <DraftAgentCard action="add-local-agent" icon={Bot} label={t("agents.add")} hint={t("agents.draftHint")}
              onClick={() => setAddingAgent(true)} />
          )}
          {externalAgentAvailable && onAgentSessionCreated && (
            <NewAgentSessionButton
              token={token}
              projectID={projectID}
              approvalMode={approval.approvalMode}
              approvalModel={approval.approvalModel}
              modelValue={composerModelValue}
              loading={switchingAccount || (modelStatus === "pending" && catalogLoading)}
              showPresetSetup={showPresetSetup}
              onCreated={onAgentSessionCreated}
            />
          )}
        </div>
        {addingAgent && <AgentDialog token={token} agents={providersQuery.agentProfiles.data?.agents ?? []} onClose={() => setAddingAgent(false)}
          onCreated={(provider, model) => setModelValue({ provider, model })} />}
        {capabilities.configuration ? (
          <DraftPresetSetup
            visible={showPresetSetup}
            profiles={profiles.flatMap(profile => profile.configuration ? [profile.configuration] : [])}
            presets={getOrderedProviderPresets(locale)}
            token={token}
            onCreated={(profile, model) => {
              setModelValue({ provider: profile.id, model });
            }}
          />
        ) : null}
      </ChatWelcome>
      {(!showPresetSetup || !widgetDraft) && (
        <DraftComposer
          {...approval}
          key={draftKey}
          draftKey={draftKey}
          widgetDraft={widgetDraft}
          droppedFiles={droppedFiles}
          quickSubmit={quickSubmit}
          projectID={projectID}
          token={token}
          needsModelSetup={showPresetSetup}
          assistantAppearance={assistantAppearance}
          modelReady={draftModelIsValid && !switchingAccount}
          modelValue={providersQuery.pendingSelection ? modelValue : composerModelValue}
          onModelValueChange={setModelValue}
        />
      )}
      {!showPresetSetup ? <DraftDropOverlay active={dragActive} /> : null}
    </div>
  );
}

function executionModelChanged(saved?: ExecutionModel, requested?: ExecutionModel) {
  if (!requested) return false;
  if (!saved || saved.disabled !== requested.disabled) return true;
  if (!("provider" in requested)) return "provider" in saved;
  // A legacy draft can omit the account that Core pinned on creation.
  return !("provider" in saved) || saved.provider !== requested.provider || saved.model !== requested.model
    || saved.reasoningEffort !== requested.reasoningEffort
    || (!!requested.codexAccountID && saved.codexAccountID !== requested.codexAccountID);
}

export async function submitDraftConversation({
  draftKey, submission, token, queryClient, navigate,
}: {
  draftKey: string;
  submission: DraftSubmission;
  token: string;
  queryClient: ReturnType<typeof useQueryClient>;
  navigate: ReturnType<typeof useNavigate>;
}) {
  const { clientRequestID, clientMessageID, input } = submission;
  const { provider, model, codexAccountID, projectID, widgetDraft, title, reasoningEffort, text, parts } = input;
  if (!provider || !model) throw new APIError(400, "no_model");
  // Creation retries resolve to the current canonical session, including when
  // the first response was lost. Never delete it to roll back a transport error.
  let created = await createSession(token, {
    clientRequestID, title, provider, model, codexAccountID, projectID, executionModel: input.executionModel,
    approvalMode: input.approvalMode, approvalModel: input.approvalModel,
  });
  cacheCreatedSession(queryClient, created);
  const modelChanged = created.provider !== provider || created.model !== model || (codexAccountID && created.codexAccountID !== codexAccountID) || (created.reasoningEffort || "") !== reasoningEffort;
  const approvalChanged = input.approvalMode !== undefined && input.approvalMode !== created.approvalMode;
  // A mode-only retry must leave the desktop's AI reviewer intact.
  const reviewerChanged = input.approvalModel !== undefined && (
    input.approvalModel.enabled !== !!created.approvalModel?.enabled ||
    input.approvalModel.provider !== created.approvalModel?.provider ||
    input.approvalModel.model !== created.approvalModel?.model ||
    !!input.approvalModel.codexAccountID && input.approvalModel.codexAccountID !== created.approvalModel?.codexAccountID);
  const executionChanged = executionModelChanged(created.executionModel, input.executionModel);
  const localExecutor = input.executionModel && "provider" in input.executionModel && input.executionModel.provider.startsWith("local_agent:");
  const needsCodeMode = widgetDraft && created.activeMode !== "code";
  if (modelChanged || approvalChanged || reviewerChanged || needsCodeMode || executionChanged) {
    created = await updateSession(token, created.id, {
      ...(executionChanged ? { executionModel: input.executionModel } : {}),
      ...(modelChanged || (executionChanged && localExecutor) ? { provider, model, codexAccountID, reasoningEffort } : {}),
      ...(approvalChanged ? { approvalMode: input.approvalMode } : {}),
      ...(reviewerChanged ? { approvalModel: input.approvalModel } : {}),
      ...(needsCodeMode ? { activeMode: "code", modeLease: "session" } as const : {}),
    });
    cacheCreatedSession(queryClient, created);
  }
  const openCreatedSession = () => navigate({
    to: "/",
    search: (prev) => {
      const current = prev as AppSearch;
      if (current.session || current.view || current.project !== projectID || current.widgetDraft !== widgetDraft) return current;
      const next = { ...current, session: created.id };
      delete next.draft;
      delete next.widgetDraft;
      delete next.project;
      return next;
    },
    replace: true,
  });
  // Once a session exists, the outgoing message owns retries. Later edits on
  // the new-chat page and in the conversation are independent drafts.
  const remaining = useDraftStore.getState().acknowledgeSubmission(draftKey, submission);
  const sent = deliverUserMessage({
    token, queryClient, reasoningEffort: reasoningEffort || undefined,
    message: { sessionID: created.id, clientMessageID, status: "submitting", text, parts, createdAt: new Date().toISOString() },
  });
  if (remaining && !remaining.text && !remaining.attachments.length && !remaining.localFolders.length) {
    await openCreatedSession();
  }
  await sent;
  await Promise.all([queryKeys.turns(created.id), queryKeys.messages(created.id), queryKeys.projects()]
    .map(queryKey => queryClient.invalidateQueries({ queryKey })));
  return created;
}

function DraftAgentCard({ action, icon: Icon, label, hint, disabled, onClick }: {
  action: "add-local-agent" | "create-agent-session";
  icon: LucideIcon;
  label: string;
  hint: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button type="button" variant="outline" data-draft-action={action} aria-haspopup="dialog"
      aria-label={label} aria-description={hint} disabled={disabled} onClick={onClick}
      className="pudding-custom-radius h-auto min-w-0 justify-start gap-3 rounded-xl px-3 py-2.5 text-left whitespace-normal only:col-span-full">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted"><Icon className="size-4.5" /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-stretch">
        <span>{label}</span>
        <span className="text-xs font-normal text-balance text-muted-foreground">{hint}</span>
      </span>
      <ArrowRight className="text-muted-foreground" />
    </Button>
  );
}

function NewAgentSessionButton({ token, projectID, approvalMode, approvalModel, modelValue, loading, showPresetSetup, onCreated }: {
  approvalMode: ApprovalMode;
  approvalModel?: ApprovalModel;
  modelValue: DraftModelValue;
  loading: boolean;
  token: string;
  projectID?: string;
  showPresetSetup: boolean;
  onCreated: (id: string) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [request, setRequest] = useState<Parameters<typeof createSession>[1]>();

  function openSetup() {
    const input = { clientRequestID: newClientID(), projectID, approvalMode, approvalModel };
    const { provider, model } = modelValue;
    setRequest(provider && model
      ? { ...input, provider, model, codexAccountID: modelValue.codexAccountID }
      : { ...input, externalAgent: true });
  }

  return <>
    {showPresetSetup ? (
      <DraftAgentCard action="create-agent-session" icon={Cable} label={t("agent.connectExternal")} hint={t("agent.connectExternalHint")}
        disabled={loading} onClick={openSetup} />
    ) : (
      <>
        <Button type="button" variant="secondary" data-draft-action="create-agent-session" aria-haspopup="dialog"
          aria-label={t("agent.connectExternal")} disabled={loading} onClick={openSetup}
          className="h-auto min-h-9 max-w-full gap-2 rounded-full px-4 py-1.5 whitespace-normal">
          <Cable />{t("agent.connectExternal")}
        </Button>
        <span className="text-center text-xs text-muted-foreground">{agentSetupClientNames.join(t("agent.clientSeparator"))}</span>
      </>
    )}
    {request && <ExternalAgentsDialog
      token={token}
      createSession={async () => {
        const created = await createSession(token, request);
        cacheCreatedSession(client, created);
        client.setQueryData(queryKeys.session(created.id), created);
        void client.invalidateQueries({ queryKey: queryKeys.sessions(), exact: true });
        if (projectID) void client.invalidateQueries({ queryKey: queryKeys.projects() });
        return created.id;
      }}
      onClose={(sessionID) => {
        setRequest(undefined);
        if (sessionID) onCreated(sessionID);
      }}
    />}
  </>;
}

function DraftPresetSetup({
  visible,
  profiles,
  presets,
  token,
  onCreated,
}: {
  visible: boolean;
  profiles: ProviderProfile[];
  presets: ProviderPreset[];
  token: string;
  onCreated: (profile: ProviderProfile, model: string) => void;
}) {
  const [selected, setSelected] = useState<ProviderPreset | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const { t } = useI18n();

  return (
    <div className={visible ? "mt-6" : "hidden"}>
      {visible && <h2 className="mb-2 text-sm font-medium">{t("draft.modelProviders")}</h2>}
      {visible ? <ProviderPresetGrid className="pudding-draft-preset-grid" presets={presets} onSelect={setSelected}>
        <ProviderCustomCard onSelect={() => setCustomOpen(true)} />
      </ProviderPresetGrid> : null}
      {/* Keep the dialogs mounted when a save refreshes the model catalog. */}
      <ProviderPresetCreateDialog
        open={Boolean(selected)}
        preset={selected}
        profiles={profiles}
        token={token}
        onCreated={(profile, variant) => {
          const model = profile.models[0]?.id || variant.models[0]?.id || "";
          if (model) {
            onCreated(profile, model);
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setSelected(null);
          }
        }}
      />
      <ProviderProfileEditorDialog
        open={customOpen}
        profiles={profiles}
        token={token}
        onOpenChange={setCustomOpen}
        onSaved={(profile) => {
          const model = profile.models[0]?.id || "";
          if (model) {
            onCreated(profile, model);
          }
        }}
      />
    </div>
  );
}

function DraftComposer({
  approvalMode, onApprovalModeChange, approvalModel, onApprovalModelChange,
  draftKey,
  widgetDraft,
  droppedFiles,
  token,
  quickSubmit,
  projectID,
  needsModelSetup,
  assistantAppearance,
  modelReady,
  modelValue,
  onModelValueChange,
}: DraftApprovalProps & {
  draftKey: string;
  widgetDraft?: string;
  droppedFiles?: DroppedFilesBatch | null;
  token: string;
  quickSubmit: QuickSubmit | null;
  projectID?: string;
  needsModelSetup: boolean;
  assistantAppearance?: AssistantAppearance;
  modelReady: boolean;
  modelValue: DraftModelValue;
  onModelValueChange: (model: DraftModelValue) => void;
}) {
  const navigate = useNavigate({ from: "/" });
  const queryClient = useQueryClient();
  const { locale, t } = useI18n();
  const capabilities = useClientCapabilities();
  const inCall = useCallOwnsAudio();
  const draft = useDraftStore((state) => state.drafts[draftKey] || emptyDraftContent);
  const { text: draftText, attachments, localFolders, partOrder } = draft;
  const allowExecution = Boolean(projectID && !widgetDraft && capabilities.modelSettings);
  const executionModel = allowExecution ? draft.executionModel : undefined;
  const setExecutionModel = useDraftStore((state) => state.setExecutionModel);
  const setAttachments = useDraftStore((state) => state.setAttachments);
  const setLocalFolders = useDraftStore((state) => state.setLocalFolders);
  const setPartOrder = useDraftStore((state) => state.setPartOrder);
  const setText = useDraftStore((state) => state.setText);
  const setDraftAttachments = useCallback((update: Parameters<typeof setAttachments>[1]) => setAttachments(draftKey, update), [draftKey, setAttachments]);
  const setDraftLocalFolders = useCallback((update: Parameters<typeof setLocalFolders>[1]) => setLocalFolders(draftKey, update), [draftKey, setLocalFolders]);
  const setDraftPartOrder = useCallback((update: Parameters<typeof setPartOrder>[1]) => setPartOrder(draftKey, update), [draftKey, setPartOrder]);
  const setDraftText = useCallback((text: string) => setText(draftKey, text), [draftKey, setText]);
  const reasoningEffortByModel = useReasoningEffortPreferenceStore((state) => state.byModel);
  const setReasoningEffortForModel = useReasoningEffortPreferenceStore((state) => state.setForModel);
  const { selection: resolvedModel, displayModelKey, showRawInput, audioInputSupported } = useResolvedModelSelection(token, modelValue);
  const [attachmentPreviewIndex, setAttachmentPreviewIndex] = useState<number | null>(null);
  const [capturingPhoto, setCapturingPhoto] = useState(false);
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const [textFocused, setTextFocused] = useState(false);
  const [pickingAttachment, setPickingAttachment] = useState(false);
  const [pickingLocalFolder, setPickingLocalFolder] = useState(false);
  const [draftVoiceSelectedMode, setDraftVoiceSelectedMode] = useState<AudioInputMode>("transcribe");
  const [draftVoiceRuntimeDialogOpen, setDraftVoiceRuntimeDialogOpen] = useState(false);
  const [draftVoiceRuntimeMode, setDraftVoiceRuntimeMode] = useState<AudioInputMode>("transcribe");
  const [draftVoiceRuntimeChecking, setDraftVoiceRuntimeChecking] = useState(false);
  const [draftVoiceSession, setDraftVoiceSession] = useState<Session | null>(null);
  const mountedRef = useRef(true);
  const draftVoiceRevealedRef = useRef(false);
  const draftVoiceSessionRef = useRef<Session | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const quickSubmitIDRef = useRef<number | null>(null);
  const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const selectionGuardRef = useComposerSelectionGuard<HTMLDivElement>();
  const form = useForm<DraftValue>({
    resolver: zodResolver(draftSchema),
    defaultValues: { text: draftText },
  });
  useEffect(() => {
    // Store acknowledgement is the only success cleanup. Keep the mounted form
    // in sync without resetting newer typing, selection or IME composition.
    const text = useDraftStore.getState().drafts[draftKey]?.text || "";
    if (form.getValues("text") !== text) form.setValue("text", text, { shouldDirty: true });
  }, [draftKey, draftText, form]);
  const watchedText = form.watch("text");
  const uploadedAttachments = attachments.flatMap((item) => (item.status === "uploaded" && item.attachment ? [item.attachment] : []));
  const hasPendingAttachments = attachments.some((item) => item.status === "uploading");
  const hasFailedAttachments = attachments.some((item) => item.status === "error");
  const canSend = Boolean(watchedText.trim() || uploadedAttachments.length || localFolders.length) && !hasPendingAttachments && !hasFailedAttachments;
  const pluginsQuery = useQuery({
    queryKey: queryKeys.plugins(),
    queryFn: () => listPlugins(token),
    enabled: capabilities.configuration && hasAPIAuthentication(token),
    staleTime: 30_000,
  });
  const skillsQuery = useQuery({
    queryKey: queryKeys.skills(),
    queryFn: () => listSkills(token),
    enabled: capabilities.configuration && hasAPIAuthentication(token),
    staleTime: 30_000,
  });
  const catalogQuery = usePluginCatalog(token, capabilities.configuration && Boolean(pluginsQuery.data?.plugins.some((plugin) => plugin.source === "installed")));
  // @ 菜单里的Studio 内容与 Studio 页共用同一份列表缓存。
  const studioItemsQuery = useQuery({
    queryKey: studioKeys.all,
    queryFn: () => listStudioItems(token),
    enabled: capabilities.configuration && hasAPIAuthentication(token),
    staleTime: 30_000,
  });
  const sessionMentionsEnabled = capabilities.sessionManagement && hasAPIAuthentication(token);
  const sessionMentions = useSessionMentionReferences(token, sessionMentionsEnabled, undefined, projectID);
  const mentionReferences = useMemo(
    () => buildComposerMentionReferences({ plugins: pluginsQuery.data?.plugins ?? [], skills: skillsQuery.data?.skills ?? [], catalogPlugins: catalogQuery.data?.items, studioItems: studioItemsQuery.data?.items, includeSessions: sessionMentionsEnabled, locale, t, token }).filter(reference => capabilities.nativeActions || reference.actionID === "files"),
    [pluginsQuery.data?.plugins, skillsQuery.data?.skills, catalogQuery.data?.items, studioItemsQuery.data?.items, sessionMentionsEnabled, locale, t, token, capabilities.nativeActions],
  );
  const setComposerText = useCallback(
    (nextText: string) => {
      form.setValue("text", nextText, { shouldDirty: true });
      setDraftText(nextText);
      if (textAreaRef.current && textAreaRef.current.value !== nextText) {
        textAreaRef.current.value = nextText;
      }
    },
    [form, setDraftText],
  );
  const mentions = useComposerMentions({
    references: mentionReferences,
    sessionReferences: sessionMentionsEnabled ? sessionMentions.references : undefined,
    text: draftText,
    setText: setComposerText,
    textAreaRef,
    onAction: (actionID) => {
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
    },
  });
  const mentionMenuOpen = textFocused && mentions.open;
  const textField = form.register("text");
  const attachmentPreviewItems = useMemo(
    () =>
      attachments.flatMap((item): ImageLightboxItem[] => {
        const url = composerAttachmentImageSource(item, token);
        if (!url || !isImageAttachmentLike(item.attachment?.mime || item.file?.type, item.name)) {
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
  const reasoningEffort = displayModelKey ? reasoningEffortByModel[displayModelKey] || "" : "";
  const activeReasoningEffort = resolveReasoningEffortForSelection(resolvedModel, reasoningEffort);
  const draftVoiceSessionID = draftVoiceSession?.id;
  useSessionEvents(draftVoiceSessionID, token);
  const draftVoiceBindingsQuery = useQuery({
    queryKey: queryKeys.audioBindings(),
    queryFn: () => {
      if (!draftVoiceSessionID) {
        throw new APIError(400, "no_session");
      }
      return getAudioBindings(token, draftVoiceSessionID);
    },
    enabled: capabilities.voice && Boolean(hasAPIAuthentication(token) && draftVoiceSessionID),
    staleTime: 30_000,
  });
  const draftVoiceBindings = draftVoiceBindingsQuery.data?.bindings;
  const draftVoiceInputActive = Boolean(draftVoiceSessionID && draftVoiceBindings?.inputOwner === draftVoiceSessionID);
  const draftVoiceActiveMode: AudioInputMode = draftVoiceInputActive && draftVoiceBindings?.inputMode === "raw" ? "raw" : "transcribe";
  const draftVoiceInputLevel =
    draftVoiceInputActive ? draftVoiceBindings?.inputLevel ?? 0 : 0;
  const draftVoiceHasInput = useOverlayStore((state) => {
    if (!draftVoiceSessionID) {
      return false;
    }
    return Boolean(
      state.runningTurns[draftVoiceSessionID] ||
        state.turnPhases[draftVoiceSessionID] ||
        (state.pendingUsers[draftVoiceSessionID] || []).length,
    );
  });
  const setDraftReasoningEffort = useCallback(
    (selection: ResolvedModelSelection, value: string) => {
      setReasoningEffortForModel(modelSelectionKey(selection), value);
    },
    [setReasoningEffortForModel],
  );

  const cleanupDraftVoiceSession = useCallback(
    async (sessionID: string) => {
      // Deleting the hidden session releases its input in Core, including on
      // unmount. A separate failed stop must not block this lifecycle cleanup.
      await deleteSessionAndDrafts(token, sessionID);
      removeCachedSession(queryClient, sessionID);
      await queryClient.invalidateQueries({ queryKey: queryKeys.audioBindings() });
    },
    [queryClient, token],
  );

  const revealDraftVoiceSession = useCallback(
    async (created: Session) => {
      if (draftVoiceRevealedRef.current) {
        return;
      }
      draftVoiceRevealedRef.current = true;
      // The first spoken input consumes the model choice, but none of the typed draft.
      if (executionModel) setExecutionModel(draftKey, undefined);
      if (created.codexAccountID) onModelValueChange({ provider: created.provider, model: created.model });
      cacheCreatedSession(queryClient, created);
      await navigate({
        to: "/",
        search: (prev) => {
          const next = { ...(prev as AppSearch), session: created.id };
          delete next.draft;
          delete next.project;
          return next;
        },
        replace: true,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.sessions() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.projects() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.turns(created.id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.messages(created.id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.queuedInputs(created.id) }),
      ]);
    },
    [draftKey, executionModel, navigate, onModelValueChange, queryClient, setExecutionModel],
  );

  const draftVoiceInputMutation = useMutation({
    mutationKey: audioInputMutationKey,
    retry: false,
    mutationFn: async ({ enabled, mode, onlyIfRaw }: { enabled: boolean; mode: AudioInputMode; onlyIfRaw?: boolean }) => {
      if (widgetDraft && enabled) throw new Error("Widget draft audio input is unavailable before submission");
      const current = draftVoiceSessionRef.current;
      if (!enabled) {
        if (!current) {
          return null;
        }
        if (draftVoiceInputActive) {
          await changeAudioInput(queryClient, token, { sessionID: current.id, enabled: false, mode });
        }
        await cleanupDraftVoiceSession(current.id);
        draftVoiceSessionRef.current = null;
        setDraftVoiceSession(null);
        return current;
      }
      if (!modelValue.provider || !modelValue.model) {
        throw new APIError(400, "no_model");
      }
      let created = current;
      if (!created) {
        created = await createSession(token, {
          title: "",
          provider: modelValue.provider,
          model: modelValue.model,
          codexAccountID: modelValue.codexAccountID,
          executionModel,
          projectID,
          approvalMode: capabilities.sessionApprovalMode ? approvalMode : undefined,
          approvalModel: capabilities.configuration ? approvalModel : undefined,
        });
        if (mountedRef.current && activeReasoningEffort) {
          try {
            created = await updateSession(token, created.id, { reasoningEffort: activeReasoningEffort });
          } catch (error) {
            // No microphone request has been sent and the draft doesn't own this session yet.
            await cleanupDraftVoiceSession(created.id);
            throw error;
          }
        }
        // The draft may have closed before its hidden session was available to clean up.
        if (!mountedRef.current) {
          await cleanupDraftVoiceSession(created.id);
          return null;
        }
        draftVoiceRevealedRef.current = false;
        draftVoiceSessionRef.current = created;
        setDraftVoiceSession(created);
      }
      await changeAudioInput(queryClient, token, { sessionID: created.id, enabled: true, mode, onlyIfRaw });
      return created;
    },
    onError: (error, change) => {
      // Keep the draft session after an unconfirmed change. A lost response may
      // still have bound its microphone; the refreshed daemon snapshot decides.
      const failure = getSubmitFailure(error, {
        noModel: t("composer.noModel"),
        providerConfig: t("composer.providerConfig"),
        submitFailed: t("voice.inputFailed"),
        turnRunning: t("composer.turnRunning"),
        steerBlocked: t("composer.steerBlocked"),
      });
      toast.error(change.onlyIfRaw ? t("voice.autoTranscribeFailed") : audioAPIErrorMessage(error, failure.message, t), { position: "top-center" });
    },
  });
  const draftVoiceBusy = draftVoiceRuntimeChecking || draftVoiceInputMutation.isPending;
  const automaticDraftVoice = useAutomaticTranscription({ sessionID: draftVoiceSessionID, bindings: draftVoiceBindings, audioInputSupported,
    onSwitch: () => draftVoiceInputMutation.mutate({ enabled: true, mode: "transcribe", onlyIfRaw: true }),
  });
  const draftVoiceDisplayMode: AudioInputMode =
    draftVoiceInputMutation.isPending && draftVoiceInputMutation.variables?.enabled === true
      ? draftVoiceInputMutation.variables.mode
      : draftVoiceInputActive && draftVoiceBindings?.inputMode
        ? draftVoiceActiveMode
        : draftVoiceSelectedMode;
  const openDraftVoiceInput = useCallback(async (mode: AudioInputMode) => {
    setDraftVoiceRuntimeChecking(true);
    try {
      const status = await queryClient.fetchQuery({
        queryKey: queryKeys.audioRuntime(),
        queryFn: () => getAudioRuntime(token),
        staleTime: 0,
      });
      if (!mountedRef.current) return;
      queryClient.setQueryData(queryKeys.audioRuntime(), status);
      const blockMessage = voiceRuntimeBlockMessageKey(status);
      if (blockMessage) {
        toast.error(t(blockMessage));
        return;
      }
      if (!status.installed) {
        setDraftVoiceRuntimeMode(mode);
        setDraftVoiceRuntimeDialogOpen(true);
        return;
      }
      draftVoiceInputMutation.mutate({ enabled: true, mode });
    } catch (error) {
      toast.error(audioAPIErrorMessage(error, t("voice.inputFailed"), t));
    } finally {
      setDraftVoiceRuntimeChecking(false);
    }
  }, [draftVoiceInputMutation, queryClient, t, token]);
  const handleDraftVoiceInputModeClick = useCallback((mode: AudioInputMode) => {
    if (automaticDraftVoice.pending) return;
    const currentlyActive = draftVoiceInputActive;
    if (!currentlyActive && !modelReady) {
      toast.error(t("composer.noModel"));
      return;
    }
    const currentMode = draftVoiceInputActive && draftVoiceBindings?.inputMode ? draftVoiceActiveMode : draftVoiceSelectedMode;
    setDraftVoiceSelectedMode(mode);
    if (currentlyActive) {
      const enabled = currentMode !== mode;
      draftVoiceInputMutation.mutate({ enabled, mode });
      return;
    }
    void openDraftVoiceInput(mode);
  }, [automaticDraftVoice.pending, draftVoiceInputActive, draftVoiceActiveMode, draftVoiceBindings?.inputMode, draftVoiceInputMutation, draftVoiceSelectedMode, modelReady, openDraftVoiceInput, t]);
  useEffect(() => {
    if (
      !draftVoiceInputActive ||
      !draftVoiceBindings ||
      draftVoiceBindings.inputOwner !== draftVoiceSessionID ||
      !draftVoiceBindings.inputMode ||
      draftVoiceInputMutation.isPending
    ) {
      return;
    }
    setDraftVoiceSelectedMode(draftVoiceActiveMode);
  }, [
    draftVoiceActiveMode,
    draftVoiceBindings?.inputMode,
    draftVoiceBindings?.inputOwner,
    draftVoiceInputActive,
    draftVoiceInputMutation.isPending,
    draftVoiceSessionID,
  ]);
  useEffect(() => {
    if (audioInputSupported !== false || draftVoiceSelectedMode === "transcribe") {
      return;
    }
    setDraftVoiceSelectedMode("transcribe");
  }, [audioInputSupported, draftVoiceSelectedMode]);
  const sendEnabled = canSend && modelReady && !mentionMenuOpen && !draftVoiceInputMutation.isPending;

  const focusTextarea = useCallback(() => {
    window.requestAnimationFrame(() => {
      textAreaRef.current?.focus({ preventScroll: true });
    });
  }, []);
  const ime = useImeCompositionGuard();

  const { addFiles, retryAttachment } = useMemo(() => createAttachmentUploads({
    token, sessionID: draftAttachmentSessionID,
    setAttachments: setDraftAttachments,
    setPartOrder: setDraftPartOrder,
    onError: (item) => toast.error(`${item.name}: ${t(item.errorKey || "composer.uploadFailed")}`, { position: "top-center" }),
  }), [setDraftAttachments, setDraftPartOrder, t, token]);

  const removeAttachment = useCallback((id: string) => {
    setDraftAttachments((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed) {
        revokeAttachmentPreview(removed);
      }
      return current.filter((item) => item.id !== id);
    });
    setDraftPartOrder((current) => current.filter((item) => item.type !== "attachment" || item.id !== id));
  }, [setDraftAttachments, setDraftPartOrder]);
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
    setDraftAttachments((current) => [...current, ...items]);
    setDraftPartOrder((current) => [...current, ...items.map((item) => ({ type: "attachment" as const, id: item.id }))]);
  }, [setDraftAttachments, setDraftPartOrder]);
  const captureScreenshot = useCallback(async () => {
    if (capturingScreenshot) {
      return;
    }
    setCapturingScreenshot(true);
    try {
      addUploadedAttachments(await captureDesktopScreenshot(token, draftAttachmentSessionID));
      window.requestAnimationFrame(() => textAreaRef.current?.focus({ preventScroll: true }));
    } catch (error) {
      if (error instanceof APIError && error.code === "screenshot_cancelled") {
        return;
      }
      toast.error(t("composer.screenshotFailed"));
    } finally {
      setCapturingScreenshot(false);
    }
  }, [addUploadedAttachments, capturingScreenshot, t, token]);
  const capturePhoto = useCallback(async () => {
    if (capturingPhoto) {
      return;
    }
    setCapturingPhoto(true);
    try {
      addUploadedAttachments([await captureDesktopPhoto(token, draftAttachmentSessionID)]);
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
  }, [addUploadedAttachments, capturingPhoto, t, token]);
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
    setDraftLocalFolders((current) => {
      const currentPaths = new Set(current.map((folder) => folder.path));
      return [...current, ...nextFolders.filter((folder) => !currentPaths.has(folder.path))];
    });
    setDraftPartOrder((current) => [...current, ...nextFolders.map((folder) => ({ type: "local_folder" as const, id: folder.id }))]);
  }, [localFolders, setDraftLocalFolders, setDraftPartOrder]);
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
    setDraftLocalFolders((current) => current.filter((folder) => folder.id !== id));
    setDraftPartOrder((current) => current.filter((item) => item.type !== "local_folder" || item.id !== id));
  }, [setDraftLocalFolders, setDraftPartOrder]);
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
  const openMentionMenuFromButton = useCallback(() => {
    setTextFocused(true);
    mentions.openManual();
  }, [mentions]);

  useComposerDrop({ droppedFiles, addFiles, addUploadedAttachments, addLocalFolderPaths, focusTextarea });

  useEffect(() => {
    if (attachmentPreviewIndex !== null && attachmentPreviewIndex >= attachmentPreviewItems.length) {
      setAttachmentPreviewIndex(null);
    }
  }, [attachmentPreviewIndex, attachmentPreviewItems.length]);

  useEffect(() => {
    if (resolvedModel && reasoningEffort !== activeReasoningEffort) {
      setDraftReasoningEffort(resolvedModel, activeReasoningEffort);
    }
  }, [reasoningEffort, activeReasoningEffort, resolvedModel, setDraftReasoningEffort]);

  useEffect(() => {
    draftVoiceSessionRef.current = draftVoiceSession;
  }, [draftVoiceSession]);

  useEffect(() => {
    if (!draftVoiceSession || !draftVoiceHasInput) {
      return;
    }
    void revealDraftVoiceSession(draftVoiceSession);
  }, [draftVoiceHasInput, draftVoiceSession, revealDraftVoiceSession]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const current = draftVoiceSessionRef.current;
      if (!current || draftVoiceRevealedRef.current) {
        return;
      }
      void cleanupDraftVoiceSession(current.id).catch(() => undefined);
    };
  }, [cleanupDraftVoiceSession]);

  const submitPending = useIsMutating({ mutationKey: ["draft-submit", draftKey] }) > 0;
  const submitMutation = useMutation({
    mutationKey: ["draft-submit", draftKey],
    retry: false,
    mutationFn: (submission: DraftSubmission) => submitDraftConversation({ draftKey, submission, token, queryClient, navigate }),
    onError: (error) => {
      const failure = getSubmitFailure(error, {
        noModel: t("composer.noModel"),
        providerConfig: t("composer.providerConfig"),
        submitFailed: t("composer.submitFailed"),
        turnRunning: t("composer.turnRunning"),
        steerBlocked: t("composer.steerBlocked"),
      });
      // Toasts remain visible if the user navigates away while the request runs.
      toast.error(error instanceof APIError && error.status < 500 ? failure.message : t("composer.firstSubmitUnconfirmed"), { position: "top-center" });
    },
  });

  const submitText = useCallback(
    (raw: string) => {
      const text = raw.trim();
      const attachmentItemsToSubmit = attachments.filter((item) => item.status === "uploaded" && item.attachment);
      const attachmentsToSubmit = attachmentItemsToSubmit.flatMap((item) => (item.attachment ? [item.attachment] : []));
      const localFoldersToSubmit = localFolders;
      const hasUnreadyAttachments = attachments.some((item) => item.status !== "uploaded");
      if ((!text && attachmentsToSubmit.length === 0 && localFoldersToSubmit.length === 0) || !modelReady || submitPending || hasUnreadyAttachments) {
        return;
      }
      const submission = useDraftStore.getState().prepareSubmission(draftKey, {
        text, parts: buildDraftSubmitParts(text, attachmentItemsToSubmit, localFoldersToSubmit, partOrder),
        provider: modelValue.provider!, model: modelValue.model!, codexAccountID: modelValue.codexAccountID, projectID, widgetDraft,
        executionModel,
        approvalMode: capabilities.sessionApprovalMode ? approvalMode : undefined,
        approvalModel: capabilities.configuration ? approvalModel : undefined,
        reasoningEffort: activeReasoningEffort,
        title: widgetDraft ? t(isNewWidgetDraftTarget(widgetDraft) ? "studio.newTitle" : "studio.editDraftTitle") : "",
      });
      submitMutation.mutate(submission);
    },
    [approvalMode, approvalModel, capabilities.sessionApprovalMode, capabilities.configuration, activeReasoningEffort, attachments, draftKey, executionModel, localFolders, modelReady, modelValue, partOrder, projectID, submitMutation, submitPending, t, widgetDraft],
  );

  useEffect(() => {
    if (!quickSubmit) {
      return;
    }
    if (quickSubmitIDRef.current === quickSubmit.id) {
      return;
    }
    quickSubmitIDRef.current = quickSubmit.id;
    form.setValue("text", quickSubmit.text);
    setDraftText(quickSubmit.text);
    submitText(quickSubmit.text);
  }, [form, quickSubmit, setDraftText, submitText]);

  const submitDraft = (value: DraftValue) => submitText(value.text);
  const setTextAreaRef = (node: HTMLTextAreaElement | null) => {
    textAreaRef.current = node;
    textField.ref(node);
  };
  const handleTextBlur = (event: FocusEvent<HTMLTextAreaElement>) => {
    textField.onBlur(event);
    if (mentions.menuRef.current?.contains(event.relatedTarget as Node | null)) return;
    mentions.close();
    setTextFocused(false);
  };
  const handleTextFocus = () => {
    setTextFocused(true);
    if (textAreaRef.current) {
      mentions.notifyCursor(textAreaRef.current.selectionStart);
    }
  };
  const handleTextCursorUpdate = (event: { currentTarget: HTMLTextAreaElement }) => {
    mentions.notifyCursor(event.currentTarget.selectionStart);
  };
  const handleTextChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    const previousText = form.getValues("text");
    const nextText = event.currentTarget.value;
    void textField.onChange(event);
    setDraftText(nextText);
    mentions.notifyChange(nextText, previousText, event.currentTarget.selectionStart);
    setTextFocused(true);
  };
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
    addFiles([createPastedTextAttachmentFile(text)], { origin: "temp" });
  };
  const handleTextKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "@" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      mentions.notifyCursor(event.currentTarget.selectionStart + 1);
    }
    if (mentions.onKeyDown(event)) {
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      if (ime.isComposing(event)) {
        return;
      }
      event.preventDefault();
      if (sendEnabled && !submitPending) {
        void form.handleSubmit(submitDraft)();
      }
    }
  };

  return (
    <>
      <form className="relative shrink-0 pb-4" onSubmit={form.handleSubmit(submitDraft)}>
        <ChatColumn>
          <div ref={selectionGuardRef} className="relative">
            {mentionMenuOpen ? (
              <ComposerMentionMenu
                references={mentions.filtered}
                selectedIndex={mentions.activeIndex}
                onHover={mentions.setActiveIndex}
                onSelect={mentions.select}
                navigation={mentions}
                sessionMentions={sessionMentionsEnabled ? sessionMentions : undefined}
              />
            ) : null}
            <div
              className={cn(
                composerShellClassName,
                draftVoiceInputActive && "is-mic-active",
              )}
            >
            <ComposerSeasonalDecor />
            <input
              ref={fileInputRef}
              className="sr-only"
              accept="image/*,audio/*,text/*,application/pdf,.txt,.md,.csv,.json,.xml,.yaml,.yml"
              multiple
              tabIndex={-1}
              type="file"
              onChange={handleAttachmentInputChange}
            />
            {attachments.length > 0 || localFolders.length > 0 ? (
              <div className="relative flex flex-wrap gap-2 px-3 pt-3">
                {orderedDraftItems(attachments, localFolders, partOrder).map((orderedItem) =>
                  orderedItem.type === "attachment" ? (
                    <ComposerAttachmentChip
                      key={`attachment:${orderedItem.item.id}`}
                      item={orderedItem.item}
                      locked={submitPending}
                      previewIndex={attachmentPreviewIndexByID.get(orderedItem.item.id)}
                      removeLabel={t("composer.removeAttachment")}
                      token={token}
                      onPreview={setAttachmentPreviewIndex}
                      onRevealSource={revealLocalPath}
                      onRemove={() => removeAttachment(orderedItem.item.id)}
                      onRetry={() => retryAttachment(orderedItem.item.id)}
                    />
                  ) : (
                    <LocalFolderChip
                      key={`folder:${orderedItem.item.id}`}
                      folder={orderedItem.item}
                      label={t("composer.folderLabel")}
                      removeLabel={t("composer.removeFolder")}
                      onReveal={() => revealLocalPath(orderedItem.item.path)}
                      onRemove={() => removeLocalFolder(orderedItem.item.id)}
                    />
                  ),
                )}
              </div>
            ) : null}
            <div className="relative px-3 pt-3.5 pb-1.5">
              <Textarea
                autoFocus={capabilities.autoFocusComposer}
                data-composer-text-input="true"
                className="block max-h-[120px] min-h-6 resize-none overflow-y-auto rounded-none border-0 bg-transparent p-0 text-sm leading-5 shadow-none focus-visible:ring-0 dark:bg-transparent"
                placeholder={t("composer.messagePlaceholder")}
                rows={1}
                name={textField.name}
                ref={setTextAreaRef}
                onBlur={handleTextBlur}
                onChange={handleTextChange}
                onCompositionEnd={ime.onCompositionEnd}
                onCompositionStart={ime.onCompositionStart}
                onClick={handleTextCursorUpdate}
                onFocus={handleTextFocus}
                onKeyDown={handleTextKeyDown}
                onKeyUp={handleTextCursorUpdate}
                onMouseUp={handleTextCursorUpdate}
                onPaste={handleTextPaste}
                onSelect={handleTextCursorUpdate}
              />
            </div>
            <div className="relative flex min-w-0 items-center gap-1 px-1.5 pb-1.5">
              <ComposerAddButton
                active={textFocused && mentions.manualOpen}
                busy={capturingPhoto || capturingScreenshot || pickingAttachment || pickingLocalFolder}
                label={t("composer.addMenuTitle")}
                onClick={openMentionMenuFromButton}
              />
              {capabilities.configuration && projectID ? <DraftProjectName projectID={projectID} token={token} /> : null}
              {capabilities.sessionApprovalMode && (draftVoiceSession
                ? <SessionApprovalPicker session={draftVoiceSession} token={token} onSaved={updated => {
                    // A save can finish after the microphone stopped or the draft changed projects.
                    if (!mountedRef.current || draftVoiceSessionRef.current?.id !== updated.id) return;
                    setDraftVoiceSession(updated);
                    onApprovalModeChange(updated.approvalMode);
                    onApprovalModelChange(updated.approvalModel);
                  }} />
                : <ApprovalModePicker token={token} value={approvalMode} provider={modelValue.provider} model={modelValue.model} onChange={onApprovalModeChange}
                    approvalModel={approvalModel} onApprovalModelChange={onApprovalModelChange} busy={submitPending || draftVoiceBusy} />)}
              {needsModelSetup && !capabilities.nativeActions ? <span className="ml-auto text-xs text-muted-foreground">{t("draft.configureToSend")}</span> : <ModelReasoningPicker
                className="ml-auto min-w-0"
                token={token}
                disabled={draftVoiceBusy || !!draftVoiceSession}
                draftKey={draftKey}
                value={modelValue}
                allowExecution={allowExecution}
                executionValue={executionModel}
                onExecutionChange={(next) => setExecutionModel(draftKey, next)}
                reasoningValue={reasoningEffort}
                onChange={onModelValueChange}
                onAfterClose={focusTextarea}
                onReasoningChange={setDraftReasoningEffort}
              />}
              {capabilities.voice && !inCall && !widgetDraft && !needsModelSetup ? <AudioControlButtons
                asrInputLabel={draftVoiceInputActive && draftVoiceDisplayMode === "transcribe" ? t("voice.inputASROn") : t("voice.inputASROff")}
                controlsLabel={t("voice.controls")}
                inputActive={draftVoiceInputActive}
                inputMode={draftVoiceDisplayMode}
                inputLevel={draftVoiceInputLevel}
                inputBusy={automaticDraftVoice.pending || draftVoiceRuntimeChecking || (!modelReady && !!displayModelKey && !draftVoiceInputActive)}
                inputPending={draftVoiceRuntimeChecking || (draftVoiceInputMutation.isPending && draftVoiceInputMutation.variables?.enabled === true)}
                inputPendingMode={draftVoiceRuntimeChecking ? draftVoiceSelectedMode : draftVoiceInputMutation.variables?.mode}
                rawInputLabel={draftVoiceInputActive && draftVoiceDisplayMode === "raw" ? t("voice.inputRawOn") : t("voice.inputRawOff")}
                rawInputSupported={showRawInput}
                onInputModeClick={handleDraftVoiceInputModeClick}
                recovery={automaticDraftVoice.needsRecovery ? {
                  onRetry: () => draftVoiceInputMutation.mutate({ enabled: true, mode: "transcribe", onlyIfRaw: true }),
                  onStop: () => draftVoiceInputMutation.mutate({ enabled: false, mode: "raw" }),
                } : undefined}
              /> : null}
              {/* A failed start can leave a hidden session without an active microphone to stop. */}
              {draftVoiceSession && !draftVoiceInputActive && !draftVoiceInputMutation.isPending && (
                <AppTooltip content={t("voice.stopInput")} side="top">
                  <Button type="button" size="icon-sm" className="pudding-round-action" variant="ghost" aria-label={t("voice.stopInput")}
                    disabled={draftVoiceRuntimeChecking}
                    onClick={() => draftVoiceInputMutation.mutate({ enabled: false, mode: draftVoiceSelectedMode })}>
                    <X />
                  </Button>
                </AppTooltip>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    aria-label={t("composer.send")}
                    className={composerSendButtonClassName}
                    disabled={!sendEnabled || submitPending}
                    size="icon"
                    type="submit"
                    variant="secondary"
                  >
                    {submitPending ? <Spinner /> : <ArrowUp />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t("composer.send")}</TooltipContent>
              </Tooltip>
            </div>
          </div>
          {assistantAppearance ? <AssistantComposerAvatar appearance={assistantAppearance} /> : null}
          </div>
        </ChatColumn>
      </form>
      {capabilities.voice && !widgetDraft ? <AudioRuntimeInstallDialog
        open={draftVoiceRuntimeDialogOpen}
        token={token}
        onOpenChange={setDraftVoiceRuntimeDialogOpen}
        onInstalled={() => {
          setDraftVoiceRuntimeDialogOpen(false);
          draftVoiceInputMutation.mutate({ enabled: true, mode: draftVoiceRuntimeMode });
        }}
      /> : null}
      <ImageLightbox images={attachmentPreviewItems} openIndex={attachmentPreviewIndex} onOpenIndexChange={setAttachmentPreviewIndex} />
    </>
  );
}

function cacheCreatedSession(queryClient: ReturnType<typeof useQueryClient>, created: Session) {
  queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) => {
    if (!previous) {
      return { sessions: [created] };
    }
    return { sessions: [created, ...previous.sessions.filter((session) => session.id !== created.id)] };
  });
}

function removeCachedSession(queryClient: ReturnType<typeof useQueryClient>, sessionID: string) {
  queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) => {
    if (!previous) {
      return previous;
    }
    return { sessions: previous.sessions.filter((session) => session.id !== sessionID) };
  });
}

function DraftDropOverlay({ active }: { active: boolean }) {
  return (
    <div
      className={
        "pudding-drop-overlay pointer-events-none absolute inset-0 z-30 bg-info/[0.055] backdrop-blur-[1px] transition-opacity dark:bg-info/[0.08] " +
        (active ? "opacity-100" : "opacity-0")
      }
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-background/90 text-info shadow-sm ring-1 ring-border/80">
          <Upload className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

