import { useRouterState } from "@tanstack/react-router";
import { useMemo } from "react";
import { appSearchSchema, type AppSearch } from "@/lib/route";

// Both entry points use the same URL search state. Remote deep links normalize
// at the router boundary before mounting the shared application.
// Shell visibility and its descendants must read this same snapshot: matched-route
// search can still describe the previous page while location already changed.
export function useAppSearch(): AppSearch {
  const search = useRouterState({ select: state => state.location.search });
  return useMemo(() => appSearchSchema.parse(search), [search]);
}
