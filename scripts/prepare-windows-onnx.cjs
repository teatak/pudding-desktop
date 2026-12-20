// Use the matching CPU libraries from one Sherpa build. A mismatched ORT
// can crash the process on the very first Silero inference.
const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const version = "1.24.4";
const sherpaVersion = "1.13.3";
const releases = {
  x64: {
    archive: "ea7def7f3058ae8761311e02c236e5f1625f773389b35b16ac2482d8104c8f18",
    ort: "756c938b0f2d14c45c7ad469c6429041d7e905ee6c6ad6049aa67ce937567e97",
    sherpa: "f59c9bd62354daf198f9a464d3447e63940b88d75bb18547e37cc7638781533f",
  },
  arm64: {
    archive: "9717b404fc2f5727506cea9c8a84eae798e8fedcc48dae4918dda942f61dd20e",
    ort: "2a077732becc0e2a0f27897a67c63481998577aaf18c0744af05c2a02e9cd523",
    sherpa: "37233d5d4214ca3f6ba2c7b90fbf8b040ed406cc9b09b762f6bf7721bb89a9f6",
  },
};
const runtimeSource = "https://raw.githubusercontent.com/microsoft/onnxruntime/v" + version;
const licenses = {
  "onnxruntime.LICENSE": [runtimeSource + "/LICENSE", "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"],
  "onnxruntime.ThirdPartyNotices.txt": [runtimeSource + "/ThirdPartyNotices.txt", "0e07b95f3a8d6230037707c5c4a2b554d12c4cb67369669ac255635528ffcee2"],
  "sherpa-onnx.LICENSE": ["https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/v" + sherpaVersion + "/LICENSE", "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30"],
};
const libraries = {"onnxruntime.dll": "ort", "sherpa-onnx-c-api.dll": "sherpa"};
const files = [...Object.keys(libraries), ...Object.keys(licenses)];
const digest = data => createHash("sha256").update(data).digest("hex");

function verified(directory, arch) {
  assert.ok(Object.hasOwn(releases, arch), "unsupported Windows audio architecture: " + arch);
  return files.every(name => {
    const file = path.join(directory, name);
    const hash = licenses[name]?.[1] || releases[arch][libraries[name]];
    return fs.existsSync(file) && digest(fs.readFileSync(file)) === hash;
  });
}

function prepare(directory, arch) {
  if (verified(directory, arch)) return;
  const base = `sherpa-onnx-v${sherpaVersion}-win-${arch}-shared-MT-Release-no-tts-lib`;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-onnx-"));
  const system = tool => process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", tool + ".exe") : tool;
  const download = (url, name, hash) => {
    const file = path.join(cwd, name);
    execFileSync(system("curl"), ["--fail", "--location", "--silent", "--show-error", "--retry", "2", "--output", file, url], {cwd});
    assert.equal(digest(fs.readFileSync(file)), hash, name);
    return file;
  };
  try {
    const archive = download(`https://github.com/k2-fsa/sherpa-onnx/releases/download/v${sherpaVersion}/${base}.tar.bz2`,
      base + ".tar.bz2", releases[arch].archive);
    for (const [name, key] of Object.entries(libraries)) {
      const data = execFileSync(system("tar"), ["-xOf", archive, base + "/lib/" + name], {cwd, maxBuffer: 32 * 1024 * 1024});
      assert.equal(digest(data), releases[arch][key], name);
      fs.writeFileSync(path.join(cwd, name), data);
    }
    for (const [name, [url, hash]] of Object.entries(licenses)) download(url, name, hash);
    fs.mkdirSync(directory, {recursive: true});
    for (const name of files) fs.copyFileSync(path.join(cwd, name), path.join(directory, name));
  } finally {
    fs.rmSync(cwd, {recursive: true, force: true});
  }
}

if (require.main === module) prepare(process.argv[2], process.argv[3] || process.arch);
module.exports = {version, sherpaVersion, files, prepare, verified};
