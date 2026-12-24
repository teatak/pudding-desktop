import assert from "node:assert/strict";
import { test } from "node:test";
import { inlineDiffParts, parseUnifiedDiffFiles, unifiedDiffExcerpts } from "../src/lib/unifiedDiff.ts";

test("distant hunks keep independent content and real line positions", () => {
  const excerpts = unifiedDiffExcerpts("--- a/src/app.ts\n+++ b/src/app.ts\n@@ -20,2 +20,2 @@\n keep\n-old\n+new\n@@ -300,1 +300,2 @@\n tail\n+added\n");
  assert.deepEqual(excerpts, [
    { path: "src/app.ts", range: "@@ -20,2 +20,2 @@", oldValue: "keep\nold\n", newValue: "keep\nnew\n", originalStartLine: 20, modifiedStartLine: 20 },
    { path: "src/app.ts", range: "@@ -300,1 +300,2 @@", oldValue: "tail\n", newValue: "tail\nadded\n", originalStartLine: 300, modifiedStartLine: 300 },
  ]);
});

test("file additions and deletions retain empty sides and file identity", () => {
  const excerpts = unifiedDiffExcerpts("diff --git a/new.ts b/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1 @@\n+created\ndiff --git a/old.ts b/old.ts\ndeleted file mode 100644\n--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-deleted\n");
  assert.equal(excerpts.length, 2);
  assert.deepEqual(excerpts.map(e => [e.path, e.oldValue, e.newValue, e.range]), [
    ["new.ts", "", "created\n", "@@ -0,0 +1,1 @@"], ["old.ts", "deleted\n", "", "@@ -1,1 +0,0 @@"],
  ]);
});

test("missing final newlines are preserved on the correct side", () => {
  const [excerpt] = unifiedDiffExcerpts("--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-before\n\\ No newline at end of file\n+after\n");
  assert.equal(excerpt.oldValue, "before");
  assert.equal(excerpt.newValue, "after\n");
  const [both] = unifiedDiffExcerpts("--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-before\n\\ No newline at end of file\n+after\n\\ No newline at end of file\n");
  assert.equal(both.newValue, "after");
});

test("renamed files with quoted spaces use the modified filename", () => {
  const [excerpt] = unifiedDiffExcerpts('diff --git "a/old name.md" "b/new name.md"\nrename from old name.md\nrename to new name.md\n--- "a/old name.md"\n+++ "b/new name.md"\n@@ -1 +1 @@\n-old\n+new\n');
  assert.equal(excerpt.path, "new name.md");
});

test("Git octal paths decode as UTF-8 on both sides without changing the hunk", () => {
  const oldPath = '"a/\\346\\227\\247.md"';
  const newPath = '"b/\\350\\256\\260\\345\\275\\225.md"';
  const patch = `diff --git ${oldPath} ${newPath}\n--- ${oldPath}\n+++ ${newPath}\n@@ -1 +1 @@\n-old\n+\\350\\256\\260\n`;
  const [file] = parseUnifiedDiffFiles(patch);
  assert.equal(file.oldPath, "旧.md");
  assert.equal(file.path, "记录.md");
  const [excerpt] = unifiedDiffExcerpts(patch);
  assert.equal(excerpt.path, file.path);
  assert.equal(excerpt.newValue, "\\350\\256\\260\n");
});

for (const [name, patch] of [
  ["truncated hunk", "--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n-old\n+new\n"],
  ["binary", "diff --git a/a.png b/a.png\nBinary files a/a.png and b/a.png differ\n"],
  ["mode-only", "diff --git a/a.sh b/a.sh\nold mode 100644\nnew mode 100755\n"],
  ["mixed text and binary", "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new\ndiff --git a/b.png b/b.png\nBinary files a/b.png and b/b.png differ\n"],
]) test(`${name} falls back to source without presenting an incomplete comparison`, () => {
  assert.deepEqual(unifiedDiffExcerpts(patch), []);
});

test("parseUnifiedDiffFiles groups multiple hunks per file with accurate line numbers", () => {
  const files = parseUnifiedDiffFiles(
    "--- a/src/app.ts\n+++ b/src/app.ts\n@@ -10,2 +10,3 @@\n keep\n-old\n+new1\n+new2\n@@ -40,1 +41,2 @@\n tail\n+extra\n",
  );
  assert.equal(files.length, 1);
  assert.equal(files[0].path, "src/app.ts");
  assert.equal(files[0].additions, 3);
  assert.equal(files[0].deletions, 1);
  assert.equal(files[0].hunks.length, 2);
  assert.deepEqual(
    files[0].hunks[0].lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text]),
    [
      ["context", 10, 10, "keep"],
      ["del", 11, null, "old"],
      ["add", null, 11, "new1"],
      ["add", null, 12, "new2"],
    ],
  );
  assert.deepEqual(
    files[0].hunks[1].lines.map((line) => [line.kind, line.oldLine, line.newLine, line.text]),
    [
      ["context", 40, 41, "tail"],
      ["add", null, 42, "extra"],
    ],
  );
});

test("inline highlights keep the original text and align edits across an extra line and a newline marker", () => {
  const [file] = parseUnifiedDiffFiles(
    "--- a/notes.md\n+++ b/notes.md\n@@ -1,2 +1,3 @@\n-const a = true;\n-const b = 20;\n+const a = false;\n+extra()\n+const b = 30;\n" +
    "@@ -20 +21 @@\n-\t等级 60 级：250 🥶\n\\ No newline at end of file\n+\t等级 60 级：50 👍\n",
  );
  const parts = inlineDiffParts(file.hunks);
  const lines = file.hunks.flatMap(hunk => hunk.lines);
  for (const line of lines) {
    if (line.kind === "meta") assert.ok(!parts.has(line));
    else assert.equal(parts.get(line)!.map(part => part.text).join(""), line.text);
  }
  assert.deepEqual(lines.flatMap(line => parts.get(line)?.filter(part => part.changed).map(part => part.text) ?? []),
    ["true", "20", "false", "extra()", "30", "250", "🥶", "50", "👍"]);
});

test("inline comparisons stop at context and hunk boundaries and leave large changes line-only", () => {
  const [file] = parseUnifiedDiffFiles(
    "--- a/code.ts\n+++ b/code.ts\n@@ -1,2 +1,2 @@\n-old\n keep\n+new\n@@ -20 +20,0 @@\n-text\n@@ -32,0 +32 @@\n+edited\n" +
    "@@ -60 +60 @@\n-" + "a".repeat(5000) + "\n+" + "b".repeat(5000) + "\n",
  );
  assert.equal(file.hunks.length, 4);
  assert.equal(inlineDiffParts(file.hunks).size, 0);
});
