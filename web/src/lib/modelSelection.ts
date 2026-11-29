import type { ProviderModel, ProviderProfile } from "@/api/client";
import type { LocalAgentModel } from "@/contracts/api";

export type ResolvedModelSelection = {
  provider: string;
  model: string;
  providerBrand?: string;
  providerProtocol?: ProviderProfile["protocol"];
  modelConfig?: ProviderModel;
  localAgent?: LocalAgentModel;
};

export function modelSelectionKey(selection: { provider: string; model: string }): string {
  return `${selection.provider}:${selection.model}`;
}
