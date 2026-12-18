import { useMemo } from "react";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { antigravityProfileID, resolveCatalogModel } from "@/lib/modelCatalog";

export function useResolvedModelSelection(
  token: string,
  value: { provider?: string; model?: string },
) {
  const catalog = useModelCatalog(token, value.provider === antigravityProfileID ? "antigravity" : Boolean(value.provider?.startsWith("local_agent:")), false, value);
  return useMemo(
    () => resolveCatalogModel(catalog.profiles, value),
    [catalog.profiles, value.provider, value.model],
  );
}
