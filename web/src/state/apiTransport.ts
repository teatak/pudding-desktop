// Transport authentication is independent of the canonical session model.
let cookieAuthentication = false;
export function configureCookieAuthentication(enabled: boolean) { cookieAuthentication = enabled; }
export function usesCookieAuthentication() { return cookieAuthentication; }
export function hasAPIAuthentication(token: string) { return cookieAuthentication || Boolean(token); }
export function apiAuthenticationHeaders(token: string): Record<string, string> {
  return cookieAuthentication || !token ? {} : { Authorization: `Bearer ${token}` };
}
export function sessionEventsPath(sessionID: string, token: string, after?: number) {
  const params = new URLSearchParams();
  if (!cookieAuthentication && token) params.set("token", token);
  if (after) params.set("after", String(after));
  const query = params.toString();
  return `/sessions/${encodeURIComponent(sessionID)}/events${query ? `?${query}` : ""}`;
}
