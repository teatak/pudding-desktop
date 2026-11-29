import { useQuery } from "@tanstack/react-query";
import { getSettings } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { SETTINGS_KEYS } from "@/lib/appSettings";
import { hasAPIAuthentication } from "@/state/apiTransport";

export function useApprovalDiagnostics(token: string) {
  const settings = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: () => getSettings(token),
    enabled: hasAPIAuthentication(token),
  });
  return settings.data?.settings[SETTINGS_KEYS.developerApprovalDiagnostics] === "true";
}
