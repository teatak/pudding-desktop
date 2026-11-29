const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const policy = require("./core-contracts.cjs").loadCoreContract("widget.json");

async function readSources(directory) {
  const files = {};
  let size = 0;
  async function visit(folder) {
    const entries = await fsp.readdir(folder, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue;
      const file = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`Symbolic links are not supported: ${entry.name}`);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") throw new Error("Choose the widget source directory, without node_modules");
        await visit(file);
      } else if (entry.isFile()) {
        const name = path.relative(directory, file).split(path.sep).join("/");
        if (name !== "widget.json" && (!/^(?:src|assets)\/[a-zA-Z0-9_./ -]+\.(?:ts|tsx|css|json|svg)$/.test(name) || name.length > 240))
          throw new Error(`Unsupported source file: ${name}. Use widget.json, src/ or assets/.`);
        if (Object.keys(files).length >= policy.maxFiles) throw new Error(`At most ${policy.maxFiles} source files are allowed`);
        const stat = await fsp.stat(file);
        if (stat.size > policy.maxFileBytes) throw new Error(`Source file exceeds size limit: ${name}`);
        const bytes = await fsp.readFile(file);
        size += bytes.length;
        if (bytes.length > policy.maxFileBytes || size > policy.maxPackageBytes) throw new Error("Widget source exceeds size limit");
        files[name] = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } else throw new Error(`Unsupported source entry: ${entry.name}`);
    }
  }
  await visit(directory);
  if (!Object.hasOwn(files, "widget.json")) throw new Error("The source directory must contain widget.json");
  return files;
}

class WidgetDevelopment {
  constructor({ filePath, chooseDirectory, emit, watch = fs.watch, delay = 300 }) {
    Object.assign(this, { filePath, chooseDirectory, emit, watch, delay });
    this.sessions = new Map();
    this.owners = new WeakSet();
  }
  preferences() {
    if (!this.saved) {
      try {
        const value = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        if (value.version !== 1 || typeof value.enabled !== "boolean" || !value.directories || typeof value.directories !== "object")
          throw new Error("Invalid local widget development settings");
        this.saved = value;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        this.saved = { version: 1, enabled: false, directories: {} };
      }
    }
    return this.saved;
  }
  save(value) {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temp = `${this.filePath}.${randomUUID()}.tmp`;
    try { fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 }); fs.renameSync(temp, this.filePath); }
    finally { fs.rmSync(temp, { force: true }); }
    this.saved = value;
  }
  state() { return { enabled: this.preferences().enabled }; }
  setEnabled(enabled) {
    if (typeof enabled !== "boolean") throw new Error("Invalid local widget development setting");
    this.save({ ...this.preferences(), enabled });
    if (!enabled) for (const [id, session] of this.sessions) this.stop(session.owner, id);
    return this.state();
  }
  session(owner, id) {
    const value = this.sessions.get(id);
    if (!this.state().enabled || !value || value.owner !== owner) throw new Error("Local widget development session is unavailable");
    return value;
  }
  async snapshot(owner, id) {
    const session = this.session(owner, id);
    const files = await readSources(session.source);
    this.session(owner, id);
    return { id, directory: session.directory, name: session.name, files, ...this.preferences().directories[session.directory] };
  }
  async choose(owner, labels = {}) {
    if (!this.state().enabled) throw new Error("Local widget development is disabled");
    const chosen = await this.chooseDirectory(owner, labels);
    if (!chosen || !this.state().enabled) return null;
    const directory = await fsp.realpath(chosen);
    const existing = [...this.sessions].find(([, s]) => s.directory === directory);
    if (existing) {
      if (existing[1].owner !== owner) throw new Error("This widget is already being debugged in another window");
      return this.snapshot(owner, existing[0]);
    }
    let source = directory;
    try { await fsp.access(path.join(directory, "widget.json")); }
    catch (error) { if (error.code !== "ENOENT") throw error; source = path.join(directory, "source"); }
    const sourceStat = await fsp.lstat(source);
    if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) throw new Error("Choose a regular widget source directory");
    await readSources(source);
    const saved = this.preferences();
    if (!saved.directories[directory]) this.save({ ...saved, directories: { ...saved.directories, [directory]: { clientRequestID: randomUUID() } } });
    const id = randomUUID();
    const session = { owner, directory, source, name: path.basename(directory), watcher: null, timer: null };
    this.sessions.set(id, session);
    try {
      session.watcher = this.watch(source, { recursive: true }, () => {
        clearTimeout(session.timer);
        session.timer = setTimeout(async () => {
          try {
            const snapshot = await this.snapshot(owner, id);
            const signature = JSON.stringify(snapshot.files);
            if (signature === session.signature && !session.readFailed) return;
            session.signature = signature;
            session.readFailed = false;
            this.emit(owner, { kind: "source", snapshot });
          } catch (error) {
            session.readFailed = true;
            if (this.sessions.has(id)) this.emit(owner, { kind: "error", id, message: error.message });
          }
        }, this.delay);
      });
      session.watcher.on("error", error => this.emit(owner, { kind: "error", id, message: error.message }));
      if (!this.owners.has(owner)) {
        this.owners.add(owner);
        owner.once("destroyed", () => {
          for (const [key, value] of this.sessions) if (value.owner === owner) this.stop(owner, key);
        });
      }
      const snapshot = await this.snapshot(owner, id);
      session.signature = JSON.stringify(snapshot.files);
      return snapshot;
    } catch (error) { this.stop(owner, id); throw error; }
  }
  bind(owner, id, itemID) {
    const session = this.session(owner, id);
    if (itemID === null) {
      const saved = this.preferences();
      const value = { clientRequestID: randomUUID() };
      this.save({ ...saved, directories: { ...saved.directories, [session.directory]: value } });
      return value.clientRequestID;
    }
    if (typeof itemID !== "string" || !/^widget_[A-Za-z0-9_-]{1,128}$/.test(itemID)) throw new Error("Invalid widget identity");
    const saved = this.preferences();
    this.save({ ...saved, directories: { ...saved.directories, [session.directory]: { ...saved.directories[session.directory], itemID } } });
    return saved.directories[session.directory].clientRequestID;
  }
  stop(owner, id) {
    const session = this.sessions.get(id);
    if (!session || session.owner !== owner) return;
    this.sessions.delete(id);
    clearTimeout(session.timer);
    session.watcher?.close();
    if (!owner.isDestroyed()) this.emit(owner, { kind: "stopped", id });
  }
}
module.exports = { WidgetDevelopment, readSources };
