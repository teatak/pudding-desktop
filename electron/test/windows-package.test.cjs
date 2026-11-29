const test = require("node:test");
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {BROWSER_PROTOCOL} = require("../remote-access-policy.cjs");
const {buildResources: storeBuildResources, variants, verifyIconFiles, verifyIconIndex} = require("../../packaging/windows-store-icons.cjs");
const {parseOptions, peArchitecture, verifyRemoteAssets} = require("../../scripts/windows-package.cjs");

test("ARM64 cross-builds keep target compilers separate from host tests", () => {
  const {windowsBuildTarget} = require("../../scripts/windows-build-target.cjs");
  const env = {GOOS: "windows", GOARCH: "arm64", CGO_ENABLED: "1", CC: "aarch64-w64-mingw32-gcc", CXX: "aarch64-w64-mingw32-g++", PATH: "build tools"};
  const cross = windowsBuildTarget("arm64", env, "x64");
  assert.equal(cross.crossCompile, true);
  assert.equal(cross.hostArch, "x64");
  assert.equal(cross.targetArch, "arm64");
  assert.deepEqual(cross.testEnv, {...env, GOARCH: "amd64", CC: "gcc", CXX: "g++"});
  assert.equal(env.GOARCH, "arm64");
  assert.equal(env.CC, "aarch64-w64-mingw32-gcc");
  for (const arch of ["x64", "arm64"]) {
    const native = windowsBuildTarget(arch, env, arch);
    assert.equal(native.crossCompile, false);
    assert.equal(native.testEnv, env);
  }
  assert.throws(() => windowsBuildTarget("x64", env, "arm64"), /cross-compilation supports/);
  assert.throws(() => windowsBuildTarget("arm64", env, "ia32"), /cross-compilation supports/);
  assert.throws(() => windowsBuildTarget("ia32", env, "x64"), /unsupported/);
});

test("Windows packages reject missing, stale or mismatched remote browser assets", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-remote-package-test-"));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const expected = {appVersion: "0.4.2", coreApiProtocol: 16, desktopCommit: "a".repeat(40)};
  assert.throws(() => verifyRemoteAssets(directory, expected), /ENOENT/);
  fs.mkdirSync(path.join(directory, "assets"));
  const entry = "assets/remote-fixture.js";
  const bytes = Buffer.from("export const message = 'remote_protocol_mismatch';");
  fs.writeFileSync(path.join(directory, entry), bytes);
  fs.writeFileSync(path.join(directory, "index.html"), '<base href="__PUDDING_REMOTE_BASE__"><script type="module" src="./assets/remote-fixture.js"></script><link href="./assets/remote.css" rel="stylesheet">');
  fs.writeFileSync(path.join(directory, "assets", "remote.css"), "body { color: black }");
  const manifest = {formatVersion: 1, ...expected, browserApiProtocol: BROWSER_PROTOCOL,
    entry: {path: entry, sha256: createHash("sha256").update(bytes).digest("hex")}};
  const save = () => fs.writeFileSync(path.join(directory, "browser-build.json"), JSON.stringify(manifest));
  save();
  assert.deepEqual(verifyRemoteAssets(directory, expected), manifest);
  for (const key of ["formatVersion", "browserApiProtocol", "coreApiProtocol", "appVersion", "desktopCommit"]) {
    const previous = manifest[key]; manifest[key] = "stale"; save();
    assert.throws(() => verifyRemoteAssets(directory, expected), /remote|unsupported/);
    manifest[key] = previous;
  }
  manifest.entry.path = "assets/previous.js"; save();
  assert.throws(() => verifyRemoteAssets(directory, expected), /entry does not match/);
  manifest.entry.path = entry; save();
  fs.appendFileSync(path.join(directory, entry), "// tampered");
  assert.throws(() => verifyRemoteAssets(directory, expected), /checksum/);
  fs.writeFileSync(path.join(directory, entry), bytes);
  fs.unlinkSync(path.join(directory, "assets", "remote.css"));
  assert.throws(() => verifyRemoteAssets(directory, expected), /ENOENT/);
});

test("Windows packaging is explicitly unsigned, x64 by default and one architecture at a time", () => {
  assert.deepEqual(parseOptions(["--unsigned"]), {arch: "x64", store: false, channel: "dev"});
  assert.deepEqual(parseOptions(["--unsigned", "--arm64"]), {arch: "arm64", store: false, channel: "dev"});
  assert.throws(() => parseOptions(["--unsigned", "--release"]), /require --store/);
  assert.deepEqual(parseOptions(["--unsigned", "--arm64", "--release", "--store"]), {arch: "arm64", store: true, channel: "release"});
  assert.throws(() => parseOptions(["--unsigned", "--store"]), /explicit --release/);
  assert.throws(() => parseOptions(["--unsigned", "--release", "--release"]), /usage/);
  for (const args of [[], ["--x64"], ["--unsigned", "--unsigned"], ["--unsigned", "--x64", "--arm64"], ["--unsigned", "--publish"], ["--unsigned", "--store", "--store"]]) {
    assert.throws(() => parseOptions(args), /usage/);
  }
});

function windowsConfig(env = {}) {
  return JSON.parse(execFileSync(process.execPath, ["-e", `Object.defineProperty(process,'platform',{value:'win32'});console.log(JSON.stringify(require('./packaging/electron-builder.config.cjs')))`], {
    cwd: path.resolve(__dirname, "../.."), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: {...process.env, PUDDING_PACKAGING_PIPELINE: "1", PUDDING_WINDOWS_UNSIGNED: "1", PUDDING_PACKAGE_ARCH: "x64", PUDDING_UPDATE_MODE: "", PUDDING_BUILD_CHANNEL: "release", ...env},
  }));
}

test("Windows development config creates only an unpacked app, without signing, installers or update feeds", () => {
  const config = windowsConfig({PUDDING_BUILD_CHANNEL: "dev"});
  assert.equal(config.forceCodeSigning, false);
  assert.equal(config.publish, null);
  assert.equal(config.directories.output, "dist/windows-dev");
  assert.deepEqual(config.win.target, ["dir"]);
  assert.equal(config.win.signExecutable, false);
  assert.equal(config.win.icon, "assets/windows/AppIcon.png");
  assert.deepEqual(config.extraResources.find(resource => resource.to === "AppIcon.png"), {from: "assets/windows/AppIcon.png", to: "AppIcon.png"});
  assert.equal(config.mac, undefined);
  assert.equal(config.dmg, undefined);
  assert.equal(config.nsis, undefined);
  assert.ok(config.extraResources.every(resource => !/lproj|TrayTemplate/.test(resource.from)));
  assert.throws(() => windowsConfig({PUDDING_BUILD_CHANNEL: "dev", PUDDING_WINDOWS_UNSIGNED: ""}), /explicit --unsigned/);
  assert.throws(() => windowsConfig(), /require --store/);
});

test("local Windows packages default to a distinct development identity without release updates", () => {
  const config = windowsConfig({PUDDING_BUILD_CHANNEL: ""});
  assert.equal(config.extraMetadata.puddingBuildChannel, "dev");
  assert.equal(config.appId, "com.teatak.pudding.dev");
  assert.equal(config.productName, "Pudding Dev");
  assert.equal(config.directories.output, "dist/windows-dev");
  assert.equal(config.publish, null);
  assert.deepEqual(config.protocols, [{name: "Pudding Dev", schemes: ["pudding-dev"]}]);
  assert.equal(windowsConfig({PUDDING_WINDOWS_STORE: "1"}).extraMetadata.puddingBuildChannel, "release");
  assert.throws(() => windowsConfig({PUDDING_BUILD_CHANNEL: "dev", PUDDING_WINDOWS_STORE: "1"}), /explicit --release/);
});

test("Windows Store config packages an AppX with the reserved identity and no update feed", () => {
  for (const arch of ["x64", "arm64"]) {
    const config = windowsConfig({PUDDING_WINDOWS_STORE: "1", PUDDING_PACKAGE_ARCH: arch});
    assert.deepEqual(config.win.target, ["appx"]);
    assert.equal(config.win.icon, "assets/windows/AppIcon.png");
    assert.deepEqual(config.extraResources.find(resource => resource.to === "AppIcon.png"), {from: "assets/windows/AppIcon.png", to: "AppIcon.png"});
    assert.equal(config.publish, null);
    assert.equal(config.directories.buildResources, storeBuildResources);
    assert.deepEqual(config.protocols, [{name: "Pudding", schemes: ["pudding"]}]);
    assert.deepEqual(
      {identityName: config.appx.identityName, publisher: config.appx.publisher, publisherDisplayName: config.appx.publisherDisplayName, applicationId: config.appx.applicationId, displayName: config.appx.displayName},
      {identityName: "Teatak.Pudding", publisher: "CN=B4CD8474-3C41-4CDF-A03E-3610A8D0DE64", publisherDisplayName: "Teatak", applicationId: "Pudding", displayName: "Pudding"},
    );
  }
  for (const logo of ["StoreLogo.png", "Square44x44Logo.png", "Square150x150Logo.png", "Wide310x150Logo.png"]) {
    assert.ok(fs.statSync(path.join(__dirname, "..", "..", "packaging", "appx", logo)).size > 0, logo);
  }
  assert.equal(windowsConfig({PUDDING_BUILD_CHANNEL: "dev"}).directories.buildResources, undefined);
});

test("Windows Store rejects preview versions and never generates a GitHub feed for either architecture", () => {
  assert.throws(() => windowsConfig({PUDDING_WINDOWS_STORE:"1", PUDDING_APP_VERSION:"0.4.2-beta.1", PUDDING_RELEASE_CHANNEL:"preview"}), /stable version/);
  for (const arch of ["x64", "arm64"]) {
    assert.equal(windowsConfig({PUDDING_WINDOWS_STORE:"1", PUDDING_PACKAGE_ARCH:arch}).publish, null);
  }
});

test("Store icon gates require every size/theme, RGBA dimensions and actual PRI entries", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-store-icons-test-"));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  assert.equal(variants().length, 48);
  for (const name of ["StoreLogo.png", "Square44x44Logo.png", "Square150x150Logo.png", "Wide310x150Logo.png"]) fs.writeFileSync(path.join(directory, name), "base logo fixture");
  assert.throws(() => verifyIconFiles(directory), /ENOENT/);
  for (const {size, name} of variants()) {
    const header = Buffer.alloc(33);
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header);
    header.write("IHDR", 12); header.writeUInt32BE(size, 16); header.writeUInt32BE(size, 20); header[24] = 8; header[25] = 6;
    fs.writeFileSync(path.join(directory, name), header);
  }
  verifyIconFiles(directory);
  const name = variants()[0].name;
  const bytes = fs.readFileSync(path.join(directory, name));
  bytes[25] = 2; fs.writeFileSync(path.join(directory, name), bytes);
  assert.throws(() => verifyIconFiles(directory), /RGBA/);
  bytes[25] = 6; bytes.writeUInt32BE(17, 16); fs.writeFileSync(path.join(directory, name), bytes);
  assert.throws(() => verifyIconFiles(directory), /width/);
  const xml = variants().map(({name}) => `<Value>assets\\${name}</Value>`).join("");
  verifyIconIndex(xml);
  assert.throws(() => verifyIconIndex(xml.replace(name, "missing")), /PRI omits/);
});

test("PE validation rejects foreign/native architectures and malformed executables", t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-pe-test-"));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const file = path.join(directory, "fixture.exe");
  for (const [machine, arch] of [[0x8664, "x64"], [0xaa64, "arm64"]]) {
    const fixture = Buffer.alloc(134);
    fixture.write("MZ"); fixture.writeUInt32LE(128, 60); fixture.writeUInt32LE(0x4550, 128); fixture.writeUInt16LE(machine, 132);
    fs.writeFileSync(file, fixture);
    assert.equal(peArchitecture(file), arch);
  }
  fs.writeFileSync(file, "not PE");
  assert.throws(() => peArchitecture(file), /truncated PE/);
});
