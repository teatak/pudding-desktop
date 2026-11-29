const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {resolveRuntimeProfile} = require("../runtime-profile.cjs");
const {startupErrorOptions} = require("../startup-error.cjs");

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-profile-"));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const options = {isPackaged: true, metadata: {puddingBuildChannel: "dev"}, env: {},
    homeDir: path.join(directory, "user"), appDataDir: path.join(directory, "roaming")};
  fs.mkdirSync(path.join(options.homeDir, ".pudding"), {recursive: true});
  fs.mkdirSync(path.join(options.appDataDir, "Pudding"), {recursive: true});
  return options;
}

test("packaged development apps use the same isolated identity as source development", t => {
  const options = fixture(t), development = resolveRuntimeProfile(options);
  assert.deepEqual(development, resolveRuntimeProfile({...options, isPackaged: false, metadata: {}}));
  assert.equal(development.home, path.join(options.homeDir, ".pudding-dev"));
  assert.equal(development.userData, path.join(options.appDataDir, "Pudding Dev"));
  assert.equal(development.apiBase, "http://127.0.0.1:9679");
  assert.equal(development.protocol, "pudding-dev");
  const release = resolveRuntimeProfile({...options, metadata: {puddingBuildChannel: "release"}});
  assert.equal(release.home, path.join(options.homeDir, ".pudding"));
  assert.equal(release.userData, path.join(options.appDataDir, "Pudding"));
  assert.equal(release.apiBase, "http://127.0.0.1:9669");
  assert.equal(release.protocol, "pudding");
  assert.notEqual(release.appId, development.appId);
  assert.throws(() => resolveRuntimeProfile({...options, metadata: {}}), /puddingBuildChannel/);
});

test("development cannot touch release data via direct, parent, child or junction paths", t => {
  const options = fixture(t);
  const releaseHome = path.join(options.homeDir, ".pudding");
  const marker = path.join(releaseHome, "keep.txt"); fs.writeFileSync(marker, "formal data");
  for (const key of ["PUDDING_HOME", "PUDDING_ELECTRON_USER_DATA_DIR"]) {
    for (const value of [releaseHome, path.join(releaseHome, "new-child"), options.homeDir, path.join(options.appDataDir, "Pudding")]) {
      assert.throws(() => resolveRuntimeProfile({...options, env: {[key]: value}}), /release data directory/);
    }
  }
  const junction = path.join(options.homeDir, "linked");
  fs.symlinkSync(releaseHome, junction, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => resolveRuntimeProfile({...options, env: {PUDDING_HOME: path.join(junction, "not-created")}}), /release data directory/);
  assert.equal(fs.existsSync(path.join(releaseHome, "new-child")), false);
  assert.equal(fs.readFileSync(marker, "utf8"), "formal data");
});

test("development rejects release daemon ports; isolated release acceptance remains possible", t => {
  const options = fixture(t);
  for (const env of [{PUDDING_DAEMON_ADDR: "127.0.0.1:9669"}, {PUDDING_API_BASE: "http://localhost:9669/"}]) {
    assert.throws(() => resolveRuntimeProfile({...options, env}), /release daemon/);
  }
  const env = {PUDDING_HOME: path.join(options.homeDir, "test-fixture"),
    PUDDING_ELECTRON_USER_DATA_DIR: path.join(options.homeDir, "test-fixture", "electron"), PUDDING_DAEMON_ADDR: "127.0.0.1:12345"};
  for (const channel of ["dev", "release"]) {
    const result = resolveRuntimeProfile({...options, metadata: {puddingBuildChannel: channel}, env});
    assert.equal(result.home, env.PUDDING_HOME); assert.equal(result.userData, env.PUDDING_ELECTRON_USER_DATA_DIR);
    assert.equal(result.apiBase, "http://127.0.0.1:12345");
  }
});

test("startup errors explain schema downgrade refusal with a logs action in all locales", () => {
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    const result = startupErrorOptions(new Error("sqlite: database schema is newer than this application: found v32, support ends at v30"), locale, "test-logs");
    assert.match(result.detail, /found v32, support ends at v30/);
    assert.match(result.detail, /test-logs/);
    assert.notEqual(result.message, "startupSchemaTooNew");
    assert.equal(result.buttons.length, 2); assert.equal(result.cancelId, 1);
    assert.notEqual(startupErrorOptions(new Error("port in use"), locale, "logs").message, result.message);
  }
});
