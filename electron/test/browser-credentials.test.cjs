const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  BrowserCredentialController,
  BrowserCredentialVault,
  parseChromePasswordCSV,
} = require("../browser-credentials.cjs");

function fakeSafeStorage() {
  return {
    isEncryptionAvailable: () => true,
    encryptStringAsync: async (value) => Buffer.from(`encrypted:${Buffer.from(value).toString("base64")}`),
    decryptStringAsync: async (value) => ({
      result: Buffer.from(String(value).slice("encrypted:".length), "base64").toString(),
      shouldReEncrypt: false,
    }),
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function testVault(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "pudding-browser-credentials-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let id = 0;
  return new BrowserCredentialVault({
    filePath: path.join(directory, "credentials.vault"),
    safeStorage: fakeSafeStorage(),
    randomUUID: () => `00000000-0000-0000-0000-${String(++id).padStart(12, "0")}`,
    ...options,
  });
}

test("stores the complete browser credential vault encrypted and updates duplicates", async (t) => {
  const vault = await testVault(t);
  const first = await vault.save({ origin: "https://example.com/login", username: "user@example.com", password: "first-secret" });
  const updated = await vault.save({ origin: "https://example.com/other", username: "user@example.com", password: "second-secret" });

  assert.equal(updated.id, first.id);
  assert.equal((await vault.list()).credentials.length, 1);
  assert.equal((await vault.secret(first.id)).password, "second-secret");

  const bytes = await fs.readFile(vault.filePath, "utf8");
  assert.doesNotMatch(bytes, /example\.com|user@example\.com|second-secret/);
});

test("browser credential vault uses owner-only POSIX permissions", { skip: process.platform === "win32" }, async (t) => {
  const vault = await testVault(t);
  await vault.save({ origin: "https://example.com", username: "user", password: "secret" });
  assert.equal((await fs.stat(path.dirname(vault.filePath))).mode & 0o777, 0o700);
  assert.equal((await fs.stat(vault.filePath)).mode & 0o777, 0o600);
});

test("failed vault mutations preserve both stored and usable credentials until a successful retry", async (t) => {
  const origin = "https://example.com";
  const mutations = {
    insert: (vault) => vault.save({ origin, username: "bob", password: "new-secret" }),
    update: (vault) => vault.save({ origin, username: "alice", password: "updated-secret" }),
    delete: (vault, saved) => vault.delete(saved.id),
    clear: (vault) => vault.clear(),
    "never-save add": (vault) => vault.setNeverSave("https://other.example.com", true),
    "never-save remove": (vault) => vault.setNeverSave(origin, false),
    import: (vault) => vault.importRecords([
      { origin, username: "alice", password: "imported-secret" },
      { origin, username: "bob", password: "new-secret" },
    ]),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    await t.test(name, async (t) => {
      let failWrites = false;
      const vault = await testVault(t, { fsModule: {
        ...fs,
        rename: async (...args) => {
          if (failWrites) throw Object.assign(new Error("synthetic disk full"), { code: "ENOSPC" });
          return fs.rename(...args);
        },
      } });
      const saved = await vault.save({ origin, username: "alice", password: "original-secret" });
      await vault.setNeverSave(origin, true);
      const before = await vault.list();
      const original = await vault.secret(saved.id);
      const stored = await fs.readFile(vault.filePath);

      failWrites = true;
      const mutation = mutate(vault, saved);
      const queuedRead = vault.list();
      await assert.rejects(mutation, { code: "ENOSPC" });
      assert.deepEqual(await queuedRead, before);
      assert.deepEqual(await vault.secret(saved.id), original);
      assert.deepEqual(await fs.readFile(vault.filePath), stored);

      failWrites = false;
      await mutate(vault, saved);
      const reopened = new BrowserCredentialVault({ filePath: vault.filePath, safeStorage: fakeSafeStorage() });
      assert.deepEqual(await reopened.list(), await vault.list());
    });
  }
});

test("an over-limit import leaves existing passwords and the whole rejected batch unchanged", async (t) => {
  const vault = await testVault(t);
  const origin = "https://example.com";
  await vault.importRecords(Array.from({ length: 9999 }, (_, index) => ({
    origin, username: `existing-${index}`, password: "original-secret",
  })));
  const existing = (await vault.list()).credentials[0];
  const original = await vault.secret(existing.id);
  const stored = await fs.readFile(vault.filePath);

  await assert.rejects(vault.importRecords([
    { origin, username: existing.username, password: "rejected-update" },
    { origin, username: "new-first", password: "new-secret" },
    { origin, username: "new-second", password: "new-secret" },
  ]), /credential limit reached/);

  assert.equal((await vault.list()).credentials.length, 9999);
  assert.deepEqual(await vault.secret(existing.id), original);
  assert.deepEqual(await fs.readFile(vault.filePath), stored);
  assert.deepEqual(await vault.importRecords([
    { origin, username: "new-first", password: "accepted-secret" },
  ]), { imported: 1, updated: 0, unchanged: 0 });
  assert.equal((await vault.list()).credentials.length, 10000);
});

test("loading retries required re-encryption after persistence fails", async (t) => {
  const vault = await testVault(t);
  await vault.save({ origin: "https://example.com", username: "alice", password: "secret" });
  const before = await vault.list();
  const stored = await fs.readFile(vault.filePath);
  const safeStorage = fakeSafeStorage();
  const decrypt = safeStorage.decryptStringAsync;
  let decrypts = 0;
  safeStorage.decryptStringAsync = async (value) => {
    decrypts += 1;
    return { ...(await decrypt(value)), shouldReEncrypt: true };
  };
  let failWrites = true;
  const reader = new BrowserCredentialVault({
    filePath: vault.filePath,
    safeStorage,
    fsModule: { ...fs, rename: async (...args) => {
      if (failWrites) throw Object.assign(new Error("synthetic disk full"), { code: "ENOSPC" });
      return fs.rename(...args);
    } },
  });

  await assert.rejects(reader.list(), { code: "ENOSPC" });
  await assert.rejects(reader.list(), { code: "ENOSPC" });
  assert.equal(decrypts, 2);
  assert.deepEqual(await fs.readFile(vault.filePath), stored);
  failWrites = false;
  assert.deepEqual(await reader.list(), before);
  assert.deepEqual(await reader.list(), before);
  assert.equal(decrypts, 3, "successful loading is cached only after required re-encryption");
});

test("controller scopes fill to the exact origin and suppresses never-save sites", async (t) => {
  const vault = await testVault(t);
  let now = new Date("2026-08-04T00:00:00.000Z");
  let id = 0;
  const controller = new BrowserCredentialController({
    vault,
    now: () => now,
    randomUUID: () => `10000000-0000-0000-0000-${String(++id).padStart(12, "0")}`,
  });
  const context = { sessionID: "sess_a", tabID: "tab_a", url: "https://example.com/login" };
  const prompt = await controller.noteCandidate(context, {
    origin: "https://example.com",
    username: "alice",
    password: "secret",
  });
  assert.equal(prompt.kind, "save");
  const saved = await controller.commit(context, prompt.id);
  assert.equal((await controller.fill(context, saved.id)).password, "secret");
  await assert.rejects(
    controller.fill({ ...context, url: "https://other.example/" }, saved.id),
    /origin mismatch/,
  );

  const secondPrompt = await controller.noteCandidate(context, {
    origin: "https://example.com",
    username: "bob",
    password: "other",
  });
  await controller.dismiss(context, secondPrompt.id, true);
  assert.equal(await controller.noteCandidate(context, {
    origin: "https://example.com",
    username: "charlie",
    password: "ignored",
  }), null);

  now = new Date("2026-08-04T00:20:00.000Z");
  assert.equal((await controller.state(context)).prompt, null);
});

test("controller discards password candidates as soon as their tab is released", async (t) => {
  const vault = await testVault(t);
  const controller = new BrowserCredentialController({ vault });
  const context = { sessionID: "sess_a", tabID: "tab_a", url: "https://example.com/login" };
  await controller.noteForm(context, true);
  await controller.noteCandidate(context, { origin: "https://example.com", username: "alice", password: "secret" });

  controller.release(context);

  const state = await controller.state(context);
  assert.equal(state.formDetected, false);
  assert.equal(state.prompt, null);
});

test("a released tab cannot regain a candidate from an unfinished vault read", async (t) => {
  const vault = await testVault(t);
  const origin = "https://example.com";
  await vault.save({ origin, username: "seed", password: "secret" });
  const entered = deferred(), resume = deferred();
  const safeStorage = fakeSafeStorage();
  const decrypt = safeStorage.decryptStringAsync;
  safeStorage.decryptStringAsync = async (value) => {
    entered.resolve();
    await resume.promise;
    return decrypt(value);
  };
  const reader = new BrowserCredentialVault({ filePath: vault.filePath, safeStorage });
  const controller = new BrowserCredentialController({ vault: reader });
  const context = { sessionID: "sess_a", tabID: "tab_a", url: `${origin}/login` };
  const inFlight = controller.noteCandidate(context, { origin, username: "alice", password: "secret" });
  await entered.promise;
  controller.release(context);
  resume.resolve();

  assert.equal(await inFlight, null);
  assert.equal((await controller.state(context)).prompt, null);
  const fresh = await controller.noteCandidate(context, { origin, username: "bob", password: "fresh-secret" });
  assert.equal((await controller.state(context)).prompt.id, fresh.id);
});

test("committing an earlier prompt preserves a newer candidate in the same tab", async (t) => {
  const vault = await testVault(t);
  const controller = new BrowserCredentialController({ vault });
  const context = { sessionID: "sess_a", tabID: "tab_a", url: "https://example.com/login" };
  const first = await controller.noteCandidate(context, {
    origin: "https://example.com", username: "alice", password: "first-secret",
  });

  const inspecting = controller.noteCandidate(context, {
    origin: "https://example.com", username: "bob", password: "second-secret",
  });
  const committing = controller.commit(context, first.id);
  const second = await inspecting;
  const saved = await committing;

  assert.equal((await controller.state(context)).prompt?.id, second.id);
  assert.equal((await vault.secret(saved.id)).username, "alice");
  const nextSaved = await controller.commit(context, second.id);
  assert.equal((await vault.secret(nextSaved.id)).username, "bob");
});

test("a login redirect preserves the pending credential for its original origin", async (t) => {
  const vault = await testVault(t);
  const controller = new BrowserCredentialController({ vault });
  const context = { sessionID: "sess_a", tabID: "tab_a", url: "https://login.example.com/login" };
  const prompt = await controller.noteCandidate(context, {
    origin: "https://login.example.com", username: "alice", password: "secret",
  });
  const redirected = { ...context, url: "https://app.example.com/home" };
  const state = await controller.noteForm(redirected, false);

  assert.equal(state.prompt.id, prompt.id);
  const saved = await controller.commit(redirected, prompt.id);
  assert.equal((await vault.secret(saved.id)).origin, "https://login.example.com");
});

test("parses quoted Chrome password CSV records without returning row secrets in errors", () => {
  const parsed = parseChromePasswordCSV([
    "name,url,username,password,note",
    'Example,https://example.com/login,"user,one","p""ass",',
    "Invalid,not-a-url,user,secret,",
  ].join("\n"));

  assert.deepEqual(parsed, {
    records: [{ origin: "https://example.com", username: "user,one", password: 'p"ass' }],
    skipped: 1,
  });
});

test("an explicit password import re-enables saving for imported sites", async (t) => {
  const vault = await testVault(t);
  await vault.setNeverSave("https://example.com", true);
  await vault.importRecords([{ origin: "https://example.com/login", username: "alice", password: "secret" }]);

  assert.equal(await vault.isNeverSaveOrigin("https://example.com"), false);
  assert.equal((await vault.listForOrigin("https://example.com")).length, 1);
});

async function credentialSuggestionFixture(t) {
  const { JSDOM } = require("../../web/node_modules/jsdom");
  const { window } = new JSDOM('<form><input autocomplete="username"><input type="password"></form>', {
    runScripts: "outside-only", pretendToBeVisual: true, url: "https://example.com/login",
  });
  t.after(() => window.close());
  const handlers = new Map(), sent = [], listeners = new WeakMap(), shadows = new WeakMap();
  const addEventListener = window.EventTarget.prototype.addEventListener;
  window.EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (type === "keydown" || type === "pointerdown") {
      if (!listeners.has(this)) listeners.set(this, new Map());
      const registered = listeners.get(this);
      if (!registered.has(type)) registered.set(type, []);
      registered.get(type).push(listener);
    }
    return addEventListener.call(this, type, listener, options);
  };
  const attachShadow = window.HTMLElement.prototype.attachShadow;
  window.HTMLElement.prototype.attachShadow = function (options) {
    const shadow = attachShadow.call(this, options);
    shadows.set(this, shadow);
    return shadow;
  };
  // jsdom has no native focus loss, stylesheet replacement or trusted input.
  let pageFocused = true;
  window.document.hasFocus = () => pageFocused;
  window.CSSStyleSheet = class { replaceSync() {} };
  window.HTMLElement.prototype.getBoundingClientRect = () => ({x:0,y:0,left:0,top:0,right:300,bottom:20,width:300,height:20});
  window.require = (name) => {
    assert.equal(name, "electron");
    return {
      ipcRenderer: { on: (channel, handler) => handlers.set(channel, handler), send: (...args) => sent.push(structuredClone(args)) },
      contextBridge: { executeInMainWorld: ({func,args=[]}) => func(...args) },
    };
  };
  window.eval(await fs.readFile(path.join(__dirname, "../browser-preload.cjs"), "utf8"));
  const username = window.document.querySelector('[autocomplete="username"]');
  const credentials = [{id:"first",username:"alice"},{id:"second",username:"bob"}];
  return {
    window, username, credentials, sent,
    panel: () => window.document.querySelector("[data-pudding-credential-suggestions]"),
    shadow: (host) => shadows.get(host),
    suggest: () => handlers.get("pudding:browser:credential-suggestions")({}, {origin:window.location.origin,credentials}),
    blur: () => { pageFocused = false; window.dispatchEvent(new window.Event("blur")); },
    focus: () => { pageFocused = true; username.blur(); username.focus(); },
    trusted: (target, type, details = {}) => {
      const event = {isTrusted:true,target,...details,prevented:false,stopped:false,
        preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }};
      for (const listener of listeners.get(target)?.get(type) || []) listener(event);
      return event;
    },
  };
}

test("credential suggestions close on page and field blur and ignore late replies", async (t) => {
  const fixture = await credentialSuggestionFixture(t);
  fixture.username.focus(); fixture.suggest();
  assert.ok(fixture.panel());
  fixture.blur();
  assert.equal(fixture.panel(), null);
  fixture.suggest();
  assert.equal(fixture.panel(), null, "a reply after leaving the webview must not reopen suggestions");

  fixture.focus(); fixture.suggest();
  assert.ok(fixture.panel(), "returning to the username field permits fresh suggestions");
  fixture.username.blur();
  assert.equal(fixture.panel(), null);
  fixture.suggest();
  assert.equal(fixture.panel(), null);

  fixture.username.focus(); fixture.suggest();
  fixture.window.document.querySelector('[type="password"]').focus();
  assert.equal(fixture.panel(), null, "ordinary focus movement within the form still dismisses suggestions");
});

test("credential suggestion keyboard and pointer selection keep filling the chosen account", async (t) => {
  const fixture = await credentialSuggestionFixture(t), document = fixture.window.document;
  const key = (value) => fixture.trusted(document, "keydown", {target:fixture.username,key:value});
  fixture.username.focus(); fixture.suggest();
  assert.equal(key("ArrowDown").prevented, true);
  assert.equal(key("ArrowDown").prevented, true);
  const enter = key("Enter");
  assert.equal(enter.prevented, true); assert.equal(enter.stopped, true);
  assert.deepEqual(fixture.sent.at(-1), ["pudding:browser:credential-fill-request", {
    origin:fixture.window.location.origin,credentialID:fixture.credentials[1].id,
  }]);
  assert.equal(fixture.panel(), null);

  fixture.focus(); fixture.suggest();
  const host = fixture.panel(), row = fixture.shadow(host).querySelector("button");
  fixture.trusted(document, "pointerdown", {target:host});
  assert.equal(fixture.panel(), host, "the shadow host must not count as an outside click");
  const click = fixture.trusted(row, "pointerdown");
  assert.equal(click.prevented, true); assert.equal(click.stopped, true);
  assert.equal(document.activeElement, fixture.username);
  assert.deepEqual(fixture.sent.at(-1), ["pudding:browser:credential-fill-request", {
    origin:fixture.window.location.origin,credentialID:fixture.credentials[0].id,
  }]);
  assert.equal(fixture.panel(), null);
});
