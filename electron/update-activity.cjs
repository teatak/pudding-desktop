// /sessions contains only root conversations. Child tasks can outlive a root's
// turn, so inspect their canonical snapshots before stopping the daemon.
async function hasRunningUpdateWork({ apiBase, token, fetchImpl = fetch }) {
  const signal = AbortSignal.timeout(10_000);
  async function snapshot(route, key) {
    const response = await fetchImpl(`${apiBase}${route}`, {
      headers: { Authorization: `Bearer ${token}` }, signal,
    });
    if (!response.ok) throw new Error(`Unable to check running conversations before updating (HTTP ${response.status})`);
    const body = await response.json();
    if (!Array.isArray(body?.[key])) throw new Error(`Invalid update activity snapshot: ${key}`);
    return body[key];
  }
  function validateSession(session) {
    if (!session || typeof session.id !== "string" || !session.id || typeof session.running !== "boolean") {
      throw new Error("Invalid update activity session");
    }
  }
  const sessions = await snapshot("/sessions", "sessions");
  sessions.forEach(validateSession);
  if (sessions.some(session => session.running)) return true;
  // Bound concurrent reads and share one deadline across the entire check.
  // Core supports one level of child sessions, not nested child tasks.
  for (let offset = 0; offset < sessions.length; offset += 6) {
    const busy = await Promise.all(sessions.slice(offset, offset + 6).map(async session => {
      const children = await snapshot(`/sessions/${encodeURIComponent(session.id)}/children`, "children");
      for (const child of children) {
        validateSession(child?.session);
        if (typeof child.status !== "string") throw new Error("Invalid update activity child status");
      }
      return children.some(child => child.session.running || child.status === "running" || child.status === "queued");
    }));
    if (busy.some(Boolean)) return true;
  }
  return false;
}

module.exports = { hasRunningUpdateWork };
