import { diffWordsWithSpace, parsePatch, type Change } from "diff";

export type DiffExcerpt = {
  path: string;
  range: string;
  oldValue: string;
  newValue: string;
  originalStartLine: number;
  modifiedStartLine: number;
};

export type UnifiedDiffLine = {
  kind: "context" | "add" | "del" | "meta";
  oldLine: number | null;
  newLine: number | null;
  text: string;
};

export type UnifiedDiffHunk = {
  header: string;
  lines: UnifiedDiffLine[];
};

export type UnifiedDiffFile = {
  path: string;
  oldPath?: string;
  additions: number;
  deletions: number;
  hunks: UnifiedDiffHunk[];
  rawPatch: string;
};

type InlinePart = { text: string; changed: boolean };

// Compare a replacement as a block so an inserted line doesn't shift every
// following comparison. Preserve whitespace and leave the original rows intact.
function splitInlineParts(lines: UnifiedDiffLine[], changes: Change[], result: Map<UnifiedDiffLine, InlinePart[]>) {
  let row = 0;
  for (const change of changes) {
    if (lines[0].kind === "add" ? change.removed : change.added) continue;
    const pieces = change.value.split("\n");
    for (const [index, text] of pieces.entries()) {
      if (index) row++;
      if (!text) continue;
      const line = lines[row];
      const parts = result.get(line) ?? [];
      parts.push({ text, changed: change.added || change.removed });
      result.set(line, parts);
    }
  }
}

export function inlineDiffParts(hunks: UnifiedDiffHunk[]) {
  const result = new Map<UnifiedDiffLine, InlinePart[]>();
  // Keep big patches line-only. Many small rewrites can also be expensive,
  // so bound total edit distance as well as the input size.
  if (hunks.reduce((count, hunk) => count + hunk.lines.length, 0) > 600) return result;
  let charsLeft = 12_000;
  let editsLeft = 512;
  for (const { lines } of hunks) {
    for (let i = 0; i < lines.length;) {
      if (lines[i].kind === "context") {
        i++;
        continue;
      }
      const removed: UnifiedDiffLine[] = [], added: UnifiedDiffLine[] = [];
      let size = 0;
      while (i < lines.length && lines[i].kind !== "context") {
        const line = lines[i++];
        // A missing-final-newline marker belongs to neither side.
        if (line.kind === "meta") continue;
        size += line.text.length + 1;
        (line.kind === "del" ? removed : added).push(line);
      }
      if (!removed.length || !added.length || size > 4096) continue;
      charsLeft -= size;
      if (charsLeft < 0 || editsLeft <= 0) return result;
      const maxEditLength = Math.min(editsLeft, 128);
      const changes = diffWordsWithSpace(
        removed.map(line => line.text).join("\n"),
        added.map(line => line.text).join("\n"),
        { maxEditLength },
      );
      if (!changes) {
        editsLeft -= maxEditLength;
        continue;
      }
      for (const change of changes) {
        if (change.added || change.removed) editsLeft -= change.count;
      }
      splitInlineParts(removed, changes, result);
      splitInlineParts(added, changes, result);
    }
  }
  return result;
}

const gitEscapes: Record<string, string> = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r", '"': '"', "\\": "\\" };

function unquoteGitPath(name: string) {
  if (!name.startsWith('"') || !name.endsWith('"')) return name;
  // Git quotes UTF-8 bytes individually. Decode each run together.
  return name.slice(1, -1).replace(/(?:\\[0-3][0-7]{2})+|\\[abtnvfr"\\]/g, escape => {
    if (escape.length === 2) return gitEscapes[escape[1]];
    const bytes = escape.slice(1).split("\\").map(octal => parseInt(octal, 8));
    return new TextDecoder().decode(new Uint8Array(bytes));
  });
}

function parseFiles(source: string) {
  // jsdiff consumes backslashes in filenames and skips Git-only metadata
  // before the next text hunk. Keep each file's original headers and source.
  return source.split(/^(?=diff --git )/m).flatMap(patch => {
    const files = parsePatch(patch);
    const file = files[0];
    if (file && patch.startsWith("diff --git ")) {
      const header = patch.split(/^@@ /m, 1)[0];
      const oldName = header.match(/^--- (".*")/m)?.[1];
      const newName = header.match(/^\+\+\+ (".*")/m)?.[1];
      if (oldName) file.oldFileName = unquoteGitPath(oldName);
      if (newName) file.newFileName = unquoteGitPath(newName);
      if (!file.hunks.length) {
        const rename = header.match(/^rename from (.+)\r?\nrename to (.+)$/m);
        if (rename) {
          // Git omits the a/ and b/ prefixes in these two headers.
          file.oldFileName = "a/" + unquoteGitPath(rename[1]);
          file.newFileName = "b/" + unquoteGitPath(rename[2]);
        } else {
          const title = header.split("\n", 1)[0].replace(/"(?:\\.|[^"\\])*"/g, unquoteGitPath);
          const path = title.match(/^diff --git a\/(.+) b\/\1$/s)?.[1];
          if (path) file.newFileName = "b/" + path;
        }
      }
    }
    return files.map(file => ({ file, patch }));
  });
}

function stripDiffPrefix(name: string | undefined) {
  return (name || "").replace(/^[ab]\//, "");
}

// A patch only contains excerpts. Never join distant hunks or invent missing
// context. Unsupported/partial patches remain available as the exact source.
export function unifiedDiffExcerpts(source: string): DiffExcerpt[] {
  try {
    const files = parseFiles(source);
    if (files.some(({ file }) => !file.hunks.length)) return [];
    return files.flatMap(({ file }) => file.hunks.map(hunk => {
      const before: string[] = [], after: string[] = [];
      let previous = "", oldNoNewline = false, newNoNewline = false;
      for (const line of hunk.lines) {
        const prefix = line[0];
        if (prefix === " " || prefix === "-") before.push(line.slice(1));
        if (prefix === " " || prefix === "+") after.push(line.slice(1));
        if (prefix === "\\") {
          if (previous === " " || previous === "-") oldNoNewline = true;
          if (previous === " " || previous === "+") newNoNewline = true;
        } else previous = prefix;
      }
      return {
        path: stripDiffPrefix(file.newFileName === "/dev/null" ? file.oldFileName : file.newFileName || file.oldFileName || "changes.diff"),
        range: `@@ -${hunk.oldStart - (hunk.oldLines ? 0 : 1)},${hunk.oldLines} +${hunk.newStart - (hunk.newLines ? 0 : 1)},${hunk.newLines} @@`,
        oldValue: before.join("\n") + (before.length && !oldNoNewline ? "\n" : ""),
        newValue: after.join("\n") + (after.length && !newNoNewline ? "\n" : ""),
        originalStartLine: hunk.oldStart,
        modifiedStartLine: hunk.newStart,
      };
    }));
  } catch {
    // Truncated tool output or a Git extension must not hide review content.
    return [];
  }
}

export function parseUnifiedDiffFiles(source: string): UnifiedDiffFile[] {
  try {
    const parsed = parseFiles(source);
    const out: UnifiedDiffFile[] = [];
    for (const { file, patch } of parsed) {
      const newPath = file.newFileName && file.newFileName !== "/dev/null" ? stripDiffPrefix(file.newFileName) : "";
      const oldPath = file.oldFileName && file.oldFileName !== "/dev/null" ? stripDiffPrefix(file.oldFileName) : "";
      if (!file.hunks.length && !newPath && !oldPath) continue;
      const path = newPath || oldPath || "changes.diff";
      let additions = 0;
      let deletions = 0;
      const rawLines: string[] = [];
      const hunks: UnifiedDiffHunk[] = file.hunks.map((hunk) => {
        const header = `@@ -${hunk.oldStart - (hunk.oldLines ? 0 : 1)},${hunk.oldLines} +${hunk.newStart - (hunk.newLines ? 0 : 1)},${hunk.newLines} @@`;
        rawLines.push(header);
        let oldLine = hunk.oldStart;
        let newLine = hunk.newStart;
        const lines: UnifiedDiffLine[] = [];
        for (const line of hunk.lines) {
          rawLines.push(line);
          const prefix = line[0];
          if (prefix === "+") {
            additions++;
            lines.push({ kind: "add", oldLine: null, newLine: newLine++, text: line.slice(1) });
          } else if (prefix === "-") {
            deletions++;
            lines.push({ kind: "del", oldLine: oldLine++, newLine: null, text: line.slice(1) });
          } else if (prefix === "\\") {
            lines.push({ kind: "meta", oldLine: null, newLine: null, text: line.slice(1).trim() });
          } else {
            lines.push({ kind: "context", oldLine: oldLine++, newLine: newLine++, text: line.slice(1) });
          }
        }
        return { header, lines };
      });
      out.push({
        path,
        oldPath: oldPath && oldPath !== path ? oldPath : undefined,
        additions,
        deletions,
        hunks,
        rawPatch: hunks.length ? rawLines.join("\n") : patch,
      });
    }
    return out;
  } catch {
    return [];
  }
}
