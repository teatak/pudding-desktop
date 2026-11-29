// Run with source Electron on either OS; only PNGs are generated, no packaging.
// Use the Windows-specific viewport, never the macOS Dock-padded icon.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {app, nativeImage} = require("electron");
const {buildResources, baseLogos, variants, verifyIconFiles, verifyIconBitmap} = require("../packaging/windows-store-icons.cjs");
const root = path.resolve(__dirname, "..");
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const directory = path.join(root, buildResources, "appx");
  fs.mkdirSync(directory, {recursive: true});
  for (const name of baseLogos) fs.copyFileSync(path.join(root, "packaging", "appx", name), path.join(directory, name));
  const source = nativeImage.createFromPath(path.join(root, "assets", "windows", "AppIcon.png"));
  assert.equal(source.isEmpty(), false, "brand icon is missing");
  assert.deepEqual(source.getSize(), {width: 1024, height: 1024});
  verifyIconBitmap(source.toBitmap(), 1024, "Windows app icon");
  for (const {size, name} of variants()) {
    const image = source.resize({width: size, height: size, quality: "best"});
    const bitmap = image.toBitmap();
    verifyIconBitmap(bitmap, size, name);
    fs.writeFileSync(path.join(directory, name), image.toPNG());
  }
  verifyIconFiles(directory);
  console.log(`PASS ${variants().length} Store icon variants: Windows 94% visible extent, centered, transparent corners`);
  app.quit();
}).catch(error => { console.error(error); app.exit(1); });
