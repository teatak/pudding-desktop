const { randomUUID } = require("node:crypto");
const { openAsBlob } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { childPath } = require("./local-file-path.cjs");
const fileTypes = require("./local-file-types.json");

// Use Core's current workspace and resolved entry even for a restored tab.
// Only the main process knows which absolute path backs this media URL.
async function openProjectMedia({ sessionID, rootID, path: relative }, requestAPI, media) {
  if (!sessionID || !rootID || !relative || path.isAbsolute(relative)) return { reason: "denied" };
  const base = `/sessions/${encodeURIComponent(sessionID)}/project`;
  const query = new URLSearchParams({ rootID, path: relative });
  try {
    const [{ roots }, entry] = await Promise.all([
      requestAPI(base + "/tree"),
      requestAPI(base + "/entry?" + query),
    ]);
    const root = roots.find(item => item.id === rootID);
    if (!root || entry.rootID !== rootID) return { reason: "denied" };
    if (entry.type !== "file") return { reason: "unavailable" };
    const directory = await fs.realpath(root.path);
    const target = await fs.realpath(path.join(directory, entry.path));
    if (!childPath(directory, target)) return { reason: "denied" };
    const ext = path.extname(target).slice(1).toLowerCase();
    if (!Object.hasOwn(fileTypes.media, ext) || !(await fs.stat(target)).isFile()) return { reason: "unsupported" };
    return { src: await media.add(target, fileTypes.media[ext]) };
  } catch (error) {
    if ([400, 403].includes(error.status) || ["EACCES", "EPERM"].includes(error.code)) return { reason: "denied" };
    if (error.status === 404 || ["ENOENT", "ENOTDIR"].includes(error.code)) return { reason: "unavailable" };
    if (error.status === 415) return { reason: "unsupported" };
    throw error;
  }
}

// A URL only names one authorized file-backed Blob.
// It never contains a disk path or grants access to sibling files.
function createLocalMedia() {
  const files = new Map();
  return {
    async add(target, type) {
      const blob = await openAsBlob(target, { type });
      const url = "pudding-media://preview/" + randomUUID();
      files.set(url, blob);
      return url;
    },
    remove(url) { files.delete(url); },
    clear() { files.clear(); },
    handle(request) {
      const file = files.get(request.url);
      if (!file || request.method !== "GET") return new Response(null, { status: 404 });
      const headers = {
        "Content-Type": file.type, "Accept-Ranges": "bytes", "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
      };
      const range = request.headers.get("range");
      if (!range) return new Response(file, { headers: { ...headers, "Content-Length": String(file.size) } });
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const [, first, last] = match || [];
      const start = first ? Number(first) : Math.max(0, file.size - Number(last));
      const end = first && last ? Math.min(file.size, Number(last) + 1) : file.size;
      if ((!first && !last) || start >= end) {
        return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + file.size } });
      }
      headers["Content-Range"] = "bytes " + start + "-" + (end - 1) + "/" + file.size;
      headers["Content-Length"] = String(end - start);
      return new Response(file.slice(start, end), { status: 206, headers });
    },
  };
}

module.exports = { createLocalMedia, openProjectMedia };
