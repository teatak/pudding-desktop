// Opening context is provided by the view; it never becomes daemon focus state.
export function widgetCandidateSessions<T extends { id: string; title: string; archivedAt?: string | null }>(
  sessions: T[], assistant?: T, assistantName = "",
): T[] {
  const active = sessions.filter(session => !session.archivedAt);
  if (!assistant || assistant.archivedAt) return active;
  return [{ ...assistant, title: assistantName || assistant.title }, ...active.filter(session => session.id !== assistant.id)];
}

export function visibleWidgetSessionIDs(scope: string, route: { session?: string; split?: string; view?: string }) {
  if (scope === "library" || (route.view && route.view !== "chat") || (scope !== route.session && scope !== route.split)) return [];
  return [...new Set([route.session, route.split].filter((id): id is string => !!id))];
}

export function preferredWidgetSessionIDs(
  scope: string,
  route: { session?: string; split?: string; view?: string },
) {
  if (scope === "library") return [];
  if (
    (!route.view || route.view === "chat") &&
    (scope === route.session || scope === route.split)
  )
    return [
      ...new Set(
        [route.session, route.split].filter((id): id is string => !!id),
      ),
    ];
  return [scope];
}
