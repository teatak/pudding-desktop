const fs = require("node:fs");
const path = require("node:path");

// Build purpose is independent of stable/preview update channels and packaging.
// Packaging and runtime consume this one identity definition.
function buildProfile(channel) {
  if (channel !== "dev" && channel !== "release") throw new Error("puddingBuildChannel must be dev or release");
  const release = channel === "release";
  return Object.freeze({channel, release, name: release ? "Pudding" : "Pudding Dev",
    appId: release ? "com.teatak.pudding" : "com.teatak.pudding.dev",
    homeName: release ? ".pudding" : ".pudding-dev", port: release ? 9669 : 9679,
    protocol: release ? "pudding" : "pudding-dev", output: release ? "dist/windows" : "dist/windows-dev"});
}

function canonicalPath(value) {
  let current = path.resolve(value);
  const suffix = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(current), ...suffix); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      suffix.unshift(path.basename(current)); current = parent;
    }
  }
}

function overlaps(a, b, platform) {
  const normalize = value => platform === "win32" ? canonicalPath(value).toLowerCase() : canonicalPath(value);
  const left = normalize(a), right = normalize(b);
  const inside = (parent, child) => { const relative = path.relative(parent, child); return !relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`)); };
  return inside(left, right) || inside(right, left);
}

function resolveRuntimeProfile({isPackaged, metadata, env, homeDir, appDataDir, platform = process.platform}) {
  const profile = buildProfile(isPackaged ? metadata.puddingBuildChannel : "dev");
  const home = path.resolve(String(env.PUDDING_HOME || "").trim() || path.join(homeDir, profile.homeName));
  const userData = path.resolve(String(env.PUDDING_ELECTRON_USER_DATA_DIR || "").trim() || path.join(appDataDir, profile.name));
  const daemonAddr = String(env.PUDDING_DAEMON_ADDR || `127.0.0.1:${profile.port}`).trim();
  const apiBase = String(env.PUDDING_API_BASE || `http://${daemonAddr}`).trim().replace(/\/+$/, "");
  if (!profile.release) {
    for (const selected of [home, userData]) {
      for (const protectedPath of [path.join(homeDir, ".pudding"), path.join(appDataDir, "Pudding")]) {
        if (overlaps(selected, protectedPath, platform)) throw new Error("Development builds cannot use the Pudding release data directory. Remove the data-directory override or choose a separate directory.");
      }
    }
    if (new URL(`http://${daemonAddr}`).port === "9669" || new URL(apiBase).port === "9669") {
      throw new Error("Development builds cannot connect to the Pudding release daemon on port 9669. Use port 9679 or an isolated test port.");
    }
  }
  return Object.freeze({...profile, home, userData, daemonAddr, apiBase});
}

module.exports = {buildProfile, resolveRuntimeProfile};
