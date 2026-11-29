const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {Arch} = require("builder-util");
const {getWindowsKitsBundle} = require("app-builder-lib/out/toolsets/windows.js");
const {verifyIconFiles, verifyIconIndex} = require("../packaging/windows-store-icons.cjs");

async function main() {
  const [directory, arch] = process.argv.slice(2);
  assert.equal(process.platform, "win32");
  assert.ok(directory && ["x64", "arm64"].includes(arch), "pass extracted AppX directory and architecture");
  verifyIconFiles(path.join(directory, "assets"));
  const tools = await getWindowsKitsBundle({arch: Arch[arch]});
  const indexes = fs.readdirSync(directory).filter(name => /^resources(?:\.[A-Za-z0-9_-]+)*\.pri$/.test(name));
  assert.ok(indexes.includes("resources.pri"), "main PRI missing");
  const xml = indexes.map(name => {
    const dump = path.join(directory, `${name}.xml`);
    const args = ["dump", "/if", path.join(directory, name), "/of", dump, "/dt", "detailed", "/o"];
    if (name !== "resources.pri") args.push("/es", path.join(directory, "resources.pri"));
    execFileSync(path.join(tools.kit, "makepri.exe"), args, {stdio: "inherit"});
    const bytes = fs.readFileSync(dump);
    return bytes[0] === 255 && bytes[1] === 254 ? bytes.toString("utf16le") : bytes.toString("utf8");
  }).join("\n");
  verifyIconIndex(xml);
  console.log(`PASS ${arch} actual AppX icons and PRI variants`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
