import { useQuery } from "@tanstack/react-query";

import { getCommandShellStatus } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { commandShellRefetchInterval } from "@/lib/commandShell";
import { useCommandShellStore } from "@/state/commandShellStore";
import { isWindowsShell } from "@/state/shell";

export function useCommandShellStatus(token: string, required: boolean) {
  const installStartedAt = useCommandShellStore((state) => state.install?.startedAt);
  return useQuery({
    queryKey: queryKeys.commandShell(),
    queryFn: () => getCommandShellStatus(token),
    enabled: (query) => Boolean(token) && typeof document !== "undefined" && isWindowsShell()
      && (required || query.state.data?.state === "missing" || query.state.status === "error"),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => commandShellRefetchInterval(query.state.data?.state, installStartedAt, Date.now()),
  });
}
