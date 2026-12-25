const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { once } = require("node:events");
const { BROWSER_PROTOCOL, AUTHORIZATION_POLICY, MAX_UPLOAD, FORWARD_HEADERS, RESPONSE_HEADERS, error, requestPath, checkOrigin, allowedBusiness, headersOnly } = require("./remote-access-policy.cjs");

const STATIC_TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const COOKIE_DAYS = 30 * 86400;

function validModelFields(input) {
  return input && typeof input === "object" && !Array.isArray(input) && Object.keys(input).length > 0
    && Object.entries(input).every(([key, value]) => (["provider", "model", "reasoningEffort"].includes(key)
      || key === "codexAccountID" && input.provider === "local_agent:codex")
      && typeof value === "string" && (key === "reasoningEffort" || value.trim()));
}

function validExecutionModel(value, primary) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { disabled, ...selection } = value;
  if (disabled !== undefined && disabled !== true) return false;
  if (disabled && !Object.keys(selection).length) return true;
  if (!validModelFields(selection) || !value.provider || !value.model) return false;
  // Core validates the local provider and its role. A remote selection must
  // still identify the primary model when adding a local executor.
  return !value.provider.trim().startsWith("local_agent:") || Boolean(primary.provider && primary.model);
}

function validSessionModelUpdate(input) {
  const { executionModel, ...primary } = input;
  if (executionModel === undefined) return validModelFields(primary);
  return validExecutionModel(executionModel, primary) && (!Object.keys(primary).length || validModelFields(primary));
}

function json(res, status, value) {
  if (res.destroyed || res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(value));
}
function cookieName(desktopID, mode) { return `pudding_remote_${desktopID}_${mode}`; }
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || "").split(";")) {
    const separator = part.indexOf("=");
    if (separator > -1 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return "";
}
function writeCookie(res, desktopID, value, mode, maxAge = COOKIE_DAYS) {
  res.setHeader("Set-Cookie", `${cookieName(desktopID, mode)}=${value}; Path=/d/${desktopID}/; Max-Age=${maxAge}; HttpOnly;${mode === "relay" ? " Secure;" : ""} SameSite=Strict`);
}
async function readJSON(req, maximum = 8192) {
  let length = 0;
  const chunks = [];
  for await (const chunk of req) {
    length += chunk.length;
    if (length > maximum) throw error("remote_request_too_large", 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw error("remote_invalid_json"); }
}

function pickFields(value, fields) {
  return Object.fromEntries(fields.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
}
function remotePluginMetadata(value) {
  return { ...pickFields(value, ["kind", "id", "name", "version", "description", "icon", "source", "enabled", "requiredMode"]), tools: (value.tools || []).map(tool => pickFields(tool, ["name", "description"])), canUninstall: false };
}
function remoteConnectionMetadata(value) {
  return pickFields(value, ["id", "name", "pluginID", "authType", "authMethodID", "authVariant", "tokenSet", "reauthorizationRequired", "createdAt", "updatedAt"]);
}

class RemoteAccessGateway {
  constructor({ apiBase, getToken, staticDir, desktopID, fetchImpl = fetch }) {
    const base = new URL(apiBase);
    if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw error("remote_loopback_daemon_required");
    this.apiBase = base.origin;
    this.getToken = getToken;
    this.staticDir = staticDir;
    this.desktopID = desktopID;
    this.fetch = fetchImpl;
    this.active = new Map();
    this.rate = new Map();
    this.watching = false;
    this.watchReady = false;
    this.watchAbort = null;
    this.watchReader = null;
    this.watchPromise = null;
    this.authGeneration = 0;
  }

  async core(route, method = "GET", body, signal) {
    const response = await this.fetch(this.apiBase + route, {
      method,
      headers: { Authorization: `Bearer ${await this.getToken()}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal || AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!response.ok) throw error(response.status === 401 ? "remote_unauthorized" : "remote_control_failed", response.status);
    return response.status === 204 ? undefined : response.json();
  }

  limit(key, max) {
    const now = Date.now();
    let budget = this.rate.get(key);
    if (!budget || now - budget.start > 60000) { budget = { start: now, count: 0 }; this.rate.set(key, budget); }
    if (++budget.count > max) throw error("remote_rate_limited", 429);
  }

  async handle(req, res, context) {
    try {
      const { pathname, search } = requestPath(req.url, this.desktopID);
      const mode = context.mode;
      const origin = context.origin;
      if (!["lan", "relay"].includes(mode)) throw error("remote_invalid_mode");
      checkOrigin(req.headers, origin, req.method);
      if (req.method === "GET" && pathname === "/remote/config") return json(res, 200, { desktopID: this.desktopID, mode, protocol: BROWSER_PROTOCOL, compatibleProtocols: [BROWSER_PROTOCOL], authorizationPolicy: AUTHORIZATION_POLICY });
      if (["GET", "HEAD"].includes(req.method) && !pathname.startsWith("/api/") && !pathname.startsWith("/remote/")) return await this.serveStatic(pathname, req, res);
      const cookie = readCookie(req, cookieName(this.desktopID, mode));
      if (req.method === "POST" && pathname === "/remote/pairings/request") {
        this.limit(`pair:${mode}`, 20);
        const body = await readJSON(req);
        if (typeof body.code !== "string" || typeof body.deviceName !== "string" || body.deviceName.length > 100) throw error("remote_invalid_pairing");
        const result = await this.core(pathname, "POST", { code: body.code, deviceName: body.deviceName, mode, origin });
        if (!result.token || !result.device) throw error("remote_invalid_pairing_result", 502);
        const remaining = Math.max(0, Math.floor((new Date(result.device.expiresAt).getTime() - Date.now()) / 1000));
        writeCookie(res, this.desktopID, `d:${result.token}`, mode, remaining);
        return json(res, 200, { device: result.device });
      }
      if (req.method === "POST" && pathname === "/remote/logout") {
        writeCookie(res, this.desktopID, "", mode, 0);
        if (cookie.startsWith("d:")) {
          const access = await this.core("/remote/authorize", "POST", { token: cookie.slice(2), mode, origin });
          await this.core(`/remote/devices/${access.device.id}`, "DELETE");
          this.closeDevice(access.device.id);
        }
        return json(res, 200, { status: "signed_out" });
      }
      if (!cookie.startsWith("d:")) throw error("remote_unauthorized", 401);
      const token = cookie.slice(2);
      const generation = this.authGeneration;
      const authorized = await this.core("/remote/authorize", "POST", { token, mode, origin });
      if (generation !== this.authGeneration) throw error("remote_authorization_changed", 503);
      if (authorized.desktopID !== this.desktopID) throw error("remote_wrong_desktop", 401);
      if (req.method === "GET" && pathname === "/remote/me") return json(res, 200, authorized);
      if (req.method === "GET" && pathname === "/remote/models") return json(res, 200, await this.core(pathname));
      if (!pathname.startsWith("/api/") || !allowedBusiness(req.method, pathname.slice(4))) throw error("remote_route_not_allowed", 403);
      if (!this.watchReady) throw error("remote_authorization_unavailable", 503);
      const route = pathname.slice(4);
      // Configuration/credentials stay on the computer. These projections are
      // derived from the canonical API response and contain display metadata only.
      if (route === "/assistant" || route === "/assistant/open") {
        let input;
        if (req.method === "POST") {
          const body = await readJSON(req);
          if (!body || typeof body !== "object" || Array.isArray(body)) throw error("remote_invalid_json");
          input = pickFields(body, ["locale", "appearance", "provider", "model"]);
          if (typeof input.provider === "string" && input.provider.trim().startsWith("local_agent:")) throw error("local_agent_desktop_required", 403);
        }
        const { assistant } = await this.core(route, req.method, input);
        return json(res, 200, { assistant: assistant && pickFields(assistant, ["name", "appearance", "sessionID"]) });
      }
      if (req.method === "GET" && route === "/plugins") {
        const data = await this.core(route);
        return json(res, 200, { plugins: data.plugins.map(remotePluginMetadata) });
      }
      if (req.method === "GET" && route === "/plugin-connections") {
        const data = await this.core(route);
        return json(res, 200, { connections: data.connections.map(remoteConnectionMetadata) });
      }
      let body;
      let requestSource = "remote";
      const patchSession = req.method === "PATCH" && /^\/sessions\/[^/]+$/.test(route);
      if (patchSession || (req.method === "POST" && route === "/sessions")) {
        const input = await readJSON(req, patchSession ? undefined : MAX_UPLOAD);
        if (!input || typeof input !== "object" || Array.isArray(input) || input.approvalModel !== undefined) {
          throw error("remote_invalid_session_update");
        }
        const { approvalMode, ...fields } = input;
        if (approvalMode !== undefined) {
          if (mode !== "relay" || !authorized.canSetApprovalMode || !["ask", "auto", "full"].includes(approvalMode)) throw error("remote_invalid_session_update");
          // Only the authenticated gateway can label a Relay mode change.
          requestSource = "relay";
        }
        if (patchSession && (approvalMode === undefined || Object.keys(fields).length) && !validSessionModelUpdate(fields)) {
          throw error("remote_invalid_session_update");
        }
        body = Buffer.from(JSON.stringify(input));
      }
      if (req.method === "POST" && route === "/studio/items") {
        const input = await readJSON(req, MAX_UPLOAD);
        if (!input || !["page", "note", "sheet", "table"].includes(input.kind)) throw error("remote_native_widget_required", 403);
        body = Buffer.from(JSON.stringify(input));
      }
      return await this.proxy(req, res, route + search, { ...authorized, token, mode, origin, generation, requestSource }, body);
    } catch (failure) {
      if (!res.headersSent) json(res, failure.status || 503, { error: failure.code || "remote_service_unavailable" });
      else res.destroy(failure);
    }
  }

  async serveStatic(pathname, req, res) {
    if (!this.staticDir) throw error("remote_web_assets_missing", 503);
    const entry = pathname === "/" || pathname === "/index.html" || pathname === "/pair" || /^\/s\/[A-Za-z0-9_-]+$/.test(pathname);
    const relative = entry ? "index.html" : pathname.replace(/^\//, "");
    let root;
    try { root = await fs.realpath(this.staticDir); } catch { throw error("remote_web_assets_missing", 503); }
    let filename;
    try { filename = await fs.realpath(path.join(root, relative)); } catch { throw error(entry ? "remote_web_assets_missing" : "remote_asset_not_found", entry ? 503 : 404); }
    if (!filename.startsWith(root + path.sep) || !(await fs.stat(filename)).isFile()) throw error("remote_asset_not_found", 404);
    const type = STATIC_TYPES[path.extname(filename)];
    if (!type) throw error("remote_asset_not_found", 404);
    res.setHeader("Content-Type", type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", entry ? "no-store" : "public, max-age=3600");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
    if (req.method === "HEAD") return res.end();
    const bytes = await fs.readFile(filename);
    res.end(entry ? bytes.toString("utf8").replaceAll("__PUDDING_REMOTE_BASE__", `/d/${this.desktopID}/`) : bytes);
  }

  async proxy(req, res, route, auth, body) {
    if (Number(req.headers["content-length"] || 0) > MAX_UPLOAD) throw error("remote_upload_too_large", 413);
    const abort = new AbortController();
    const cleanup = () => { abort.abort(); clearTimeout(expiry); const set = this.active.get(auth.device.id); set?.delete(record); if (!set?.size) this.active.delete(auth.device.id); };
    const record = { auth, abort, res };
    let expiry;
    const expiresAt = new Date(auth.device.expiresAt).getTime();
    const remaining = expiresAt - Date.now();
    if (!(remaining > 0)) throw error("remote_unauthorized", 401);
    const scheduleExpiry = () => {
      const left = expiresAt - Date.now();
      if (left <= 0) { abort.abort(); res.destroy(); return; }
      expiry = setTimeout(scheduleExpiry, Math.min(left, 2147483647));
      expiry.unref?.();
    };
    scheduleExpiry();
    if (!this.active.has(auth.device.id)) this.active.set(auth.device.id, new Set());
    this.active.get(auth.device.id).add(record);
    if (!this.watchReady || auth.generation !== this.authGeneration) { cleanup(); throw error("remote_authorization_changed", 503); }
    res.once("close", cleanup);
    req.once("aborted", cleanup);
    const headers = { ...headersOnly(req.headers, FORWARD_HEADERS), "x-pudding-request-source": auth.requestSource, authorization: `Bearer ${await this.getToken()}` };
    if (body) headers["content-length"] = String(body.length);
    let received = 0;
    const outgoing = http.request(this.apiBase + route, { method: req.method, headers, signal: abort.signal });
    const result = new Promise((resolve, reject) => {
      outgoing.once("error", reject);
      outgoing.once("response", async (response) => {
        try {
          res.statusCode = response.statusCode;
          for (const [name, value] of Object.entries(headersOnly(response.headers, RESPONSE_HEADERS))) res.setHeader(name, value);
          res.flushHeaders?.();
          for await (const chunk of response) {
            if (!res.write(chunk)) await once(res, "drain", { signal: abort.signal });
          }
          const finished = once(res, "finish", { signal: abort.signal });
          res.end();
          await finished;
          resolve();
        } catch (failure) { reject(failure); }
      });
    });
    result.catch(() => undefined);
    try {
      if (body) outgoing.write(body);
      else for await (const chunk of req) {
        received += chunk.length;
        if (received > MAX_UPLOAD) throw error("remote_upload_too_large", 413);
        if (!outgoing.write(chunk)) await once(outgoing, "drain", { signal: abort.signal });
      }
      outgoing.end();
      await result;
    } finally { cleanup(); }
  }

  closeDevice(id) {
    const records = id ? this.active.get(id) : [...this.active.values()].flatMap((set) => [...set]);
    for (const record of records || []) { record.abort.abort(); record.res.destroy(); }
  }

  closeMode(mode) {
    for (const set of this.active.values()) for (const record of set) {
      if (record.auth.mode === mode) { record.abort.abort(); record.res.destroy(); }
    }
  }

  startWatch() {
    if (this.watching) return;
    this.watching = true;
    this.watchPromise = this.watchLoop();
  }
  async watchLoop() {
    while (this.watching) {
      const controller = new AbortController();
      this.watchAbort = controller;
      let reader;
      try {
        const response = await this.fetch(this.apiBase + "/remote/events", { headers: { Authorization: `Bearer ${await this.getToken()}`, Accept: "text/event-stream" }, signal: controller.signal, redirect: "error" });
        if (!response.ok || !response.body) throw error("remote_authorization_unavailable", 503);
        reader = response.body.getReader();
        this.watchReader = reader;
        let buffer = "";
        while (this.watching) {
          const { value: bytes, done } = await reader.read();
          if (done) break;
          buffer += Buffer.from(bytes).toString("utf8").replaceAll("\r", "");
          if (buffer.length > 65536) throw error("remote_invalid_auth_event", 503);
          let boundary;
          while ((boundary = buffer.indexOf("\n\n")) !== -1) {
            const frame = buffer.slice(0, boundary).replaceAll("\r", "");
            buffer = buffer.slice(boundary + 2);
            const type = /^event: ?(.+)$/m.exec(frame)?.[1];
            if (type === "remote.ready") this.watchReady = true;
            if (type === "remote.changed") {
              const value = JSON.parse(/^data: ?(.+)$/m.exec(frame)?.[1] || "{}");
              if (value.deviceID || !value.pairingID) {
                this.authGeneration++;
                this.closeDevice(value.deviceID);
              }
            }
          }
        }
      } catch { /* Authorization loss closes streams before reconnecting. */ }
      finally {
        if (this.watchReader === reader) this.watchReader = null;
        await reader?.cancel().catch(() => undefined);
        reader?.releaseLock();
      }
      this.watchReady = false;
      this.authGeneration++;
      this.closeDevice();
      if (this.watching) await new Promise((resolve) => { const timer = setTimeout(resolve, 1000); timer.unref?.(); controller.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true }); });
    }
  }
  async stop() {
    this.watching = false;
    this.watchReady = false;
    this.authGeneration++;
    this.closeDevice();
    this.watchAbort?.abort();
    await this.watchReader?.cancel().catch(() => undefined);
    await this.watchPromise;
  }
}

module.exports = { RemoteAccessGateway, json, readJSON, readCookie, writeCookie, cookieName };
