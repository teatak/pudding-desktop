const fs = require("node:fs");
const path = require("node:path");
const { spawnDetached } = require("./system-terminal.cjs");

const powerShellInstallGuideURL = "https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows";
const wingetInstallArgs = ["install", "--id", "Microsoft.PowerShell", "--exact", "--source", "winget"];

// winget.exe is an App Execution Alias. stat and existsSync cannot open that
// reparse point (EACCES), so they report it missing; lstat reads the alias.
function aliasExists(file) {
  try {
    fs.lstatSync(file);
    return true;
  } catch {
    return false;
  }
}

// winget runs in a visible console so the user sees progress, any license
// prompt and the UAC request, and can close the window to cancel. Pudding
// accepts nothing on the user's behalf. Without winget the official guide opens.
function createPowerShellInstaller({ env = process.env, fileExists = aliasExists, openExternal, platform = process.platform, spawn }) {
  return async function installPowerShell() {
    if (platform !== "win32") return false;
    const winget = env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, "Microsoft", "WindowsApps", "winget.exe") : "";
    if (winget && fileExists(winget)) {
      // Run the alias that was found; PATH may not include WindowsApps.
      return await spawnDetached(spawn, env.ComSpec || "cmd.exe", ["/d", "/k", winget, ...wingetInstallArgs]) ? { method: "winget" } : false;
    }
    await openExternal(powerShellInstallGuideURL);
    return { method: "guide" };
  };
}

module.exports = { createPowerShellInstaller, powerShellInstallGuideURL };
