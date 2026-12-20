const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {BROWSER_PROTOCOL} = require("../electron/remote-access-policy.cjs");
const {resolveCore} = require("./core-dependency.cjs");
const {validateManifestVersions} = require("./release-gate.cjs");
const {buildProfile} = require("../electron/runtime-profile.cjs");

const {windowsBuildTarget} = require("./windows-build-target.cjs");
const mxc = require("./prepare-windows-mxc.cjs");
const onnx = require("./prepare-windows-onnx.cjs");
const root = path.resolve(__dirname, "..");

function remoteBuildExpectation() {
  return {appVersion: require("../package.json").version,
    coreApiProtocol: require("../web/contracts/runtime.json").protocolVersion,
    desktopCommit: execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim()};
}

function verifyRemoteAssets(directory, expected) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, "browser-build.json"), "utf8"));
  assert.equal(manifest.formatVersion, 1, "unsupported remote build manifest");
  assert.equal(manifest.browserApiProtocol, BROWSER_PROTOCOL, "remote browser API does not match the gateway");
  for (const key of ["appVersion", "coreApiProtocol", "desktopCommit"]) {
    assert.equal(manifest[key], expected[key], `remote ${key} does not match this source build`);
  }
  const html = fs.readFileSync(path.join(directory, "index.html"), "utf8");
  assert.ok(html.includes("__PUDDING_REMOTE_BASE__"), "not a remote HTML entry");
  const entry = /src="\.\/(assets\/[^" ]+\.js)"/.exec(html)?.[1];
  assert.ok(entry && !entry.split("/").includes(".."), "remote JavaScript entry missing or unsafe");
  assert.equal(manifest.entry?.path, entry, "remote entry does not match its manifest");
  const bytes = fs.readFileSync(path.join(directory, entry));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), manifest.entry.sha256, "remote entry checksum mismatch");
  assert.ok(bytes.includes(Buffer.from("remote_protocol_mismatch")), "not the remote JavaScript entry");
  for (const match of html.matchAll(/(?:src|href)="\.\/(assets\/[^" ]+)"/g)) {
    assert.ok(!match[1].split("/").includes(".."), "unsafe remote asset path");
    assert.ok(fs.statSync(path.join(directory, match[1])).isFile(), `remote asset missing: ${match[1]}`);
  }
  return manifest;
}

function parseOptions(argv) {
  const architectures = argv.filter(arg => arg === "--x64" || arg === "--arm64");
  if (argv.some(arg => !["--unsigned", "--x64", "--arm64", "--store", "--release"].includes(arg)) ||
      argv.filter(arg => arg === "--unsigned").length !== 1 || architectures.length > 1 ||
      argv.filter(arg => arg === "--store").length > 1 || argv.filter(arg => arg === "--release").length > 1) {
    throw new Error("usage: npm run package:windows -- --unsigned [--x64|--arm64] [--release --store]; default builds unpacked Pudding Dev without publishing");
  }
  if (argv.includes("--store") && !argv.includes("--release")) throw new Error("Store packaging requires explicit --release");
  if (argv.includes("--release") && !argv.includes("--store")) throw new Error("Windows releases require --store; NSIS distribution is not supported");
  return {arch: architectures[0]?.slice(2) || "x64", store: argv.includes("--store"), channel: argv.includes("--release") ? "release" : "dev"};
}

// The Store signs, hosts and updates the AppX; Partner Center reserved this identity.
function verifyStorePackage(appDir, arch, version) {
  assert.ok(fs.statSync(path.join(appDir, "resources", "app", "bin", "StoreUpdateQuery.exe")).size > 0, "Store update query helper is missing");
  assert.equal(peArchitecture(path.join(appDir, "resources", "app", "bin", "StoreRestart.node")), arch);
  assert.equal(fs.existsSync(path.join(appDir, "resources", "app-update.yml")), false, "Store packages must not update themselves");
  const appx = path.join(root, "dist", "windows", `Pudding-${version}-windows-${arch}.appx`);
  assert.ok(fs.statSync(appx).isFile(), appx);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-appx-"));
  try {
    // System32 tar reads ZIP archives; a GNU tar earlier on PATH cannot.
    const tar = path.join(process.env.SystemRoot, "System32", "tar.exe");
    const indexes = execFileSync(tar, ["-tf", appx], {encoding: "utf8", maxBuffer: 16 * 1024 * 1024})
      .split(/\r?\n/).filter(name => /^resources(?:\.[A-Za-z0-9_-]+)*\.pri$/.test(name));
    assert.ok(indexes.includes("resources.pri"), "Store package resource index is missing");
    execFileSync(tar, ["-xf", appx, "-C", directory,
      "AppxManifest.xml", "assets", ...indexes, "app/resources/app/web/dist/remote",
      "app/resources/app/bin/mxc_ffi.dll", "app/resources/app/bin/mxc.LICENSE",
      ...onnx.files.map(file => "app/resources/app/bin/" + file)]);
    assert.ok(onnx.verified(path.join(directory, "app/resources/app/bin"), arch), `invalid ${arch} ONNX Runtime in Store package`);
    assert.ok(mxc.verified(path.join(directory, "app/resources/app/bin"), arch), `invalid ${arch} MXC runtime in Store package`);
    const manifest = fs.readFileSync(path.join(directory, "AppxManifest.xml"), "utf8");
    for (const expected of ['Name="Teatak.Pudding"', "Publisher='CN=B4CD8474-3C41-4CDF-A03E-3610A8D0DE64'", `ProcessorArchitecture="${arch}"`,
      "<PublisherDisplayName>Teatak</PublisherDisplayName>", '<uap:Protocol Name="pudding">', 'Name="runFullTrust"']) {
      assert.ok(manifest.includes(expected), `AppxManifest.xml lacks ${expected}`);
    }
    verifyRemoteAssets(path.join(directory, "app", "resources", "app", "web", "dist", "remote"), remoteBuildExpectation());
    execFileSync(process.execPath, [path.join(root, "scripts", "verify-windows-store-icons.cjs"), directory, arch], {stdio: "inherit"});
  } finally { fs.rmSync(directory, {recursive: true, force: true}); }
  console.log(`PASS Windows ${arch} Store package identity, pudding:// declaration and no self-update feed`);
}

function run(command, args, env, cwd = root) {
  execFileSync(command, args, {cwd, env, stdio: "inherit"});
}

function peArchitecture(file) {
  const descriptor = fs.openSync(file, "r");
  try {
    const header = Buffer.alloc(64);
    assert.equal(fs.readSync(descriptor, header, 0, 64, 0), 64, `truncated PE: ${file}`);
    assert.equal(header.toString("ascii", 0, 2), "MZ", `not a Windows executable: ${file}`);
    const signature = Buffer.alloc(6);
    assert.equal(fs.readSync(descriptor, signature, 0, 6, header.readUInt32LE(60)), 6);
    assert.equal(signature.readUInt32LE(0), 0x00004550, `invalid PE signature: ${file}`);
    const machine = signature.readUInt16LE(4);
    if (machine === 0x8664) return "x64";
    if (machine === 0xaa64) return "arm64";
    throw new Error(`unsupported PE machine 0x${machine.toString(16)}: ${file}`);
  } finally { fs.closeSync(descriptor); }
}

async function packagedProfile(appDir) {
  const {readAsarJson} = require("app-builder-lib/out/asar/asar.js");
  const metadata = await readAsarJson(path.join(appDir, "resources", "app.asar"), "package.json");
  return buildProfile(metadata.puddingBuildChannel);
}

async function verifyWindowsPackage(appDir, arch, expectedChannel) {
  const profile = await packagedProfile(appDir);
  assert.equal(profile.channel, expectedChannel, "packaged build purpose does not match the requested build");
  const resources = path.join(appDir, "resources");
  verifyRemoteAssets(path.join(resources, "app", "web", "dist", "remote"), remoteBuildExpectation());
  for (const relative of [`${profile.name}.exe`, "resources/app/bin/puddingd.exe", "resources/app/language-servers/gopls.exe"]) {
    assert.equal(peArchitecture(path.join(appDir, relative)), arch, relative);
  }
  // AppIcon.png is also the source of the Windows tray icon.
  assert.ok(fs.readFileSync(path.join(resources, "AppIcon.png")).equals(fs.readFileSync(path.join(root, "assets/windows/AppIcon.png"))),
    "Windows package must use the Windows icon, not the macOS Dock-padded asset");
  for (const relative of ["app.asar", "AppIcon.png", "app/web/dist/index.html", "app/language-servers/gopls.LICENSE",
    "app/language-servers/typescript/node_modules/typescript-language-server/lib/cli.mjs",
    "widget-runtime/web/node_modules/typescript/lib/typescript.js"]) {
    assert.ok(fs.statSync(path.join(resources, relative)).isFile(), relative);
  }
  assert.equal(fs.existsSync(path.join(resources, "app/bin/Pudding Computer Use.app")), false);
  const goMetadata = execFileSync("go", ["version", "-m", path.join(resources, "app/bin/puddingd.exe")], {encoding: "utf8"});
  assert.ok(goMetadata.includes(`internal/buildinfo.channel=${profile.channel}`), "daemon and Electron build purposes differ");
  const legal = path.join(resources, "legal");
  assert.ok(fs.readFileSync(path.join(legal, "PUDDING-LICENSE.txt")).equals(fs.readFileSync(path.join(root, "LICENSE"))));
  assert.ok(fs.statSync(path.join(legal, "LICENSES.chromium.html")).size > 10000);
  const notices = fs.readFileSync(path.join(legal, "THIRD_PARTY_NOTICES.txt"), "utf8");
  assert.ok(mxc.verified(path.join(resources, "app/bin"), arch), "missing or invalid MXC runtime");
  assert.equal(peArchitecture(path.join(resources, "app/bin/mxc_ffi.dll")), arch);
  assert.ok(onnx.verified(path.join(resources, "app/bin"), arch), "missing or invalid ONNX Runtime");
  for (const name of onnx.files.filter(file => file.endsWith(".dll"))) assert.equal(peArchitecture(path.join(resources, "app/bin", name)), arch);
  assert.ok(notices.includes("Microsoft ONNX Runtime") && notices.includes("Sherpa ONNX"), "missing Windows audio notices");
  assert.ok(notices.includes("Microsoft MXC SDK"), "missing MXC notice");
  for (const component of ["Electron", "Pudding Core", "go-sqlite3", "typescript-language-server", "gopls", "shadcn"]) assert.ok(notices.includes(component), component);
  for (const entry of fs.readdirSync(path.join(resources, "widget-runtime"), {recursive: true})) {
    if (/\.(exe|node)$/i.test(entry)) assert.equal(peArchitecture(path.join(resources, "widget-runtime", entry)), arch, entry);
  }
  console.log(`PASS Windows ${arch} package resources, PE architectures and legal notices`);
}

async function packageWindows(argv, initialEnv, {step=async(name,deps,action)=>action()}={}) {
  if (process.platform !== "win32") throw new Error("Windows packaging must run on Windows");
  const {arch, store, channel} = parseOptions(argv);
  const profile = buildProfile(channel);
  const target = windowsBuildTarget(arch, initialEnv);
  const metadata = require("../package.json");
  validateManifestVersions(metadata, require("../package-lock.json"));
  const env = {...initialEnv, PUDDING_PACKAGING_PIPELINE: "1", PUDDING_WINDOWS_UNSIGNED: "1", PUDDING_PACKAGE_ARCH: arch,
    PUDDING_WINDOWS_STORE: store ? "1" : "", PUDDING_BUILD_CHANNEL: channel};
  const core = resolveCore({release: true});
  const goArch = arch === "x64" ? "amd64" : "arm64";
  const goEnvironment = execFileSync("go", ["env", "GOOS", "GOARCH", "CGO_ENABLED"], {env, encoding: "utf8"}).trim().split(/\r?\n/);
  assert.deepEqual(goEnvironment, ["windows", goArch, "1"], "select the matching Windows CGO toolchain first");
  await step("web",[],async()=>{
    run(process.execPath, ["scripts/core-dependency.cjs", "prepare", "--release"], env);
    run(process.execPath, [require.resolve("../web/node_modules/vite/bin/vite.js"), "build"], env, path.join(root, "web"));
    // The desktop build empties web/dist. Build the shared browser entry afterwards,
    // so both development and Store packages receive assets from this exact commit.
    run(process.execPath, [require.resolve("../web/node_modules/vite/bin/vite.js"), "build", "--mode", "remote"], env, path.join(root, "web"));
    verifyRemoteAssets(path.join(root, "web", "dist", "remote"), remoteBuildExpectation());
  },[path.join(root,"web/dist")]);
  const runtime = path.join(root, "dist", "runtime", "windows", arch);
  fs.mkdirSync(runtime, {recursive: true});
  await step("runtime",[],async()=>{
    mxc.prepare(runtime, arch);
    onnx.prepare(runtime, arch);
    if (store) {
      require("./build-windows-store-query.cjs").buildStoreQuery(runtime);
      require("./build-windows-store-query.cjs").buildStoreRestart(runtime, arch, env);
      const iconEnv = {...env}; delete iconEnv.ELECTRON_RUN_AS_NODE;
      run(path.join(root, "web", "node_modules", "electron", "dist", "electron.exe"),
        [path.join(root, "scripts", "prepare-windows-store-icons.cjs")], iconEnv);
    }
    run("go", ["test", "-tags=sqlite_fts5", "./internal/store/sqlitestore", "-run=^TestSchemaReleaseContract$"], target.testEnv, core);
    run("go", ["build", "-tags=sqlite_fts5", `-ldflags=-X github.com/teatak/pudding-core/internal/buildinfo.channel=${channel}`,
      "-o", path.join(runtime, "puddingd.exe"), "./cmd/puddingd"], env, core);
    run("bash", [path.join(core, "scripts", "prepare-language-servers.sh").replaceAll("\\", "/")], {
      ...env, PUDDING_LANGUAGE_SERVER_OUT_DIR: path.join(runtime, "language-servers").replaceAll("\\", "/"),
      PUDDING_LANGUAGE_SERVER_GOOS: "windows", PUDDING_LANGUAGE_SERVER_GOARCH: goArch,
    }, core);
  },[runtime, ...(store ? [path.join(root,"dist/windows-store-resources")] : [])]);
  await step("widget",[],()=>require("./widget-runtime.cjs").prepare(arch),[path.join(root,"dist/widget-runtime",arch)]);
  await step("legal",["runtime","widget"],()=>run(process.execPath, ["scripts/generate-third-party-notices.cjs"], env),[path.join(root,"dist/legal")]);
  const appDir = path.join(root, profile.output, arch === "x64" ? "win-unpacked" : "win-arm64-unpacked");
  await step("builder",["web","runtime","widget","legal"],async()=>{
    run(process.execPath, [require.resolve("electron-builder/out/cli/cli.js"), "--config", "packaging/electron-builder.config.cjs",
      "--win", `--${arch}`, "--publish", "never"], env);
  },[appDir,...(store?[path.join(root,profile.output,`Pudding-${metadata.version}-windows-${arch}.appx`)]:[])]);
  await step("verification",["builder"],async()=>{
    await verifyWindowsPackage(appDir, arch, channel);
    if (store) {
      verifyStorePackage(appDir, arch, env.PUDDING_APP_VERSION || metadata.version);
    } else {
      assert.equal(fs.existsSync(path.join(appDir, "resources", "app-update.yml")), false, "this build must not consume release updates");
    }
    if (!target.crossCompile) {
      const nodeEnv = {...env, ELECTRON_RUN_AS_NODE: "1"};
      const executable = path.join(appDir, `${profile.name}.exe`);
      run(executable, ["scripts/windows-runtime-profile-probe.cjs", appDir], nodeEnv);
      run(executable, ["scripts/widget-compile-probe.cjs", appDir], nodeEnv);
      run(executable, [path.join(appDir, "resources/app/language-servers/typescript/node_modules/typescript-language-server/lib/cli.mjs"), "--version"], nodeEnv);
    } else {
      console.log("NOT RUN ARM64 runtime probes: cross-compiled on x64; package resource and PE checks passed");
    }
  });
  console.log(`PASS ${profile.name} Windows ${arch} packaging (${channel}); no artifacts published`);
}

module.exports = {parseOptions, peArchitecture, verifyRemoteAssets, verifyWindowsPackage, packageWindows, packagedProfile};
