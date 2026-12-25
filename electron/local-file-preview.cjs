const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { resolveLinkedFile } = require("./local-file-path.cjs");
const fileTypes = require("./local-file-types.json");

const nonTextExtensions = new Set([
  ".avif", ".gif", ".htm", ".html", ".jpeg", ".jpg", ".pdf", ".png", ".svg", ".webp",
]);
const maxTextBytes = 2 * 1024 * 1024;
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

// Resolve the clicked link independently of the path requested by the renderer.
// Chat-relative links use the single current, non-temporary workspace root.
async function readLocalFileForPreview({ path: reference, resolvedPath }, getTree, media) {
  const invalid = /^(?:[\\/]{2}|[a-z]:(?![\\/]))|[\u0000-\u001f\u007f]/i;
  if (typeof reference !== "string" || !reference || invalid.test(reference) ||
      typeof resolvedPath !== "string" || !path.isAbsolute(resolvedPath) || invalid.test(resolvedPath)) {
    return { ok: false, reason: "denied" };
  }
  try {
    let filename = reference;
    if (!path.isAbsolute(filename)) {
      const roots = (await getTree()).roots.filter(root => !root.temporary);
      if (roots.length !== 1) return { ok: false, reason: "denied" };
      filename = path.resolve(roots[0].path, reference);
    }
    if (path.relative(filename, resolvedPath)) return { ok: false, reason: "denied" };
    if (nonTextExtensions.has(path.extname(filename).toLowerCase())) return { ok: false, reason: "unsupported" };
    const { target, filename: linkedFile } = await resolveLinkedFile(filename, path.isAbsolute(reference) && getTree);
    if (nonTextExtensions.has(path.extname(target).toLowerCase())) return { ok: false, reason: "unsupported" };
    const before = await fs.stat(target, { bigint: true });
    if (!before.isFile()) return { ok: false, reason: "unsupported" };
    if (await fs.realpath(linkedFile) !== target) return { ok: false, reason: "changed" };
    const info = { path: target, size: Number(before.size) };
    const extension = path.extname(target).slice(1).toLowerCase();
    if (Object.hasOwn(fileTypes.media, extension)) {
      const src = await media.add(target, fileTypes.media[extension]);
      return { ok: true, file: { ...info, src } };
    }
    if (fileTypes.system.includes(extension)) return { ok: true, file: info };
    if (before.size > maxTextBytes) return { ok: false, reason: "too_large", file: info };
    const file = await fs.open(target, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
    try {
      const current = await file.stat({ bigint: true });
      if (!current.isFile() || current.dev !== before.dev || current.ino !== before.ino) return { ok: false, reason: "changed" };
      if (current.size > maxTextBytes) return { ok: false, reason: "too_large" };
      const buffer = new Uint8Array(Number(current.size));
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) return { ok: false, reason: "changed" };
        offset += bytesRead;
      }
      if (buffer.includes(0)) return { ok: false, reason: "unsupported", file: info };
      let content;
      try {
        content = utf8Decoder.decode(buffer);
      } catch {
        return { ok: false, reason: "unsupported", file: info };
      }
      return { ok: true, content, name: path.basename(target) };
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

async function openSystemFile(filename, shell) {
  if (typeof filename !== "string" || !path.isAbsolute(filename) ||
      /^[\\/]{2}|[\u0000-\u001f\u007f]/.test(filename)) return false;
  try {
    if (!(await fs.lstat(filename)).isFile()) return false;
    return (await shell.openPath(filename)) === "";
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"].includes(error.code)) return false;
    throw error;
  }
}

module.exports = { readLocalFileForPreview, openSystemFile };
