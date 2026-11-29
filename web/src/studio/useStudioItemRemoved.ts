import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { AppSearch } from "@/lib/route";
import { useStudioTabsStore } from "@/state/studioTabsStore";
import { invalidateStudioItems, studioKeys } from "./client";

export function useStudioItemRemoved() {
  const client = useQueryClient();
  const navigate = useNavigate({ from: "/" });
  return async (id: string) => {
    const list = client.getQueryData<{ items: { id: string }[] }>(studioKeys.all);
    if (list) useStudioTabsStore.getState().prune(list.items.map((w) => w.id));
    const tabs = useStudioTabsStore.getState().tabs;
    const remaining = tabs.filter((other) => other !== id);
    useStudioTabsStore.getState().close(id);
    await navigate({
      to: "/", replace: true,
      search: (previous) => {
        const prev = previous as AppSearch;
        return prev.view === "studio" && prev.item === id
          ? { ...prev, item: remaining[Math.min(tabs.indexOf(id), remaining.length - 1)] }
          : prev;
      },
    });
    client.removeQueries({ queryKey: studioKeys.detail(id) });
    await invalidateStudioItems(client);
  };
}
