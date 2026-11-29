const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {minimumVersion, deploymentVersions, verifyMinimumVersions} = require("../../packaging/macos/minimum-version.cjs");

test("packaging keeps the Core-independent recovery page and preload in the shell", () => {
  const file = path.resolve(__dirname, "../../packaging/electron-builder.config.cjs");
  const load = require("node:module").createRequire(file);
  for (const platform of ["darwin", "win32"]) {
    // This contract checks bundled resources, not signing credentials or keychain access.
    const context = { module: { exports: {} }, require: name => name === './macos-webauthn.cjs' ? { releaseWebAuthnSigning: () => ({}) } : load(name), __dirname: path.dirname(file),
      process: { platform, env: { PUDDING_PACKAGING_PIPELINE: "1", PUDDING_WINDOWS_UNSIGNED: "1",
        PUDDING_MAC_IDENTITY: "Developer ID Application: Fixture (ABCDEFGHIJ)", APPLE_KEYCHAIN_PROFILE: "fixture-not-used" } } };
    require("node:vm").runInNewContext(fs.readFileSync(file, "utf8"), context);
    const config = context.module.exports;
    assert.ok(config.files.includes("electron/startup-recovery.html"));
    assert.ok(config.files.includes("electron/**/*.cjs"));
  }
  for (const file of ["startup-recovery.html", "startup-recovery-preload.cjs"]) {
    assert.ok(fs.statSync(path.join(__dirname, "..", file)).size > 0);
  }
});

test("minimum macOS check reads modern and legacy deployment targets, never SDK versions", () => {
  const modern = "Load command 0\n cmd LC_BUILD_VERSION\n platform 1\n minos 14.0\n sdk 27.2\n";
  const legacy = "Load command 0\n cmd LC_VERSION_MIN_MACOSX\n version 12.0\n sdk 27.2\n";
  assert.deepEqual(deploymentVersions(modern + legacy), ["14.0", "12.0"]);
  assert.deepEqual(deploymentVersions(modern.replace("platform 1", "platform MACOS")), ["14.0"]);
  assert.throws(() => deploymentVersions(modern.replace("platform 1", "platform 2")), /non-macOS/);
  assert.throws(() => deploymentVersions("Load command 0\n cmd LC_UUID"), /no macOS deployment target/);
  assert.equal(minimumVersion("arm64"), "14.0");
  assert.equal(minimumVersion("x64"), "15.5");
  assert.throws(() => minimumVersion("unknown"), /unsupported/);
});

test("minimum macOS check scans nested code and rejects any newer universal slice", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-minimum-macos-"));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const nested = path.join(root, "Helpers", "nested.node");
  fs.mkdirSync(path.dirname(nested));
  fs.writeFileSync(nested, Buffer.from("cffaedfe00000000", "hex"));
  fs.writeFileSync(path.join(root, "README"), "not native code");
  fs.symlinkSync(nested, path.join(root, "alias"));
  const commands = version => `Load command 0\n cmd LC_BUILD_VERSION\n platform 1\n minos ${version}\n sdk 27.2\n`;
  assert.equal(verifyMinimumVersions(root, "14.0", () => commands("14.0")).length, 1);
  assert.throws(() => verifyMinimumVersions(root, "14.0", () => commands("14.1")), /nested.node requires macOS 14.1/);
  assert.throws(() => verifyMinimumVersions(root, "14.0", () => commands("14.0") + commands("26.0")), /above declared minimum/);
  assert.throws(() => verifyMinimumVersions(root, "14.0", () => ""), /no macOS deployment target/);
});

test("minimum macOS check verifies real linked binaries and rejects incompatible nested dylibs", {skip: process.platform !== "darwin"}, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-minimum-macos-native-"));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const source = path.join(root, "fixture.c");
  fs.writeFileSync(source, "int fixture(void) { return 0; }\n");
  const compatible = path.join(root, "Pudding Helper (Renderer)");
  execFileSync("xcrun", ["clang", "-dynamiclib", "-mmacosx-version-min=14.0", source, "-o", compatible]);
  assert.equal(verifyMinimumVersions(root, "14.0").length, 1);
  const nested = path.join(root, "nested");
  fs.mkdirSync(nested);
  execFileSync("xcrun", ["clang", "-dynamiclib", "-mmacosx-version-min=15.0", source, "-o", path.join(nested, "incompatible.dylib")]);
  assert.throws(() => verifyMinimumVersions(root, "14.0"), /incompatible.dylib requires macOS 15.0/);
});

const {
  copyLegalNotices,
  copyDirectoryWithPortableSymlinks,
  makeBundleOwnerWritable,
  removeUnusedPrivacyUsageDescriptions,
  setMinimumSystemVersion,
  syncNestedBundleVersion,
} = require("../../packaging/electron-builder-after-pack.cjs");

test("packaging includes every generated legal notice", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-packaging-legal-"));
  try {
    const source = path.join(root, "source");
    const destination = path.join(root, "Pudding.app", "Contents", "Resources", "legal");
    const files = [
      "PUDDING-LICENSE.txt",
      "THIRD_PARTY_NOTICES.txt",
      "LICENSES.chromium.html",
    ];
    fs.mkdirSync(source);
    for (const fileName of files) {
      fs.writeFileSync(path.join(source, fileName), fileName);
    }

    copyLegalNotices(source, destination);

    assert.deepEqual(fs.readdirSync(destination).sort(), files.sort());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("packaging rewrites copied runtime symlinks to stay inside the app", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-packaging-symlinks-"));
  try {
    const source = path.join(root, "runtime", "language-servers");
    const target = path.join(source, "typescript", "node_modules", "typescript", "bin", "tsc");
    const link = path.join(source, "typescript", "node_modules", ".bin", "tsc");
    const destination = path.join(root, "Pudding.app", "Contents", "Resources", "app", "language-servers");
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.writeFileSync(target, "#!/bin/sh\n");
    fs.symlinkSync(target, link);

    copyDirectoryWithPortableSymlinks(source, destination);

    const copiedLink = path.join(destination, path.relative(source, link));
    const copiedTarget = path.join(destination, path.relative(source, target));
    assert.equal(path.isAbsolute(fs.readlinkSync(copiedLink)), false);
    assert.equal(fs.realpathSync(copiedLink), fs.realpathSync(copiedTarget));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("packaging rejects runtime symlinks that point outside their source", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-packaging-external-symlink-"));
  try {
    const source = path.join(root, "runtime");
    const destination = path.join(root, "Pudding.app", "runtime");
    const external = path.join(root, "external");
    fs.mkdirSync(source);
    fs.writeFileSync(external, "external");
    fs.symlinkSync(external, path.join(source, "external-link"));

    assert.throws(
      () => copyDirectoryWithPortableSymlinks(source, destination),
      /runtime symlink points outside its source directory/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("packaging makes bundled regular files owner-writable without replacing symlinks", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-packaging-permissions-"));
  try {
    const nested = path.join(root, "nested");
    const license = path.join(nested, "LICENSE");
    const link = path.join(root, "license-link");
    fs.mkdirSync(nested);
    fs.writeFileSync(license, "license");
    fs.chmodSync(license, 0o444);
    fs.symlinkSync(license, link);
    fs.chmodSync(nested, 0o555);

    makeBundleOwnerWritable(root);

    assert.notEqual(fs.statSync(license).mode & 0o200, 0);
    assert.notEqual(fs.statSync(nested).mode & 0o200, 0);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("packaging removes privacy declarations for unsupported capabilities", {
  skip: process.platform !== "darwin",
}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-packaging-plist-"));
  const infoPlistPath = path.join(root, "Info.plist");
  try {
    fs.writeFileSync(
      infoPlistPath,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>NSAudioCaptureUsageDescription</key><string>audio</string>
<key>NSBluetoothAlwaysUsageDescription</key><string>bluetooth</string>
<key>NSBluetoothPeripheralUsageDescription</key><string>bluetooth</string>
<key>NSCameraUsageDescription</key><string>camera</string>
</dict></plist>`,
    );

    removeUnusedPrivacyUsageDescriptions(infoPlistPath);

    const contents = fs.readFileSync(infoPlistPath, "utf8");
    assert.doesNotMatch(contents, /NSAudioCaptureUsageDescription/);
    assert.doesNotMatch(contents, /NSBluetooth/);
    assert.match(contents, /NSCameraUsageDescription/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("packaging records architecture-specific macOS requirements", {
  skip: process.platform !== "darwin",
}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-packaging-minimum-macos-"));
  const infoPlistPath = path.join(root, "Info.plist");
  try {
    fs.writeFileSync(
      infoPlistPath,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>LSMinimumSystemVersion</key><string>14.0</string>
</dict></plist>`,
    );

    setMinimumSystemVersion(infoPlistPath, "x64");
    assert.equal(
      execFileSync("plutil", ["-extract", "LSMinimumSystemVersion", "raw", infoPlistPath], {
        encoding: "utf8",
      }).trim(),
      "15.5",
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("packaging synchronizes the nested Computer Use bundle version", {
  skip: process.platform !== "darwin",
}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-packaging-computer-use-version-"));
  const outerInfoPlistPath = path.join(root, "Pudding.app", "Contents", "Info.plist");
  const helperInfoPlistPath = path.join(root, "Pudding Computer Use.app", "Contents", "Info.plist");
  try {
    for (const [filePath, version] of [[outerInfoPlistPath, "0.2.0"], [helperInfoPlistPath, "1.0"]]) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(
        filePath,
        `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
</dict></plist>`,
      );
    }

    syncNestedBundleVersion(outerInfoPlistPath, helperInfoPlistPath);

    for (const key of ["CFBundleShortVersionString", "CFBundleVersion"]) {
      assert.equal(
        execFileSync("plutil", ["-extract", key, "raw", helperInfoPlistPath], { encoding: "utf8" }).trim(),
        "0.2.0",
      );
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
