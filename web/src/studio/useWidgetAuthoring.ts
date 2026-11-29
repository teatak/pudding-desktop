import { useNavigate } from "@tanstack/react-router";
import { useI18n } from "@/i18n";
import { widgetDraftKey, useDraftStore } from "@/state/draftStore";
import { newWidgetDraftTarget, type WidgetTemplateID } from "./templates";

export function useWidgetAuthoring() {
  const { t } = useI18n();
  const navigate = useNavigate();
  return ({ itemID, name, template }: { itemID?: string; name?: string; template?: WidgetTemplateID } = {}) => {
    const target = itemID || newWidgetDraftTarget(template);
    const key = widgetDraftKey(target);
    const instruction = itemID
      ? t("studio.editPrompt").replace("{id}", itemID).replace("{name}", name || "")
      : template
        ? t("studio.templatePrompt").replace("{template}", template) + (template === "game" ? `\n${t("studio.gamePrompt")}` : "")
        : t("studio.newPrompt");
    const draft = useDraftStore.getState();
    if (!draft.drafts[key]?.text) draft.setText(key, instruction);
    void navigate({ to: "/", search: { draft: "1", widgetDraft: target } });
  };
}
