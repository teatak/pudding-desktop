import { useQueryClient } from "@tanstack/react-query";
import { Broom, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RefreshCw, RotateCcw } from "@/components/icons";
import { AppTooltip, AppTooltipProvider } from "@/components/AppTooltip";
import { Spinner } from "@/components/Spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/lib/notifications";

import {
  patchProvider,
  type ProviderProfile,
  type Session,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AntigravityQuota } from "@/components/AntigravityQuota";
import { CodexAccountMenu, CodexAccountStatus } from "@/components/CodexAccountMenu";
import { BrandIcon } from "@/components/BrandIcons";
import { AppDropdownMenuContent, AppDropdownMenuRadioItem, AppDropdownMenuSeparator } from "@/components/AppMenu";
import { DropdownMenu, DropdownMenuRadioGroup, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AppPopoverContent as PopoverContent,
  appPopoverItemStateClassName,
  appPopoverSelectedItemStateClassName,
} from "@/components/AppPopover";
import { modelSelectionKey, type ResolvedModelSelection } from "@/lib/modelSelection";
import { antigravityProfileID, codexProfileID, resolveCatalogModel, type ModelCatalogProfile } from "@/lib/modelCatalog";
import { useModelCatalog, type LocalAgentChoices } from "@/hooks/useModelCatalog";
import { useCodexAction } from "@/hooks/useCodexAccount";
import { useProviderModelSync } from "@/hooks/useProviderModelSync";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import {
  STANDARD_REASONING_EFFORT_OPTIONS,
  reasoningEffortOptionsForSelection,
  recommendedReasoningEffortForSelection,
  resolveReasoningEffortForSelection,
} from "@/lib/reasoningEffort";
import { getEffortColor, SteppedSlider } from "@/components/SteppedSlider";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { useSessionModelSettings } from "@/hooks/useSessionModelSettings";
import { formatModelLabel } from "@/lib/model";
import { openExternalURL } from "@/lib/desktopBridge";
import { cn } from "@/lib/utils";
import { providerBrandForModel } from "@/provider/presets";
import { resolveModelDisplayName, useModelDisplayNameStore } from "@/state/modelDisplayNameStore";

const agyInstallURL = "https://antigravity.google/download/";
import { useReasoningEffortPreferenceStore } from "@/state/reasoningEffortPreferenceStore";

type ModelReasoningPickerProps = {
  token: string;
  session?: Session;
  value?: { provider?: string; model?: string };
  reasoningValue: string;
  onChange?: (value: { provider: string; model: string }) => void;
  onAfterClose?: () => void;
  onReasoningChange: (selection: ResolvedModelSelection, value: string) => void;
  iconOnly?: boolean;
  allowLocalAgents?: LocalAgentChoices;
  className?: string;
};

export function ModelReasoningPicker({
  token,
  session,
  value,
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
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const interactedOutsideRef = useRef(false);
  const triggerButtonRef = useRef<HTMLButtonElement>(null);
  const [displayAsSliderView, setDisplayAsSliderView] = useState(false);
  const [preservedWidth, setPreservedWidth] = useState<number | null>(null);
  const sliderViewTimerRef = useRef<number | null>(null);
  const { sync: syncProfile, syncingIDs } = useProviderModelSync(token);
  const lastSyncedRef = useRef<Record<string, number>>({});
  const { update: updateModelSettings, pending: modelSettingsPending } = useSessionModelSettings(token, session?.id);

  const clearSliderViewTimer = useCallback(() => {
    if (sliderViewTimerRef.current !== null) {
      window.clearTimeout(sliderViewTimerRef.current);
      sliderViewTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSliderViewTimer, [clearSliderViewTimer]);

  const providersQuery = useModelCatalog(token, allowLocalAgents, open);
  const codexAction = useCodexAction(token);
  const profiles = providersQuery.profiles;
  const resolveSelection = useCallback(
    (provider: string, model: string) => resolveCatalogModel(profiles, { provider, model }),
    [profiles],
  );

  const selectableProfiles = useMemo(
    () => profiles.filter((profile) => profile.localAgent || profile.models.some((model) => model.id)),
    [profiles],
  );
  const selectedProvider = session?.provider || value?.provider || "";
  const selectedModel = session?.model || value?.model || "";
  const activeProfile = profiles.find((p) => p.id === selectedProvider);
  const currentModelAvailable = Boolean(
    selectedProvider &&
      selectedModel &&
      activeProfile?.models.some((model) => model.id === selectedModel),
  );
  const localAgentSelected = Boolean(activeProfile?.localAgent);
  const visibleModel = currentModelAvailable || selectedProvider.startsWith("local_agent:") ? selectedModel : "";
  const resolvedSelection = useMemo(
    () => (currentModelAvailable ? resolveSelection(selectedProvider, selectedModel) : null),
    [currentModelAvailable, resolveSelection, selectedModel, selectedProvider],
  );
  const reasoningOptions = useMemo(() => reasoningEffortOptionsForSelection(resolvedSelection), [resolvedSelection]);
  const recommendedReasoning = useMemo(
    () => recommendedReasoningEffortForSelection(resolvedSelection),
    [resolvedSelection],
  );
  const effectiveReasoning = resolveReasoningEffortForSelection(resolvedSelection, reasoningValue);
  const [selectedReasoning, setSelectedReasoning] = useState<string | null>(null);

  const [view, setView] = useState<"slider" | "catalog">("slider");
  const [viewedProfileID, setViewedProfileID] = useState(selectedProvider);
  const pendingProfileIDRef = useRef<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const previousHeightRef = useRef<{ height: number; duration: number } | null>(null);
  const heightAnimationRef = useRef<Animation | null>(null);

  const changeView = useCallback((next: "slider" | "catalog") => {
    if (next === view) return;
    // Capture the visible height before replacing the panel, including an
    // interrupted transition. The new panel supplies its own natural height.
    previousHeightRef.current = contentRef.current
      ? { height: contentRef.current.getBoundingClientRect().height, duration: 120 }
      : null;
    pendingProfileIDRef.current = null;
    setView(next);
  }, [view]);

  const handleProfileMenuClose = useCallback(() => {
    const next = pendingProfileIDRef.current;
    pendingProfileIDRef.current = null;
    if (!open || view !== "catalog" || !next || next === viewedProfileID || !selectableProfiles.some(profile => profile.id === next)) return;
    // Radix calls this after the menu's exit animation and unmount. Keep the
    // old list and anchor in place until then, before resizing the outer panel.
    previousHeightRef.current = contentRef.current
      ? { height: contentRef.current.getBoundingClientRect().height, duration: 120 }
      : null;
    setViewedProfileID(next);
  }, [open, view, viewedProfileID, selectableProfiles]);

  useLayoutEffect(() => {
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
  }, [open, view, viewedProfileID]);

  useEffect(() => () => heightAnimationRef.current?.cancel(), []);

  useEffect(() => {
    if (!modelSettingsPending) {
      setSelectedReasoning(null);
    }
  }, [reasoningValue, visibleModel, open, modelSettingsPending]);

  const viewedProfile = selectableProfiles.find((profile) => profile.id === viewedProfileID) || selectableProfiles[0];
  const viewingCodex = viewedProfile?.id === codexProfileID;
  const { localQuery: agentStatus, remoteAgents, codex } = providersQuery;
  const viewingAntigravity = viewedProfile?.id === antigravityProfileID;
  const codexModels = codex.models;
  const showCodexAccount = viewingCodex && (capabilities.configuration || Boolean(remoteAgents && codex.account.data?.accounts.length));
  const waitingForRemoteModels = remoteAgents && selectableProfiles.length === 0 &&
    (providersQuery.isFetching || agentStatus.isFetching || codex.account.isFetching || codexModels.isFetching);
  const waitingForModels = waitingForRemoteModels ||
    (providersQuery.isLoading && !selectableProfiles.some(profile => profile.models.length > 0));
  const showAgentPlaceholder = !remoteAgents && viewingAntigravity && agentStatus.data?.status !== "ready";

  const isSliderViewActive = open && view === "slider" && reasoningOptions.length > 0;

  useEffect(() => {
    // Switching accounts can remove the current model. Keep the catalog open
    // when a later switch makes that model's effort controls available again.
    if (open && view === "slider" && reasoningOptions.length === 0) setView("catalog");
  }, [open, view, reasoningOptions.length]);

  useEffect(() => {
    if (isSliderViewActive) {
      clearSliderViewTimer();
      if (triggerButtonRef.current && preservedWidth === null) {
        setPreservedWidth(triggerButtonRef.current.getBoundingClientRect().width);
      }
      setDisplayAsSliderView(true);
    } else if (displayAsSliderView) {
      if (!open) {
        sliderViewTimerRef.current = window.setTimeout(() => {
          setDisplayAsSliderView(false);
          setPreservedWidth(null);
          sliderViewTimerRef.current = null;
        }, 150);
      } else {
        clearSliderViewTimer();
        setDisplayAsSliderView(false);
        setPreservedWidth(null);
      }
    }
  }, [isSliderViewActive, open, displayAsSliderView, preservedWidth, clearSliderViewTimer]);

  const activeReasoning = selectedReasoning ?? effectiveReasoning;
  const sliderOptions = reasoningOptions.length > 0 && !recommendedReasoning ? ["", ...reasoningOptions] : reasoningOptions;
  const activeModelEntry = visibleModel
    ? activeProfile?.models.find((model) => model.id === visibleModel)
    : undefined;
  const rememberedDisplayName = useModelDisplayNameStore((state) =>
    visibleModel ? resolveModelDisplayName(state.byKey, selectedProvider, visibleModel) : undefined,
  );
  const activeDisplayName = activeModelEntry ? activeModelEntry.displayName : rememberedDisplayName;
  const activeBrand = visibleModel
    ? modelBrandKey(visibleModel, activeDisplayName, activeProfile)
    : "";
  const label = visibleModel
    ? formatModelLabel(visibleModel, activeDisplayName)
    : t("picker.selectModel");
  const effortLabel = (value: string) => reasoningOptionLabel(value, resolvedSelection, t);
  const reasoningLabel = reasoningOptions.length > 0 ? effortLabel(activeReasoning) : "";
  const activeReasoningIndex = reasoningOptions.length > 0
    ? Math.max(0, sliderOptions.indexOf(activeReasoning))
    : -1;
  const reasoningEffortColor = reasoningLabel
    ? getEffortColor(activeReasoningIndex, sliderOptions.length)
    : null;
  const modelLabel = localAgentSelected ? `${activeProfile?.displayName} · ${label}` : label;
  const triggerLabel = reasoningLabel ? `${modelLabel} · ${reasoningLabel}` : modelLabel;
  const isSliderMode = displayAsSliderView;
  const triggerText = isSliderMode ? t("provider.reasoningEffort.selectEffort") : triggerLabel;

  const handleReasoningSelect = useCallback(
    (next: string) => {
      if (!resolvedSelection) {
        return;
      }
      setSelectedReasoning(next);
      onReasoningChange(resolvedSelection, next);
    },
    [onReasoningChange, resolvedSelection],
  );

  const handleModelPick = useCallback(
    async (profile: ModelCatalogProfile, model: string) => {
      setSelectedReasoning(null);
      const nextSelection = resolveSelection(profile.id, model);
      if (!nextSelection) {
        return;
      }
      const nextModelKey = modelSelectionKey(nextSelection);
      const preferredReasoning = resolvedSelection && modelSelectionKey(resolvedSelection) === nextModelKey
        ? reasoningValue
        : useReasoningEffortPreferenceStore.getState().byModel[nextModelKey] || "";
      const nextReasoning = resolveReasoningEffortForSelection(nextSelection, preferredReasoning);
      if (session && capabilities.modelSettings) {
        try { await updateModelSettings({ provider: profile.id, model, reasoningEffort: nextReasoning }); }
        catch { return; } // The mutation reports the failure; keep the catalog and previous selection.
      } else {
        onChange?.({ provider: profile.id, model });
        onReasoningChange(nextSelection, nextReasoning);
      }
      if (reasoningEffortOptionsForSelection(nextSelection).length > 0) {
        changeView("slider");
      } else {
        setOpen(false);
      }
    },
    [capabilities.modelSettings, changeView, onChange, onReasoningChange, reasoningValue, resolvedSelection, resolveSelection, session, updateModelSettings],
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
        if (currentModelAvailable && selectedProvider === profile.id) {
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
    [currentModelAvailable, handleModelPick, pruningProfileID, queryClient, selectedModel, selectedProvider, t, token],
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
            {reasoningOptions.length > 0 ? (
              <>
                <AppTooltip content={t("common.back")}>
                  <button
                    type="button"
                    aria-label={t("common.back")}
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded cursor-default hover:text-foreground",
                      appPopoverItemStateClassName,
                    )}
                    onClick={() => changeView("slider")}
                  >
                    <ChevronLeft aria-hidden className="size-3.5" />
                  </button>
                </AppTooltip>
                <span aria-hidden className="mx-1 h-3.5 w-px shrink-0 bg-border/60" />
              </>
            ) : null}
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
                      "flex h-6 min-w-0 items-center gap-1 rounded px-2 font-medium text-left cursor-default hover:text-foreground sm:hidden",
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
              <CodexAccountMenu catalog={codex} action={codexAction} manageAccounts={capabilities.configuration} />
            ) : (
              <span className={cn("truncate px-2 font-medium", selectableProfiles.length > 1 && "hidden sm:block")} title={catalogProfile.displayName}>{catalogProfile.displayName}</span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {catalogProfile.id === antigravityProfileID && (
              <AntigravityQuota token={token} remote={providersQuery.remoteAgents} />
            )}
            {catalogProfile.localAgent ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    aria-label={t("picker.syncModels")}
                    disabled={localSync.isFetching}
                    className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground cursor-default"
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
                    className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive cursor-default"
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
                    className="flex size-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-interactive-hover hover:text-foreground cursor-default"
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
        clearSliderViewTimer();
        pendingProfileIDRef.current = null;
        if (next) {
          if (codex.account.isEnabled) void codex.account.refetch({ cancelRefetch: false });
          if (remoteAgents) {
            if (!agentStatus.isFetching && !agentStatus.data?.models.length) void agentStatus.refetch({ cancelRefetch: false });
            if (codexModels.isEnabled && !codexModels.isFetching && codexModels.isStale) void codexModels.refetch({ cancelRefetch: false });
          }
          interactedOutsideRef.current = false;
          const isSlider = reasoningOptions.length > 0;
          setView(isSlider ? "slider" : "catalog");
          setViewedProfileID(selectedProvider);
          if (triggerButtonRef.current) {
            setPreservedWidth(triggerButtonRef.current.getBoundingClientRect().width);
          }
          if (isSlider) {
            setDisplayAsSliderView(true);
          }
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerButtonRef}
          disabled={Boolean(session && !capabilities.modelSettings)}
          aria-busy={modelSettingsPending}
          style={
            !iconOnly && isSliderMode && preservedWidth
              ? {
                  width: `${preservedWidth}px`,
                  minWidth: `${preservedWidth}px`,
                  maxWidth: `${preservedWidth}px`,
                }
              : undefined
          }
          aria-label={`${t("session.model")}: ${triggerText}`}
          title={open ? undefined : triggerText}
          className={cn(
            "pudding-composer-model-picker group/model-picker h-8 shrink rounded-full border-0 bg-transparent py-0 text-xs font-normal text-[var(--composer-control-foreground)] transition-none",
            iconOnly
              ? "w-8 max-w-8 flex-none justify-center p-0"
              : cn(
                  "min-w-0 gap-1.5 pr-1.5",
                  isSliderMode || reasoningLabel
                    ? "max-w-[14rem] sm:max-w-[16rem]"
                    : "max-w-[11.5rem] sm:max-w-[13rem]",
                ),
            !iconOnly && (visibleModel ? "pl-1.5" : "pl-2"),
            className,
          )}
          size="sm"
          variant="ghost"
        >
          {visibleModel ? (
            activeBrand
              ? <PickerBrandIcon name={activeBrand} sizeClassName="size-4" />
              : <span className="grid size-4 shrink-0 place-items-center rounded-[5px] bg-background/60 text-[10px] text-foreground">{(activeProfile?.displayName || selectedProvider).slice(0, 1).toUpperCase()}</span>
          ) : null}
          {iconOnly ? null : isSliderMode ? (
            <span className="flex h-5 min-w-0 flex-1 items-center gap-1 overflow-hidden">
              <span className="pudding-composer-model-label min-w-0 flex-1 truncate">
                {t("provider.reasoningEffort.selectEffort")}
              </span>
              <ChevronDown className={cn("size-3 shrink-0", visibleModel ? "text-muted-foreground" : "text-current")} />
            </span>
          ) : (
            <span className={cn("flex h-5 min-w-0 flex-1 items-center gap-1 overflow-hidden", !visibleModel && "text-warning")}>
              <span className="pudding-composer-model-label min-w-0 flex-1 truncate">{label}</span>
              {reasoningLabel ? (
                <span
                  className="pudding-composer-reasoning-detail shrink-0 text-muted-foreground/65"
                  data-effort-level={activeReasoning}
                >
                  {reasoningLabel}
                </span>
              ) : null}
              <ChevronDown className={cn("size-3 shrink-0", visibleModel ? "text-muted-foreground" : "text-current")} />
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        align="center"
        className={cn("max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[17.5rem] max-w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0", !(view === "slider" && reasoningOptions.length > 0) && "sm:w-80")}
        collisionPadding={8}
        side="top"
        sideOffset={8}
        onOpenAutoFocus={(event) => {
          if (isSliderViewActive) return;
          event.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
        onPointerDownOutside={(event) => {
          if (triggerButtonRef.current?.contains(event.target as Node)) {
            event.preventDefault();
          }
        }}
        onInteractOutside={(event) => {
          if (!triggerButtonRef.current?.contains(event.target as Node)) {
            interactedOutsideRef.current = true;
          }
        }}
        onCloseAutoFocus={(event) => {
          if (onAfterClose) {
            event.preventDefault();
            if (!interactedOutsideRef.current) {
              onAfterClose();
            }
          }
        }}
      >
        {view === "slider" && reasoningOptions.length > 0 ? (
          <div className="w-full p-2.5">
            {/* 单行 Header：展示 Logo、模型名 · 档位高亮、紧随其后的下钻箭头（hover不位移）、重置按钮 */}
            <div className="flex h-8 items-center justify-between gap-1.5 border-b border-border/60 pb-1.5">
              <button
                type="button"
                className={cn(
                  "flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors cursor-default",
                  appPopoverItemStateClassName,
                )}
                data-model-catalog-open
                onClick={() => changeView("catalog")}
              >
                {activeBrand ? <PickerBrandIcon name={activeBrand} sizeClassName="size-4" /> : null}
                <span className="min-w-0 truncate text-xs font-medium text-foreground">
                  {label}
                </span>
                {resolvedSelection?.modelConfig?.costMultiplier !== undefined ? (
                  <span
                    className={cn(
                      "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tracking-wide select-none",
                      resolvedSelection.modelConfig.costMultiplier === 0
                        ? "bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {formatModelCostMultiplier(resolvedSelection.modelConfig.costMultiplier, t("models.cost_free"))}
                  </span>
                ) : null}
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              </button>
              <div className="flex shrink-0 items-center gap-1">
                <span
                  className={cn(
                    "text-xs whitespace-nowrap transition-colors select-none",
                    reasoningEffortColor?.text,
                  )}
                  data-effort-heading={activeReasoning}
                >
                  {reasoningLabel}
                </span>
                <AppTooltip content={t("provider.reasoningEffort.reset")}>
                  <button
                    type="button"
                    aria-label={t("provider.reasoningEffort.reset")}
                    disabled={modelSettingsPending || activeReasoning === recommendedReasoning}
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors cursor-default",
                      activeReasoning !== recommendedReasoning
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

            {/* 分段滑块 */}
            <div className="pt-2.5 px-0.5">
              <SteppedSlider
                options={sliderOptions}
                optionLabel={effortLabel}
                showLabels
                value={activeReasoning}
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
                  className="hidden w-12 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border/40 p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex"
                >
                  {selectableProfiles.map((profile, index) => <div key={profile.id} className={profile.localAgent && index > 0 && !selectableProfiles[index - 1].localAgent ? "mt-0.5 border-t border-border/50 pt-1" : undefined}>
                    <AppTooltip content={profile.displayName} side="right">
                      <button
                        type="button"
                        aria-label={profile.displayName}
                        aria-pressed={viewedProfile.id === profile.id}
                        data-model-source={profile.id}
                        className={cn(
                          "relative flex h-8 w-full items-center justify-center rounded-md transition-opacity",
                          appPopoverItemStateClassName,
                          viewedProfile.id === profile.id ? cn(appPopoverSelectedItemStateClassName, "opacity-100") : "opacity-70 hover:opacity-100",
                        )}
                        onClick={() => {
                          if (profile.id === viewedProfile.id) return;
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
                  contentKey={`${viewedProfile.models.length}:${viewingCodex ? codexModels.fetchStatus : agentStatus.fetchStatus}`}
                  className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                >
                  {showCodexAccount && <CodexAccountStatus catalog={codex} action={codexAction} manageAccounts={capabilities.configuration} />}
                  {showAgentPlaceholder ? (
                    <div role="status" className="space-y-2 p-2.5 text-xs text-muted-foreground">
                      <p>{t(agentStatus.isFetching ? "picker.agentLoading" : agentStatus.error ? "picker.agentUnavailable" : "picker.agentNotInstalled")}</p>
                      {!agentStatus.isFetching && (
                        <>
                          <p>{t("picker.agentSetup")}</p>
                          <button
                            type="button"
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-1 -ml-1.5 text-xs font-medium text-foreground/85 transition-colors hover:bg-interactive-hover hover:text-foreground hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            onClick={() => void openExternalURL(agyInstallURL)}
                          >
                            <span>{t("picker.agentInstall")}</span>
                            <ExternalLink className="size-3 shrink-0 opacity-75" aria-hidden="true" />
                          </button>
                        </>
                      )}
                      {!agentStatus.isFetching && agentStatus.error && <p className="break-words text-destructive">{agentStatus.error.message}</p>}
                    </div>
                  ) : (!viewingCodex || viewedProfile.models.length > 0) && (
                    <>
                      <ProfileModels
                        currentModel={currentModelAvailable && selectedProvider === viewedProfile.id ? selectedModel : ""}
                        isCurrentProfile={currentModelAvailable && selectedProvider === viewedProfile.id}
                        profile={viewedProfile}
                        disabled={modelSettingsPending}
                        onPick={(model) => void handleModelPick(viewedProfile, model)}
                      />
                      {viewingAntigravity && agentStatus.isRefetchError && !agentStatus.isFetching && (
                        <p role="status" className="break-words px-2.5 py-1.5 text-xs text-destructive">
                          {remoteAgents ? t("picker.modelsRefreshFailed") : agentStatus.error.message}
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
      </PopoverContent>
    </Popover>
  );
}

function ScrollFadeArea({
  "aria-label": ariaLabel,
  children,
  className,
  contentKey,
  role,
}: {
  "aria-label"?: string;
  children: ReactNode;
  className?: string;
  contentKey?: string | number;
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
      className={className}
      style={maskStyle}
      onScroll={updateScrollState}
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

function providerBrandKey(profile?: ModelCatalogProfile) {
  if (profile?.id === codexProfileID) return "codex";
  if (profile?.localAgent) return profile.brand || "antigravity";
  return profile?.brand || profile?.displayName || profile?.id || "";
}

function reasoningOptionLabel(value: string, selection: ResolvedModelSelection | null, t: (key: string) => string) {
  if (!value) return t("provider.reasoningEffort.auto");
  if (selection?.provider === codexProfileID && value === "ultra") return t("provider.reasoningEffort.ultra");
  return (STANDARD_REASONING_EFFORT_OPTIONS as readonly string[]).includes(value)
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

function ProfileModels({
  profile,
  disabled,
  currentModel,
  isCurrentProfile,
  onPick,
}: {
  profile: ModelCatalogProfile;
  disabled: boolean;
  currentModel: string;
  isCurrentProfile: boolean;
  onPick: (model: string) => void;
}) {
  const { t } = useI18n();
  const models = profile.models.filter((model) => Boolean(model.id));
  if (models.length === 0) {
    return <div className="px-2.5 py-1 text-xs text-muted-foreground">{t("picker.noModels")}</div>;
  }

  return (
    <div className="grid gap-0.5">
      {models.map((model) => {
        const configuration = model.configuration;
        const selected = isCurrentProfile && currentModel === model.id;
        const unavailable = Boolean(configuration?.unavailable);
        const label = formatModelLabel(model.id, model.displayName);
        const costBadge = formatModelCostMultiplier(configuration?.costMultiplier, t("models.cost_free"));

        return (
          <button
            key={model.id}
            data-model-option={`${profile.id}:${model.id}`}
            aria-current={selected ? "true" : undefined}
            className={cn(
              "flex h-[30px] w-full min-w-0 items-center gap-2 overflow-hidden rounded-md px-2 text-left text-[13px] cursor-default",
              appPopoverItemStateClassName,
              selected && cn(appPopoverSelectedItemStateClassName, "text-foreground font-medium"),
              unavailable && "opacity-50 hover:bg-transparent cursor-not-allowed",
            )}
            type="button"
            disabled={disabled || unavailable}
            onClick={() => !unavailable && onPick(model.id)}
          >
            <span aria-hidden className="flex shrink-0">
              <PickerBrandIcon name={modelBrandKey(model.id, model.displayName, profile)} sizeClassName="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              <span className={cn("block min-w-0 flex-1 truncate", unavailable && "line-through text-muted-foreground")}>
                {label}
              </span>
            </span>
            {unavailable ? (
              <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tracking-wide select-none bg-destructive/10 text-destructive dark:bg-destructive/20 dark:text-destructive">
                {t("models.unavailable")}
              </span>
            ) : costBadge ? (
              <span
                className={cn(
                  "shrink-0 rounded py-0.5 text-[10px] font-medium leading-none tabular-nums select-none",
                  configuration?.costMultiplier === 0
                    ? "bg-emerald-500/15 px-1.5 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400"
                    : "text-muted-foreground",
                )}
              >
                {costBadge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
