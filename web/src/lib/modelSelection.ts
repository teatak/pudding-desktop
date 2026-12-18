import type { ProviderModel, ProviderProfile } from "@/api/client";
import type { LocalAgentModel } from "@/contracts/api";

export type ResolvedModelSelection = {
  provider: string;
  model: string;
  providerBrand?: string;
  providerProtocol?: ProviderProfile["protocol"];
  modelConfig?: ProviderModel;
  localAgent?: LocalAgentModel & { reasoningUnknown?: boolean };
};

export function modelSelectionKey(selection: { provider: string; model: string }): string {
  return `${selection.provider}:${selection.model}`;
}

export function canUseModelRole(selection: ResolvedModelSelection | null, role: "plan" | "execute", project: boolean) {
  if (!selection || selection.modelConfig?.unavailable) return false;
  if (selection.localAgent) {
    return project && (role === "plan" ? selection.localAgent.canPlan : selection.localAgent.canExecute) === true;
  }
  const capabilities = selection.modelConfig?.capabilities;
  return !capabilities || capabilities.tools === true;
}
