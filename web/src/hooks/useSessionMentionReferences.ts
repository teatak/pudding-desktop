import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { listProjects, listSessions } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { buildSessionMentionReferences, type ComposerMentionReference } from "@/components/composerMentionReferences";
import { useI18n } from "@/i18n";
import { hasAPIAuthentication } from "@/state/apiTransport";

export type SessionMentionData = {
  references: ComposerMentionReference[];
  loading: boolean;
  error: boolean;
  refresh: () => void;
};

export function useSessionMentionReferences(token: string, enabled: boolean, currentSessionID?: string, currentProjectID?: string): SessionMentionData {
  const { t } = useI18n();
  const available = enabled && hasAPIAuthentication(token);
  // Share the local desktop sidebar's authorized snapshots.
  const sessions = useQuery({ queryKey: queryKeys.sessions(), queryFn: () => listSessions(token), enabled: available, staleTime: 30_000 });
  const projects = useQuery({ queryKey: queryKeys.projects(), queryFn: () => listProjects(token), enabled: available, staleTime: 30_000 });
  const references = useMemo(() => buildSessionMentionReferences({
    sessions: available ? sessions.data?.sessions ?? [] : [],
    projects: projects.data?.projects ?? [], currentSessionID, currentProjectID,
    noProjectLabel: t("composer.mentionSessionNoProject"),
  }), [available, sessions.data?.sessions, projects.data?.projects, currentSessionID, currentProjectID, t]);
  return {
    references,
    loading: available && (sessions.isPending || projects.isPending),
    error: sessions.isError || projects.isError,
    refresh: () => { void sessions.refetch(); void projects.refetch(); },
  };
}
