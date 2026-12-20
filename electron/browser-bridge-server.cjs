const crypto = require("node:crypto");
const http = require("node:http");
const { runBrowserOperation } = require('./browser-operation.cjs');

class BrowserBridgeServer {
  constructor(browserHost, capturePhoto) {
    this.browserHost = browserHost;
    this.capturePhoto = capturePhoto;
    this.server = null;
    this.startPromise = null;
    this.stopPromise = null;
    this.token = "";
    this.url = "";
  }

  start() {
    if (this.stopPromise) {
      return this.stopPromise.then(() => this.start());
    }
    if (this.server && this.url) {
      return Promise.resolve({ url: this.url, token: this.token });
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    const attempt = this.startServer();
    this.startPromise = attempt;
    const clearAttempt = () => {
      if (this.startPromise === attempt) {
        this.startPromise = null;
      }
    };
    void attempt.then(clearAttempt, clearAttempt);
    return attempt;
  }

  async startServer() {
    this.token = crypto.randomBytes(24).toString("hex");
    this.server = http.createServer((request, response) => {
      void this.handle(request, response);
    });
    try {
      await new Promise((resolve, reject) => {
        this.server.once("error", reject);
        this.server.listen(0, "127.0.0.1", () => {
          this.server.off("error", reject);
          resolve();
        });
      });
      const address = this.server.address();
      if (!address || typeof address === "string") {
        throw new Error("browser bridge failed to bind loopback");
      }
      this.url = `http://127.0.0.1:${address.port}`;
      return { url: this.url, token: this.token };
    } catch (error) {
      this.server?.close();
      this.server = null;
      this.token = "";
      this.url = "";
      throw error;
    }
  }

  stop() {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    const attempt = this.stopServer();
    this.stopPromise = attempt;
    const clearAttempt = () => {
      if (this.stopPromise === attempt) {
        this.stopPromise = null;
      }
    };
    void attempt.then(clearAttempt, clearAttempt);
    return attempt;
  }

  async stopServer() {
    this.browserHost.closeAll?.();
    if (this.startPromise) {
      try {
        await this.startPromise;
      } catch {
        return;
      }
    }
    if (!this.server) {
      return;
    }
    const server = this.server;
    this.server = null;
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        server.closeAllConnections?.();
        finish();
      }, 2_000);
      server.close(finish);
    });
    this.token = "";
    this.url = "";
  }

  async handle(request, response) {
    const controller = new AbortController();
    const disconnect = () => { if (!response.writableEnded) controller.abort(); };
    request.once('aborted', disconnect);
    response.once('close', disconnect);
    try {
      if (request.method !== "POST") {
        writeJSON(response, 405, { error: "method_not_allowed" });
        return;
      }
      if (request.headers.authorization !== `Bearer ${this.token}`) {
        writeJSON(response, 401, { error: "unauthorized" });
        return;
      }
      if (request.url === "/desktop/camera" && this.capturePhoto) {
        const photo = await this.capturePhoto(controller.signal);
        if (!controller.signal.aborted) writeJSON(response, 200, photo);
        return;
      }
      const body = await readJSON(request);
      const result = await runBrowserOperation(controller.signal, () => this.route(request.url || "", body || {}));
      writeJSON(response, 200, result || { ok: true });
    } catch (error) {
      const failure = classifyError(error);
      writeJSON(response, failure.status, {
        error: failure.message,
        code: failure.code,
        retryable: failure.retryable,
        closedTabIDs: error.closedTabIDs,
      });
    } finally {
      request.removeListener('aborted', disconnect);
      response.removeListener('close', disconnect);
    }
  }

  route(path, body) {
    switch (path) {
      case "/browser/tabs/ensure":
        return this.browserHost.ensure(trustedBrowserRequest(body));
      case "/browser/tabs/create":
        return this.browserHost.createTab(trustedBrowserRequest(body));
      case "/browser/tabs/open":
        return this.browserHost.loadURL(trustedBrowserRequest(body));
      case "/browser/tabs/list":
        return this.browserHost.listTabs(body);
      case "/browser/tabs/back":
        return this.browserHost.back(body);
      case "/browser/tabs/forward":
        return this.browserHost.forward(body);
      case "/browser/tabs/reload":
        return this.browserHost.reload(body);
      case "/browser/tabs/observe":
        return this.browserHost.observe(body);
      case "/browser/tabs/screenshot":
        return this.browserHost.screenshot(body);
      case "/browser/tabs/click":
        return this.browserHost.click(body);
      case "/browser/tabs/drag":
        return this.browserHost.drag(body);
      case "/browser/tabs/select":
        return this.browserHost.select(body);
      case "/browser/tabs/upload":
        return this.browserHost.upload(trustedBrowserRequest(body));
      case "/browser/downloads":
        return this.browserHost.download(body);
      case "/browser/tabs/type":
        return this.browserHost.type(body);
      case "/browser/tabs/scroll":
        return this.browserHost.scroll(body);
      case "/browser/tabs/press-key":
        return this.browserHost.pressKey(body);
      case "/browser/tabs/dialog":
        return this.browserHost.dialog(body);
      case "/browser/tabs/hover":
        return this.browserHost.hover(body);
      case "/browser/tabs/wait":
        return this.browserHost.wait(body);
      case "/browser/tabs/close":
        return this.browserHost.closeTab(body);
      case "/browser/tabs/discard-open":
        return this.browserHost.discardOpen(body);
      case "/browser/session/close":
        return this.browserHost.closeSession(body);
      case "/browser/session/release":
        this.browserHost.releaseSession(body);
        return { ok: true };
      case "/browser/session/revoke-file-access":
        return this.browserHost.revokeFileAccess(body);
      default:
        throw new Error("browser bridge route not found");
    }
  }
}

function readJSON(request) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error("request body too large"));
        request.destroy();
      }
    });
    request.on("end", () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("invalid json body"));
      }
    });
    request.on("error", reject);
  });
}

function writeJSON(response, status, payload) {
  if (response.destroyed || response.writableEnded) return;
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(payload));
}

function classifyError(error) {
  const message = String(error?.message || "");
  if (['browser_screenshot_prepare_timeout', 'browser_screenshot_prepare_failed', 'browser_screenshot_capture_failed'].includes(error?.code)) {
    return {status: error.code === 'browser_screenshot_prepare_timeout' ? 504 : 503, code:error.code, retryable:true, message};
  }
  if(['browser_renderer_crashed','browser_renderer_unresponsive','browser_debugger_detached','browser_page_closed'].includes(error?.code)) return {status:409,code:error.code,retryable:false,message};
  if (message === 'browser download not found') return {status:404,code:'browser_download_not_found',retryable:false,message};
  if (error?.code === 'browser_frame_expired' || /browser frame (document changed|owner disappeared)/.test(message)) {
    return {status:409, code:'browser_frame_expired', retryable:false, message};
  }
  if (message === 'browser popup not found or closed') {
    return {status:404, code:'browser_window_not_found', retryable:false, message};
  }
  if (['browser_operation_cancelled', 'browser_action_outcome_unknown', 'browser_wait_timeout', 'browser_dialog_open', 'browser_dialog_expired', 'browser_authentication_required', 'browser_authentication_reset', 'browser_permission_required'].includes(error?.code)) {
    return { status: error.code === 'browser_wait_timeout' ? 408 : 409, code: error.code, retryable: false, message };
  }
  if (/upload|download/.test(message) && /invalid|required|requires|does not accept|disabled|not supported/.test(message)) return {status:422,code:'invalid_file_transfer',retryable:false,message};
  if (error?.code === "browser_close_cancelled") {
    return { status: 409, code: error.code, retryable: false, message };
  }
  if (message.includes("file URL is outside the session project")) {
    return { status: 403, code: "file_url_not_allowed", retryable: false, message };
  }
  if (message === "browser tab not found") {
    return { status: 404, code: "browser_tab_not_found", retryable: false, message };
  }
  if (message === "browser tab limit reached") {
    return { status: 429, code: "browser_tab_limit_reached", retryable: false, message };
  }
  if (message === "browser bridge route not found") {
    return { status: 404, code: "browser_bridge_route_not_found", retryable: false, message };
  }
  if (message.includes("coordinate observation expired")) {
    return { status: 409, code: "observation_stale", retryable: false, message };
  }
  if (message.includes("coordinate outside target bounds")) {
    return { status: 422, code: "coordinate_target_mismatch", retryable: false, message };
  }
  if (message.includes("select option is ambiguous")) {
    return { status: 422, code: "option_ambiguous", retryable: false, message };
  }
  if (message.includes("select option not found")) {
    return { status: 422, code: "option_not_found", retryable: false, message };
  }
  if ((message.includes("native select") || message.includes("native multiple select"))) {
    return { status: 422, code: "unsupported_select", retryable: false, message };
  }
  if (message.includes("reference expired") || message.includes("click target expired")) {
    return { status: 409, code: "element_stale", retryable: false, message };
  }
  if (message.includes("selector is ambiguous")) {
    return { status: 422, code: "element_ambiguous", retryable: false, message };
  }
  if (message.includes("moved before click") || message.includes("element is moving")) {
    return { status: 409, code: "element_moved", retryable: false, message };
  }
  if (
    message.includes("target element not found") ||
    message.includes("target input not found") ||
    message.includes("scroll target not found")
  ) {
    return { status: 422, code: "element_not_found", retryable: false, message };
  }
  if (
    message.includes("not visible") ||
    message.includes("not hittable") ||
    message.includes("not interactable") ||
    message.includes("browser frame is obscured") ||
    message.includes("outside the viewport")
  ) {
    return { status: 422, code: "element_not_interactable", retryable: false, message };
  }
  if (message.includes("did not produce the expected value")) {
    return { status: 422, code: "input_value_mismatch", retryable: false, message };
  }
  if (
    message.includes("not editable") ||
    message.includes("could not be focused")
  ) {
    return { status: 422, code: "element_not_editable", retryable: false, message };
  }
  if (message.includes("missing") || message.includes("required") || message.includes("invalid")) {
    return { status: 400, code: "invalid_request", retryable: false, message };
  }
  if (message.includes("unavailable") || message.includes("destroyed") || message.includes("not_ready")) {
    return { status: 503, code: "browser_webview_not_ready", retryable: true, message };
  }
  if (message.includes("cdp detached")) {
    return { status: 503, code: "cdp_detached", retryable: true, message };
  }
  if (message.includes("navigation timed out")) {
    return { status: 504, code: "navigation_timeout", retryable: true, message };
  }
  if (message.includes("navigation failed") || message.includes("navigation did not commit")) {
    return { status: 502, code: "navigation_failed", retryable: false, message };
  }
  if (message.includes("timed out")) {
    return { status: 504, code: "cdp_command_timeout", retryable: true, message };
  }
  if (message.includes("screenshot")) {
    return { status: 500, code: "screenshot_failed", retryable: false, message };
  }
  return { status: 500, code: "cdp_command_failed", retryable: false, message: message || "browser_bridge_error" };
}

function trustedBrowserRequest(body) {
  return { ...(body || {}), _fileAuthorized: true };
}

module.exports = { BrowserBridgeServer, classifyError };
