import type { ACPCatalog, AgentProfile, ProviderModel, ProviderProfile } from "@/api/client";
import { agentPreset, agentPresets } from "@/lib/agentPresets";
import type { LocalAgentModel, RemoteModel } from "@/contracts/api";
import type { ResolvedModelSelection } from "@/lib/modelSelection";

// Picker display data does not imply access to a provider's configuration.
export type ModelCatalogModel = { id: string; displayName?: string; configuration?: ProviderModel; localAgent?: ResolvedModelSelection["localAgent"] };
export type ModelCatalogProfile = {
  id: string;
  displayName: string;
  brand?: string;
  protocol?: ProviderProfile["protocol"];
  models: ModelCatalogModel[];
  configuration?: ProviderProfile;
  localAgent?: true;
};
export type AvailableModel = RemoteModel;
export const codexProfileID = "local_agent:codex";
export const antigravityProfileID = "local_agent:antigravity";
export function agentCatalogIdentity(profile: Pick<AgentProfile, "id" | "displayName"> & { command?: string }) {
  // Remote identities contain only the public ID and label.
  const preset = profile.command ? agentPreset(profile.command) : undefined;
  const brand = profile.command ? preset?.brand : agentPresets.find(p =>
    `local_agent:${p.brand}` === profile.id || p.displayName === profile.displayName)?.brand;
  return {
    id: profile.id, displayName: profile.displayName, brand: brand ?? profile.displayName,
    login: preset?.login, installURL: preset?.installURL, usageURL: preset?.usageURL,
  };
}

export function isACPAgent(provider?: string) {
  return !!provider?.startsWith("local_agent:") && provider !== codexProfileID;
}

export function isStandardACP(provider?: string) {
  return isACPAgent(provider) && provider !== antigravityProfileID;
}

// Names retained for historical turns even if the corresponding entry was removed.
export function historicalAgentName(provider?: string) {
  switch (provider) {
    case codexProfileID: return "Codex";
    case antigravityProfileID: return "Antigravity";
    case "local_agent:qoder": return "Qoder";
    case "local_agent:qoder-cn": return "Qoder CN";
    default: return "ACP";
  }
}

export function codexModelCatalog(models: LocalAgentModel[] = []): ModelCatalogProfile {
  return {
    id: codexProfileID, displayName: "Codex", brand: "OpenAI", localAgent: true,
    models: models.map(model => ({ id: model.id, displayName: model.displayName, localAgent: model })),
  };
}

// A standard ACP catalog can describe the effort selector for just its current model.
export type AgentCatalog = ACPCatalog & { checkedModels?: string[] };

export function needsAgentEffort(catalog: AgentCatalog, model: LocalAgentModel) {
  return Boolean(catalog.currentModelId && catalog.currentModelId !== model.id
    && !model.reasoningOptions.length && !catalog.checkedModels?.includes(model.id));
}

export function localAgentModelCatalog(catalog?: AgentCatalog, agent?: ReturnType<typeof agentCatalogIdentity>): ModelCatalogProfile {
  const identity = agent
    ? { id: agent.id, displayName: agent.displayName, brand: agent.brand }
    : { id: antigravityProfileID, displayName: "Antigravity" };
  return {
    ...identity, localAgent: true,
    models: catalog?.status === "ready" ? catalog.models.map(model => ({
      id: model.id, displayName: model.displayName?.trim() || (model.id === "default" ? agent?.displayName : undefined),
      localAgent: isStandardACP(identity.id) && needsAgentEffort(catalog, model)
        ? { ...model, reasoningUnknown: true } : model,
      configuration: { id: model.id, costMultiplier: model.costMultiplier, capabilities: { image: catalog.image, audio: catalog.audio, tools: true } },
    })) : [],
  };
}

export function providerModelCatalog(profiles: ProviderProfile[]): ModelCatalogProfile[] {
  return profiles.map(profile => ({
    id: profile.id, displayName: profile.displayName, brand: profile.brand, protocol: profile.protocol, configuration: profile,
    models: profile.models.map(model => ({ id: model.id, displayName: model.displayName, configuration: model })),
  }));
}

export function availableModelCatalog(models: AvailableModel[]): ModelCatalogProfile[] {
  const profiles = new Map<string, ModelCatalogProfile>();
  for (const model of models) {
    let profile = profiles.get(model.provider);
    if (!profile) {
      profile = { id: model.provider, displayName: model.providerLabel, brand: model.providerBrand, protocol: model.providerProtocol, models: [] };
      profiles.set(model.provider, profile);
    }
    profile.models.push({ id: model.model, displayName: model.configuration.displayName?.trim() || model.label, configuration: model.configuration });
  }
  return [...profiles.values()];
}

export function resolveCatalogModel(profiles: ModelCatalogProfile[], value: { provider?: string; model?: string }): ResolvedModelSelection | null {
  const profile = profiles.find(item => item.id === value.provider);
  const model = profile?.models.find(item => item.id === value.model);
  if (!profile || !model) return null;
  return {
    provider: profile.id, model: model.id,
    providerBrand: profile.brand, providerProtocol: profile.protocol, modelConfig: model.configuration,
    ...(model.localAgent ? { localAgent: model.localAgent } : {}),
  };
}
