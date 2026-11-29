const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {windowsIconSVG} = require("../../scripts/render-windows-icon.cjs");
const {verifyIconBitmap} = require("../../packaging/windows-store-icons.cjs");
const root = path.resolve(__dirname, "../..");

test("Windows icon changes only the canonical viewport, not the Mac artwork", () => {
  const mac = fs.readFileSync(path.join(root, "assets/macos/AppIcon.svg"), "utf8");
  const windows = fs.readFileSync(path.join(root, "assets/windows/AppIcon.svg"), "utf8");
  assert.equal(windows, windowsIconSVG(mac), "regenerate Windows assets after changing the canonical artwork");
  assert.equal(windows.replace('viewBox="74 74 876 876"', 'viewBox="0 0 1024 1024"'), mac);
  assert.throws(() => windowsIconSVG('<svg viewBox="0 0 512 512"/>'), /unexpected canonical icon viewport/);
  const png = fs.readFileSync(path.join(root, "assets/windows/AppIcon.png"));
  assert.equal(png.readUInt32BE(16), 1024);
  assert.equal(png.readUInt32BE(20), 1024);
  assert.equal(png[25], 6, "Windows icon must retain an alpha channel");
});

function bitmap(size, padding) {
  const bytes = Buffer.alloc(size * size * 4);
  for (let y = padding; y < size - padding; y++) for (let x = padding; x < size - padding; x++) {
    bytes[(y * size + x) * 4 + 3] = 255;
  }
  return bytes;
}

test("Windows visible-size gate accepts pixel rounding at every supported size", () => {
  for (const size of [16, 20, 24, 30, 32, 36, 40, 44, 48, 60, 64, 72, 80, 88, 96, 150, 176, 256, 300, 600, 1024]) {
    verifyIconBitmap(bitmap(size, Math.max(1, Math.round(size * 26 / 876))), size, `${size}px`);
  }
});

test("Windows visible-size gate rejects Mac padding, clipping and blank images", () => {
  for (const size of [32, 44, 48, 256, 1024]) {
    assert.throws(() => verifyIconBitmap(bitmap(size, Math.round(size * 100 / 1024)), size, "Mac padding"), /visible extent/);
    assert.throws(() => verifyIconBitmap(bitmap(size, 0), size, "clipped"), /transparent/);
    assert.throws(() => verifyIconBitmap(Buffer.alloc(size * size * 4), size, "blank"), /visible extent/);
  }
  assert.throws(() => verifyIconBitmap(Buffer.alloc(3), 32, "invalid"), /bitmap size/);
});
