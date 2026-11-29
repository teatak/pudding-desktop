export const REMOTE_PROTOCOL = 3;
export type RemoteMode = "lan" | "relay";
export function parseRemoteRoute(path: string) {
  const match = /^\/d\/([^/]+)(?:\/(pair)|\/s\/([^/]+))?\/?$/.exec(path);
  if (!match) throw new Error("Invalid remote address");
  const desktopID = decodeURIComponent(match[1]);
  if (!desktopID || /[/?#\\]/.test(desktopID)) throw new Error("Invalid desktop identity");
  return { desktopID, pairing: Boolean(match[2]), sessionID: match[3] ? decodeURIComponent(match[3]) : undefined };
}
export function remotePath(desktopID: string, suffix = "") { return `/d/${encodeURIComponent(desktopID)}${suffix}`; }
export function consumePairingCode(location: Pick<Location, "href">, history: Pick<History, "replaceState" | "state">) {
  const url = new URL(location.href);
  const code = new URLSearchParams(url.hash.slice(1)).get("code") || "";
  if (url.hash) history.replaceState(history.state, "", `${url.pathname}${url.search}`);
  return code;
}
