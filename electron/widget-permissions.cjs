const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const clipboardWrite = "clipboard.write";
const permissionNames = [clipboardWrite, "notifications.show"];
function validPermission(permission) {
  if (!permissionNames.includes(permission)) throw new Error("Invalid widget permission");
  return permission;
}
const maxClipboardTextBytes = 256 * 1024;
function validItemID(id) {
  if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw new Error("Invalid widget identity");
  return id;
}

// Native grants belong to an installed Studio item, never to the shared origin.
class WidgetPermissionController {
  constructor({ filePath, prompt, writeText, changed = () => {}, cancelPrompt = () => {}, blocked = () => {}, forgotten = () => {}, fsModule = fs }) {
    this.filePath = filePath;
    this.prompt = prompt;
    this.writeText = writeText;
    this.changed = changed;
    this.cancelPrompt = cancelPrompt;
    this.blocked = blocked;
    this.forgotten = forgotten;
    this.fs = fsModule;
    this.items = null;
    this.guests = new Map();
    this.pending = new Map();
  }

  load() {
    if (this.items) return;
    let value;
    try { value = JSON.parse(this.fs.readFileSync(this.filePath, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; value = { version: 1, items: {} }; }
    if (value?.version !== 1 || !value.items || typeof value.items !== "object" || Array.isArray(value.items))
      throw new Error("Invalid widget permission file");
    const items = Object.create(null);
    for (const [id, permissions] of Object.entries(value.items)) {
      validItemID(id);
      if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) throw new Error("Invalid widget permission decision");
      for (const [permission, decision] of Object.entries(permissions)) {
        validPermission(permission);
        if (!["granted", "denied"].includes(decision)) throw new Error("Invalid widget permission decision");
      }
      items[id] = { ...permissions };
    }
    this.items = items;
  }

  get(itemID, permission = clipboardWrite) {
    validItemID(itemID);
    validPermission(permission);
    this.load();
    return this.items[itemID]?.[permission] || "prompt";
  }

  set(itemID, decision, permission = clipboardWrite) {
    validItemID(itemID);
    validPermission(permission);
    if (!["granted", "denied"].includes(decision)) throw new Error("Invalid widget permission decision");
    this.load();
    const next = { ...this.items, [itemID]: { ...this.items[itemID], [permission]: decision } };
    const directory = path.dirname(this.filePath);
    this.fs.mkdirSync(directory, { recursive: true });
    const temporary = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      this.fs.writeFileSync(temporary, JSON.stringify({ version: 1, items: next }), { mode: 0o600, flag: "wx" });
      this.fs.renameSync(temporary, this.filePath);
    } finally {
      if (this.fs.existsSync(temporary)) this.fs.unlinkSync(temporary);
    }
    this.items = next;
    this.changed(itemID, decision, permission);
    return decision;
  }

  register(owner, guest, input) {
    validItemID(input?.itemID);
    if (input.sessionID !== undefined) validItemID(input.sessionID);
    if (!guest || guest.isDestroyed() || guest.hostWebContents !== owner ||
      typeof input.title !== "string" || input.title.length > 500 ||
      typeof input.visible !== "boolean" || typeof input.interactive !== "boolean")
      throw new Error("Invalid widget permission target");
    const previous = this.guests.get(guest.id);
    if (previous) this.forget(previous);
    const record = { owner, guest, itemID: input.itemID, sessionID: input.sessionID || "library", title: input.title, visible: input.visible, interactive: input.interactive, epoch: 0,
      lastInputAt: 0,
      userInput: (_event, input) => {
        if (this.active(record) && ["mouseDown", "keyDown"].includes(input.type)) record.lastInputAt = Date.now();
      },
      destroyed: () => this.forget(record) };
    this.guests.set(guest.id, record);
    guest.once("destroyed", record.destroyed);
    guest.on("before-mouse-event", record.userInput);
    guest.on("before-input-event", record.userInput);
    return this.get(input.itemID);
  }

  forget(record) {
    this.cancelPrompt(record);
    this.forgotten(record);
    record.guest.off("destroyed", record.destroyed);
    record.guest.off("before-mouse-event", record.userInput);
    record.guest.off("before-input-event", record.userInput);
    this.guests.delete(record.guest.id);
  }

  visibility(owner, guest, visible) {
    const record = this.guests.get(guest?.id);
    if (!record || record.owner !== owner || typeof visible !== "boolean") throw new Error("Invalid widget permission target");
    record.visible = visible;
    if (!visible) { record.epoch++; record.lastInputAt = 0; this.cancelPrompt(record); }
  }

  unregister(owner, guest) {
    const record = this.guests.get(guest?.id);
    if (record?.owner === owner) this.forget(record);
  }

  valid(record) {
    return Boolean(record && this.guests.get(record.guest.id) === record && record.interactive &&
      !record.guest.isDestroyed() && !record.owner.isDestroyed() && record.guest.getURL() === "pudding-widget://runtime/");
  }

  active(record) { return this.valid(record) && record.visible; }

  allows(guest, permission, details = {}) {
    const record = this.guests.get(guest?.id);
    return permission === "clipboard-sanitized-write" && details.isMainFrame !== false &&
      this.active(record) && this.get(record.itemID) === "granted";
  }

  async request(guest, permission = "clipboard-sanitized-write", details = {}) {
    if (permission !== "clipboard-sanitized-write" || details.isMainFrame === false) return false;
    return this.authorize(guest, clipboardWrite);
  }

  async authorize(guest, permission, { background = false } = {}) {
    validPermission(permission);
    const record = this.guests.get(guest?.id);
    if (!this.valid(record)) return false;
    if (background && this.get(record.itemID, permission) === "granted") return true;
    if (!this.active(record)) return false;
    const epoch = record.epoch;
    const decision = this.get(record.itemID, permission);
    const userInputAt = record.lastInputAt;
    record.lastInputAt = 0;
    // A denial is quiet. A later action following actual guest input gets a
    // neutral permission hint; background API calls do not keep nudging users.
    if (decision === "denied" && userInputAt > 0 && Date.now() - userInputAt <= 5000) this.blocked(record, permission);
    if (decision === "prompt") {
      const key = `${record.itemID}:${permission}`;
      let pending = this.pending.get(key);
      if (!pending) {
        pending = this.ask(record, permission);
        this.pending.set(key, pending);
      }
      try { await pending; }
      finally { if (this.pending.get(key) === pending) this.pending.delete(key); }
    }
    return this.active(record) && record.epoch === epoch && this.get(record.itemID, permission) === "granted";
  }

  async ask(record, permission = clipboardWrite) {
    const epoch = record.epoch;
    const decision = await this.prompt({ ...record, permission });
    // A late dialog cannot revive a removed guest or overwrite a newer decision.
    if (this.active(record) && record.epoch === epoch && this.get(record.itemID, permission) === "prompt" && decision !== null)
      this.set(record.itemID, decision, permission);
  }

  async copy(guest, text) {
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > maxClipboardTextBytes)
      throw new Error("Invalid clipboard text (maximum 256 KiB)");
    const record = this.guests.get(guest?.id);
    if (!await this.request(guest) || !this.active(record) || this.get(record.itemID) !== "granted")
      throw new Error("permission_denied: clipboard.write");
    await this.writeText(text);
  }
}

module.exports = { WidgetPermissionController, maxClipboardTextBytes };
