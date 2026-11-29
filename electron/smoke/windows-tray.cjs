const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');

// Runs the real main.cjs in source Electron. Unsigned packaged builds can be
// blocked by Smart App Control, so this is the repeatable tray check.
module.exports = async ({ api, js, waitFor, check, screenshot, window, reportDir, sessionID }) => {
  await waitFor(() => window.isVisible(), 'visible main window');
  // The caption close button and Alt+F4 both deliver WM_CLOSE to this HWND.
  const hwnd = window.getNativeWindowHandle().readBigUInt64LE(0);
  await promisify(execFile)('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'
Add-Type -Namespace PuddingSmoke -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);'
if (-not [PuddingSmoke.User32]::PostMessageW([IntPtr]::new(${hwnd}), 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)) { throw 'WM_CLOSE was not posted' }`]);
  await waitFor(() => !window.isVisible(), 'closed window hides to the tray');
  assert.equal(window.isDestroyed(), false, 'closing must hide, not destroy, the main window');
  await api(`/sessions/${sessionID}`);
  assert.doesNotMatch(fs.readFileSync(path.join(reportDir, 'electron.log'), 'utf8'), /tray icon not found/);
  check('window close keeps Pudding and its daemon running with a tray icon');

  // A second launch hands over to the running instance and exits.
  const second = spawn(process.execPath, [path.join(__dirname, '..', 'main.cjs')], { env: process.env, stdio: 'ignore' });
  assert.equal(await new Promise((resolve, reject) => { second.once('error', reject); second.once('exit', resolve); }), 0);
  await waitFor(() => window.isVisible(), 'second launch restores the window');
  await waitFor(() => js("document.visibilityState === 'visible'"), 'restored renderer is visible');
  await screenshot('windows-tray-restored');
  check('launching Pudding again restores the window from the tray');
};
