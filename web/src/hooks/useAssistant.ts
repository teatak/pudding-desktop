import { useQuery } from "@tanstack/react-query";
import { getChatAssistant } from "@/api/assistant";
import { getSession } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { hasAPIAuthentication } from "@/state/apiTransport";

export function useAssistant(token: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.assistant(),
    queryFn: () => getChatAssistant(token),
    enabled: enabled && hasAPIAuthentication(token),
  });
}

export function useAssistantSession(token: string) {
  const profile = useAssistant(token);
  const sessionID = profile.data?.assistant?.sessionID;
  return useQuery({
    queryKey: queryKeys.session(sessionID || ""),
    queryFn: () => getSession(token, sessionID!),
    enabled: Boolean(sessionID) && hasAPIAuthentication(token),
  });
}
