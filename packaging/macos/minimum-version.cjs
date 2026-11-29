const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');

const minimumVersions = Object.freeze({arm64: '14.0', x64: '15.5'});
function minimumVersion(arch) {
  if (!Object.hasOwn(minimumVersions, arch)) throw new Error(`unsupported macOS architecture: ${arch}`);
  return minimumVersions[arch];
}

function versionParts(value) {
  if (!/^\d+\.\d+(?:\.\d+)?$/.test(value)) throw new Error(`invalid macOS version: ${value}`);
  const parts = value.split('.').map(Number);
  return [parts[0], parts[1], parts[2] || 0];
}
function newerThan(actual, supported) {
  const a = versionParts(actual), b = versionParts(supported);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// Read load commands, not SDK versions or the bundle's declarative plist.
// Each architecture in a universal Mach-O is checked independently.
function deploymentVersions(loadCommands) {
  const versions = [];
  for (const block of loadCommands.split(/Load command \d+/).slice(1)) {
    if (/\bcmd LC_BUILD_VERSION\b/.test(block)) {
      const platform = block.match(/\bplatform\s+(\S+)/)?.[1];
      if (platform !== '1' && platform !== 'MACOS') throw new Error(`non-macOS Mach-O platform: ${platform}`);
      const version = block.match(/\bminos\s+([\d.]+)/)?.[1];
      versionParts(version);
      versions.push(version);
    } else if (/\bcmd LC_VERSION_MIN_MACOSX\b/.test(block)) {
      const version = block.match(/\bversion\s+([\d.]+)/)?.[1];
      versionParts(version);
      versions.push(version);
    }
  }
  if (!versions.length) throw new Error('Mach-O has no macOS deployment target');
  return versions;
}

const machOMagic = new Set(['feedface', 'cefaedfe', 'feedfacf', 'cffaedfe', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca']);
function isMachO(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const magic = Buffer.alloc(4);
    return fs.readSync(fd, magic, 0, 4, 0) === 4 && machOMagic.has(magic.toString('hex'));
  } finally { fs.closeSync(fd); }
}

// -m keeps Electron's "Helper (Renderer)" filename from being parsed as an
// archive(member) expression by otool.
function verifyMinimumVersions(root, supported, readCommands = file => execFileSync('otool', ['-m', '-arch', 'all', '-l', file], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024})) {
  versionParts(supported);
  const pending = [root], checked = [];
  while (pending.length) {
    const file = pending.pop(), stat = fs.lstatSync(file);
    // Framework aliases are inspected through their real directory entries.
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(file)) pending.push(path.join(file, entry));
    } else if (stat.isFile() && isMachO(file)) {
      const versions = deploymentVersions(readCommands(file));
      for (const version of versions) {
        if (newerThan(version, supported)) throw new Error(`${file} requires macOS ${version}, above declared minimum ${supported}`);
      }
      checked.push({file, versions});
    }
  }
  if (!checked.length) throw new Error(`no Mach-O binaries found in ${root}`);
  return checked;
}

module.exports = {minimumVersion, deploymentVersions, verifyMinimumVersions};
