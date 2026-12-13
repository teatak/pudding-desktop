import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Monitor, Moon, RefreshCw, RotateCcw, Sun } from "@/components/icons";
import { useEffect, useMemo, useState } from "react";

import { APIError, getSettings, getUserPrompt, putSettings, putUserPrompt, resetSettings } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { DialogSelectContent } from "@/components/DialogSelectContent";
import { Spinner } from "@/components/Spinner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { type LocalePreference, useI18n } from "@/i18n";
import { localeNames, supportedLocales } from "@/i18n/locales";
import { DEFAULT_GIT_COMMIT_LANGUAGE, SETTINGS_DEFAULTS, SETTINGS_KEYS, settingsWithDefaults } from "@/lib/appSettings";
import {
  type DesktopUpdateState,
  getDesktopUpdateState,
  onDesktopUpdateState,
  setDesktopPreviewUpdatesEnabled,
} from "@/lib/desktopBridge";
import { cn } from "@/lib/utils";
import { useSeasonalDecorStore } from "@/state/seasonalDecorStore";
import { setTheme, type Theme, useTheme } from "@/theme/theme";
import { toast } from "@/lib/notifications";
import { LocalWidgetDevelopmentSetting } from "@/studio/WidgetDevelopment";

import {
  SETTINGS_COMPACT_SELECT_CLASS,
  SETTINGS_CONTENT_CLASS,
  SETTINGS_CARD_CLASS,
  SETTINGS_GROUP_CLASS,
  SettingsActionRow,
  SettingsControlRow,
  SettingsNumberField,
  SettingsSection,
  SettingsToggleRow,
} from "./shared";

export function GeneralSettings({
  token,
  onDirtyChange,
  view = "general",
}: {
  token: string;
  onDirtyChange: (dirty: boolean) => void;
  view?: "general" | "advanced";
}) {
  const queryClient = useQueryClient();
  const { localePreference, setLocale, t } = useI18n();
  const { theme } = useTheme();
  const seasonalDecorEnabled = useSeasonalDecorStore((state) => state.enabled);
  const setSeasonalDecorEnabled = useSeasonalDecorStore((state) => state.setEnabled);
  const [promptContent, setPromptContent] = useState("");
  const [promptEdited, setPromptEdited] = useState(false);
  const [coolingEnabled, setCoolingEnabled] = useState(true);
  const [coolingKeepTurns, setCoolingKeepTurns] = useState("2");
  const [tailTurns, setTailTurns] = useState("2");
  const [autoThreshold, setAutoThreshold] = useState("80");
  const [agyThreshold, setAgyThreshold] = useState(SETTINGS_DEFAULTS[SETTINGS_KEYS.agyAutoCompactOverride]);
  const [showCompactSummary, setShowCompactSummary] = useState(true);
  const [showReasoning, setShowReasoning] = useState(true);
  const [showRawToolInfo, setShowRawToolInfo] = useState(true);
  const [showPreviewPluginVersions, setShowPreviewPluginVersions] = useState(false);
  const [showPreviewWidgetVersions, setShowPreviewWidgetVersions] = useState(false);
  const [toolOutputTextEnabled, setToolOutputTextEnabled] = useState(true);
  const [approvalDiagnostics, setApprovalDiagnostics] = useState(false);
  const [editorFontFamily, setEditorFontFamily] = useState("");
  const [editorFontSize, setEditorFontSize] = useState("12");
  const [gitCommitLanguage, setGitCommitLanguage] = useState(DEFAULT_GIT_COMMIT_LANGUAGE);
  const [settingsTransitionsReady, setSettingsTransitionsReady] = useState(false);
  const [desktopUpdateTransitionReady, setDesktopUpdateTransitionReady] = useState(false);
  const [pendingSettingSaveCount, setPendingSettingSaveCount] = useState(0);
  const [desktopUpdateState, setDesktopUpdateState] = useState<DesktopUpdateState | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  const settingsQuery = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: () => getSettings(token),
    enabled: Boolean(token),
  });
  const userPromptQuery = useQuery({
    queryKey: queryKeys.userPrompt(),
    queryFn: () => getUserPrompt(token),
    enabled: Boolean(token) && view === "general",
  });

  const savedSettings = useMemo(() => settingsWithDefaults(settingsQuery.data?.settings), [settingsQuery.data?.settings]);
  const savedPrompt = userPromptQuery.data?.content || "";
  const previewUpdateBusy =
    desktopUpdateState?.status === "checking" ||
    desktopUpdateState?.status === "available" ||
    desktopUpdateState?.status === "downloading" ||
    desktopUpdateState?.status === "downloaded" ||
    desktopUpdateState?.status === "preparing" ||
    desktopUpdateState?.status === "installing";

  useEffect(() => {
    if (view !== "advanced") {
      return;
    }
    let active = true;
    let receivedEvent = false;
    const unsubscribe = onDesktopUpdateState((state) => {
      if (active) {
        receivedEvent = true;
        setDesktopUpdateState(state);
      }
    });
    void getDesktopUpdateState().then((state) => {
      if (active && !receivedEvent) {
        setDesktopUpdateState(state);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [view]);

  useEffect(() => {
    if (!desktopUpdateState) {
      return;
    }
    const frameID = window.requestAnimationFrame(() => setDesktopUpdateTransitionReady(true));
    return () => window.cancelAnimationFrame(frameID);
  }, [desktopUpdateState]);

  useEffect(() => {
    if (userPromptQuery.isSuccess && !promptEdited) {
      setPromptContent(savedPrompt);
      setPromptEdited(false);
    }
  }, [promptEdited, savedPrompt, userPromptQuery.isSuccess]);

  useEffect(() => {
    if (!settingsQuery.isSuccess || pendingSettingSaveCount > 0) {
      return;
    }
    setSettingsTransitionsReady(false);
    setCoolingEnabled(savedSettings[SETTINGS_KEYS.toolResultCoolingEnabled] !== "false");
    setCoolingKeepTurns(savedSettings[SETTINGS_KEYS.toolResultCoolingKeepTurns]);
    setTailTurns(savedSettings[SETTINGS_KEYS.compactTailInputTurns]);
    setAutoThreshold(savedSettings[SETTINGS_KEYS.compactAutoThresholdPercent]);
    setAgyThreshold(savedSettings[SETTINGS_KEYS.agyAutoCompactOverride]);
    setShowCompactSummary(savedSettings[SETTINGS_KEYS.showCompactSummary] !== "false");
    setShowReasoning(savedSettings[SETTINGS_KEYS.showReasoning] !== "false");
    setShowRawToolInfo(savedSettings[SETTINGS_KEYS.showRawToolInfo] !== "false");
    setShowPreviewPluginVersions(savedSettings[SETTINGS_KEYS.showPluginPreviewVersions] === "true");
    setShowPreviewWidgetVersions(savedSettings[SETTINGS_KEYS.showWidgetPreviewVersions] === "true");
    setApprovalDiagnostics(savedSettings[SETTINGS_KEYS.developerApprovalDiagnostics] === "true");
    setToolOutputTextEnabled(savedSettings[SETTINGS_KEYS.toolOutputTextEnabled] !== "false");
    setEditorFontFamily(savedSettings[SETTINGS_KEYS.editorFontFamily]);
    setEditorFontSize(savedSettings[SETTINGS_KEYS.editorFontSize]);
    setGitCommitLanguage(savedSettings[SETTINGS_KEYS.gitCommitLanguage] || DEFAULT_GIT_COMMIT_LANGUAGE);
    const frameID = window.requestAnimationFrame(() => setSettingsTransitionsReady(true));
    return () => window.cancelAnimationFrame(frameID);
  }, [pendingSettingSaveCount, savedSettings, settingsQuery.isSuccess]);

  const promptMutation = useMutation({
    scope: { id: "user-prompt" },
    mutationFn: (content: string) => putUserPrompt(token, content),
    onSuccess: (prompt) => queryClient.setQueryData(queryKeys.userPrompt(), prompt),
    onError: () => toast.error(t("settings.general.saveFailed")),
  });
  const savePrompt = promptMutation.mutate;

  const settingsMutation = useMutation({
    scope: { id: "general-settings" },
    mutationFn: (settings: Record<string, string>) => putSettings(token, settings),
    onSuccess: (_, settings) => {
      queryClient.setQueryData<{ settings: Record<string, string> }>(queryKeys.settings(), (current) => ({
        settings: { ...(current?.settings || {}), ...settings },
      }));
      if (SETTINGS_KEYS.developerApprovalDiagnostics in settings) {
        void queryClient.invalidateQueries({
          predicate: ({ queryKey }) => queryKey[0] === "session" && queryKey[2] === "command-approvals",
        });
      }
      if (SETTINGS_KEYS.compactAutoThresholdPercent in settings || SETTINGS_KEYS.toolResultCoolingEnabled in settings || SETTINGS_KEYS.toolOutputTextEnabled in settings) {
        void queryClient.invalidateQueries({
          predicate: ({ queryKey }) => queryKey[0] === "session" && queryKey[2] === "usage",
        });
      }
    },
    onError: async (error, settings) => {
      const invalidThreshold = SETTINGS_KEYS.agyAutoCompactOverride in settings && error instanceof APIError && error.status === 400;
      toast.error(t(invalidThreshold ? "settings.general.agyAutoThresholdInvalid" : "settings.general.saveFailed"));
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings() });
    },
  });

  const previewUpdatesMutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const state = await setDesktopPreviewUpdatesEnabled(enabled);
      if (!state) {
        throw new Error("desktop update bridge unavailable");
      }
      return state;
    },
    onSuccess: setDesktopUpdateState,
    onError: () => toast.error(t("settings.general.previewUpdatesSaveFailed")),
  });

  const resetMutation = useMutation({
    mutationFn: async () => {
      const previousPreviewSetting = desktopUpdateState?.receivePreviewUpdates === true;
      let updateState: DesktopUpdateState | null = null;
      if (previousPreviewSetting) {
        updateState = await setDesktopPreviewUpdatesEnabled(false);
        if (!updateState) {
          throw new Error("desktop update bridge unavailable");
        }
      }
      try {
        const response = await resetSettings(token);
        await window.puddingElectronDesktop?.widgetDevelopment?.setEnabled(false);
        return { response, updateState };
      } catch (error) {
        if (previousPreviewSetting) {
          try {
            const restored = await setDesktopPreviewUpdatesEnabled(true);
            if (restored) {
              setDesktopUpdateState(restored);
            }
          } catch {
            // The original reset error remains the actionable failure.
          }
        }
        throw error;
      }
    },
    onSuccess: async ({ response, updateState }) => {
      setResetOpen(false);
      if (updateState) {
        setDesktopUpdateState(updateState);
      }
      queryClient.setQueryData(queryKeys.settings(), response);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.providers() }),
        queryClient.invalidateQueries({ queryKey: ["session"] }),
      ]);
    },
    onError: () => toast.error(t("settings.general.resetDefaultsFailed")),
  });

  const saveSettingsPatch = (settings: Record<string, string>) => {
    setPendingSettingSaveCount((count) => count + 1);
    settingsMutation.mutate(settings, {
      onSettled: () => setPendingSettingSaveCount((count) => Math.max(0, count - 1)),
    });
  };

  const saveBooleanSetting = (key: string, next: boolean, setValue: (value: boolean) => void) => {
    setValue(next);
    saveSettingsPatch({ [key]: String(next) });
  };

  const saveTextSetting = (key: string, value: string, setValue: (value: string) => void, allowEmpty = false) => {
    const fallback = savedSettings[key];
    const normalized = value.trim();
    if ((!allowEmpty && !normalized) || normalized.length > 256 || /[\r\n\0]/.test(normalized)) {
      setValue(fallback);
      toast.error(t("settings.general.saveFailed"));
      return;
    }
    setValue(normalized);
    if (normalized !== fallback) {
      saveSettingsPatch({ [key]: normalized });
    }
  };

  const saveNumberSetting = (
    key: string,
    value: string,
    setValue: (value: string) => void,
    min: number,
    max: number,
    validate?: (value: number) => boolean,
  ) => {
    const fallback = savedSettings[key];
    const raw = value.trim();
    if (!raw) {
      setValue(fallback);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max || (validate && !validate(parsed))) {
      setValue(fallback);
      toast.error(t("settings.general.saveFailed"));
      return;
    }
    const normalized = String(parsed);
    setValue(normalized);
    if (normalized !== savedSettings[key]) {
      saveSettingsPatch({ [key]: normalized });
    }
  };

  const promptDirty = promptEdited && promptContent !== savedPrompt;
  const settingsDisabled = settingsQuery.isLoading || settingsQuery.isError || resetMutation.isPending;

  useEffect(() => {
    if (view !== "general" || !promptDirty || userPromptQuery.isLoading || userPromptQuery.isError) {
      return;
    }
    const timeoutID = window.setTimeout(() => savePrompt(promptContent), 600);
    return () => window.clearTimeout(timeoutID);
  }, [promptContent, promptDirty, savePrompt, userPromptQuery.isError, userPromptQuery.isLoading, view]);

  useEffect(() => {
    onDirtyChange(view === "general" && promptDirty);
  }, [onDirtyChange, promptDirty, view]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  return (
    <div className={cn(SETTINGS_CONTENT_CLASS, "gap-6")}>
      {settingsQuery.isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-3">
            <span>{t("settings.general.loadFailed")}</span>
            <Button
              disabled={settingsQuery.isFetching}
              size="sm"
              type="button"
              variant="outline"
              onClick={() => void settingsQuery.refetch()}
            >
              {settingsQuery.isFetching ? <Spinner /> : <RefreshCw />}
              {t("common.refresh")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {view === "general" ? <SettingsSection title={t("settings.general.appearance")}>
        <div className={SETTINGS_GROUP_CLASS}>
          <SettingsControlRow
            description={t("settings.general.themeDesc")}
            id="pudding-interface-theme"
            label={t("settings.general.theme")}
          >
            <ToggleGroup
              aria-label={t("settings.general.theme")}
              className="rounded-lg bg-interactive-hover p-0.5"
              id="pudding-interface-theme"
              spacing={1}
              type="single"
              value={theme}
              onValueChange={(value) => {
                if (value) {
                  setTheme(value as Theme);
                }
              }}
            >
              {([
                ["system", Monitor, t("theme.system")],
                ["light", Sun, t("theme.light")],
                ["dark", Moon, t("theme.dark")],
              ] as const).map(([value, Icon, label]) => (
                <Tooltip key={value}>
                  <TooltipTrigger asChild>
                    <ToggleGroupItem
                      aria-label={label}
                      className="size-7 rounded-md px-0 text-muted-foreground transition-colors hover:bg-transparent hover:text-foreground aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-sm aria-checked:hover:bg-background"
                      value={value}
                    >
                      <Icon className="size-[18px]" />
                    </ToggleGroupItem>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={6}>{label}</TooltipContent>
                </Tooltip>
              ))}
            </ToggleGroup>
          </SettingsControlRow>
          <SettingsControlRow
            description={t("settings.general.languageDesc")}
            id="pudding-interface-language"
            label={t("language.label")}
          >
            <Select value={localePreference} onValueChange={(value) => setLocale(value as LocalePreference)}>
              <SelectTrigger id="pudding-interface-language" className={SETTINGS_COMPACT_SELECT_CLASS}>
                <SelectValue />
              </SelectTrigger>
              <DialogSelectContent>
                <SelectItem value="system">{t("language.system")}</SelectItem>
                {(["zh-CN", ...supportedLocales.filter(locale => locale !== "zh-CN")] as const).map(locale => <SelectItem key={locale} value={locale}>{localeNames[locale]}</SelectItem>)}
              </DialogSelectContent>
            </Select>
          </SettingsControlRow>
          <SettingsToggleRow
            checked={seasonalDecorEnabled}
            description={t("settings.general.seasonalDecorDesc")}
            id="pudding-seasonal-decor"
            label={t("settings.general.seasonalDecor")}
            onChange={setSeasonalDecorEnabled}
          />
        </div>
      </SettingsSection> : null}

      {view === "general" ? <SettingsSection title={t("settings.general.personalization")}>
        <p className="text-sm leading-6 text-muted-foreground">{t("settings.general.personalizationDesc")}</p>
        {userPromptQuery.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{t("settings.general.loadFailed")}</span>
              <Button
                disabled={userPromptQuery.isFetching}
                size="sm"
                type="button"
                variant="outline"
                onClick={() => void userPromptQuery.refetch()}
              >
                {userPromptQuery.isFetching ? <Spinner /> : <RefreshCw />}
                {t("common.refresh")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="grid gap-2">
          <div className="text-xs text-muted-foreground">{userPromptQuery.data?.path || "<home>/pudding.md"}</div>
          <Textarea
            className="min-h-48 resize-y font-mono text-sm leading-6"
            disabled={userPromptQuery.isLoading || userPromptQuery.isError}
            placeholder={t("settings.general.personalizationPlaceholder")}
            value={promptContent}
            onChange={(event) => {
              setPromptContent(event.target.value);
              setPromptEdited(true);
            }}
          />
        </div>
      </SettingsSection> : null}

      {view === "general" ? <SettingsSection title={t("settings.general.editor")}>
        <div className={SETTINGS_GROUP_CLASS}>
          <SettingsControlRow
            description={t("settings.general.editorFontFamilyDesc")}
            disabled={settingsDisabled}
            id="pudding-editor-font-family"
            label={t("settings.general.editorFontFamily")}
          >
            <Input
              className="w-full font-mono text-xs sm:w-72"
              disabled={settingsDisabled}
              id="pudding-editor-font-family"
              maxLength={256}
              spellCheck={false}
              value={editorFontFamily}
              onBlur={() => saveTextSetting(SETTINGS_KEYS.editorFontFamily, editorFontFamily, setEditorFontFamily)}
              onChange={(event) => setEditorFontFamily(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </SettingsControlRow>
          <SettingsNumberField
            description={t("settings.general.editorFontSizeDesc")}
            disabled={settingsDisabled}
            id="pudding-editor-font-size"
            label={t("settings.general.editorFontSize")}
            max={24}
            min={10}
            suffix="px"
            value={editorFontSize}
            onBlur={() => saveNumberSetting(SETTINGS_KEYS.editorFontSize, editorFontSize, setEditorFontSize, 10, 24)}
            onChange={setEditorFontSize}
          />
          <SettingsControlRow
            description={t("settings.general.gitCommitLanguageDesc")}
            disabled={settingsDisabled}
            id="pudding-git-commit-language"
            label={t("settings.general.gitCommitLanguage")}
          >
            <Select
              disabled={settingsDisabled}
              value={gitCommitLanguage}
              onValueChange={(value) => {
                setGitCommitLanguage(value);
                saveSettingsPatch({ [SETTINGS_KEYS.gitCommitLanguage]: value });
              }}
            >
              <SelectTrigger id="pudding-git-commit-language" className={SETTINGS_COMPACT_SELECT_CLASS}>
                <SelectValue />
              </SelectTrigger>
              <DialogSelectContent>
                <SelectItem value="auto">{t("settings.general.gitCommitLanguageAuto")}</SelectItem>
                {supportedLocales.map((locale) => (
                  <SelectItem key={locale} value={locale}>
                    {localeNames[locale]}
                  </SelectItem>
                ))}
              </DialogSelectContent>
            </Select>
          </SettingsControlRow>
        </div>
      </SettingsSection> : null}

      {view === "advanced" ? <SettingsSection title={t("settings.general.context")}>
        <div className={SETTINGS_GROUP_CLASS}>
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={coolingEnabled}
            description={t("settings.general.coolingEnabledDesc")}
            disabled={settingsDisabled}
            id="pudding-tool-result-cooling"
            label={t("settings.general.coolingEnabled")}
            onChange={(next) => saveBooleanSetting(SETTINGS_KEYS.toolResultCoolingEnabled, next, setCoolingEnabled)}
          />
          <SettingsNumberField
            description={t("settings.general.coolingKeepTurnsDesc")}
            disabled={settingsDisabled || !coolingEnabled}
            id="pudding-cooling-keep-turns"
            label={t("settings.general.coolingKeepTurns")}
            max={50}
            min={0}
            value={coolingKeepTurns}
            onBlur={() => saveNumberSetting(SETTINGS_KEYS.toolResultCoolingKeepTurns, coolingKeepTurns, setCoolingKeepTurns, 0, 50)}
            onChange={setCoolingKeepTurns}
          />
          <SettingsNumberField
            description={t("settings.general.tailTurnsDesc")}
            disabled={settingsDisabled}
            id="pudding-compact-tail-turns"
            label={t("settings.general.tailTurns")}
            max={50}
            min={1}
            value={tailTurns}
            onBlur={() => saveNumberSetting(SETTINGS_KEYS.compactTailInputTurns, tailTurns, setTailTurns, 1, 50)}
            onChange={setTailTurns}
          />
          <SettingsNumberField
            description={t("settings.general.autoThresholdDesc")}
            disabled={settingsDisabled}
            id="pudding-auto-compact-threshold"
            label={t("settings.general.autoThreshold")}
            max={100}
            min={0}
            suffix="%"
            value={autoThreshold}
            onBlur={() =>
              saveNumberSetting(SETTINGS_KEYS.compactAutoThresholdPercent, autoThreshold, setAutoThreshold, 0, 100)
            }
            onChange={setAutoThreshold}
          />
          <SettingsControlRow
            description={t("settings.general.agyAutoThresholdDesc", { examples: "80% / 800K / 800000" })}
            disabled={settingsDisabled}
            id="pudding-agy-auto-compact-override"
            label={t("settings.general.agyAutoThreshold")}
          >
            <Input
              aria-describedby="pudding-agy-auto-compact-override-description"
              aria-labelledby="pudding-agy-auto-compact-override-label"
              className="w-36"
              disabled={settingsDisabled}
              id="pudding-agy-auto-compact-override"
              placeholder={t("settings.general.agyAutoThresholdPlaceholder")}
              spellCheck={false}
              value={agyThreshold}
              onBlur={() => saveTextSetting(SETTINGS_KEYS.agyAutoCompactOverride, agyThreshold.toUpperCase(), setAgyThreshold, true)}
              onChange={(event) => setAgyThreshold(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </SettingsControlRow>
        </div>
      </SettingsSection> : null}

      {view === "advanced" ? <SettingsSection title={t("settings.general.display")}>
        <div className={SETTINGS_GROUP_CLASS}>
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={showCompactSummary}
            description={t("settings.general.showCompactSummaryDesc")}
            disabled={settingsDisabled}
            id="pudding-show-compact-summary"
            label={t("settings.general.showCompactSummary")}
            onChange={(next) => saveBooleanSetting(SETTINGS_KEYS.showCompactSummary, next, setShowCompactSummary)}
          />
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={showReasoning}
            description={t("settings.general.showReasoningDesc")}
            disabled={settingsDisabled}
            id="pudding-show-reasoning"
            label={t("settings.general.showReasoning")}
            onChange={(next) => saveBooleanSetting(SETTINGS_KEYS.showReasoning, next, setShowReasoning)}
          />
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={showRawToolInfo}
            description={t("settings.general.showRawToolInfoDesc")}
            disabled={settingsDisabled}
            id="pudding-show-raw-tool-info"
            label={t("settings.general.showRawToolInfo")}
            onChange={(next) => saveBooleanSetting(SETTINGS_KEYS.showRawToolInfo, next, setShowRawToolInfo)}
          />
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={toolOutputTextEnabled}
            description={t("settings.general.toolOutputTextDesc")}
            disabled={settingsDisabled}
            id="pudding-tool-output-text"
            label={t("settings.general.toolOutputText")}
            onChange={(next) => saveBooleanSetting(SETTINGS_KEYS.toolOutputTextEnabled, next, setToolOutputTextEnabled)}
          />
        </div>
      </SettingsSection> : null}

      {view === "advanced" ? <SettingsSection title={t("settings.general.developer")}>
        <div className={SETTINGS_GROUP_CLASS}>
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={approvalDiagnostics}
            description={t("settings.general.approvalDiagnosticsDesc")}
            disabled={settingsDisabled}
            id="pudding-approval-diagnostics"
            label={t("settings.general.approvalDiagnostics")}
            onChange={(next) => saveBooleanSetting(SETTINGS_KEYS.developerApprovalDiagnostics, next, setApprovalDiagnostics)}
          />
          <SettingsToggleRow
            animate={desktopUpdateTransitionReady}
            checked={desktopUpdateState?.receivePreviewUpdates === true}
            description={t("settings.general.receivePreviewUpdatesDesc")}
            disabled={
              !desktopUpdateState ||
              desktopUpdateState.status === "unavailable" ||
              desktopUpdateState.source === "store" ||
              previewUpdateBusy
            }
            id="pudding-receive-preview-updates"
            label={t("settings.general.receivePreviewUpdates")}
            onChange={(next) => previewUpdatesMutation.mutate(next)}
          />
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={showPreviewPluginVersions}
            description={t("settings.general.showPreviewPluginVersionsDesc")}
            disabled={settingsDisabled}
            id="pudding-show-preview-plugin-versions"
            label={t("settings.general.showPreviewPluginVersions")}
            onChange={(next) =>
              saveBooleanSetting(SETTINGS_KEYS.showPluginPreviewVersions, next, setShowPreviewPluginVersions)
            }
          />
          <SettingsToggleRow
            animate={settingsTransitionsReady}
            checked={showPreviewWidgetVersions}
            description={t("settings.general.showPreviewWidgetVersionsDesc")}
            disabled={settingsDisabled}
            id="pudding-show-preview-widget-versions"
            label={t("settings.general.showPreviewWidgetVersions")}
            onChange={(next) =>
              saveBooleanSetting(SETTINGS_KEYS.showWidgetPreviewVersions, next, setShowPreviewWidgetVersions)
            }
          />
          <LocalWidgetDevelopmentSetting />
        </div>
      </SettingsSection> : null}

      {view === "advanced" ? <div className={SETTINGS_CARD_CLASS}>
        <SettingsActionRow
          description={t("settings.general.resetDefaultsDesc")}
          label={t("settings.general.resetDefaults")}
        >
          <Button
            disabled={settingsDisabled || settingsMutation.isPending || previewUpdateBusy || previewUpdatesMutation.isPending}
            size="sm"
            type="button"
            variant="outline"
            onClick={() => setResetOpen(true)}
          >
            <RotateCcw />
            {t("settings.resetDefaults")}
          </Button>
        </SettingsActionRow>
      </div> : null}

      <AlertDialog
        open={resetOpen}
        onOpenChange={(open) => {
          if (!resetMutation.isPending) {
            setResetOpen(open);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("settings.general.resetDefaultsTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("settings.general.resetDefaultsConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetMutation.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={settingsMutation.isPending || resetMutation.isPending || previewUpdateBusy}
              variant="destructive"
              onClick={(event) => {
                event.preventDefault();
                resetMutation.mutate();
              }}
            >
              {resetMutation.isPending ? <Spinner /> : null}
              {t("settings.resetDefaults")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
