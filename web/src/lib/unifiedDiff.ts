import { parsePatch } from "diff";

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

function stripDiffPrefix(name: string | undefined) {
  return (name || "").replace(/^[ab]\//, "");
}

// A patch only contains excerpts. Never join distant hunks or invent missing
// context. Unsupported/partial patches remain available as the exact source.
export function unifiedDiffExcerpts(source: string): DiffExcerpt[] {
  try {
    const files = parsePatch(source);
    if (files.some(file => !file.hunks.length)) return [];
    return files.flatMap(file => file.hunks.map(hunk => {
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
    const parsed = parsePatch(source);
    const out: UnifiedDiffFile[] = [];
    for (const file of parsed) {
      if (!file.hunks.length) continue;
      const newPath = file.newFileName && file.newFileName !== "/dev/null" ? stripDiffPrefix(file.newFileName) : "";
      const oldPath = file.oldFileName && file.oldFileName !== "/dev/null" ? stripDiffPrefix(file.oldFileName) : "";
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
        rawPatch: rawLines.join("\n"),
      });
    }
    return out;
  } catch {
    return [];
  }
}
