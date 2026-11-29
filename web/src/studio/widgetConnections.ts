// Host-owned access follows the visible page and its conversations. It never
// persists, creates game participants, or sends notifications.
const connections = new Map<symbol, { itemID: string; scope: string; sessions: string[] }>();

export function registerWidgetPageSessions(itemID: string, scope: string, sessions: string[]) {
  const id = Symbol();
  connections.set(id, { itemID, scope, sessions: [...new Set(sessions)] });
  return () => { connections.delete(id); };
}

export function isConnectedWidgetSession(itemID: string, scope: string, sessionID: string) {
  return [...connections.values()].some(connection =>
    connection.itemID === itemID && connection.scope === scope && connection.sessions.includes(sessionID),
  );
}
