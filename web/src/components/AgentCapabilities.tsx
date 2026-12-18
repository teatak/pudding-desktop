import type { ACPCatalog } from "@/api/client";
import { useI18n } from "@/i18n";

export function AgentCapabilities({ catalog }: { catalog: Omit<ACPCatalog, "status"> }) {
  const { t } = useI18n();
  const features = [
    ["text", t("agents.text")],
    ...(catalog.image ? [["image", t("provider.capability.image")]] : []),
    ...(catalog.audio ? [["audio", t("provider.capability.audio")]] : []),
    ...(catalog.embeddedContext ? [["embeddedContext", t("agents.textFiles")]] : []),
    ...(catalog.models.some(model => model.reasoningOptions.length) ? [["reasoning", t("provider.reasoningEffort")]] : []),
    ...(catalog.models.some(model => model.canPlan) ? [["plan", t("picker.planner")]] : []),
    ...(catalog.models.some(model => model.canExecute) ? [["execute", t("picker.executor")]] : []),
  ];
  if (catalog.sessionRestore) {
    features.push([catalog.sessionRestore, t(catalog.sessionRestore === "history" ? "agents.historyRestore" : "agents.nativeRestore")]);
  }
  return (
    <span className="flex flex-wrap gap-y-1 text-xs" aria-label={t("agents.capabilities")}>
      {features.map(([id, label], index) => (
        <span key={id} data-agent-capability={id}>
          {index > 0 && <span aria-hidden="true" className="mx-1.5 opacity-60">·</span>}
          {label}
        </span>
      ))}
    </span>
  );
}
