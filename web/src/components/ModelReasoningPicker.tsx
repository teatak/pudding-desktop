import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Broom, ChevronDown, ChevronRight, ExternalLink, RefreshCw, RotateCcw } from "@/components/icons";
import { AppTooltip, AppTooltipProvider } from "@/components/AppTooltip";
import { Spinner } from "@/components/Spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "@/lib/notifications";

import {
  APIError,
  patchProvider,
  type ProviderProfile,
  type Session,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import type { ExecutionModel } from "@/contracts/api";
import { AgentQuota } from "@/components/AgentQuota";
import { CodexAccountMenu, CodexAccountStatus } from "@/components/CodexAccountMenu";
import { BrandIcon } from "@/components/BrandIcons";
import { AppDropdownMenuContent, AppDropdownMenuRadioItem, AppDropdownMenuSeparator } from "@/components/AppMenu";
import { DropdownMenu, DropdownMenuRadioGroup, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AppPopoverContent as PopoverContent,
  appPopoverItemStateClassName,
  appPopoverSelectedItemStateClassName,
} from "@/components/AppPopover";
import { canUseModelRole, modelSelectionKey, type ResolvedModelSelection } from "@/lib/modelSelection";
import { agyPreset } from "@/lib/agentPresets";
import { antigravityProfileID, codexProfileID, codexModelCatalog, resolveCatalogModel, type ModelCatalogProfile } from "@/lib/modelCatalog";
import { useModelCatalog, type LocalAgentChoices } from "@/hooks/useModelCatalog";
import { codexAccountLabel, codexErrorKey, codexModelsQuery, codexUsageURL, useCodexAction, useCodexModels } from "@/hooks/useCodexAccount";
import { useProviderModelSync } from "@/hooks/useProviderModelSync";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import {
  AGENT_EFFORT_ORDER,
  reasoningEffortOptionsForSelection,
  recommendedReasoningEffortForSelection,
  resolveReasoningEffortForSelection,
} from "@/lib/reasoningEffort";
import { getEffortColor, SteppedSlider } from "@/components/SteppedSlider";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { useSessionModelSettings } from "@/hooks/useSessionModelSettings";
import { formatModelLabel } from "@/lib/model";
import { openExternalURL } from "@/lib/desktopBridge";
import { cn } from "@/lib/utils";
import { providerBrandForModel } from "@/provider/presets";
import { useModelDisplayName } from "@/state/modelDisplayNameStore";
import { useReasoningEffortPreferenceStore } from "@/state/reasoningEffortPreferenceStore";

type ModelReasoningPickerProps = {
  disabled?: boolean;
  token: string;
  session?: Session;
  draftKey?: string;
  value?: { provider?: string; model?: string; codexAccountID?: string };
  allowExecution?: boolean;
  executionValue?: ExecutionModel;
  onExecutionChange?: (value: ExecutionModel) => void;
  reasoningValue: string;
  onChange?: (value: { provider: string; model: string; codexAccountID?: string }) => void;
  onAfterClose?: () => void;
  onReasoningChange: (selection: ResolvedModelSelection, value: string) => void;
  iconOnly?: boolean;
  allowLocalAgents?: LocalAgentChoices;
  className?: string;
};

export function ModelReasoningPicker({
  disabled = false,
  token,
  session,
  draftKey,
  value,
  allowExecution = false,
  executionValue,
  onExecutionChange,
  reasoningValue,
  onAfterClose,
  onChange,
  onReasoningChange,
  iconOnly = false,
  allowLocalAgents = true,
  className,
}: ModelReasoningPickerProps) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const pickerDisabled = disabled || Boolean(session && !capabilities.modelSettings);
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [showOrchestration, setShowOrchestration] = useState(false);
  const [popoverMode, setPopoverMode] = useState<"catalog" | "effort" | "execution" | "executionEffort">("catalog");
  const editingExecution = popoverMode === "execution";
  const executionSlider = popoverMode === "executionEffort";
  const showSlider = executionSlider || popoverMode === "effort";
  const interactedOutsideRef = useRef(false);
  const triggerButtonRef = useRef<HTMLButtonElement>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const flyoutOpenTimerRef = useRef<number | null>(null);
  const flyoutCloseTimerRef = useRef<number | null>(null);
  const [hoveredFlyout, setHoveredFlyout] = useState<HoveredModelEffortFlyout | null>(null);
  const { sync: syncProfile, syncingIDs } = useProviderModelSync(token);
  const lastSyncedRef = useRef<Record<string, number>>({});
  const { update: updateModelSettings, pending: savingSettings, mutationKey } = useSessionModelSettings(token, session?.id);
  const [previewAccount, setPreviewAccount] = useState<string>();
  const accountSwitch = useMutation({
    // Sending must wait for the account catalog as well as the subsequent PATCH.
    mutationKey: session ? mutationKey : ["draft-model-settings", draftKey],
    mutationFn: (id: string) => queryClient.fetchQuery(codexModelsQuery(token, id)),
    onError: error => {
      toast.error(t(codexErrorKey(error)));
      void providersQuery.codex.account.refetch();
    },
  });
  const modelSettingsPending = savingSettings || accountSwitch.isPending;

  const clearFlyoutTimers = useCallback(() => {
    if (flyoutOpenTimerRef.current !== null) {
      window.clearTimeout(flyoutOpenTimerRef.current);
      flyoutOpenTimerRef.current = null;
    }
    if (flyoutCloseTimerRef.current !== null) {
      window.clearTimeout(flyoutCloseTimerRef.current);
      flyoutCloseTimerRef.current = null;
    }
  }, []);

  const closeFlyoutNow = useCallback(() => {
    clearFlyoutTimers();
    setHoveredFlyout(null);
  }, [clearFlyoutTimers]);

  const scheduleFlyoutClose = useCallback(() => {
    if (flyoutOpenTimerRef.current !== null) {
      window.clearTimeout(flyoutOpenTimerRef.current);
      flyoutOpenTimerRef.current = null;
    }
    if (flyoutCloseTimerRef.current !== null) {
      window.clearTimeout(flyoutCloseTimerRef.current);
    }
    flyoutCloseTimerRef.current = window.setTimeout(() => {
      flyoutCloseTimerRef.current = null;
      setHoveredFlyout(null);
    }, 140);
  }, []);

  const openFlyoutForModel = useCallback(
    (next: HoveredModelEffortFlyout) => {
      if (flyoutCloseTimerRef.current !== null) {
        window.clearTimeout(flyoutCloseTimerRef.current);
        flyoutCloseTimerRef.current = null;
      }
      if (flyoutOpenTimerRef.current !== null) {
        window.clearTimeout(flyoutOpenTimerRef.current);
        flyoutOpenTimerRef.current = null;
      }
      if (hoveredFlyout) {
        setHoveredFlyout(next);
        return;
      }
      flyoutOpenTimerRef.current = window.setTimeout(() => {
        flyoutOpenTimerRef.current = null;
        setHoveredFlyout(next);
      }, 70);
    },
    [hoveredFlyout],
  );

  useEffect(() => clearFlyoutTimers, [clearFlyoutTimers]);

  useLayoutEffect(() => {
    if (pickerDisabled && open) {
      closeFlyoutNow();
      setOpen(false);
    }
  }, [closeFlyoutNow, open, pickerDisabled]);

  const selectedProvider = session?.provider || value?.provider || "";
  const selectedModel = session?.model || value?.model || "";
  const configured = session ? session.executionModel : executionValue;
  const savedExecutor = allowExecution && configured && "provider" in configured ? configured : undefined;
  const executor = savedExecutor?.disabled ? undefined : savedExecutor;
  const [viewedProfileID, setViewedProfileID] = useState(selectedProvider);
  const mainAccount = session?.codexAccountID ?? value?.codexAccountID;
  const executorAccount = savedExecutor?.codexAccountID || mainAccount;
  const providersQuery = useModelCatalog(token, allowLocalAgents, open, {
    codexAccountID: mainAccount,
    provider: selectedProvider,
    model: selectedModel,
    executorProvider: open ? savedExecutor?.provider : executor?.provider,
    executorModel: savedExecutor?.model,
    viewedProvider: open ? viewedProfileID : undefined,
    editingExecution: open && editingExecution,
  });
  const codexAction = useCodexAction(token);
  const { remoteAgents, codex: primaryCodex, profiles: mainProfiles } = providersQuery;
  const account = primaryCodex.account;
  const workerCodex = useCodexModels(token, account, account.isEnabled && (editingExecution || savedExecutor?.provider === codexProfileID), executorAccount);
  const preview = useCodexModels(token, account, account.isEnabled && !!previewAccount, previewAccount);
  const codex = previewAccount ? preview : editingExecution ? workerCodex : primaryCodex;
  const workerProfiles = useMemo(() => mainProfiles.map(p => p.id === codexProfileID ? codexModelCatalog(workerCodex.entries) : p),
    [mainProfiles, workerCodex.entries]);
  const profiles = useMemo(() => {
    const roles = editingExecution ? workerProfiles : mainProfiles;
    return previewAccount ? roles.map(p => p.id === codexProfileID ? codexModelCatalog(preview.entries) : p) : roles;
  }, [editingExecution, mainProfiles, workerProfiles, previewAccount, preview.entries]);
  const resolveSelection = useCallback(
    (provider: string, model: string) => resolveCatalogModel(profiles, { provider, model }),
    [profiles],
  );

  const selectableProfiles = useMemo(
    () => profiles.filter((profile) => profile.localAgent || profile.models.some((model) => model.id)),
    [profiles],
  );
  const activeProfile = mainProfiles.find((p) => p.id === selectedProvider);
  const currentModelAvailable = Boolean(
    selectedProvider &&
      selectedModel &&
      activeProfile?.models.some((model) => model.id === selectedModel),
  );
  const visibleModel = currentModelAvailable || selectedProvider.startsWith("local_agent:") ? selectedModel : "";
  const resolvedSelection = useMemo(
    () => (currentModelAvailable ? resolveCatalogModel(mainProfiles, { provider: selectedProvider, model: selectedModel }) : null),
    [currentModelAvailable, mainProfiles, selectedModel, selectedProvider],
  );
  const displaySelection = resolvedSelection ?? providersQuery.pendingSelection;
  const effortDisabled = pickerDisabled || !resolvedSelection;
  const reasoningOptions = useMemo(() => reasoningEffortOptionsForSelection(displaySelection), [displaySelection]);
  const executionSelection = savedExecutor ? resolveCatalogModel(workerProfiles, savedExecutor) : null;
  const executionProfile = workerProfiles.find(p => p.id === savedExecutor?.provider);
  const executionEntry = executionProfile?.models.find(model => model.id === savedExecutor?.model);
  const executionDisplayName = useModelDisplayName(savedExecutor?.provider, savedExecutor?.model, executionEntry);
  const executionName = savedExecutor ? formatModelLabel(savedExecutor.model, executionDisplayName) : "";
  const executionBrand = savedExecutor ? modelBrandKey(savedExecutor.model, executionDisplayName, executionProfile) : "";
  const executionReasoning = resolveReasoningEffortForSelection(executionSelection, savedExecutor?.reasoningEffort);
  const planningAvailable = canUseModelRole(resolvedSelection, "plan");
  const executionAvailable = canUseModelRole(executionSelection, "execute");
  const showSavedExecutor = Boolean(executor || (planningAvailable && executionAvailable));
  const executionLabel = showSavedExecutor && reasoningEffortOptionsForSelection(executionSelection).length
    ? reasoningOptionLabel(executionReasoning, executionSelection, t) : "";
  const canPick = (choice: ResolvedModelSelection | null) => editingExecution
    ? planningAvailable && canUseModelRole(choice, "execute")
    : !executor || canUseModelRole(choice, "plan");
  const pairHint = t("picker.orchestrationPairs");
  const catalogSelection = editingExecution ? executionSelection : resolvedSelection;
  const effectiveReasoning = resolveReasoningEffortForSelection(displaySelection, reasoningValue);
  const [selectedReasoning, setSelectedReasoning] = useState<string | null>(null);

  const pendingProfileIDRef = useRef<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const previousHeightRef = useRef<{ height: number; duration: number } | null>(null);
  const heightAnimationRef = useRef<Animation | null>(null);

  const handleProfileMenuClose = useCallback(() => {
    const next = pendingProfileIDRef.current;
    pendingProfileIDRef.current = null;
    if (!open || !next || next === viewedProfileID || !selectableProfiles.some(profile => profile.id === next)) return;
    // Radix calls this after the menu's exit animation and unmount. Keep the
    // old list and anchor in place until then, before resizing the outer panel.
    previousHeightRef.current = contentRef.current
      ? { height: contentRef.current.getBoundingClientRect().height, duration: 120 }
      : null;
    closeFlyoutNow();
    setViewedProfileID(next);
  }, [closeFlyoutNow, open, viewedProfileID, selectableProfiles]);

  useLayoutEffect(() => {
    contentRef.current?.style.removeProperty("height");
    const previousHeight = previousHeightRef.current;
    previousHeightRef.current = null;
    heightAnimationRef.current?.cancel();
    heightAnimationRef.current = null;
    const content = contentRef.current;
    if (!open || !content || previousHeight === null) return;
    const nextHeight = content.getBoundingClientRect().height;
    if (previousHeight.height === nextHeight || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Animate the actual popover box so Radix keeps its bottom anchored and
    // applies the viewport height limit throughout the transition.
    heightAnimationRef.current = content.animate(
      { height: [`${previousHeight.height}px`, `${nextHeight}px`] },
      { duration: previousHeight.duration, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
  }, [open, viewedProfileID, popoverMode]);

  useEffect(() => () => heightAnimationRef.current?.cancel(), []);

  useEffect(() => {
    if (!modelSettingsPending) {
      setSelectedReasoning(null);
    }
  }, [reasoningValue, executionReasoning, visibleModel, open, popoverMode, modelSettingsPending]);

  const viewedProfile = selectableProfiles.find((profile) => profile.id === viewedProfileID) || selectableProfiles[0];
  const viewingCodex = viewedProfile?.id === codexProfileID;
  const viewingAntigravity = viewedProfile?.id === antigravityProfileID;
  const viewedACP = providersQuery.acpQueries.find(entry => entry.agent.id === viewedProfile?.id);
  // A newly paired browser may have no selection and only an ACP profile.
  // Activate the visible fallback once metadata arrives so it can load on demand.
  const fallbackACP = viewedACP?.agent.id;
  useEffect(() => {
    if (open && fallbackACP && !viewedProfileID) setViewedProfileID(fallbackACP);
  }, [open, fallbackACP, viewedProfileID]);
  const effortProbe = providersQuery.modelProbes.find(entry => entry.provider === viewedProfile?.id
    && entry.provider === catalogSelection?.provider && entry.model === catalogSelection.model)?.query;
  const agentStatus = viewedACP?.query ?? providersQuery.remoteQuery;
  const setupAgent = viewingAntigravity ? undefined : viewedACP?.agent;
  const needsLogin = !!setupAgent && agentStatus.error instanceof APIError && agentStatus.error.code === "local_agent_auth_required";
  const installURL = setupAgent ? setupAgent.installURL : agyPreset.installURL;
  const login = setupAgent?.login;
  const loginHint = typeof login === "object" ? t("agents.interactiveLogin", login)
    : setupAgent && login ? t("picker.acpLogin", { agent: setupAgent.displayName, command: login })
    : t("agents.login");
  const codexModels = codex.models;
  const showCodexAccount = viewingCodex && (capabilities.configuration || Boolean(remoteAgents && codex.account.data?.accounts.length));
  const waitingForRemoteModels = remoteAgents && selectableProfiles.length === 0 &&
    (providersQuery.isFetching || agentStatus.isFetching || codex.account.isFetching || codexModels.isFetching);
  const waitingForModels = waitingForRemoteModels ||
    (providersQuery.isLoading && !selectableProfiles.some(profile => profile.models.length > 0));
  function plannerHint() {
    if (!selectedModel) return t("picker.selectModel");
    if (!resolvedSelection && (waitingForModels || providersQuery.pendingSelection || providersQuery.selectedACP?.isLoading)) {
      return t("common.loading");
    }
    if (!resolvedSelection || resolvedSelection.modelConfig?.unavailable) {
      return `${t("picker.planner")} · ${t("models.unavailable")}`;
    }
    return t("picker.handoffUnsupported");
  }

  const showAgentPlaceholder = (viewedACP || (!remoteAgents && viewingAntigravity)) && (needsLogin || agentStatus.data?.status !== "ready");

  const activeReasoning = executionSlider ? effectiveReasoning : selectedReasoning ?? effectiveReasoning;
  const sliderSelection = executionSlider ? executionSelection : resolvedSelection;
  const sliderOptions = effortOptionsForSelection(sliderSelection);
  const sliderValue = executionSlider ? selectedReasoning ?? executionReasoning : activeReasoning;
  const recommendedReasoning = recommendedReasoningEffortForSelection(sliderSelection);
  const activeModelEntry = visibleModel
    ? activeProfile?.models.find((model) => model.id === visibleModel) ?? providersQuery.pendingSelection?.localAgent
    : undefined;
  const activeDisplayName = useModelDisplayName(selectedProvider, visibleModel, activeModelEntry);
  const activeBrand = visibleModel
    ? modelBrandKey(visibleModel, activeDisplayName, activeProfile)
    : "";
  const label = visibleModel
    ? formatModelLabel(visibleModel, activeDisplayName)
    : t("picker.selectModel");
  const effortLabel = (value: string) => reasoningOptionLabel(value, sliderSelection, t);
  const reasoningLabel = reasoningOptions.length > 0 ? reasoningOptionLabel(activeReasoning, displaySelection, t) : "";
  const reasoningEffortColor = sliderOptions.length
    ? getEffortColor(Math.max(0, sliderOptions.indexOf(sliderValue)), sliderOptions.length) : null;
  const sliderBrand = executionSlider ? executionBrand : activeBrand;
  const roleLabel = (name: string, provider?: string, item?: typeof codex.active) => {
    const accounts = account.data?.accounts;
    return provider === codexProfileID && accounts && accounts.length > 1 && item
      ? `${name} · ${codexAccountLabel(item, accounts)}` : name;
  };
  const planningText = roleLabel(modelTooltipText(activeProfile, label, reasoningLabel), selectedProvider, primaryCodex.active);
  const executionText = roleLabel(modelTooltipText(executionProfile, executionName, executionLabel), savedExecutor?.provider, workerCodex.active);
  const triggerText = executor ? [
    t("picker.orchestration"), `${t("picker.planner")} · ${planningText}`, `${t("picker.executor")} · ${executionText}`,
  ].join("\n") : planningText;

  const openCatalog = useCallback((execution: boolean) => {
    closeFlyoutNow();
    setPreviewAccount(undefined);
    setPopoverMode(execution ? "execution" : "catalog");
    const target = showSavedExecutor && executionProfile ? executionProfile.id : selectedProvider;
    setViewedProfileID(execution ? target : selectedProvider);
  }, [closeFlyoutNow, executionProfile, selectedProvider, showSavedExecutor]);

  useLayoutEffect(() => {
    if (open && !planningAvailable && (editingExecution || executionSlider)) {
      openCatalog(false);
    }
  }, [editingExecution, executionSlider, open, openCatalog, planningAvailable]);

  useEffect(() => {
    if (open && showSlider && sliderOptions.length === 0) {
      setPopoverMode("catalog");
    }
  }, [open, showSlider, sliderOptions.length]);

  const workerAccountID = workerCodex.active?.id;
  const saveExecution = useCallback(async (selection: ExecutionModel) => {
    // Older saved executors have no registration. Keep the account shown
    // in their catalog when resuming them or changing their effort.
    const next = "provider" in selection && selection.provider === codexProfileID && !selection.codexAccountID && workerAccountID
      ? { ...selection, codexAccountID: workerAccountID } : selection;
    if (session) {
      const remotePair = remoteAgents && "provider" in next && next.provider.startsWith("local_agent:");
      try { await updateModelSettings({ executionModel: next, ...(remotePair ? { provider: session.provider, model: session.model, reasoningEffort: reasoningValue } : {}) }); }
      catch { return false; } // Keep the previous selection on a failed PATCH.
    } else {
      onExecutionChange?.(next);
    }
    if ("provider" in next && !next.disabled) {
      useReasoningEffortPreferenceStore.getState().setForModel(`execution:${modelSelectionKey(next)}`, next.reasoningEffort || "");
    }
    return true;
  }, [onExecutionChange, reasoningValue, remoteAgents, session, updateModelSettings, workerAccountID]);

  const toggleExecution = (enabled: boolean) => {
    if (!savedExecutor || !showSavedExecutor) {
      openCatalog(true);
      return;
    }
    closeFlyoutNow();
    // Keep the open picker in place while the switch changes the visible rows.
    const content = contentRef.current;
    if (content) content.style.height = `${content.offsetHeight}px`;
    void saveExecution({ ...savedExecutor, disabled: enabled ? undefined : true });
  };

  const handleReasoningSelect = useCallback(
    (next: string) => {
      if (executionSlider) {
        if (savedExecutor) {
          setSelectedReasoning(next);
          void saveExecution({ ...savedExecutor, reasoningEffort: next || undefined });
        }
        return;
      }
      if (!resolvedSelection) {
        return;
      }
      setSelectedReasoning(next);
      onReasoningChange(resolvedSelection, next);
    },
    [executionSlider, onReasoningChange, resolvedSelection, savedExecutor, saveExecution],
  );

  const switchAccount = (id: string) => {
    closeFlyoutNow();
    accountSwitch.mutate(id, {
      onSuccess: async ({ models }) => {
        const role = editingExecution ? savedExecutor : { provider: selectedProvider, model: selectedModel };
        // A different catalog may require a new model. Leave the saved pair
        // intact until the user picks one from the account being browsed.
        const next = role?.provider === codexProfileID ? resolveCatalogModel([codexModelCatalog(models)], role) : null;
        if (!next || !canPick(next)) {
          setPreviewAccount(id);
          return;
        }
        const selection = { provider: codexProfileID, model: next.model, codexAccountID: id };
        const effort = resolveReasoningEffortForSelection(next, editingExecution ? savedExecutor?.reasoningEffort : reasoningValue);
        if (editingExecution && savedExecutor) {
          if (!await saveExecution({ ...savedExecutor, ...selection, reasoningEffort: effort || undefined })) return;
        } else if (session) {
          try { await updateModelSettings({ ...selection, reasoningEffort: effort }, { rememberModel: false }); }
          catch { return; } // The mutation reports the failure.
        } else {
          onChange?.(selection);
          onReasoningChange(next, effort);
        }
        setPreviewAccount(undefined);
      },
    });
  };

  const handleModelPick = useCallback(
    async (profile: ModelCatalogProfile, model: string, explicitReasoning?: string) => {
      setSelectedReasoning(null);
      const nextSelection = resolveSelection(profile.id, model);
      if (!nextSelection) {
        closeFlyoutNow();
        return;
      }
      const nextModelKey = modelSelectionKey(nextSelection);
      const binding = profile.id === codexProfileID && codex.active ? { codexAccountID: codex.active.id } : {};
      const sameModel = catalogSelection?.provider === profile.id && catalogSelection.model === model && !(previewAccount && profile.id === codexProfileID);
      const preferredReasoning = explicitReasoning !== undefined
        ? explicitReasoning
        : sameModel
          ? (editingExecution ? executionReasoning : reasoningValue)
          : useReasoningEffortPreferenceStore.getState().byModel[editingExecution ? `execution:${nextModelKey}` : nextModelKey] || "";
      const nextReasoning = resolveReasoningEffortForSelection(nextSelection, preferredReasoning);
      // Re-selecting a paused executor still enables it. Compare the stored effort
      // so an explicit choice can also retry a previously failed normalization.
      const unchanged = sameModel && (editingExecution
        ? executor && (executor.reasoningEffort || "") === nextReasoning
        : reasoningValue === nextReasoning);
      if (!unchanged) {
        // Keep the active row and its effort flyout together until the save succeeds.
        clearFlyoutTimers();
        if (editingExecution) {
          const saved = await saveExecution({ provider: profile.id, model, ...binding, reasoningEffort: nextReasoning || undefined });
          if (!saved) return;
        } else if (session && capabilities.modelSettings) {
          try { await updateModelSettings({ provider: profile.id, model, ...binding, reasoningEffort: nextReasoning }); }
          catch { return; } // The mutation reports the failure; keep the catalog and previous selection.
        } else {
          onChange?.({ provider: profile.id, model, ...binding });
          onReasoningChange(nextSelection, nextReasoning);
        }
      }
      closeFlyoutNow();
      setOpen(false);
    },
    [capabilities.modelSettings, catalogSelection, codex.active, previewAccount, clearFlyoutTimers, closeFlyoutNow, editingExecution, executionReasoning, executor, onChange, onReasoningChange, reasoningValue, resolveSelection, saveExecution, session, updateModelSettings],
  );

  const handleSyncProfile = useCallback(
    (profileID: string) => {
      lastSyncedRef.current[profileID] = Date.now();
      syncProfile(profileID, true);
    },
    [syncProfile],
  );

  const [pruningProfileID, setPruningProfileID] = useState<string | null>(null);

  const handlePruneProfile = useCallback(
    async (profile: ProviderProfile) => {
      if (pruningProfileID) {
        return;
      }
      const unavailableCount = profile.models.filter((m) => m.unavailable).length;
      if (unavailableCount === 0) {
        return;
      }
      setPruningProfileID(profile.id);
      try {
        const nextModels = profile.models.filter((m) => !m.unavailable);
        await patchProvider(token, profile.id, { models: nextModels });
        await queryClient.invalidateQueries({ queryKey: queryKeys.providers() });
        toast.success(t("provider.prunedSuccess").replace("{count}", String(unavailableCount)));
        if (!editingExecution && !executor && currentModelAvailable && selectedProvider === profile.id) {
          const isSelectedUnavailable = profile.models.some(
            (m) => m.unavailable && m.id === selectedModel,
          );
          if (isSelectedUnavailable && nextModels.length > 0) {
            handleModelPick(profile, nextModels[0].id);
          }
        }
      } catch (error) {
        console.warn("failed to prune provider models", error);
        toast.error(error instanceof Error ? error.message : t("provider.saveFailed"));
      } finally {
        setPruningProfileID(null);
      }
    },
    [currentModelAvailable, editingExecution, executor, handleModelPick, pruningProfileID, queryClient, selectedModel, selectedProvider, t, token],
  );

  const renderProfileHeader = (catalogProfile: ModelCatalogProfile) => {
    const profile = capabilities.modelSettings ? catalogProfile.configuration : undefined;
    const codexSync = codexModels.isEnabled ? codexModels : codex.account;
    const localSync = catalogProfile.id === codexProfileID ? codexSync : agentStatus;
    const unavailableCount = profile?.models.filter((m) => m.unavailable).length || 0;
    const syncable = isSyncableProfile(profile);
    return (
      <AppTooltipProvider delayDuration={200}>
        <div data-model-profile-header className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/40 px-1.5 text-xs text-muted-foreground">
          <div className={cn("flex min-w-0 items-center gap-0.5", showCodexAccount && "flex-1")}>
            {selectableProfiles.length > 1 && (
              <DropdownMenu modal={false} onOpenChange={(next) => {
                if (next) {
                  pendingProfileIDRef.current = null;
                  heightAnimationRef.current?.finish();
                }
              }}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-model-profile-trigger
                    title={showCodexAccount ? t("picker.sources") : catalogProfile.displayName}
                    aria-label={showCodexAccount ? t("picker.sources") : undefined}
                    className={cn(
                      "flex h-6 min-w-0 items-center gap-1 pudding-round-action px-2 font-medium text-left cursor-default hover:text-foreground sm:hidden",
                      showCodexAccount && "shrink-0 px-1",
                      appPopoverItemStateClassName,
                    )}
                  >
                    {showCodexAccount ? <PickerBrandIcon name={providerBrandKey(catalogProfile)} sizeClassName="size-4" /> : <span className="truncate">{catalogProfile.displayName}</span>}
                    <ChevronDown aria-hidden className="size-3 shrink-0" />
                  </button>
                </DropdownMenuTrigger>
                <AppDropdownMenuContent
                  align="start"
                  className="pudding-model-profile-menu max-w-[min(20rem,calc(100vw-1rem))]"
                  onCloseAutoFocus={handleProfileMenuClose}
                >
                  <DropdownMenuRadioGroup value={catalogProfile.id} onValueChange={(next) => { pendingProfileIDRef.current = next; }}>
                    {selectableProfiles.map((item, index) => (
                      <Fragment key={item.id}>
                      {item.localAgent && index > 0 && !selectableProfiles[index - 1].localAgent ? <AppDropdownMenuSeparator /> : null}
                      <AppDropdownMenuRadioItem key={item.id} value={item.id} title={item.displayName}>
                        <span aria-hidden className="flex shrink-0">
                          <PickerBrandIcon name={providerBrandKey(item)} sizeClassName="size-4" />
                        </span>
                        <span className="truncate">{item.displayName}</span>
                      </AppDropdownMenuRadioItem>
                      </Fragment>
                    ))}
                  </DropdownMenuRadioGroup>
                </AppDropdownMenuContent>
              </DropdownMenu>
            )}
            {showCodexAccount ? (
              <CodexAccountMenu catalog={codex} action={codexAction} onSelectAccount={switchAccount} disabled={modelSettingsPending} manageAccounts={capabilities.configuration} />
            ) : (
              <span className={cn("truncate px-2 font-medium", selectableProfiles.length > 1 && "hidden sm:block")} title={catalogProfile.displayName}>{catalogProfile.displayName}</span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {catalogProfile.localAgent && (
              <AgentQuota key={catalogProfile.id} token={token} provider={catalogProfile.id} remote={remoteAgents}
                usageURL={viewingCodex && codex.active?.signedIn ? codexUsageURL : setupAgent?.usageURL} />
            )}
            {catalogProfile.localAgent ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("picker.syncModels")}
                    disabled={localSync.isFetching}
                    className="pudding-round-action flex size-5 items-center justify-center text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground cursor-default"
                    onClick={() => void localSync.refetch({ cancelRefetch: false })}
                  >
                    {localSync.isFetching ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {t("picker.syncModels")}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {profile && unavailableCount > 0 ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("provider.pruneUnavailableTip")}
                    disabled={modelSettingsPending || pruningProfileID === profile.id}
                    className="pudding-round-action flex size-5 items-center justify-center text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive cursor-default"
                    onClick={() => void handlePruneProfile(profile)}
                  >
                    {pruningProfileID === profile.id ? (
                      <Spinner className="size-3" />
                    ) : (
                      <Broom className="size-3" />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {t("provider.pruneUnavailableTip")}
                </TooltipContent>
              </Tooltip>
            ) : null}
            {profile && syncable ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("picker.syncModels")}
                    disabled={modelSettingsPending || syncingIDs.includes(profile.id)}
                    className="pudding-round-action flex size-5 items-center justify-center text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground cursor-default"
                    onClick={() => handleSyncProfile(profile.id)}
                  >
                    {syncingIDs.includes(profile.id) ? (
                      <Spinner className="size-3" />
                    ) : (
                      <RefreshCw className="size-3" />
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs">
                  {t("picker.syncModels")}
                </TooltipContent>
              </Tooltip>
            ) : null}
          </div>
        </div>
      </AppTooltipProvider>
    );
  };

  useEffect(() => {
    if (!open || !token) {
      return;
    }
    const syncableProfiles = profiles.flatMap(profile => profile.configuration && isSyncableProfile(profile.configuration) ? [profile.configuration] : []);
    const now = Date.now();
    for (const p of syncableProfiles) {
      const last = lastSyncedRef.current[p.id] || 0;
      if (now - last > 60_000) {
        lastSyncedRef.current[p.id] = now;
        syncProfile(p.id, false);
      }
    }
  }, [open, token, profiles, syncProfile]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        closeFlyoutNow();
        pendingProfileIDRef.current = null;
        if (next) {
          if (codex.account.isEnabled) void codex.account.refetch({ cancelRefetch: false });
          if (remoteAgents) {
            if (allowLocalAgents !== "antigravity" && !providersQuery.isFetching) void providersQuery.refetch({ cancelRefetch: false });
            if (agentStatus.isEnabled && !agentStatus.isFetching && !agentStatus.data?.models.length) void agentStatus.refetch({ cancelRefetch: false });
            if (codexModels.isEnabled && !codexModels.isFetching && codexModels.isStale) void codexModels.refetch({ cancelRefetch: false });
          }
          interactedOutsideRef.current = false;
          setPreviewAccount(undefined);
          setPopoverMode("catalog");
          setViewedProfileID(selectedProvider);
        }
        setOpen(next);
      }}
    >
      <Tooltip open={Boolean(executor && !open && showOrchestration)} onOpenChange={setShowOrchestration}>
      <TooltipTrigger asChild>
      <PopoverTrigger asChild>
        <Button
          ref={triggerButtonRef}
          disabled={pickerDisabled}
          aria-busy={modelSettingsPending}
          aria-label={`${t("session.model")}: ${triggerText}`}
          title={open || executor ? undefined : triggerText}
          className={cn(
            "pudding-composer-model-picker group/model-picker relative h-8 shrink rounded-full border-0 bg-transparent py-0 text-xs font-normal text-[var(--composer-control-foreground)] transition-none",
            iconOnly
              ? "w-8 max-w-8 flex-none justify-center p-0"
              : cn(
                  "min-w-0 gap-1 pr-1.5",
                  reasoningLabel
                    ? "max-w-[14rem] sm:max-w-[16rem]"
                    : "max-w-[11.5rem] sm:max-w-[13rem]",
                ),
            !iconOnly && (visibleModel ? "pl-1.5" : "pl-2"),
            className,
          )}
          size="sm"
          variant="ghost"
          onClick={(event) => {
            if (open && showSlider) {
              event.preventDefault();
              openCatalog(false);
            }
          }}
        >
          {executor ? (
            <span aria-hidden data-orchestration className="relative inline-block size-4 shrink-0">
              <PickerBrandIcon
                name={activeBrand || selectedProvider}
                sizeClassName="absolute top-0 left-0 size-3.25 [mask-image:radial-gradient(circle_at_0.6875rem_0.6875rem,transparent_0.3125rem,black_0.375rem)]"
                iconClassName="text-[10px]"
              />
              <PickerBrandIcon name={executionBrand} sizeClassName="absolute right-0 bottom-0 size-2.5" iconClassName="text-[8px]" />
            </span>
          ) : visibleModel ? (
            activeBrand
              ? <PickerBrandIcon name={activeBrand} sizeClassName="size-4" />
              : <span className="grid size-4 shrink-0 place-items-center rounded-full bg-background/60 text-[10px] text-foreground">{(activeProfile?.displayName || selectedProvider).slice(0, 1).toUpperCase()}</span>
          ) : null}
          {iconOnly ? null : (
            <span className={cn("flex h-5 min-w-0 flex-1 items-center gap-0.5 overflow-hidden", executor && "pudding-composer-pair-detail", !visibleModel && "text-warning")}>
              <span className="pudding-composer-model-label min-w-0 flex-1 truncate">{label}</span>
              {reasoningLabel ? (
                <span
                  role={effortDisabled ? undefined : "button"}
                  tabIndex={effortDisabled ? undefined : 0}
                  data-effort-trigger
                  data-effort-level={activeReasoning}
                  title={t("provider.reasoningEffort")}
                  className={cn(
                    "pudding-composer-reasoning-detail shrink-0 rounded-full px-1 py-0.5 text-muted-foreground/70 transition-colors hover:bg-foreground/10 hover:text-foreground",
                    effortDisabled && "pointer-events-none",
                    open && popoverMode === "effort" && "bg-foreground/10 text-foreground",
                  )}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                  }}
                  onClick={effortDisabled ? undefined : (event) => {
                    event.stopPropagation();
                    event.preventDefault();
                    closeFlyoutNow();
                    if (open && popoverMode === "effort") {
                      setOpen(false);
                    } else {
                      interactedOutsideRef.current = false;
                      setPopoverMode("effort");
                      setOpen(true);
                    }
                  }}
                  onKeyDown={effortDisabled ? undefined : (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.stopPropagation();
                      event.preventDefault();
                      closeFlyoutNow();
                      if (open && popoverMode === "effort") {
                        setOpen(false);
                      } else {
                        interactedOutsideRef.current = false;
                        setPopoverMode("effort");
                        setOpen(true);
                      }
                    }
                  }}
                >
                  {reasoningLabel}
                </span>
              ) : null}
              <ChevronDown className={cn("size-3 shrink-0", visibleModel ? "text-muted-foreground" : "text-current")} />
            </span>
          )}
        </Button>
      </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[min(24rem,var(--radix-tooltip-content-available-width))] rounded-lg whitespace-pre-line break-words">
        {triggerText}
      </TooltipContent>
      </Tooltip>
      <PopoverContent
        ref={contentRef}
        align="end"
        className={cn(
          "max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[17.5rem] max-w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0 motion-reduce:animate-none! motion-reduce:transition-none!",
          // Leave room below the profile header for two quota groups and a small inset.
          !showSlider && "pudding-model-select min-h-[min(20.5rem,var(--radix-popover-content-available-height))] sm:w-80",
        )}
        collisionPadding={8}
        side="top"
        sideOffset={8}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
        onPointerDownOutside={(event) => {
          const target = event.target as Node;
          if (triggerButtonRef.current?.contains(target) || flyoutRef.current?.contains(target)) {
            event.preventDefault();
          }
        }}
        onInteractOutside={(event) => {
          const target = event.target as Node;
          if (flyoutRef.current?.contains(target)) {
            event.preventDefault();
            return;
          }
          if (!triggerButtonRef.current?.contains(target)) {
            interactedOutsideRef.current = true;
          }
        }}
        onCloseAutoFocus={(event) => {
          if (onAfterClose && capabilities.autoFocusComposer) {
            event.preventDefault();
            if (!interactedOutsideRef.current) {
              onAfterClose();
            }
          }
        }}
      >
        {showSlider && sliderOptions.length > 0 ? (
          <div className="w-full p-2.5">
            <div className="flex h-7 items-center justify-between gap-1.5 border-b border-border/60 pb-1.5">
              <div className="flex min-w-0 items-center gap-1.5 px-1">
                {sliderBrand ? <PickerBrandIcon name={sliderBrand} sizeClassName="size-4" /> : null}
                <span className="min-w-0 truncate text-xs font-medium text-foreground">
                  {executionSlider ? `${t("picker.executor")} · ${executionName}` : label}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span
                  className={cn(
                    "text-xs whitespace-nowrap transition-colors select-none",
                    reasoningEffortColor?.text,
                  )}
                  data-effort-heading={sliderValue}
                >
                  {effortLabel(sliderValue)}
                </span>
                <AppTooltip content={t("provider.reasoningEffort.reset")}>
                  <button
                    type="button"
                    aria-label={t("provider.reasoningEffort.reset")}
                    disabled={modelSettingsPending || sliderValue === recommendedReasoning}
                    className={cn(
                      "pudding-round-action flex size-6 shrink-0 items-center justify-center text-muted-foreground transition-colors cursor-default",
                      sliderValue !== recommendedReasoning
                        ? "hover:bg-interactive-hover hover:text-foreground"
                        : "opacity-35",
                    )}
                    onClick={() => handleReasoningSelect(recommendedReasoning)}
                  >
                    <RotateCcw className="size-3.5" />
                  </button>
                </AppTooltip>
              </div>
            </div>
            <div className="pt-2.5 px-0.5">
              <SteppedSlider
                options={sliderOptions}
                optionLabel={effortLabel}
                showLabels
                value={sliderValue}
                onChange={handleReasoningSelect}
                onPreviewChange={(next) => {
                  setSelectedReasoning(next);
                }}
              />
            </div>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {waitingForModels ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                <div role="status" className="px-2.5 py-1.5 text-xs text-muted-foreground">{t("common.loading")}</div>
              </div>
            ) : selectableProfiles.length === 0 ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                <div role="status" className="px-2.5 py-1.5 text-xs text-muted-foreground">{t(remoteAgents ? "picker.noRemoteModels" : "picker.noModels")}</div>
              </div>
            ) : viewedProfile ? (
              <div className="flex max-h-[22.5rem] min-h-0 flex-auto overflow-hidden">
                <ScrollFadeArea
                  role="group"
                  aria-label={t("picker.sources")}
                  contentKey={selectableProfiles.length}
                  className="pudding-menu-list hidden w-10 shrink-0 flex-col gap-0.5 overflow-y-auto overscroll-contain border-r border-border/40 p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex"
                >
                  {selectableProfiles.map((profile, index) => <div
                    key={profile.id}
                    ref={viewedProfile.id === profile.id ? revealPickerSelection : undefined}
                    className={profile.localAgent && index > 0 && !selectableProfiles[index - 1].localAgent ? "mt-0.5 border-t border-border/50 pt-0.5" : undefined}
                  >
                    <AppTooltip content={profile.displayName} side="right">
                      <button
                        type="button"
                        aria-label={profile.displayName}
                        aria-pressed={viewedProfile.id === profile.id}
                        data-model-source={profile.id}
                        className={cn(
                          "pudding-round-action mx-auto flex size-7 items-center justify-center transition-opacity after:-inset-x-0.5",
                          appPopoverItemStateClassName,
                          viewedProfile.id === profile.id ? cn(appPopoverSelectedItemStateClassName, "opacity-100") : "opacity-70 hover:opacity-100",
                        )}
                        onClick={() => {
                          if (profile.id === viewedProfile.id) return;
                          closeFlyoutNow();
                          previousHeightRef.current = contentRef.current ? { height: contentRef.current.getBoundingClientRect().height, duration: 120 } : null;
                          setViewedProfileID(profile.id);
                        }}
                      >
                        <PickerBrandIcon name={providerBrandKey(profile)} sizeClassName="size-4" />
                      </button>
                    </AppTooltip>
                  </div>)}
                </ScrollFadeArea>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {renderProfileHeader(viewedProfile)}
                <ScrollFadeArea
                  key={viewedProfile.id}
                  contentKey={`${viewedProfile.models.length}:${editingExecution ? "execute" : executor ? "plan" : "all"}:${viewingCodex ? codexModels.fetchStatus : agentStatus.fetchStatus}`}
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  onScroll={closeFlyoutNow}
                >
                  {(editingExecution || executor) && viewedProfile.models.length > 0 && !viewedProfile.models.some(m => canPick(resolveSelection(viewedProfile.id, m.id))) && (
                    <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">{pairHint}</p>
                  )}
                  {showCodexAccount && <CodexAccountStatus catalog={codex} action={codexAction} manageAccounts={capabilities.configuration} />}
                  {showAgentPlaceholder ? (
                    <div role="status" className="space-y-2 p-2.5 text-xs text-muted-foreground">
                      {setupAgent ? (
                        <p>{agentStatus.isFetching ? t("picker.acpLoading", { agent: setupAgent.displayName })
                          : needsLogin ? loginHint
                          : agentStatus.error ? t("picker.modelsRefreshFailed") : t("picker.acpNotInstalled", { agent: setupAgent.displayName })}</p>
                      ) : (
                        <p>{t(agentStatus.isFetching ? "picker.agentLoading" : agentStatus.error ? "picker.agentUnavailable" : "picker.agentNotInstalled")}</p>
                      )}
                      {installURL && !agentStatus.isFetching && (!setupAgent || !agentStatus.error) && (
                        <>
                          {!setupAgent && <p>{t("picker.agentSetup", { command: agyPreset.login })}</p>}
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 pudding-round-action px-1.5 py-1 -ml-1.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-interactive-hover hover:text-foreground hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            onClick={() => void openExternalURL(installURL)}
                          >
                            <span>{setupAgent ? t("picker.acpInstall", { agent: setupAgent.displayName }) : t("picker.agentInstall")}</span>
                            <ExternalLink className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                          </button>
                        </>
                      )}
                      {!remoteAgents && !agentStatus.isFetching && agentStatus.error && !needsLogin && <p className="break-words text-destructive">{agentStatus.error.message}</p>}
                    </div>
                  ) : (!viewingCodex || viewedProfile.models.length > 0) && (
                    <>
                      <ProfileModels
                        activeModelKey={catalogSelection ? modelSelectionKey(catalogSelection) : ""}
                        activeReasoning={editingExecution ? executionReasoning : activeReasoning}
                        currentModel={catalogSelection?.model || ""}
                        editingExecution={editingExecution}
                        canPick={canPick}
                        disabled={modelSettingsPending}
                        probingModel={effortProbe?.isFetching && catalogSelection ? modelSelectionKey(catalogSelection) : undefined}
                        hoveredModelID={hoveredFlyout?.profile.id === viewedProfile.id ? hoveredFlyout.modelID : null}
                        isCurrentProfile={catalogSelection?.provider === viewedProfile.id && !(previewAccount && viewingCodex)}
                        profile={viewedProfile}
                        resolveSelection={resolveSelection}
                        onHoverLeave={scheduleFlyoutClose}
                        onHoverModel={openFlyoutForModel}
                        onPick={(model) => void handleModelPick(viewedProfile, model)}
                      />
                      {(viewingAntigravity || viewedACP) && agentStatus.isRefetchError && !agentStatus.isFetching && (
                        <p role="status" className="break-words px-2.5 py-1.5 text-xs text-destructive">
                          {remoteAgents ? t("picker.modelsRefreshFailed") : agentStatus.error.message}
                        </p>
                      )}
                      {agentStatus.isSuccess && !agentStatus.isFetching && (effortProbe?.error || effortProbe?.data === false) && (
                        <p role="status" className="break-words px-2.5 py-1.5 text-xs text-destructive">
                          {effortProbe.error?.message || t("picker.modelsRefreshFailed")}
                        </p>
                      )}
                    </>
                  )}
                </ScrollFadeArea>
                </div>
              </div>
            ) : null}
          </div>
        )}
        {allowExecution && (!showSlider || executionSlider) && (
          <div data-execution-actions className="shrink-0 border-t border-border/50 p-1.5 text-xs">
            {planningAvailable && (editingExecution || executionSlider) ? (
              <button
                type="button"
                data-execution-back
                className={cn("flex h-8 w-full items-center gap-1 rounded-md px-2", appPopoverItemStateClassName)}
                onClick={() => openCatalog(false)}
              >
                <ChevronRight aria-hidden className="size-3.5 shrink-0 rotate-180" />
                <span className="truncate">{t("common.back")}</span>
                {editingExecution && <span className="ml-auto truncate text-muted-foreground">{t("picker.selectExecutor")}</span>}
              </button>
            ) : (
              <>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-0.5">
                  {/* Reserve the status height even while the execution picker is visible. */}
                  <p
                    role={planningAvailable ? undefined : "status"}
                    aria-hidden={planningAvailable || undefined}
                    className={cn(
                      "row-start-1 flex min-h-8 min-w-0 items-center wrap-anywhere px-2 text-muted-foreground",
                      !planningAvailable && executor ? "col-start-1" : "col-span-full",
                      planningAvailable && "invisible",
                    )}
                  >
                    {plannerHint()}
                  </p>
                  {planningAvailable && (
                    <div className="col-start-1 row-start-1 flex min-w-0 items-center">
                      <div className="relative flex min-w-0 flex-1 items-center gap-1 rounded-md pr-2 hover:bg-interactive-hover">
                        <button type="button" data-execution-picker className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md pl-2"
                          disabled={modelSettingsPending} onClick={() => openCatalog(true)}>
                          <span className="shrink-0">{t("picker.executor")}</span>
                          <span className="ml-auto flex min-w-0 items-center gap-1 text-muted-foreground">
                            {showSavedExecutor && <PickerBrandIcon name={executionBrand} sizeClassName="size-3.5" />}
                            <span className="truncate">{showSavedExecutor ? executionName : t("picker.notConfigured")}</span>
                          </span>
                          <span aria-hidden className="absolute inset-0" />
                        </button>
                        {executionLabel && <button type="button" data-execution-effort aria-label={`${t("picker.executor")} · ${t("provider.reasoningEffort")} · ${executionLabel}`}
                          disabled={modelSettingsPending} className="relative shrink-0 pudding-round-action px-1.5 py-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                          onClick={() => { closeFlyoutNow(); setPopoverMode("executionEffort"); }}>
                          {executionLabel}
                        </button>}
                        <ChevronRight aria-hidden className="pointer-events-none size-3.5 shrink-0 text-muted-foreground" />
                      </div>
                    </div>
                  )}
                  {(planningAvailable || executor) && (
                    <Switch
                      size="sm"
                      className="col-start-2 row-start-1 mx-2 after:-inset-x-2"
                      aria-label={t("picker.executor")}
                      checked={Boolean(executor)}
                      disabled={modelSettingsPending}
                      onCheckedChange={toggleExecution}
                    />
                  )}
                </div>
                {executor && !executionAvailable && (
                  <p
                    role={planningAvailable ? "status" : undefined}
                    aria-hidden={!planningAvailable || undefined}
                    className={cn("px-2 pt-1 pb-0.5 text-muted-foreground", !planningAvailable && "invisible")}
                  >
                    {!executionSelection ? `${t("picker.executor")} · ${t("models.unavailable")}` : pairHint}
                  </p>
                )}
              </>
            )}
          </div>
        )}
        {/* Keep the portal in this React subtree so Radix treats a flyout selection as an inside click. */}
        {open && !showSlider && hoveredFlyout ? (
          <ModelEffortFlyout
            key={`${hoveredFlyout.profile.id}:${hoveredFlyout.modelID}`}
            flyout={hoveredFlyout}
            flyoutRef={flyoutRef}
            popoverRect={contentRef.current?.getBoundingClientRect() ?? null}
            disabled={modelSettingsPending}
            onPick={(option) => void handleModelPick(hoveredFlyout.profile, hoveredFlyout.modelID, option)}
            onPointerEnter={() => {
              if (flyoutCloseTimerRef.current !== null) {
                window.clearTimeout(flyoutCloseTimerRef.current);
                flyoutCloseTimerRef.current = null;
              }
            }}
            onPointerLeave={scheduleFlyoutClose}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

// Wait for Radix to size the list. Only reveal a newly mounted or newly selected
// item so a background refresh won't undo the user's scrolling.
function revealPickerSelection(item: HTMLElement | null) {
  if (!item) return;
  const frame = requestAnimationFrame(() => item.scrollIntoView({ block: "nearest", inline: "nearest" }));
  return () => cancelAnimationFrame(frame);
}

function ScrollFadeArea({
  "aria-label": ariaLabel,
  children,
  className,
  contentKey,
  onScroll,
  role,
}: {
  "aria-label"?: string;
  children: ReactNode;
  className?: string;
  contentKey?: string | number;
  onScroll?: () => void;
  role?: string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ up: false, down: false });

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const up = el.scrollTop > 2;
    const down = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
    setEdge((prev) => (prev.up === up && prev.down === down ? prev : { up, down }));
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(el);
    return () => observer.disconnect();
  }, [contentKey, updateScrollState]);

  const maskStyle = useMemo(() => {
    const gradient = edge.up && edge.down
      ? "linear-gradient(to bottom, transparent 0px, black 20px, black calc(100% - 24px), transparent 100%)"
      : edge.up
        ? "linear-gradient(to bottom, transparent 0px, black 20px, black 100%)"
        : edge.down
          ? "linear-gradient(to bottom, black 0px, black calc(100% - 24px), transparent 100%)"
          : undefined;
    return gradient ? { maskImage: gradient, WebkitMaskImage: gradient } : undefined;
  }, [edge.down, edge.up]);

  return (
    <div
      ref={scrollRef}
      role={role}
      aria-label={ariaLabel}
      className={cn("scroll-pt-5 scroll-pb-6", className)}
      style={maskStyle}
      onScroll={() => {
        updateScrollState();
        onScroll?.();
      }}
    >
      {children}
    </div>
  );
}

function PickerBrandIcon({
  name,
  sizeClassName = "size-4",
  iconClassName,
}: {
  name: string;
  sizeClassName?: string;
  iconClassName?: string;
}) {
  return <BrandIcon className={cn("shrink-0", sizeClassName)} iconClassName={iconClassName} name={name} variant="mark" />;
}

function modelTooltipText(profile: ModelCatalogProfile | undefined, name: string, effort: string) {
  return [profile?.localAgent && profile.displayName, name, effort].filter(Boolean).join(" · ");
}

function providerBrandKey(profile?: ModelCatalogProfile) {
  if (profile?.id === codexProfileID) return "codex";
  if (profile?.localAgent) return profile.brand || "antigravity";
  return profile?.brand || profile?.displayName || profile?.id || "";
}

function reasoningOptionLabel(value: string, selection: ResolvedModelSelection | null, t: (key: string) => string) {
  if (!value) return t("provider.reasoningEffort.auto");
  if (selection?.provider === codexProfileID && (value === "ultra" || value === "persistent")) {
    return t(`provider.reasoningEffort.${value}`);
  }
  return AGENT_EFFORT_ORDER.includes(value)
    ? t(`provider.reasoningEffort.${value}`)
    : selection?.localAgent?.reasoningOptions.find(option => option.value === value)?.name || value;
}

function modelBrandKey(id: string, displayName: string | undefined, profile?: ModelCatalogProfile) {
  return providerBrandForModel(id) || providerBrandForModel(displayName) || providerBrandKey(profile);
}

function isSyncableProfile(profile: ProviderProfile | undefined | null): boolean {
  if (!profile?.brand) return false;
  const brand = profile.brand.toLowerCase();
  return brand === "buzzhive" || brand === "openrouter";
}

function formatModelCostMultiplier(costMultiplier: number | undefined | null, freeLabel: string): string | null {
  if (costMultiplier === undefined || costMultiplier === null) {
    return null;
  }
  if (costMultiplier === 0) {
    return freeLabel;
  }
  if (costMultiplier < 0.01) {
    return "<0.01x";
  }
  if (costMultiplier < 1) {
    const formatted = parseFloat(costMultiplier.toFixed(2));
    return `${formatted}x`;
  }
  const formatted = parseFloat(costMultiplier.toFixed(1));
  return `${formatted}x`;
}

type HoveredModelEffortFlyout = {
  activeEffort: string;
  anchorRect: { bottom: number; left: number; right: number; top: number };
  modelID: string;
  options: string[];
  profile: ModelCatalogProfile;
  selection: ResolvedModelSelection;
};

function effortOptionsForSelection(selection: ResolvedModelSelection | null): string[] {
  const options = reasoningEffortOptionsForSelection(selection);
  if (options.length === 0) return [];
  const recommended = recommendedReasoningEffortForSelection(selection);
  return !recommended ? ["", ...options] : options;
}

function ModelEffortFlyout({
  disabled,
  flyout,
  flyoutRef,
  onPick,
  onPointerEnter,
  onPointerLeave,
  popoverRect,
}: {
  disabled: boolean;
  flyout: HoveredModelEffortFlyout;
  flyoutRef: React.RefObject<HTMLDivElement | null>;
  onPick: (option: string) => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  popoverRect: DOMRect | null;
}) {
  const { t } = useI18n();
  if (typeof document === "undefined") {
    return null;
  }

  const flyoutWidth = 112;
  const estimatedHeight = flyout.options.length * 30 + 10;
  const rightEdge = popoverRect ? popoverRect.right : flyout.anchorRect.right;
  const left = Math.max(8, Math.min(rightEdge + 6, window.innerWidth - flyoutWidth - 8));
  const top = Math.max(8, Math.min(flyout.anchorRect.top - 4, window.innerHeight - estimatedHeight - 8));

  return createPortal(
    <div
      ref={flyoutRef}
      role="menu"
      aria-label={t("provider.reasoningEffort")}
      data-model-effort-flyout={`${flyout.profile.id}:${flyout.modelID}`}
      style={{ left: `${left}px`, top: `${top}px`, width: `${flyoutWidth}px` }}
      className="fixed z-50 rounded-xl border border-border/80 bg-popover p-1 text-popover-foreground shadow-lg"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <div className="pudding-menu-list grid gap-0.5">
        {flyout.options.map((option, index) => {
          const selected = option === flyout.activeEffort;
          const effortColor = getEffortColor(index, flyout.options.length);
          const optionLabel = reasoningOptionLabel(option, flyout.selection, t);
          return (
            <button
              key={option || "auto"}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              disabled={disabled}
              data-model-effort-option={`${flyout.profile.id}:${flyout.modelID}:${option}`}
              className={cn(
                "flex h-[28px] w-full items-center gap-2 rounded-md px-2 text-left text-xs cursor-default",
                appPopoverItemStateClassName,
                selected && cn(appPopoverSelectedItemStateClassName, effortColor.text),
              )}
              onClick={() => onPick(option)}
            >
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", effortColor.bg)} />
              <span className="min-w-0 flex-1 truncate">{optionLabel}</span>
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

function ProfileModels({
  activeModelKey,
  activeReasoning,
  currentModel,
  editingExecution,
  canPick,
  disabled,
  hoveredModelID,
  probingModel,
  isCurrentProfile,
  onHoverLeave,
  onHoverModel,
  onPick,
  profile,
  resolveSelection,
}: {
  activeModelKey: string;
  activeReasoning: string;
  currentModel: string;
  editingExecution: boolean;
  canPick: (selection: ResolvedModelSelection | null) => boolean;
  disabled: boolean;
  hoveredModelID: string | null;
  probingModel?: string;
  isCurrentProfile: boolean;
  onHoverLeave: () => void;
  onHoverModel: (flyout: HoveredModelEffortFlyout) => void;
  onPick: (model: string) => void;
  profile: ModelCatalogProfile;
  resolveSelection: (provider: string, model: string) => ResolvedModelSelection | null;
}) {
  const { t } = useI18n();
  const preferredByModel = useReasoningEffortPreferenceStore((state) => state.byModel);
  const models = profile.models.filter((model) => Boolean(model.id));
  if (models.length === 0) {
    return (
      <div className="px-2.5 py-1 text-xs text-muted-foreground">
        {t(profile.localAgent ? "picker.noAgentModels" : "picker.noModels")}
      </div>
    );
  }

  return (
    <div className="pudding-menu-list grid gap-0.5">
      {models.map((model) => {
        const configuration = model.configuration;
        const selected = isCurrentProfile && currentModel === model.id;
        const resolved = resolveSelection(profile.id, model.id);
        const unavailable = Boolean(configuration?.unavailable);
        if (!unavailable && !canPick(resolved)) return null;
        const label = formatModelLabel(model.id, model.displayName);
        const costBadge = formatModelCostMultiplier(configuration?.costMultiplier, t("models.cost_free"));
        const selection = unavailable ? null : resolved;
        const options = effortOptionsForSelection(selection);
        const hasEffortFlyout = Boolean(selection && options.length > 0);
        const rowModelKey = selection ? modelSelectionKey(selection) : "";
        const rowPreferred = rowModelKey && rowModelKey === activeModelKey
          ? activeReasoning
          : (rowModelKey ? preferredByModel[editingExecution ? `execution:${rowModelKey}` : rowModelKey] || "" : "");
        const rowActiveEffort = selection ? resolveReasoningEffortForSelection(selection, rowPreferred) : "";
        const rowEffortLabel = hasEffortFlyout ? reasoningOptionLabel(rowActiveEffort, selection, t) : "";
        const rowEffortIndex = hasEffortFlyout ? Math.max(0, options.indexOf(rowActiveEffort)) : -1;
        const rowEffortColor = hasEffortFlyout ? getEffortColor(rowEffortIndex, options.length) : null;
        const flyoutOpen = hoveredModelID === model.id;

        return (
          <button
            key={model.id}
            ref={selected ? revealPickerSelection : undefined}
            data-model-option={`${profile.id}:${model.id}`}
            data-submenu-open={flyoutOpen ? "" : undefined}
            aria-busy={probingModel === rowModelKey || undefined}
            aria-current={selected ? "true" : undefined}
            className={cn(
              "group/model-row flex h-[30px] w-full min-w-0 items-center gap-1 overflow-hidden rounded-md px-2 text-left text-[13px] cursor-default",
              appPopoverItemStateClassName,
              selected && cn(appPopoverSelectedItemStateClassName, "text-foreground font-medium"),
              flyoutOpen && !selected && "bg-interactive-hover",
              unavailable && "opacity-50 hover:bg-transparent cursor-not-allowed",
            )}
            type="button"
            disabled={disabled || unavailable}
            onPointerEnter={(event) => {
              if (event.pointerType === "touch") return;
              if (!hasEffortFlyout || !selection) {
                onHoverLeave();
                return;
              }
              const rect = event.currentTarget.getBoundingClientRect();
              onHoverModel({
                activeEffort: rowActiveEffort,
                anchorRect: { bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top },
                modelID: model.id,
                options,
                profile,
                selection,
              });
            }}
            onPointerLeave={(event) => {
              if (event.pointerType === "touch") return;
              onHoverLeave();
            }}
            onClick={() => !unavailable && onPick(model.id)}
          >
            <span aria-hidden className="flex shrink-0">
              <PickerBrandIcon name={modelBrandKey(model.id, model.displayName, profile)} sizeClassName="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              <span className={cn("min-w-0 truncate", unavailable && "line-through text-muted-foreground")}>
                {label}
              </span>
              {unavailable ? (
                <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none tracking-wide select-none bg-destructive/10 text-destructive dark:bg-destructive/20 dark:text-destructive">
                  {t("models.unavailable")}
                </span>
              ) : costBadge ? (
                <span
                  className={cn(
                    "shrink-0 rounded-full py-0.5 text-[10px] font-medium leading-none tabular-nums select-none",
                    configuration?.costMultiplier === 0
                      ? "bg-emerald-500/15 px-1.5 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400"
                      : "text-muted-foreground/75",
                  )}
                >
                  {costBadge}
                </span>
              ) : null}
            </span>
            {probingModel === rowModelKey ? <Spinner className="size-3 shrink-0" /> : hasEffortFlyout ? (
              <span className="flex shrink-0 items-center gap-0.5 text-[11px] leading-none">
                <span
                  className={cn(
                    "min-w-[1.75rem] text-right select-none",
                    selected || flyoutOpen
                      ? rowEffortColor?.text
                      : "text-muted-foreground/75",
                  )}
                >
                  {rowEffortLabel}
                </span>
                <ChevronRight
                  aria-hidden
                  className={cn(
                    "size-3 shrink-0 transition-colors",
                    flyoutOpen ? "text-foreground" : "text-muted-foreground/45 group-hover/model-row:text-muted-foreground",
                  )}
                />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
