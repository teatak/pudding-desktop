import type { ModelCatalogProfile } from "./modelCatalog";
import { resolveCatalogModel } from "./modelCatalog";
import { modelSelectionKey } from "./modelSelection";
import { resolveReasoningEffortForSelection } from "./reasoningEffort";

type Model = { provider: string; model: string; reasoningEffort?: string };
type RecentSession = Model & { lastActivityAt?: string; updatedAt?: string; createdAt?: string; archivedAt?: string };
export type NewSessionModel = Model & { reasoningEffort: string };

// There is no provider-level default model. This entry point falls back to the
// first available catalog entry only after remembered and recent choices fail.
export function resolveNewSessionModel(
  profiles: ModelCatalogProfile[],
  remembered: { provider?: string; model?: string },
  sessions: RecentSession[],
  efforts: Record<string, string>,
): NewSessionModel | undefined {
  const recent = sessions.filter(session => !session.archivedAt).sort((a, b) =>
    activity(b) - activity(a),
  );
  const candidates = [remembered, ...recent,
    ...profiles.flatMap(profile => profile.models.map(model => ({ provider: profile.id, model: model.id })))];
  for (const candidate of candidates) {
    const selection = resolveCatalogModel(profiles, candidate);
    if (!selection || !selection.provider || !selection.model || selection.modelConfig?.unavailable) continue;
    const key = modelSelectionKey(selection);
    const lastSession = recent.find(session => modelSelectionKey(session) === key);
    return {
      provider: selection.provider, model: selection.model,
      reasoningEffort: resolveReasoningEffortForSelection(selection, efforts[key] ?? lastSession?.reasoningEffort ?? ""),
    };
  }
}

function activity(session: RecentSession) {
  return Date.parse(session.lastActivityAt || session.updatedAt || session.createdAt || "") || 0;
}
