export const SETTINGS_KEYS = {
  toolOutputTextEnabled: "tool_output_text_enabled",
  developerApprovalDiagnostics: "developer_approval_diagnostics",
  developerLiveAudioDiagnostics: "developer_live_audio_diagnostics",
  toolResultCoolingEnabled: "tool_result_cooling_enabled",
  toolResultCoolingKeepTurns: "tool_result_cooling_keep_turns",
  compactAutoThresholdPercent: "compact_auto_threshold_percent",
  compactTailInputTurns: "compact_tail_input_turns",
  showCompactSummary: "show_compact_summary",
  showReasoning: "show_reasoning",
  showRawToolInfo: "show_raw_tool_info",
  showPluginPreviewVersions: "show_plugin_preview_versions",
  showWidgetPreviewVersions: "show_widget_preview_versions",
  editorFontFamily: "editor_font_family",
  editorFontSize: "editor_font_size",
  gitCommitLanguage: "git_commit_language",
} as const;

export const DEFAULT_EDITOR_FONT_FAMILY = 'ui-monospace, SFMono-Regular, Menlo, Monaco, "Cascadia Code", Consolas, monospace';
export const DEFAULT_EDITOR_FONT_SIZE = 12;
export const DEFAULT_GIT_COMMIT_LANGUAGE = "en";

export const SETTINGS_DEFAULTS: Record<string, string> = {
  [SETTINGS_KEYS.toolOutputTextEnabled]: "true",
  [SETTINGS_KEYS.developerApprovalDiagnostics]: "false",
  [SETTINGS_KEYS.developerLiveAudioDiagnostics]: "false",
  [SETTINGS_KEYS.toolResultCoolingEnabled]: "true",
  [SETTINGS_KEYS.toolResultCoolingKeepTurns]: "2",
  [SETTINGS_KEYS.compactAutoThresholdPercent]: "80",
  [SETTINGS_KEYS.compactTailInputTurns]: "2",
  [SETTINGS_KEYS.showCompactSummary]: "true",
  [SETTINGS_KEYS.showReasoning]: "true",
  [SETTINGS_KEYS.showRawToolInfo]: "true",
  [SETTINGS_KEYS.showPluginPreviewVersions]: "false",
  [SETTINGS_KEYS.showWidgetPreviewVersions]: "false",
  [SETTINGS_KEYS.editorFontFamily]: DEFAULT_EDITOR_FONT_FAMILY,
  [SETTINGS_KEYS.editorFontSize]: String(DEFAULT_EDITOR_FONT_SIZE),
  [SETTINGS_KEYS.gitCommitLanguage]: DEFAULT_GIT_COMMIT_LANGUAGE,
};

export type TranscriptDisplaySettings = {
  showCompactSummary: boolean;
  showReasoning: boolean;
  showRawToolInfo: boolean;
};

export type EditorTypography = {
  fontFamily: string;
  fontSize: number;
  resolvedLineHeight: number;
};

export function settingsWithDefaults(settings?: Record<string, string>) {
  return { ...SETTINGS_DEFAULTS, ...(settings || {}) };
}

export function boolSetting(settings: Record<string, string> | undefined, key: string, fallback = true) {
  const value = settingsWithDefaults(settings)[key];
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  return fallback;
}

export function transcriptDisplaySettings(settings?: Record<string, string>): TranscriptDisplaySettings {
  return {
    showCompactSummary: boolSetting(settings, SETTINGS_KEYS.showCompactSummary),
    showReasoning: boolSetting(settings, SETTINGS_KEYS.showReasoning),
    showRawToolInfo: boolSetting(settings, SETTINGS_KEYS.showRawToolInfo),
  };
}

export function editorTypographySettings(settings?: Record<string, string>): EditorTypography {
  const values = settingsWithDefaults(settings);
  const fontSize = integerSetting(values[SETTINGS_KEYS.editorFontSize], 10, 24, DEFAULT_EDITOR_FONT_SIZE);
  return {
    fontFamily: values[SETTINGS_KEYS.editorFontFamily]?.trim() || DEFAULT_EDITOR_FONT_FAMILY,
    fontSize,
    // Line height follows font size; retired persisted values must not override it.
    resolvedLineHeight: Math.round(fontSize * 1.5),
  };
}

function integerSetting(value: string | undefined, min: number, max: number, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export type GitCommitLanguage = string;

export function gitCommitLanguageSetting(value?: string): string {
  const normalized = (value || "").trim();
  if (normalized) {
    return normalized;
  }
  return DEFAULT_GIT_COMMIT_LANGUAGE;
}
