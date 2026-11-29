const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

// ScreenCaptureKit is exercised with the same bundle identity/background-app
// metadata as production. Never modify or re-sign an existing app or input binary.
function prepareSmokeHelper(binaryPath, workDir, run = execFileSync) {
  assert(binaryPath && fs.statSync(binaryPath).isFile(), 'Computer Use smoke requires an existing Helper executable');
  const executable = path.resolve(binaryPath);
  assert.equal(path.basename(executable), 'PuddingComputerUseHelper');
  const contents = path.dirname(path.dirname(executable));
  if (path.basename(path.dirname(executable)) === 'MacOS'
    && path.basename(contents) === 'Contents'
    && path.dirname(contents).endsWith('.app')
    && fs.existsSync(path.join(contents, 'Info.plist'))) return executable;

  const dir = fs.mkdtempSync(path.join(workDir, 'computer-helper-'));
  const app = path.join(dir, 'Pudding Computer Use.app');
  run('bash', [path.resolve(__dirname, '../packaging/macos/create-computer-use-app.sh'),
    executable, app, 'com.teatak.pudding.computer-use-helper', 'Pudding Computer Use'], {stdio:'pipe'});
  run('codesign', ['--force', '--sign', '-', app], {stdio:'pipe'});
  return path.join(app, 'Contents/MacOS/PuddingComputerUseHelper');
}

module.exports = {prepareSmokeHelper};
