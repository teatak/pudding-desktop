const fs = require("node:fs/promises");
const path = require("node:path");

function childPath(root, name) {
  const rel = path.relative(root, name);
  return rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? rel : undefined;
}

// Resolve a missing link against this session's recorded moves. The caller
// still checks either the original click or the browser's file permission.
async function resolveLinkedFile(filename, getTree) {
  try {
    return { filename, target: await fs.realpath(filename) };
  } catch (error) {
    if (error.code !== "ENOENT" || !getTree) throw error;
    const links = (await getTree()).workspaceLinks;
    if (!links) throw error;
    for (const [old, prefix] of Object.entries(links.previousPaths)) {
      const rel = childPath(old, filename);
      if (!rel) continue;
      const moved = path.join(links.root, prefix, rel);
      const target = await fs.realpath(moved);
      if (!childPath(links.root, target)) throw Object.assign(new Error("outside session workspace"), { code: "EACCES" });
      return { filename: moved, target };
    }
    throw error;
  }
}

module.exports = { childPath, resolveLinkedFile };
