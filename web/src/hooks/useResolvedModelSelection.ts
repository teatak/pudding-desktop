import { useMemo } from "react";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { antigravityProfileID, resolveCatalogModel } from "@/lib/modelCatalog";
import { modelSelectionKey } from "@/lib/modelSelection";

export function useResolvedModelSelection(
  token: string,
  value: { provider?: string; model?: string; codexAccountID?: string },
) {
  const catalog = useModelCatalog(token, value.provider === antigravityProfileID ? "antigravity" : Boolean(value.provider?.startsWith("local_agent:")), false, value);
  const selection = useMemo(
    () => resolveCatalogModel(catalog.profiles, value),
    [catalog.profiles, value.provider, value.model],
  );
  const display = selection ?? catalog.pendingSelection;
  return {
    selection,
    displayModelKey: display ? modelSelectionKey(display) : "",
    showRawInput: display?.modelConfig?.capabilities?.audio === true,
    audioInputSupported: selection ? selection.modelConfig?.capabilities?.audio === true : undefined,
  };
}
