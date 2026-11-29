const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const { readCandidateFromEnv } = require("./release-candidate.cjs");
const { resolveReleaseChannel } = require("../packaging/release-channel.cjs");
const {launchGuardedApp, assertRuntimeSnapshot, daemonOwnsPort} = require('./update-test-process.cjs');
const {
  hasComputerUseHelper,
  verifyComputerUseHelper,
} = require("./computer-use-release-verification.cjs");

let appProcess = null;
let feedProcess = null;
let stopping = false;
let installedComputerUseIdentity = null;
let testApp = null;

if (require.main === module) {
  void main().catch((error) => {
    console.error(`Unable to run update test: ${error.message}`);
    shutdown(1);
  });

  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));
}

async function main() {
  if (process.argv.length > 2) throw new Error('use BUILD_RESULT, not an artifact directory argument');
  const config = resolveUpdateTestConfig(process.env);
  const {appExecutable, expectedVersion, releaseChannel} = config;
  const timeoutMs = positiveInt(process.env.PUDDING_UPDATE_TEST_TIMEOUT_SECONDS, 600) * 1000;
  const requireComputerUseIdentity = process.env.PUDDING_UPDATE_TEST_REQUIRE_COMPUTER_USE_IDENTITY === "1";

  assertAppStopped();

  const installed = readInstalledBuild(appExecutable);
  if (!installed.version) {
    throw new Error("unable to read the installed Pudding version");
  }
  if (installed.version === expectedVersion) {
    throw new Error(`installed Pudding is already ${expectedVersion}; install an older version first`);
  }
  const sourceAppPath = installedAppPath(appExecutable);
  assertBundleWritable(sourceAppPath, "installed source bundle");
  if (hasComputerUseHelper(sourceAppPath)) {
    installedComputerUseIdentity = verifyComputerUseHelper(sourceAppPath, {
      label: "installed source bundle",
    });
    console.log(
      `Installed Computer Use identity: ${installedComputerUseIdentity.identifier} ` +
        `team=${installedComputerUseIdentity.teamIdentifier}`,
    );
  } else if (requireComputerUseIdentity) {
    throw new Error("installed source bundle does not contain Pudding Computer Use.app");
  }
  console.log(`Installed Pudding: version=${installed.version} channel=${installed.channel}`);
  const feed = await startTestFeed(config);
  feedProcess = feed.process;
  const feedURL = feed.url;
  const daemonPort = await unusedLoopbackPort();
  const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-update-data-'));
  require('./cleanup-workspaces.cjs').registerTemporary(path.resolve(__dirname,'..'),testDirectory,[installed.version,expectedVersion]);
  console.log(`Isolated update test data (retained for inspection): ${testDirectory}`);
  const env = updateTestEnvironment(process.env, {testDirectory, daemonPort, feedURL, channel:releaseChannel.channel});
  const deadline = Date.now() + timeoutMs;
  const launch = async (version, oldPID) => {
    testApp = await launchGuardedApp(appExecutable, env, {
      entryFile:path.join(sourceAppPath, 'Contents', 'Resources', 'app.asar', 'electron', 'main.cjs'),
      onSpawn:child => { appProcess = child; },
    });
    const expected = {pid:appProcess.pid, oldPID, version, executable:appExecutable, env};
    return waitFor(async () => {
      if (appProcess.exitCode !== null || appProcess.signalCode !== null) throw new Error('test app exited before runtime verification');
      const snapshot = await testApp.snapshot();
      return assertRuntimeSnapshot(snapshot, expected) &&
        daemonOwnsPort(snapshot.daemon.pid, env.PUDDING_DAEMON_ADDR) && snapshot;
    }, 'isolated app and managed daemon startup', Math.min(deadline, Date.now() + 30000));
  };
  const before = await launch(installed.version);
  // The in-process guard persists. Disconnect so debugger attachment cannot
  // delay the old process exiting when the user approves installation.
  testApp.disconnect();
  console.log(`Approve the update within ${Math.round(timeoutMs / 1000)}s. The test runner owns the isolated restart.`);
  await waitFor(() => appProcess.exitCode !== null || appProcess.signalCode !== null, 'old app exit', deadline);
  if (appProcess.exitCode !== 0) throw new Error('old test app did not exit cleanly');
  await waitFor(() => readInstalledVersion(appExecutable) === expectedVersion, 'candidate installation', deadline);
  // Verify bytes before executing the replacement. A failed/incomplete install
  // must not fall back to starting an installed copy elsewhere.
  verifyInstalledApp(installedAppPath(appExecutable), installedComputerUseIdentity);
  assertAppStopped();
  const after = await launch(expectedVersion, before.pid);
  fs.writeFileSync(path.join(testDirectory, 'upgrade-result.json'), JSON.stringify({
    status:'passed', restart:'runner-controlled', sourceVersion:installed.version, expectedVersion,
    before, after,
  }, null, 2) + '\n');
  console.log(`Local update and isolated restart verified: ${expectedVersion}`);
  await testApp.quit();
  await waitFor(() => appProcess.exitCode !== null || appProcess.signalCode !== null, 'test app shutdown', Date.now() + 10000);
  shutdown(0);
}

async function waitFor(predicate, label, deadline) {
  while (Date.now() < deadline) {
    const value = await predicate();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Update test timed out: ${label}`);
}

function updateTestEnvironment(env, {testDirectory, daemonPort, feedURL, channel}) {
  // A developer shell may point at a real daemon, home, or Vite UI. None may
  // leak into a packaged upgrade test, including an inherited API_BASE override.
  const isolated = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('PUDDING_') && key !== 'ELECTRON_RUN_AS_NODE'));
  return {...isolated,
    PUDDING_HOME:path.join(testDirectory, 'home'),
    PUDDING_ELECTRON_USER_DATA_DIR:path.join(testDirectory, 'electron'),
    PUDDING_DAEMON_ADDR:`127.0.0.1:${daemonPort}`,
    PUDDING_DEV_REGISTER_OAUTH:'0',
    PUDDING_RECEIVE_PREVIEW_UPDATES:channel === 'preview' ? '1' : '0',
    PUDDING_UPDATE_FEED_URL:feedURL,
  };
}

function resolveUpdateTestConfig(env, projectRoot) {
  const candidate = readCandidateFromEnv(env, projectRoot);
  const expectedVersion = candidate.source.version;
  const releaseChannel = resolveReleaseChannel(candidate.channel, expectedVersion);
  const root = path.dirname(candidate.assets.find(asset => asset.name === releaseChannel.updateInfoFile).filePath);
  const appExecutable = String(env.PUDDING_UPDATE_TEST_APP || '').trim();
  if (!appExecutable) throw new Error('PUDDING_UPDATE_TEST_APP is required: use an older app copy in a temporary directory');
  if (!fs.existsSync(appExecutable)) throw new Error(`Pudding executable not found: ${appExecutable}`);
  const realExecutable = fs.realpathSync(appExecutable);
  const temporaryRoots = [os.tmpdir(), ...(process.platform === 'darwin' ? ['/private/tmp'] : [])];
  if (!temporaryRoots.some(directory => realExecutable.startsWith(fs.realpathSync(directory) + path.sep))) {
    throw new Error('update tests require a temporary app copy; refusing to modify an installed app');
  }
  return {root, expectedVersion, releaseChannel, appExecutable:realExecutable,
    port:positiveInt(env.PUDDING_UPDATE_TEST_PORT, 0)};
}

// Wait for our own server's IPC readiness, never adopt an unrelated/stale feed.
function startTestFeed(config) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath,
      [path.join(__dirname, 'serve-update-feed.cjs'), config.root, String(config.port)], {
        env: {...process.env, PUDDING_APP_VERSION:config.expectedVersion, PUDDING_RELEASE_CHANNEL:config.releaseChannel.channel},
        stdio:['ignore', 'inherit', 'inherit', 'ipc'],
      });
    const timer = setTimeout(() => { child.kill(); reject(new Error('update feed did not start')); }, 5000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`update feed exited before readiness (${code})`)); });
    child.once('message', message => {
      clearTimeout(timer);
      resolve({process:child, url:`http://127.0.0.1:${message.port}`});
    });
  });
}

function unusedLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function readInstalledBuild(executable) {
  const asarPath = path.resolve(path.dirname(executable), "..", "Resources", "app.asar");
  if (!fs.existsSync(asarPath)) {
    return { version: "", channel: "" };
  }
  try {
    const asar = require("@electron/asar");
    const metadata = JSON.parse(asar.extractFile(asarPath, "package.json").toString());
    return {
      version: readInstalledVersion(executable),
      channel: String(metadata.puddingReleaseChannel || "stable"),
    };
  } catch (error) {
    console.warn(`Unable to verify installed Pudding test build: ${error.message}`);
    return { version: "", channel: "" };
  }
}

function assertAppStopped() {
  const result = spawnSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error("unable to inspect running Pudding processes");
  }
  const running = findRunningPuddingProcesses(result.stdout);
  if (running.length > 0) {
    throw new Error(
      `Pudding is already running; quit it before starting the update test: ${running.join(", ")}`,
    );
  }
}

function findRunningPuddingProcesses(output) {
  return String(output || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes("/Pudding.app/Contents/MacOS/Pudding"));
}

function readInstalledVersion(executable) {
  const infoPlist = path.join(installedAppPath(executable), "Contents", "Info.plist");
  const result = spawnSync(
    "plutil",
    ["-extract", "CFBundleShortVersionString", "raw", infoPlist],
    { encoding: "utf8" },
  );
  return result.status === 0 ? String(result.stdout || "").trim() : "";
}

function verifyInstalledApp(appPath, expectedComputerUseIdentity = null) {
  assertBundleWritable(appPath, "installed update bundle");
  runCheck("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath]);
  runCheck("xcrun", ["stapler", "validate", appPath]);
  runCheck("spctl", ["--assess", "--type", "execute", "--verbose=2", appPath]);
  verifyComputerUseHelper(appPath, {
    label: "installed update bundle",
    expectedIdentity: expectedComputerUseIdentity,
  });
}

function installedAppPath(executable) {
  return path.resolve(path.dirname(executable), "..", "..");
}

function assertBundleWritable(rootPath, label) {
  const unwritable = findUnwritableEntries(rootPath);
  if (unwritable.length > 0) {
    throw new Error(
      `${label} is not writable by the current user: ${unwritable.slice(0, 3).join(", ")}`,
    );
  }
}

function findUnwritableEntries(rootPath) {
  const found = [];
  const visit = (current) => {
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) {
      return;
    }
    try {
      fs.accessSync(current, fs.constants.W_OK);
    } catch {
      found.push(current);
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(current)) {
        visit(path.join(current, name));
      }
    }
  };
  visit(rootPath);
  return found;
}

function runCheck(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || result.error?.message || "").trim();
    throw new Error(`${command} ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
}

function shutdown(code) {
  if (stopping) {
    return;
  }
  stopping = true;
  testApp?.disconnect();
  if (appProcess && appProcess.exitCode === null) {
    appProcess.kill("SIGTERM");
  }
  if (feedProcess && feedProcess.exitCode === null) {
    feedProcess.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 250);
}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback;
}

module.exports = {
  updateTestEnvironment,
  resolveUpdateTestConfig,
  startTestFeed,
  assertBundleWritable,
  findUnwritableEntries,
  findRunningPuddingProcesses,
  installedAppPath,
  readInstalledBuild,
  readInstalledVersion,
  verifyInstalledApp,
};
