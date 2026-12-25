const net = require("node:net");
const os = require("node:os");

const PROTOCOL = 1;
const BROWSER_PROTOCOL = 3;
// Released desktops revoke their pairings when this persisted marker differs.
const AUTHORIZATION_POLICY = 3;
const MAX_CHUNK = 32768;
const MAX_STREAMS = 64;
const MAX_UPLOAD = 64 * 1024 * 1024;
const FORWARD_HEADERS = new Set(["accept", "content-type", "content-length", "range", "last-event-id"]);
const RESPONSE_HEADERS = new Set(["content-type", "content-length", "content-disposition", "cache-control", "etag", "last-modified", "accept-ranges", "content-range", "content-security-policy", "x-content-type-options"]);
const ID = "[A-Za-z0-9_-]+";
const INPUT_REQUEST_ID = "(?:[A-Za-z0-9_-]|%3[Aa]|:)+";
const ROUTES = [
  ["GET", /^\/remote\/models\/(?:antigravity|codex|acp)$/],
  ["GET", /^\/remote\/quota\/(?:antigravity|acp)$/],
  ["GET", /^\/remote\/codex\/account$/], ["POST", /^\/remote\/codex\/account\/select$/],
  ["GET", /^\/assistant$/], ["POST", /^\/assistant\/open$/],
  ["GET", new RegExp(`^/sessions/${ID}/assistant-tasks$`)],
  ["GET", /^\/sessions$/], ["POST", /^\/sessions$/], ["POST", /^\/sessions\/search$/],
  ["GET", new RegExp(`^/sessions/${ID}$`)],
  ["GET", new RegExp(`^/sessions/${ID}/(?:messages|messages/search|events|turns|output-turns|turn-outline|usage|children|approvals|queued-inputs|processes)$`)],
  ["POST", new RegExp(`^/sessions/${ID}/(?:submit|cancel)$`)],
  ["POST", new RegExp(`^/sessions/${ID}/messages/search$`)],
  ["GET", new RegExp(`^/sessions/${ID}/turns/${ID}$`)],
  ["GET", new RegExp(`^/sessions/${ID}/turns/${ID}/usage$`)],
  ["POST", new RegExp(`^/sessions/${ID}/turns/${ID}/(?:retry|steer)$`)],
  ["PATCH", new RegExp(`^/sessions/${ID}/queued-inputs/${ID}$`)],
  ["DELETE", new RegExp(`^/sessions/${ID}/queued-inputs/${ID}$`)],
  ["POST", new RegExp(`^/sessions/${ID}/queued-inputs/reorder$`)],
  ["POST", new RegExp(`^/sessions/${ID}/queued-inputs/${ID}/steer$`)],
  ["GET", new RegExp(`^/sessions/${ID}/processes/${ID}$`)],
  ["DELETE", new RegExp(`^/sessions/${ID}/processes/${ID}$`)],
  ["POST", new RegExp(`^/sessions/${ID}/collaboration/stop$`)],
  ["POST", new RegExp(`^/sessions/${ID}/children/archive$`)],
  ["POST", new RegExp(`^/sessions/${ID}/children/${ID}/(?:archive|restore)$`)],
  ["POST", new RegExp(`^/sessions/${ID}/approvals/${ID}/(?:approve|deny)$`)],
  ["GET", new RegExp(`^/sessions/${ID}/input-requests/${INPUT_REQUEST_ID}$`)],
  ["POST", new RegExp(`^/sessions/${ID}/input-requests/${INPUT_REQUEST_ID}$`)],
  ["POST", new RegExp(`^/sessions/${ID}/attachments$`)],
  ["GET", new RegExp(`^/sessions/${ID}/output-image$`)],
  ["GET", new RegExp(`^/sessions/${ID}/attachments/(?:${ID}/)*[A-Za-z0-9_.-]+$`)],
  ["GET", /^\/projects$/], ["GET", new RegExp(`^/projects/${ID}$`)],
  ["PATCH", new RegExp(`^/sessions/${ID}$`)],
  ["GET", new RegExp(`^/sessions/${ID}/(?:studio/mounts|library|project/tree|project/search|project/entry|project/file)$`)],
  ["POST", new RegExp(`^/sessions/${ID}/studio/items/${ID}/open$`)],
  ["POST", new RegExp(`^/sessions/${ID}/library/favorites$`)],
  ["DELETE", new RegExp(`^/sessions/${ID}/library/favorites/${ID}$`)],
  ["GET", new RegExp(`^/sessions/${ID}/turns/${ID}/file-changes/${ID}$`)],
  ["GET", new RegExp(`^/sessions/${ID}/project/(?:git/status|git/diff|git/branches)$`)],
  ["GET", new RegExp(`^/sessions/${ID}/project/resources/${ID}/.+$`)],
  ["POST", new RegExp(`^/sessions/${ID}/project/(?:file|entries|entries/copy|entries/move)$`)],
  ["PUT", new RegExp(`^/sessions/${ID}/project/file$`)],
  ["DELETE", new RegExp(`^/sessions/${ID}/project/entries$`)],
  ["PATCH", new RegExp(`^/sessions/${ID}/project/entries$`)],
  ["GET", /^\/scheduled-tasks$/], ["POST", /^\/scheduled-tasks$/],
  ["GET", new RegExp(`^/scheduled-tasks/${ID}$`)],
  ["PATCH", new RegExp(`^/scheduled-tasks/${ID}$`)], ["DELETE", new RegExp(`^/scheduled-tasks/${ID}$`)],
  ["GET", new RegExp(`^/scheduled-tasks/${ID}/runs$`)], ["POST", new RegExp(`^/scheduled-tasks/${ID}/runs$`)],
  ["GET", /^\/studio\/items$/], ["POST", /^\/studio\/items$/],
  ["GET", new RegExp(`^/studio/items/${ID}$`)], ["PATCH", new RegExp(`^/studio/items/${ID}$`)], ["DELETE", new RegExp(`^/studio/items/${ID}$`)],
  ["GET", new RegExp(`^/studio/items/${ID}/(?:content|document-content|revisions)$`)],
  ["GET", new RegExp(`^/studio/items/${ID}/edit-operations$`)],
  ["GET", new RegExp(`^/studio/items/${ID}/document-assets/${ID}$`)],
  ["GET", new RegExp(`^/studio/items/${ID}/revisions/${ID}$`)],
  ["PUT", new RegExp(`^/studio/items/${ID}/(?:content|document-content)$`)],
  ["POST", new RegExp(`^/studio/items/${ID}/(?:operations|assets|archive|restore)$`)],
  ["POST", new RegExp(`^/studio/items/${ID}/edit-operations$`)],
  ["PATCH", new RegExp(`^/studio/items/${ID}/appearance$`)],
  ["GET", new RegExp(`^/studio/items/${ID}/assets/${ID}(?:\\.[A-Za-z0-9]+)?$`)],
  ["GET", /^\/plugins$/], ["GET", /^\/plugin-connections$/],
  ["GET", new RegExp(`^/plugin-assets/${ID}/.+$`)],

];

function error(code, status = 400) { return Object.assign(new Error(code), { code, status }); }
function origin(value, { allowLoopback = false } = {}) {
  let url;
  try { url = new URL(value); } catch { throw error("remote_invalid_url"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(allowLoopback && loopback && url.protocol === "http:")) || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw error("remote_https_origin_required");
  return url.origin;
}

function normalizeSettings(value, { allowLoopback = false } = {}) {
  if (!value || typeof value !== "object" || typeof value.enabled !== "boolean" || typeof value.lan?.enabled !== "boolean" || typeof value.relay?.enabled !== "boolean") throw error("remote_invalid_settings");
  const settings = {
    enabled: value.enabled,
    lan: { enabled: value.lan.enabled, port: Number(value.lan.port) },
    relay: { enabled: value.relay.enabled, url: String(value.relay.url || "").trim() },
  };
  if (!Number.isInteger(settings.lan.port) || settings.lan.port < 1 || settings.lan.port > 65535) throw error("remote_invalid_port");
  if (settings.relay.enabled) settings.relay.url = origin(settings.relay.url, { allowLoopback });
  return settings;
}

function requestPath(raw, desktopID) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.startsWith("//") || /[\\\x00-\x20]/.test(raw)) throw error("remote_invalid_path");
  const pathname = raw.split("?", 1)[0];
  if (/%(?:2f|5c|25|00)/i.test(pathname)) throw error("remote_invalid_path");
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { throw error("remote_invalid_path"); }
  if (decoded.split("/").some((part) => part === "." || part === "..")) throw error("remote_invalid_path");
  const prefix = `/d/${desktopID}`;
  const stripped = pathname === prefix ? "/" : pathname.startsWith(prefix + "/") ? raw.slice(prefix.length) : raw;
  if (pathname.startsWith("/d/") && stripped === raw) throw error("remote_wrong_desktop", 404);
  const url = new URL(stripped, "https://remote.invalid");
  if (url.searchParams.has("token") || url.searchParams.has("api") || url.searchParams.has("url")) throw error("remote_forbidden_query");
  return { pathname: url.pathname, search: url.search };
}

function checkOrigin(headers, expected, method) {
  const supplied = headers.origin;
  if ((supplied && supplied !== expected) || (!["GET", "HEAD"].includes(method) && supplied !== expected)) throw error("remote_origin_rejected", 403);
  if (headers["sec-fetch-site"] && !["same-origin", "none"].includes(headers["sec-fetch-site"])) throw error("remote_origin_rejected", 403);
}
function allowedBusiness(method, pathname) { return ROUTES.some(([verb, route]) => verb === method && route.test(pathname)); }
function headersOnly(input, allowed) {
  return Object.fromEntries(Object.entries(input || {}).filter(([name, value]) => allowed.has(name.toLowerCase()) && typeof value === "string").map(([name, value]) => [name.toLowerCase(), value]));
}
function defaultLANAddress(interfaces = os.networkInterfaces()) {
  const addresses = Object.values(interfaces).flat().filter(entry => entry && !entry.internal && net.isIP(entry.address) === 4 && !/^(?:0|127|169\.254)\./.test(entry.address));
  // Prefer a LAN address over an external/VPN address without depending on OS-specific interface names.
  const local = addresses.find(entry => /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(entry.address)) || addresses[0];
  return local?.address || "";
}
function defaultSettings() {
  return { enabled: false, lan: { enabled: false, port: 18443 }, relay: { enabled: false, url: "" } };
}
function lanOrigin(host, port) { return new URL(`http://${host}:${port}`).origin; }

module.exports = { PROTOCOL, BROWSER_PROTOCOL, AUTHORIZATION_POLICY, MAX_CHUNK, MAX_STREAMS, MAX_UPLOAD, FORWARD_HEADERS, RESPONSE_HEADERS, error, origin, normalizeSettings, requestPath, checkOrigin, allowedBusiness, headersOnly, defaultSettings, defaultLANAddress, lanOrigin };
