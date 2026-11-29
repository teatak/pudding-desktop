import { AppTooltip } from "@/components/AppTooltip";
import { useI18n } from "@/i18n";

export function EditorSaveStatus({ draft, loading, busy, aiEditing }: {
  draft?: { saving?: boolean; error?: string; conflict?: boolean };
  loading?: boolean;
  busy?: boolean;
  aiEditing?: boolean;
}) {
  const { t } = useI18n();
  const state = loading ? "loading" : draft?.conflict ? "conflict" : draft?.error ? "error" : draft?.saving ? "saving" : draft ? "dirty" : busy ? "processing" : aiEditing ? "ai" : "saved";
  const labels = { loading: "editor.loading", conflict: "editor.saveConflict", error: "editor.saveFailed", saving: "editor.saving", dirty: "editor.unsaved", processing: "editor.processing", ai: "editor.aiEditing", saved: "editor.saved" };
  const hints = { loading: "editor.loading", conflict: "editor.saveConflictHint", error: "editor.saveFailedHint", saving: "editor.saving", dirty: "editor.autosavePending", processing: "editor.processing", ai: "editor.aiEditing", saved: "editor.autosavedHint" };
  return <AppTooltip content={t(hints[state])}><span role="status" aria-live="polite" data-editor-save-state data-state={state} className="pudding-editor-save-state">{t(labels[state])}</span></AppTooltip>;
}
