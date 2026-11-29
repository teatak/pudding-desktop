// Reuse the canonical vector artwork, but remove the macOS Dock safe area.
// This changes only the viewport: the mark, plate and gradients stay identical.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");

function windowsIconSVG(source) {
  assert.ok(source.includes('viewBox="0 0 1024 1024"'), "unexpected canonical icon viewport");
  // The plate spans [100, 924]. 824 / 876 = 94.06% visible width, centered.
  return source.replace('viewBox="0 0 1024 1024"', 'viewBox="74 74 876 876"');
}

function renderWindowsIcon(root = path.resolve(__dirname, "..")) {
  const svg = windowsIconSVG(fs.readFileSync(path.join(root, "assets/macos/AppIcon.svg"), "utf8"));
  const directory = path.join(root, "assets/windows");
  fs.mkdirSync(directory, {recursive: true});
  // Set the viewport dimensions on the SVG so non-square Store logos keep
  // preserveAspectRatio's centered square artwork instead of stretching it.
  const render = (width, height) => execFileSync("rsvg-convert", [], {
    input: svg.replace("<svg ", `<svg width="${width}" height="${height}" `),
  });
  fs.writeFileSync(path.join(directory, "AppIcon.svg"), svg);
  fs.writeFileSync(path.join(directory, "AppIcon.png"), render(1024, 1024));
  for (const [name, width, height] of [
    ["StoreLogo.png", 50, 50], ["Square44x44Logo.png", 44, 44],
    ["Square150x150Logo.png", 150, 150], ["Wide310x150Logo.png", 310, 150],
  ]) fs.writeFileSync(path.join(root, "packaging/appx", name), render(width, height));
}

if (require.main === module) renderWindowsIcon();
module.exports = {windowsIconSVG, renderWindowsIcon};
