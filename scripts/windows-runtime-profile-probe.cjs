// Run with the packaged executable in ELECTRON_RUN_AS_NODE mode. Read only:
// inspect the actual ASAR's defaults without starting against any user data.
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
assert.equal(process.platform, "win32");
const appDir = path.resolve(process.argv[2]);
const asar = path.join(appDir, "resources", "app.asar");
const metadata = require(path.join(asar, "package.json"));
const {resolveRuntimeProfile} = require(path.join(asar, "electron", "runtime-profile.cjs"));
const profile = resolveRuntimeProfile({isPackaged: true, metadata, env: {}, homeDir: os.homedir(), appDataDir: process.env.APPDATA});
const release = metadata.puddingBuildChannel === "release";
assert.equal(profile.home, path.join(os.homedir(), release ? ".pudding" : ".pudding-dev"));
assert.equal(profile.userData, path.join(process.env.APPDATA, release ? "Pudding" : "Pudding Dev"));
assert.equal(profile.port, release ? 9669 : 9679);
assert.equal(profile.protocol, release ? "pudding" : "pudding-dev");
console.log(`PASS actual ASAR ${profile.channel} defaults: home, cache, daemon port and protocol (read-only)`);
