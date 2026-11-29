// Compile the same product UI fixture once, then run it in native Electron.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");
const fixture = require("../electron/smoke/command-shell-notice-fixture.cjs");
const root = path.resolve(__dirname, "..");
const webSource = path.join(root, "web/src").replaceAll("\\", "/");
const identityFiles = [
  "electron/smoke/command-shell-notice-fixture.cjs",
  "web/src/components/CommandShellNotice.tsx", "web/src/components/Composer.tsx",
  "web/src/components/transcript/CodeToolDetails.tsx", "web/src/components/transcript/TurnParts.tsx",
  "web/src/components/transcript/useTranscriptData.ts", "web/src/hooks/useCommandShellStatus.ts",
  "web/src/lib/commandShell.ts", "web/src/state/commandShellStore.ts", "web/contracts/api.ts",
];
async function main() {
  const outDir = path.resolve(process.argv[2] || path.join(root, "dist/qa/command-shell"));
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pudding-shell-entry-")));
  try {
    fs.symlinkSync(path.join(root, "web/node_modules"), path.join(temporary, "node_modules"), "junction");
    const input = path.join(temporary, "index.html");
    fs.writeFileSync(input, '<!doctype html><html><head><meta charset="UTF-8"></head><body><div id="root"></div><script type="module" src="/__shell.js"></script></body></html>');
    const { build } = await import(pathToFileURL(path.join(root, "web/node_modules/vite/dist/node/index.js")));
    await build({ root: temporary, configFile: path.join(root, "web/vite.config.ts"), base: "./", publicDir: false, logLevel: "warn",
      build: { outDir, emptyOutDir: false, rollupOptions: { input } },
      plugins: [{ name: "command-shell-fixture", enforce: "pre",
        resolveId: id => id === "/__shell.js" ? "\0shell-fixture"
          : id.startsWith("/src/") ? webSource + id.slice(4) : undefined,
        load: id => id === "\0shell-fixture" ? fixture
          : id === webSource + "/styles.css" ? fs.readFileSync(id, "utf8") + '\n@source "' + webSource + '";\n' : undefined,
      }],
    });
    fs.writeFileSync(path.join(outDir, "fixture-identity.json"), JSON.stringify(identityFiles.map(file => ({
      file, sha256: crypto.createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex"),
    })), null, 2));
    console.log("Command shell fixture: " + outDir);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
