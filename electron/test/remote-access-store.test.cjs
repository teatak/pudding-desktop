const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { RemoteAccessStore } = require("../remote-access-store.cjs");
const { defaultSettings } = require("../remote-access-policy.cjs");

function fixture(t, overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-remote-store-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, "config", "desktop-preferences.json");
  const key = crypto.randomBytes(32);
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptStringAsync: async (value) => {
      const nonce = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
      const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
    },
    decryptStringAsync: async (value) => {
      const cipher = crypto.createDecipheriv("aes-256-gcm", key, value.subarray(0, 12), { authTagLength: 16 });
      cipher.setAuthTag(value.subarray(12, 28));
      return { result: Buffer.concat([cipher.update(value.subarray(28)), cipher.final()]).toString("utf8") };
    },
    ...overrides,
  };
  return { filePath, safeStorage, create: () => new RemoteAccessStore({ filePath, safeStorage }) };
}
function settings(credential) {
  const value = defaultSettings();
  value.enabled = true;
  value.relay = { enabled: true, url: "https://relay.example.com", ...(credential === undefined ? {} : { credential }) };
  return value;
}

test("remote relay credential persists encrypted, survives restart and preserves unrelated preferences", async (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.filePath), { recursive: true });
  fs.writeFileSync(f.filePath, JSON.stringify({ receivePreviewUpdates: true, futurePreference: { keep: "yes" } }));
  const credential = "owner-relay-registration-secret-unique";
  const saved = await f.create().save(settings(credential));
  assert.equal(saved.credential, credential);
  const disk = fs.readFileSync(f.filePath, "utf8");
  assert.equal(disk.includes(credential), false);
  const document = JSON.parse(disk);
  assert.deepEqual(document.futurePreference, { keep: "yes" });
  assert.equal(document.receivePreviewUpdates, true);
  assert.equal(document.remoteAccess.settings.relay.credential, undefined);
  assert.notEqual(Buffer.from(document.remoteAccess.credential, "base64").toString("utf8"), credential);
  assert.equal((await f.create().load()).credential, credential);
  await f.create().save({ ...settings(), enabled: false });
  assert.equal((await f.create().load()).credential, credential);
  assert.equal(JSON.parse(fs.readFileSync(f.filePath, "utf8")).receivePreviewUpdates, true);
  assert.deepEqual(fs.readdirSync(path.dirname(f.filePath)), ["desktop-preferences.json"]);
  if (process.platform !== "win32") assert.equal(fs.statSync(f.filePath).mode & 0o777, 0o600);
});

test("remote preference save re-reads unrelated preferences after asynchronous credential encryption", async (t) => {
  const f = fixture(t);
  let release, started;
  const encryptionStarted = new Promise((resolve) => { started = resolve; });
  const blocked = new Promise((resolve) => { release = resolve; });
  const encrypt = f.safeStorage.encryptStringAsync;
  f.safeStorage.encryptStringAsync = async (value) => { started(); await blocked; return encrypt(value); };
  fs.mkdirSync(path.dirname(f.filePath), { recursive: true });
  fs.writeFileSync(f.filePath, JSON.stringify({ receivePreviewUpdates: false }));
  const pending = f.create().save(settings("encrypted-concurrent-secret"));
  await encryptionStarted;
  fs.writeFileSync(f.filePath, JSON.stringify({ receivePreviewUpdates: true, futurePreference: "new value" }));
  release();
  await pending;
  assert.deepEqual(JSON.parse(fs.readFileSync(f.filePath, "utf8")).futurePreference, "new value");
  assert.equal(JSON.parse(fs.readFileSync(f.filePath, "utf8")).receivePreviewUpdates, true);
});

test("a saved relay credential is reused only for its original server", async t => {
  const store = fixture(t).create();
  await store.save(settings("first-credential"));
  const input = settings();
  input.relay.url = "https://RELAY.example.com:443/";
  assert.equal((await store.save(input)).credential, "first-credential");
  input.relay.url = "https://another.example.com";
  await assert.rejects(store.save(input), { code: "remote_relay_credential_required" });
  assert.equal((await store.load()).settings.relay.url, "https://relay.example.com");
  input.relay.enabled = false;
  assert.equal((await store.save(input)).credential, "");
  input.relay.enabled = true;
  assert.equal((await store.save({ ...input, relay: { ...input.relay, credential: "new-credential" } })).credential, "new-credential");
});

for (const backend of ["unavailable", "basic_text"]) {
  test(`remote credentials reject ${backend} storage without writing plaintext or replacing existing preferences`, async (t) => {
    const f = fixture(t, { isEncryptionAvailable: () => backend !== "unavailable", getSelectedStorageBackend: () => backend });
    fs.mkdirSync(path.dirname(f.filePath), { recursive: true });
    const original = '{"receivePreviewUpdates":true}\n';
    fs.writeFileSync(f.filePath, original);
    await assert.rejects(f.create().save(settings("must-not-hit-disk")), { code: "remote_secure_storage_unavailable" });
    assert.equal(fs.readFileSync(f.filePath, "utf8"), original);
  });
}

test("remote corrupted preferences or encrypted credentials fail without falling back to plaintext", async (t) => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.filePath), { recursive: true });
  fs.writeFileSync(f.filePath, "{broken");
  await assert.rejects(f.create().save(settings("secret")), SyntaxError);
  assert.equal(fs.readFileSync(f.filePath, "utf8"), "{broken");
  fs.writeFileSync(f.filePath, JSON.stringify({ remoteAccess: { settings: settings(), credential: Buffer.from("plaintext-secret").toString("base64") } }));
  await assert.rejects(f.create().load());
});


test("legacy LAN preferences keep the port, discard stale IPs, and preserve a loopback-only listener's privacy", async t => {
  const f = fixture(t);
  fs.mkdirSync(path.dirname(f.filePath), { recursive: true });
  for (const [address, enabled] of [["192.168.9.20", true], ["127.0.0.1", false]]) {
    const stored = { ...defaultSettings(), enabled: true, lan: { enabled: true, port: 18321, listenHost: address } };
    fs.writeFileSync(f.filePath, JSON.stringify({ remoteAccess: { settings: stored } }));
    const { settings } = await f.create().load();
    assert.deepEqual(settings.lan, { enabled, port: 18321 });
    await f.create().save(settings);
    assert.deepEqual((await f.create().load()).settings.lan, settings.lan);
  }
});

test("an empty disabled legacy LAN port preserves the active relay and its credential", async t => {
  const f = fixture(t);
  const store = f.create();
  const original = await store.save(settings("relay-credential"));
  const document = JSON.parse(fs.readFileSync(f.filePath, "utf8"));
  for (const port of [null, 0]) {
    document.remoteAccess.settings.lan = { enabled: false, listenHost: "192.168.1.20", port };
    fs.writeFileSync(f.filePath, JSON.stringify(document));
    const migrated = await store.load();
    assert.deepEqual(migrated, original);
    assert.deepEqual(await store.save(migrated.settings), original);
  }
});
