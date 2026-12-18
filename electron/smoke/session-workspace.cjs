const fs = require('node:fs');
const path = require('node:path');

// Seed a projectless Code workspace in the disposable daemon home. A CLI's
// working directory alone does not grant access through the project APIs.
module.exports = function prepareCodeWorkspace(home, sessionID) {
  const workspace = path.join(home, 'workspaces', sessionID);
  const metadata = path.join(home, 'data', 'workspace-meta', sessionID);
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  fs.mkdirSync(metadata, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(metadata, 'code'), '', { mode: 0o600 });
  return workspace;
};
