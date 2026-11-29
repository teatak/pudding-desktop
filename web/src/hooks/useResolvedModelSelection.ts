import { useMemo } from "react";
import { useModelCatalog } from "@/hooks/useModelCatalog";
import { resolveCatalogModel } from "@/lib/modelCatalog";

export function useResolvedModelSelection(
  token: string,
  value: { provider?: string; model?: string },
) {
  const catalog = useModelCatalog(token, Boolean(value.provider?.startsWith("local_agent:")));
  return useMemo(
    () => resolveCatalogModel(catalog.profiles, value),
    [catalog.profiles, value.provider, value.model],
  );
}
