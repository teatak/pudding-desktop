const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { executableUUID, isolateElectronUUIDs, verifyElectronUUIDs } = require("../../packaging/macos/electron-uuids.cjs");

function image(cpu = 0x0100000c, uuid = "4c4c44bf55553144a10398ab5d4b67b1") {
  const data = Buffer.alloc(80);
  data.writeUInt32LE(0xfeedfacf, 0);
  data.writeUInt32LE(cpu, 4);
  data.writeUInt32LE(2, 12);
  data.writeUInt32LE(1, 16);
  data.writeUInt32LE(24, 20);
  data.writeUInt32LE(0x1b, 32);
  data.writeUInt32LE(24, 36);
  Buffer.from(uuid, "hex").copy(data, 40);
  data.fill(0xab, 56);
  return data;
}

function fixture(root, cpu = 0x0100000c, bundleID = "com.teatak.pudding") {
  const app = path.join(root, "Pudding.app");
  for (const [bundle, id, name] of [
    [app, bundleID, "Pudding"],
    [path.join(app, "Contents", "Frameworks", "Pudding Helper.app"), `${bundleID}.helper`, "Pudding Helper"],
    [path.join(app, "Contents", "Frameworks", "Pudding Helper (Renderer).app"), `${bundleID}.helper.Renderer`, "Pudding Helper (Renderer)"],
  ]) {
    const contents = path.join(bundle, "Contents");
    fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
    fs.writeFileSync(path.join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleExecutable</key><string>${name}</string></dict></plist>`);
    fs.writeFileSync(path.join(contents, "MacOS", name), image(cpu), { mode: 0o755 });
  }
  fs.mkdirSync(path.join(app, "Contents", "Resources"));
  fs.writeFileSync(path.join(app, "Contents", "Frameworks", "untouched.dylib"), image(cpu));
  return app;
}

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-uuid-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("reads UUID and architecture from supported thin Mach-O executables", () => {
  for (const cpu of [0x0100000c, 0x01000007]) {
    assert.deepEqual(executableUUID(image(cpu)), {
      uuid: "4c4c44bf55553144a10398ab5d4b67b1", offset: 40, cpu, subtype: 0,
    });
  }
});

test("rejects unsupported images and malformed or absent UUID commands", () => {
  const mutations = [
    (data) => data.subarray(0, 12),
    (data) => { data.writeUInt32LE(0xcafebabe, 0); return data; },
    (data) => { data.writeUInt32LE(6, 12); return data; },
    (data) => { data.writeUInt32LE(12, 4); return data; },
    (data) => { data.writeUInt32LE(0xfffffff8, 20); return data; },
    (data) => { data.writeUInt32LE(0, 36); return data; },
    (data) => { data.writeUInt32LE(16, 36); return data; },
    (data) => { data.writeUInt32LE(7, 32); return data; },
    (data) => { data.writeUInt32LE(2, 16); return data; },
    (data) => { data.fill(0, 40, 56); return data; },
    (data) => { data.writeUInt32LE(2, 16); data.writeUInt32LE(48, 20); data.copy(data, 56, 32, 56); return data; },
  ];
  for (const mutate of mutations) assert.throws(() => executableUUID(mutate(image())), /Mach-O/);
});

test("namespaces app/Helper UUIDs without changing any other executable bytes", { skip: process.platform !== "darwin" }, (t) => {
  const app = fixture(workspace(t));
  const records = isolateElectronUUIDs(app);
  assert.equal(records.length, 3);
  assert.equal(new Set(records.map((record) => record.uuid)).size, 3);
  for (const record of records) {
    assert.notEqual(record.uuid, record.sourceUUID);
    const data = fs.readFileSync(record.executable);
    Buffer.from(record.sourceUUID, "hex").copy(data, 40);
    assert.deepEqual(data, image());
    assert.equal(fs.statSync(record.executable).mode & 0o777, 0o755);
  }
  assert.deepEqual(fs.readFileSync(path.join(app, "Contents", "Frameworks", "untouched.dylib")), image());
  assert.deepEqual(isolateElectronUUIDs(app), records, "repeated hooks do not drift UUIDs");
  assert.deepEqual(verifyElectronUUIDs(app), records);
});

test("same artifacts reproduce UUIDs; app identities, architectures and native builds stay distinct", { skip: process.platform !== "darwin" }, (t) => {
  const root = workspace(t);
  const uuids = (app) => isolateElectronUUIDs(app).map((record) => record.uuid);
  const release = uuids(fixture(path.join(root, "release")));
  assert.deepEqual(uuids(fixture(path.join(root, "rebuild"))), release);
  const dev = uuids(fixture(path.join(root, "dev"), 0x0100000c, "com.teatak.pudding.dev"));
  const intel = uuids(fixture(path.join(root, "intel"), 0x01000007));
  assert.equal(new Set([...release, ...dev, ...intel]).size, 9);
  const upgrade = fixture(path.join(root, "upgrade"));
  fs.writeFileSync(path.join(upgrade, "Contents", "MacOS", "Pudding"), image(0x0100000c, "1234567890abcdef1234567890abcdef"));
  assert.notEqual(uuids(upgrade)[0], release[0]);
});

test("release verification rejects missing provenance, untouched or replaced executables, and altered identities", { skip: process.platform !== "darwin" }, (t) => {
  const root = workspace(t);
  const raw = fixture(path.join(root, "raw"));
  assert.throws(() => verifyElectronUUIDs(raw), /ENOENT/);
  for (const change of ["original", "duplicate", "identity", "manifest"]) {
    const app = fixture(path.join(root, change));
    const records = isolateElectronUUIDs(app);
    const target = records[1];
    if (change === "original") fs.writeFileSync(target.executable, image());
    if (change === "duplicate") fs.copyFileSync(records[0].executable, target.executable);
    if (change === "identity") {
      const info = path.join(app, "Contents", "Info.plist");
      fs.writeFileSync(info, fs.readFileSync(info, "utf8").replace("com.teatak.pudding", "com.teatak.other"));
    }
    if (change === "manifest") fs.writeFileSync(path.join(app, "Contents", "Resources", "pudding-electron-uuids.json"), "{}");
    assert.throws(() => verifyElectronUUIDs(app), /UUID/);
  }
});

test("invalid Helpers fail before modifying the main executable", { skip: process.platform !== "darwin" }, (t) => {
  const app = fixture(workspace(t));
  fs.writeFileSync(path.join(app, "Contents", "Frameworks", "Pudding Helper.app", "Contents", "MacOS", "Pudding Helper"), "not Mach-O");
  assert.throws(() => isolateElectronUUIDs(app), /Mach-O/);
  assert.deepEqual(fs.readFileSync(path.join(app, "Contents", "MacOS", "Pudding")), image());
});
