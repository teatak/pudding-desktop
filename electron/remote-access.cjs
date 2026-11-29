const http = require("node:http");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { RemoteAccessStore } = require("./remote-access-store.cjs");
const { RemoteAccessGateway } = require("./remote-access-gateway.cjs");
const { RemoteTunnelClient } = require("./remote-tunnel-client.cjs");
const { AUTHORIZATION_POLICY, defaultSettings, defaultLANAddress, error, lanOrigin } = require("./remote-access-policy.cjs");

async function localHostname() {
  if (process.platform !== "darwin") return "";
  try {
    const { stdout } = await promisify(execFile)("/usr/sbin/scutil", ["--get", "LocalHostName"], { timeout: 2000 });
    const label = stdout.trim().toLowerCase();
    if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) return label + ".local";
  } catch { /* A Mac without a Bonjour name can still be reached by IP. */ }
  return "";
}

class RemoteAccessController {
  constructor({ apiBase, getToken, staticDir, preferencesPath, safeStorage, fetchImpl = fetch, getLocalHostname = localHostname, getLANAddress = defaultLANAddress }) {
    this.options = { apiBase, getToken, staticDir, fetchImpl };
    this.store = new RemoteAccessStore({ filePath: preferencesPath, safeStorage });
    this.settings = defaultSettings();
    this.credential = "";
    this.desktopID = "";
    this.lan = { state: "disabled" };
    this.relay = { state: "disabled" };
    this.server = null;
    this.getLocalHostname = getLocalHostname;
    this.getLANAddress = getLANAddress;
    this.listenHost = "";
    this.hostname = "";
    this.networkTimer = null;
    this.tunnel = null;
    this.gateway = null;
    this.queue = Promise.resolve();
    this.initialized = false;
    this.suspended = false;
    this.storageError = "";
  }
  serialize(action) {
    const result = this.queue.then(action);
    this.queue = result.catch(() => undefined);
    return result;
  }
  start() { return this.serialize(() => this.initialize()); }
  async initialize() {
    if (this.initialized) return;
    // A storage error disables remote listeners without preventing local desktop use.
    try {
      const loaded = await this.store.load();
      this.settings = loaded.settings;
      this.credential = loaded.credential;
    } catch (failure) { this.storageError = failure.code || "remote_preferences_unavailable"; }
    this.gateway = new RemoteAccessGateway({ ...this.options, desktopID: "" });
    const access = await this.gateway.core("/remote/access");
    this.desktopID = access.desktopID;
    this.lanHostnameSupported = access.lanHostname === true;
    this.gateway.desktopID = this.desktopID;
    if (!this.storageError) this.store.setAuthorizationPolicy(AUTHORIZATION_POLICY, this.settings);
    this.initialized = true;
    await this.configure(null, "");
  }
  async getStatus() {
    await this.queue;
    if (!this.initialized) await this.start();
    if (this.listenHost !== this.getLANAddress()) await this.refreshLAN();
    const access = await this.gateway.core("/remote/access");
    const settings = { ...this.settings, relay: { ...this.settings.relay, credentialConfigured: Boolean(this.credential) } };
    return { settings, desktopID: this.desktopID, detectedLANAddress: this.listenHost, lanHostname: this.hostname, lan: this.storageError ? { state: "error", error: this.storageError } : this.lan,
      relay: this.storageError ? { state: "error", error: this.storageError } : this.relay, devices: access.devices, pairings: access.pairings };
  }
  saveSettings(value) {
    return this.serialize(async () => {
      if (!this.initialized) await this.initialize();
      const previous = this.settings;
      const previousCredential = this.credential;
      const loaded = await this.store.save(value);
      this.settings = loaded.settings;
      this.credential = loaded.credential;
      this.storageError = "";
      await this.configure(previous, previousCredential);
    }).then(() => this.getStatus());
  }
  refreshLAN() {
    return this.serialize(async () => {
      const previous = this.settings;
      if (!this.initialized || this.suspended || this.listenHost === this.getLANAddress()) return;
      await this.configure(previous, this.credential);
    });
  }
  async configure(previous, previousCredential) {
    const address = this.getLANAddress();
    const enabled = this.settings.enabled;
    if (enabled && this.settings.lan.enabled) {
      this.networkTimer ??= setInterval(() => {
        if (this.listenHost !== this.getLANAddress()) void this.refreshLAN();
      }, 3000);
      this.networkTimer.unref();
    } else {
      clearInterval(this.networkTimer);
      this.networkTimer = null;
    }
    if (enabled && (this.settings.lan.enabled || this.settings.relay.enabled)) this.gateway.startWatch();
    const lanChanged = !previous || this.listenHost !== address || previous.enabled !== enabled || JSON.stringify(previous.lan) !== JSON.stringify(this.settings.lan);
    const relayChanged = !previous || previous.enabled !== enabled || JSON.stringify(previous.relay) !== JSON.stringify(this.settings.relay) || previousCredential !== this.credential;
    if (lanChanged) {
      await this.stopLAN();
      this.listenHost = address;
      this.hostname = this.lanHostnameSupported ? await this.getLocalHostname() : "";
      if (enabled && this.settings.lan.enabled) {
        try { await this.startLAN(); } catch (failure) { this.lan = { state: "error", error: failure.code || "remote_lan_start_failed" }; }
      }
    }
    if (relayChanged) {
      this.stopRelay();
      if (enabled && this.settings.relay.enabled) {
        if (!this.credential) this.relay = { state: "error", error: "remote_relay_credential_required" };
        else {
          const origin = this.settings.relay.url;
          this.tunnel = new RemoteTunnelClient({ url: origin, desktopID: this.desktopID, token: this.credential,
            handle: (req, res) => this.gateway.handle(req, res, { mode: "relay", origin }),
            onState: (state) => { this.relay = { ...state, url: `${origin}/d/${this.desktopID}/` }; } });
          this.tunnel.start();
        }
      }
    }
    if (!enabled || (!this.settings.lan.enabled && !this.settings.relay.enabled)) await this.gateway.stop();
  }
  async startLAN() {
    const { port } = this.settings.lan;
    if (!this.listenHost) throw error("remote_select_local_ipv4_address");
    const ipOrigin = lanOrigin(this.listenHost, port);
    const primaryOrigin = this.hostname ? lanOrigin(this.hostname, port) : ipOrigin;
    const origins = new Map();
    for (const origin of [ipOrigin, primaryOrigin]) {
      const url = new URL(origin);
      origins.set(url.host, origin);
      origins.set(`${url.hostname}:${port}`, origin);
    }
    const server = http.createServer({ requestTimeout: 120000, headersTimeout: 10000 }, (req, res) => {
      const origin = origins.get(req.headers.host?.toLowerCase());
      if (!origin) { res.writeHead(403).end(); return; }
      void this.gateway.handle(req, res, { mode: "lan", origin });
    });
    server.on("clientError", (_failure, socket) => socket.destroy());
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, this.listenHost, () => { server.off("error", reject); resolve(); });
    });
    server.on("error", () => { this.lan = { state: "error", error: "remote_lan_listener_failed" }; });
    this.server = server;
    const path = `/d/${this.desktopID}/`;
    this.lan = { state: "connected", url: primaryOrigin + path, ipURL: ipOrigin + path };
  }
  async stopLAN() {
    this.gateway?.closeMode("lan");
    const server = this.server;
    this.server = null;
    this.lan = { state: "disabled" };
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
  stopRelay() {
    this.gateway?.closeMode("relay");
    this.tunnel?.stop();
    this.tunnel = null;
    this.relay = { state: "disabled" };
  }
  async createPairing(mode, useIP = false) {
    if (mode === "lan") await this.refreshLAN();
    await this.queue;
    if (!["lan", "relay"].includes(mode) || this[mode].state !== "connected") throw error("remote_endpoint_not_connected");
    const endpoint = mode === "lan" && useIP ? this.lan.ipURL : this[mode].url;
    const origin = new URL(endpoint).origin;
    const pairing = await this.gateway.core("/remote/pairings", "POST", { mode, origin });
    return { ...pairing, url: `${endpoint}pair#code=${encodeURIComponent(pairing.code)}` };
  }
  async cancelPairing(id) {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) throw error("remote_invalid_pairing");
    await this.queue;
    await this.gateway.core(`/remote/pairings/${id}`, "DELETE");
  }
  async revokeDevice(id) {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) throw error("remote_invalid_device");
    await this.queue;
    await this.gateway.core(`/remote/devices/${id}`, "DELETE");
    this.gateway.closeDevice(id);
  }
  stop() { return this.serialize(async () => {
    this.suspended = true;
    clearInterval(this.networkTimer);
    this.networkTimer = null;
    await this.stopLAN(); this.stopRelay(); await this.gateway?.stop();
  }); }
  resume() { return this.serialize(() => {
    this.suspended = false;
    return this.initialized ? this.configure(null, "") : this.initialize();
  }); }
}

module.exports = { RemoteAccessController };
