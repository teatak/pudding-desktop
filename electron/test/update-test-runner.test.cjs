const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const http = require('node:http');
const {once} = require('node:events');

const {
  assertBundleWritable,
  findRunningPuddingProcesses,
  findUnwritableEntries,
  installedAppPath,
  readInstalledVersion,
  startTestFeed,
  updateTestEnvironment,
} = require("../../scripts/run-update-test.cjs");

const runnerPath = path.resolve(__dirname, "../../scripts/run-update-test.cjs");

test('update app environment cannot inherit real data, daemon or development UI overrides', () => {
  const testDirectory = path.join(os.tmpdir(), 'update-test-only');
  const env = updateTestEnvironment({PATH:'test-path', PUDDING_HOME:'real-home', PUDDING_ELECTRON_USER_DATA_DIR:'real-user-data',
    PUDDING_DAEMON_ADDR:'127.0.0.1:9669', PUDDING_API_BASE:'http://127.0.0.1:9669', PUDDING_DEV_URL:'http://localhost:5173',
    PUDDING_DEV_REGISTER_OAUTH:'1', ELECTRON_RUN_AS_NODE:'1'},
    {testDirectory, daemonPort:19670, feedURL:'http://127.0.0.1:18090', channel:'preview'});
  assert.deepEqual(env, {PATH:'test-path', PUDDING_HOME:path.join(testDirectory, 'home'),
    PUDDING_ELECTRON_USER_DATA_DIR:path.join(testDirectory, 'electron'), PUDDING_DAEMON_ADDR:'127.0.0.1:19670',
    PUDDING_DEV_REGISTER_OAUTH:'0', PUDDING_RECEIVE_PREVIEW_UPDATES:'1', PUDDING_UPDATE_FEED_URL:'http://127.0.0.1:18090'});
});

test("importing update verification helpers does not validate release configuration", () => {
  for (const channel of ["", "stable", "preview"]) {
    const result = spawnSync(process.execPath, ["-e", `require(${JSON.stringify(runnerPath)})`], {
      env: { ...process.env, PUDDING_RELEASE_CHANNEL: channel, PUDDING_APP_VERSION: "invalid-version" },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "");
  }
});

test("update CLI requires a receipt and rejects version overrides before accessing an app", () => {
  for (const [argv, version, expectedError] of [
    [[], '', 'BUILD_RESULT is required'],
    [[], '0.3.3', 'version overrides'],
    [['/old/dist/release'], '', 'use BUILD_RESULT'],
  ]) {
    const result = spawnSync(process.execPath, [runnerPath, ...argv], {
      env: {
        ...process.env,
        BUILD_RESULT: '',
        PUDDING_APP_VERSION: version,
      },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 1, result.stderr || result.error?.message);
    assert.ok(result.stderr.includes(expectedError), result.stderr);
  }
});

test("update verification detects any running Pudding app bundle", () => {
  const processes = `
  101 /Applications/Pudding.app/Contents/MacOS/Pudding
  102 /tmp/release/Pudding.app/Contents/Frameworks/Pudding Helper.app/Contents/MacOS/Pudding Helper
  103 node scripts/run-update-test.cjs
  104 /tmp/release/Pudding.app/Contents/MacOS/Pudding --test
  `;

  assert.deepEqual(findRunningPuddingProcesses(processes), [
    "101 /Applications/Pudding.app/Contents/MacOS/Pudding",
    "104 /tmp/release/Pudding.app/Contents/MacOS/Pudding --test",
  ]);
});

test("macOS update verification resolves the app root and rejects entries the current user cannot write", { skip: process.platform !== "darwin" }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-update-runner-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));

  const app = path.join(root, "Pudding.app");
  const executable = path.join(app, "Contents", "MacOS", "Pudding");
  const resource = path.join(app, "Contents", "Resources", "license.txt");
  fs.mkdirSync(path.dirname(executable), { recursive: true });
  fs.mkdirSync(path.dirname(resource), { recursive: true });
  fs.writeFileSync(executable, "binary");
  fs.writeFileSync(
    path.join(app, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>0.1.2</string></dict></plist>`,
  );
  fs.writeFileSync(resource, "license");
  fs.chmodSync(resource, 0o444);

  assert.equal(installedAppPath(executable), app);
  assert.equal(readInstalledVersion(executable), "0.1.2");
  assert.deepEqual(findUnwritableEntries(app), [resource]);
  assert.throws(
    () => assertBundleWritable(app, "test bundle"),
    /test bundle is not writable by the current user/,
  );

  fs.chmodSync(resource, 0o644);
  assert.deepEqual(findUnwritableEntries(app), []);
  assert.doesNotThrow(() => assertBundleWritable(app, "test bundle"));
});

test("update targets use the receipt without repeating package verification or separate preview paths", () => {
  const makefile = fs.readFileSync(path.resolve(__dirname, "..", "..", "Makefile"), "utf8");

  assert.match(
    makefile,
    /desktop-update-test:\n\t@BUILD_RESULT="\$\(BUILD_RESULT\)" node scripts\/run-update-test\.cjs/,
  );
  assert.match(
    makefile,
    /desktop-computer-use-update-test:\n\t@BUILD_RESULT="\$\(BUILD_RESULT\)" PUDDING_UPDATE_TEST_REQUIRE_COMPUTER_USE_IDENTITY=1 node scripts\/run-update-test\.cjs/,
  );
  assert.doesNotMatch(makefile, /desktop-preview-(computer-use-)?update-test/);
});

test('stable and preview feeds serve only their supplied candidate directory on an owned port', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-feed-test-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  for (const [channel, expectedVersion, name] of [['stable','1.2.3','latest-mac.yml'], ['preview','1.2.4-beta.1','beta-mac.yml']]) {
    const directory = path.join(root, channel);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, name), `version: ${expectedVersion}\n`);
    fs.writeFileSync(path.join(directory, 'app.zip'), 'candidate bytes');
    const feed = await startTestFeed({root:directory, expectedVersion, releaseChannel:{channel}, port:0});
    try {
      assert.equal(await (await fetch(`${feed.url}/${name}`)).text(), `version: ${expectedVersion}\n`);
      assert.equal(await (await fetch(`${feed.url}/app.zip`, {headers:{Range:'bytes=0-8'}})).text(), 'candidate');
      assert.equal((await fetch(`${feed.url}/missing.zip`)).status, 404);
    } finally {
      const exited = once(feed.process, 'exit');
      feed.process.kill();
      await exited;
    }
  }
});

test('update feed refuses an occupied port rather than adopting stale update metadata', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pudding-feed-occupied-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.writeFileSync(path.join(root, 'latest-mac.yml'), 'version: 1.2.3\n');
  const stale = http.createServer((request, response) => response.end('stale'));
  stale.listen(0, '127.0.0.1');
  await once(stale, 'listening');
  try {
    await assert.rejects(startTestFeed({root, expectedVersion:'1.2.3', releaseChannel:{channel:'stable'}, port:stale.address().port}), /feed exited before readiness/);
  } finally {
    await new Promise(resolve => stale.close(resolve));
  }
});
