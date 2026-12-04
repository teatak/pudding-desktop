const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");

const imageTypes = new Map(Object.entries({
  ".avif": "image/avif", ".gif": "image/gif", ".jpeg": "image/jpeg", ".jpg": "image/jpeg",
  ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp",
}));
const maxImageBytes = 25 * 1024 * 1024;

// Resolve the clicked link independently of the path requested by the renderer.
// Chat-relative links use the single current, non-temporary workspace root.
async function readLocalImageForPreview({ path: reference, resolvedPath }, listRoots) {
  const invalid = /^(?:[\\/]{2}|[a-z]:(?![\\/]))|[\u0000-\u001f\u007f]/i;
  if (typeof reference !== "string" || !reference || invalid.test(reference) ||
      typeof resolvedPath !== "string" || !path.isAbsolute(resolvedPath) || invalid.test(resolvedPath)) {
    return { ok: false, reason: "denied" };
  }
  try {
    let filename = reference;
    if (!path.isAbsolute(filename)) {
      const roots = (await listRoots()).filter(root => !root.temporary);
      if (roots.length !== 1) return { ok: false, reason: "denied" };
      filename = path.resolve(roots[0].path, reference);
    }
    if (path.relative(filename, resolvedPath)) return { ok: false, reason: "denied" };
    if (!imageTypes.has(path.extname(filename).toLowerCase())) return { ok: false, reason: "unsupported" };
    const target = await fs.realpath(filename);
    const type = imageTypes.get(path.extname(target).toLowerCase());
    const before = await fs.stat(target, { bigint: true });
    if (!type || !before.isFile()) return { ok: false, reason: "unsupported" };
    if (before.size > maxImageBytes) return { ok: false, reason: "too_large" };
    if (await fs.realpath(filename) !== target) return { ok: false, reason: "changed" };
    const file = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    try {
      const current = await file.stat({ bigint: true });
      if (!current.isFile() || current.dev !== before.dev || current.ino !== before.ino) return { ok: false, reason: "changed" };
      if (current.size > maxImageBytes) return { ok: false, reason: "too_large" };
      const bytes = new ArrayBuffer(Number(current.size));
      const buffer = new Uint8Array(bytes);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) return { ok: false, reason: "changed" };
        offset += bytesRead;
      }
      return { ok: true, bytes, type, name: path.basename(target) };
    } finally {
      await file.close();
    }
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return { ok: false, reason: "not_found" };
    if (["EACCES", "EPERM"].includes(error.code)) return { ok: false, reason: "denied" };
    if (error.code === "ELOOP") return { ok: false, reason: "changed" };
    throw error;
  }
}

module.exports = { readLocalImageForPreview };
