const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const buildResources = "dist/windows-store-resources";
const sizes = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256];
const forms = ["", "_altform-unplated", "_altform-lightunplated"];
const baseLogos = ["StoreLogo.png", "Square44x44Logo.png", "Square150x150Logo.png", "Wide310x150Logo.png"];
function variants() {
  return sizes.flatMap(size => forms.map(form => ({size, name: `Square44x44Logo.targetsize-${size}${form}.png`})))
    .concat([44, 88, 176].map((size, index) => ({size, name: `Square44x44Logo.scale-${[100, 200, 400][index]}.png`})))
    .concat([150, 300, 600].map((size, index) => ({size, name: `Square150x150Logo.scale-${[100, 200, 400][index]}.png`})));
}
function verifyIconFiles(directory) {
  for (const logo of baseLogos) assert.ok(fs.statSync(path.join(directory, logo)).size > 0, logo);
  for (const {size, name} of variants()) {
    const bytes = fs.readFileSync(path.join(directory, name));
    assert.ok(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), `invalid PNG: ${name}`);
    assert.equal(bytes.toString("ascii", 12, 16), "IHDR", name);
    assert.equal(bytes.readUInt32BE(16), size, `icon width: ${name}`);
    assert.equal(bytes.readUInt32BE(20), size, `icon height: ${name}`);
    assert.equal(bytes[25], 6, `icon must have RGBA transparency: ${name}`);
  }
}
function verifyIconIndex(xml) {
  for (const {name} of variants()) assert.ok(xml.includes(name), `PRI omits icon variant: ${name}`);
}
// NativeImage bitmaps are BGRA; alpha is the fourth byte on both platforms.
function verifyIconBitmap(bitmap, size, name) {
  assert.equal(bitmap.length, size * size * 4, `icon bitmap size: ${name}`);
  for (const offset of [3, size * 4 - 1, (size - 1) * size * 4 + 3, size * size * 4 - 1]) {
    // Chromium's high-quality resampler can leave 1/255 alpha at a corner.
    assert.ok(bitmap[offset] <= 1, `icon corner must remain transparent: ${name}`);
  }
  let left = size, top = size, right = -1, bottom = -1;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (bitmap[(y * size + x) * 4 + 3] < 128) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const expected = size * 824 / 876;
  // Allow antialiasing/pixel rounding, but reject macOS's ~80% safe area.
  for (const extent of [right - left + 1, bottom - top + 1]) {
    assert.ok(Math.abs(extent - expected) <= 1.5, `icon visible extent must be ~94%: ${name} (${extent}/${size})`);
  }
  assert.ok(Math.abs(left - (size - 1 - right)) <= 1 && Math.abs(top - (size - 1 - bottom)) <= 1, `icon must be centered: ${name}`);
}
module.exports = {buildResources, baseLogos, variants, verifyIconFiles, verifyIconIndex, verifyIconBitmap};
