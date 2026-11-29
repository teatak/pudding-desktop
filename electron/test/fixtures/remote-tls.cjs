const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

// Uses the project's Go toolchain to avoid OS-specific certificate commands.
// Trust is supplied only to test clients; generated keys live in temporary data.
function createTestTLS(root) {
  const directory = path.join(root, "tls");
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  execFileSync("go", ["run", path.join(__dirname, "remote-tls", "generate.go"), directory], { stdio: "pipe" });
  return { certPath: path.join(directory, "localhost.pem"), keyPath: path.join(directory, "localhost-key.pem") };
}
module.exports = { createTestTLS };
