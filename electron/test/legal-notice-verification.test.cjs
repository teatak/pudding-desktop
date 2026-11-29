const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { verifyLegalNotices } = require("../../scripts/legal-notice-verification.cjs");

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-legal-verification-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = path.join(root, "Pudding.app");
  const legal = path.join(app, "Contents", "Resources", "legal");
  const source = path.join(root, "LICENSE");
  fs.mkdirSync(legal, { recursive: true });
  fs.writeFileSync(source, "Pudding Desktop: free use; remaining rights reserved.\n");
  fs.copyFileSync(source, path.join(legal, "PUDDING-LICENSE.txt"));
  fs.writeFileSync(path.join(legal, "THIRD_PARTY_NOTICES.txt"),
    "Electron Pudding Core ONNX Runtime PortAudio WebRTC Audio Processing Abseil C++ github.com/teatak/seg shadcn\n" + "x".repeat(10_000));
  fs.writeFileSync(path.join(legal, "LICENSES.chromium.html"), "x".repeat(10_000));
  return { legal, source, verify: () => verifyLegalNotices(app, "test app", source) };
}

test("accepts a complete short application license matching the release source", (t) => {
  const f = fixture(t);
  assert.doesNotThrow(f.verify);
});

test("rejects a stale bundled license even when it is larger than 10KB", (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.legal, "PUDDING-LICENSE.txt"), "old license\n".repeat(1_000));
  assert.throws(f.verify, /application license does not match the source LICENSE/);
});

test("rejects a missing bundled application license", (t) => {
  const f = fixture(t);
  fs.rmSync(path.join(f.legal, "PUDDING-LICENSE.txt"));
  assert.throws(f.verify, /missing a complete legal notice: PUDDING-LICENSE.txt/);
});

test("rejects empty source and bundled application licenses", (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.source, " \n");
  fs.copyFileSync(f.source, path.join(f.legal, "PUDDING-LICENSE.txt"));
  assert.throws(f.verify, /source application license is empty/);
});

test("continues to reject incomplete third-party notices", (t) => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.legal, "THIRD_PARTY_NOTICES.txt"), "truncated");
  assert.throws(f.verify, /missing a complete legal notice: THIRD_PARTY_NOTICES.txt/);
});

test("requires the bundled core attribution", (t) => {
  const f = fixture(t);
  const p = path.join(f.legal, "THIRD_PARTY_NOTICES.txt");
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("Pudding Core", ""));
  assert.throws(f.verify, /third-party notices do not include Pudding Core/);
});

test("requires shadcn attribution even though its CLI is development-only", (t) => {
  const f = fixture(t);
  const p = path.join(f.legal, "THIRD_PARTY_NOTICES.txt");
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("shadcn", ""));
  assert.throws(f.verify, /third-party notices do not include shadcn/);
});
