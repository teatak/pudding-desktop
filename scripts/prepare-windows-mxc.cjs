// Only the native V1 ABI and its license ship with puddingd. Never install
// the Node bindings, run package scripts or fetch code at application startup.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const version = "1.2.0";
const archiveSHA512 = "8WxW0V+vEEMhINVF5/qxKqIwSPk97QoqMRYHiFfTDp5MiFG1RUVPufFpik1elGchxxZQpYKe+8gqz2l8ZDTdAg==";
const dllSHA256 = {
  x64: "35f0f151b90c53b5a64bf250c7449b6691bcb3c77ccf879fba828f2a9aae65c8",
  arm64: "4d524a65dc756edcbada1907c634d6065af00fbb280aaf89465665ad40c855b5",
};

function filesFor(arch) {
  assert.ok(Object.hasOwn(dllSHA256, arch), `unsupported Windows MXC architecture: ${arch}`);
  return [
    [`package/bin/${arch}/mxc_ffi.dll`, "mxc_ffi.dll", dllSHA256[arch]],
    ["package/LICENSE.md", "mxc.LICENSE", "d9a1b1e30d633d5732ea18e3cba9538d293ebc53e1a9e4e96ab739e0c5c4f1cb"],
  ];
}

function verified(directory, arch) {
  return filesFor(arch).every(([, name, digest]) => {
    const target = path.join(directory, name);
    return fs.existsSync(target) && createHash("sha256").update(fs.readFileSync(target)).digest("hex") === digest;
  });
}

function prepare(directory, arch) {
  if (verified(directory, arch)) return;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-mxc-sdk-"));
  try {
    const args = ["pack", "--ignore-scripts", "--loglevel=error", "--prefer-offline", `@microsoft/mxc-sdk@${version}`];
    if (process.platform === "win32") {
      const npm = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
      execFileSync(process.execPath, [npm, ...args], {cwd});
    } else {
      execFileSync("npm", args, {cwd});
    }
    const archive = path.join(cwd, `microsoft-mxc-sdk-${version}.tgz`);
    assert.equal(createHash("sha512").update(fs.readFileSync(archive)).digest("base64"), archiveSHA512, "MXC SDK integrity");
    fs.mkdirSync(directory, {recursive: true});
    for (const [member, name, digest] of filesFor(arch)) {
      const data = execFileSync("tar", ["-xOf", archive, member], {cwd, maxBuffer: 16 * 1024 * 1024});
      assert.equal(createHash("sha256").update(data).digest("hex"), digest, name);
      fs.writeFileSync(path.join(directory, name), data);
    }
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
}

if (require.main === module) prepare(process.argv[2], process.argv[3] || process.arch);
module.exports = {version, prepare, verified};
