const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const manifestName = "pudding-electron-uuids.json";
const dnsNamespace = Buffer.from("6ba7b8109dad11d180b400c04fd430c8", "hex");

// Releases contain separate arm64 and x86_64 apps, not universal binaries.
function executableUUID(image) {
  if (image.length < 32 || image.readUInt32LE(0) !== 0xfeedfacf
    || image.readUInt32LE(12) !== 2) {
    throw new Error("expected a thin 64-bit Mach-O executable");
  }
  const cpu = image.readUInt32LE(4);
  if (cpu !== 0x0100000c && cpu !== 0x01000007) {
    throw new Error("unsupported Mach-O architecture");
  }
  const end = 32 + image.readUInt32LE(20);
  if (end > image.length) throw new Error("truncated Mach-O load commands");
  let offset = 32;
  let uuidOffset;
  for (let index = 0; index < image.readUInt32LE(16); index += 1) {
    if (offset + 8 > end) throw new Error("truncated Mach-O load command");
    const command = image.readUInt32LE(offset);
    const size = image.readUInt32LE(offset + 4);
    if (size < 8 || size % 8 !== 0 || offset + size > end) {
      throw new Error("invalid Mach-O load command size");
    }
    if (command === 0x1b) {
      if (uuidOffset !== undefined || size !== 24) throw new Error("invalid Mach-O LC_UUID");
      uuidOffset = offset + 8;
    }
    offset += size;
  }
  if (offset !== end || uuidOffset === undefined) throw new Error("missing or invalid Mach-O LC_UUID");
  const uuid = image.subarray(uuidOffset, uuidOffset + 16).toString("hex");
  if (/^0+$/.test(uuid)) throw new Error("empty Mach-O LC_UUID");
  return { uuid, offset: uuidOffset, cpu, subtype: image.readUInt32LE(8) };
}

function isolatedUUID(bundleID, sourceUUID, imageUUID) {
  if (!/^[0-9a-f]{32}$/.test(sourceUUID) || /^0+$/.test(sourceUUID)) {
    throw new Error("invalid source executable UUID");
  }
  // UUIDv5: keep native build/architecture identity, and namespace each app
  // and Helper separately. Shared dylibs/frameworks retain upstream UUIDs.
  const name = JSON.stringify(["pudding-electron-uuid", bundleID, imageUUID.cpu, imageUUID.subtype, sourceUUID]);
  const uuid = createHash("sha1").update(dnsNamespace).update(name).digest().subarray(0, 16);
  uuid[6] = (uuid[6] & 0x0f) | 0x50;
  uuid[8] = (uuid[8] & 0x3f) | 0x80;
  return uuid;
}

function plistValue(bundle, key) {
  return execFileSync("plutil", ["-extract", key, "raw", path.join(bundle, "Contents", "Info.plist")], { encoding: "utf8" }).trim();
}

function electronExecutables(appPath) {
  const frameworks = path.join(appPath, "Contents", "Frameworks");
  const helpers = fs.readdirSync(frameworks, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith(".app"))
    .map((entry) => path.join(frameworks, entry.name)).sort();
  if (helpers.length === 0) throw new Error("missing Electron Helper apps");
  const entries = [appPath, ...helpers].map((bundle) => {
    const bundleID = plistValue(bundle, "CFBundleIdentifier");
    const name = plistValue(bundle, "CFBundleExecutable");
    if (!bundleID || !name || name === "." || name === ".." || path.basename(name) !== name) {
      throw new Error(`invalid executable identity: ${bundle}`);
    }
    const executable = path.join(bundle, "Contents", "MacOS", name);
    if (!fs.lstatSync(executable).isFile()) throw new Error(`expected regular executable: ${executable}`);
    return { bundleID, executable, relativePath: path.relative(appPath, executable) };
  });
  if (new Set(entries.map((entry) => entry.bundleID)).size !== entries.length) {
    throw new Error("duplicate Electron executable bundle IDs");
  }
  return entries;
}

function manifestPath(appPath) {
  return path.join(appPath, "Contents", "Resources", manifestName);
}

function isolateElectronUUIDs(appPath) {
  // afterPack runs before final signing. Do not invoke on an installed app.
  // A repeated hook must verify, not hash the already-rewritten UUID again.
  if (fs.existsSync(manifestPath(appPath))) return verifyElectronUUIDs(appPath);
  const sources = {};
  const updates = electronExecutables(appPath).map((entry) => {
    const image = fs.readFileSync(entry.executable);
    const original = executableUUID(image);
    sources[entry.relativePath] = original.uuid;
    isolatedUUID(entry.bundleID, original.uuid, original).copy(image, original.offset);
    return { ...entry, image };
  });
  // Validate every executable before changing any files.
  for (const { executable, image } of updates) fs.writeFileSync(executable, image);
  fs.writeFileSync(manifestPath(appPath), `${JSON.stringify(sources, null, 2)}\n`);
  return verifyElectronUUIDs(appPath);
}

function verifyElectronUUIDs(appPath) {
  // Signed build provenance, not a second source for the current UUID. This
  // also maps custom UUIDs back to upstream Electron crash/debug symbols.
  const sources = JSON.parse(fs.readFileSync(manifestPath(appPath), "utf8"));
  const entries = electronExecutables(appPath);
  if (!sources || Array.isArray(sources) || typeof sources !== "object"
    || Object.keys(sources).length !== entries.length) {
    throw new Error("invalid Electron UUID provenance");
  }
  const originalUUIDs = new Set(Object.values(sources));
  const seen = new Set();
  return entries.map((entry) => {
    const current = executableUUID(fs.readFileSync(entry.executable));
    const sourceUUID = sources[entry.relativePath];
    const expected = isolatedUUID(entry.bundleID, sourceUUID, current).toString("hex");
    if (current.uuid !== expected || originalUUIDs.has(current.uuid) || seen.has(current.uuid)) {
      throw new Error(`Electron UUID isolation failed: ${entry.relativePath}`);
    }
    seen.add(current.uuid);
    return { ...entry, uuid: current.uuid, sourceUUID };
  });
}

module.exports = { executableUUID, isolateElectronUUIDs, verifyElectronUUIDs };
