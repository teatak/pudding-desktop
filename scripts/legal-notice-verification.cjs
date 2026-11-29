const fs = require("node:fs");
const path = require("node:path");

function verifyLegalNotices(bundlePath, label, sourceLicensePath) {
  const legalPath = path.join(bundlePath, "Contents", "Resources", "legal");
  const expectedLicense = fs.readFileSync(sourceLicensePath);
  if (!expectedLicense.toString("utf8").trim()) {
    throw new Error("source application license is empty");
  }
  const bundledLicensePath = path.join(legalPath, "PUDDING-LICENSE.txt");
  if (!fs.statSync(bundledLicensePath, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`${label} is missing a complete legal notice: PUDDING-LICENSE.txt`);
  }
  if (!fs.readFileSync(bundledLicensePath).equals(expectedLicense)) {
    throw new Error(`${label} application license does not match the source LICENSE`);
  }

  for (const fileName of ["THIRD_PARTY_NOTICES.txt", "LICENSES.chromium.html"]) {
    const filePath = path.join(legalPath, fileName);
    const stat = fs.statSync(filePath, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size < 10_000) {
      throw new Error(`${label} is missing a complete legal notice: ${fileName}`);
    }
  }

  const notices = fs.readFileSync(path.join(legalPath, "THIRD_PARTY_NOTICES.txt"), "utf8");
  for (const component of [
    "Electron",
    "Pudding Core",
    "ONNX Runtime",
    "PortAudio",
    "WebRTC Audio Processing",
    "Abseil C++",
    "github.com/teatak/seg",
    "shadcn",
  ]) {
    if (!notices.includes(component)) {
      throw new Error(`${label} third-party notices do not include ${component}`);
    }
  }
}

module.exports = { verifyLegalNotices };
