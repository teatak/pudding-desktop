import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { APIError, getSession } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { toast } from "@/lib/notifications";

// Both conversation entry points report once, outside the composer's geometry.
// A missing input/turn is not proof that its conversation has disappeared.
export function useConversationSubmitError(token: string, sessionID: string) {
  const client = useQueryClient();
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const sequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    sequence.current++;
    setError(null);
    return () => { clearTimeout(timer.current); };
  }, [sessionID]);
  const report = useCallback((message: string | null, cause?: unknown) => {
    const attempt = ++sequence.current;
    clearTimeout(timer.current);
    setError(message);
    if (!message) return;
    timer.current = setTimeout(() => setError(null), 5000);
    const id = toast.error(t(message), { id: `conversation-submit:${sessionID}` });
    if (!(cause instanceof APIError && cause.status === 404 && cause.code === "not_found")) return;
    void client.fetchQuery({ queryKey: queryKeys.session(sessionID), queryFn: () => getSession(token, sessionID), staleTime: 0, retry: false }).then(
      session => session.archivedAt ? "session.unavailable" : message,
      error => error instanceof APIError && error.status === 404 && error.code === "not_found" ? "session.unavailable" : message,
    ).then(resolved => {
      if (sequence.current === attempt && resolved !== message) toast.error(t(resolved), { id });
    });
  }, [client, sessionID, token, t]);
  return { error, report };
}
