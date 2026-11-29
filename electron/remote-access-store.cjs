const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { defaultSettings, normalizeSettings, error } = require("./remote-access-policy.cjs");

class RemoteAccessStore {
  constructor({ filePath, safeStorage, allowLoopback = false }) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this.allowLoopback = allowLoopback;
  }
  readDocument() {
    try {
      const value = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw error("remote_invalid_preferences");
      return value;
    } catch (failure) {
      if (failure.code === "ENOENT") return {};
      throw failure;
    }
  }
  async load() {
    const document = this.readDocument();
    if (!document.remoteAccess) return { settings: defaultSettings(), credential: "" };
    const stored = document.remoteAccess.settings;
    // Earlier versions let the port field stay empty while LAN was disabled.
    const legacyEmptyPort = stored?.lan?.enabled === false && "listenHost" in stored.lan && (stored.lan.port == null || stored.lan.port === 0);
    const settings = normalizeSettings(legacyEmptyPort
      ? { ...stored, lan: { ...stored.lan, port: defaultSettings().lan.port } }
      : stored, { allowLoopback: this.allowLoopback });
    // A listener previously restricted to loopback needs an explicit LAN opt-in.
    if (/^127\./.test(stored.lan.listenHost) && !stored.lan.automatic) settings.lan.enabled = false;
    const encrypted = document.remoteAccess.credential;
    let credential = "";
    if (encrypted) {
      this.requireEncryption();
      const result = await this.safeStorage.decryptStringAsync(Buffer.from(encrypted, "base64"));
      credential = result.result;
      if (typeof credential !== "string") throw error("remote_invalid_credential_storage");
    }
    return { settings, credential };
  }
  setAuthorizationPolicy(authorizationPolicy, settings) {
    const document = this.readDocument();
    if (document.remoteAccess?.authorizationPolicy === authorizationPolicy && !("browserProtocol" in document.remoteAccess)) return;
    // Keep preferences readable by released desktops when reopening the same profile.
    const { browserProtocol: _previousPolicy, ...remoteAccess } = document.remoteAccess || {};
    this.writeDocument({ ...document, remoteAccess: {
      settings, credential: "", ...remoteAccess, authorizationPolicy,
    } });
  }
  writeDocument(document) {
    const temporary = `${this.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    try {
      fs.writeFileSync(temporary, JSON.stringify(document, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(temporary, this.filePath);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  requireEncryption() {
    if (!this.safeStorage?.isEncryptionAvailable?.() || this.safeStorage.getSelectedStorageBackend?.() === "basic_text") throw error("remote_secure_storage_unavailable");
  }
  async save(value) {
    const settings = normalizeSettings(value, { allowLoopback: this.allowLoopback });
    const previous = this.readDocument().remoteAccess;
    const previousURL = previous?.settings?.relay?.url;
    const sameRelay = !previousURL || previousURL === settings.relay.url || (
      URL.canParse(previousURL) && URL.canParse(settings.relay.url) && new URL(previousURL).origin === new URL(settings.relay.url).origin
    );
    let encrypted = sameRelay ? previous?.credential || "" : "";
    const credential = value.relay?.credential;
    if (credential !== undefined && typeof credential !== "string") throw error("remote_invalid_credential");
    if (credential?.trim()) {
      this.requireEncryption();
      encrypted = (await this.safeStorage.encryptStringAsync(credential.trim())).toString("base64");
    }
    if (settings.enabled && settings.relay.enabled && !encrypted) throw error("remote_relay_credential_required");
    const document = this.readDocument();
    this.writeDocument({ ...document, remoteAccess: { ...document.remoteAccess, settings, credential: encrypted } });
    return this.load();
  }
}

module.exports = { RemoteAccessStore };
