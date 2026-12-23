import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveProjectFileReveal } from "../src/components/project/projectReveal.ts";

const roots = [
  {
    id: "root-core",
    name: "pudding-core",
    path: "/Users/developer/workspace/github.com/teatak/pudding-core",
  },
  {
    id: "root-mobile",
    name: "pudding-mobile",
    path: "/Users/developer/workspace/github.com/teatak/pudding-mobile",
  },
];

test("resolveProjectFileReveal resolves relative path when given absolute path", () => {
  const result = resolveProjectFileReveal(roots, {
    absolutePath: "/Users/developer/workspace/github.com/teatak/pudding-core/web/src/components/Composer.tsx",
    serial: 1,
    sessionID: "s1",
  });
  assert.deepEqual(result, {
    path: "web/src/components/Composer.tsx",
    rootID: "root-core",
  });
});

test("resolveProjectFileReveal corrects relativePath when mistakenly passed an absolute path", () => {
  const result = resolveProjectFileReveal(roots, {
    absolutePath: "/Users/developer/workspace/github.com/teatak/pudding-core/web/src/components/Composer.tsx",
    relativePath: "/Users/developer/workspace/github.com/teatak/pudding-core/web/src/components/Composer.tsx",
    rootPath: "/Users/developer/workspace/github.com/teatak/pudding-core",
    serial: 1,
    sessionID: "s1",
  });
  assert.deepEqual(result, {
    path: "web/src/components/Composer.tsx",
    rootID: "root-core",
  });
});

test("resolveProjectFileReveal resolves standard relative path", () => {
  const result = resolveProjectFileReveal(roots, {
    relativePath: "web/src/components/Composer.tsx",
    rootPath: "/Users/developer/workspace/github.com/teatak/pudding-core",
    serial: 1,
    sessionID: "s1",
  });
  assert.deepEqual(result, {
    path: "web/src/components/Composer.tsx",
    rootID: "root-core",
  });
});

test("resolveProjectFileReveal resolves path in secondary root", () => {
  const result = resolveProjectFileReveal(roots, {
    absolutePath: "/Users/developer/workspace/github.com/teatak/pudding-mobile/App.tsx",
    serial: 1,
    sessionID: "s1",
  });
  assert.deepEqual(result, {
    path: "App.tsx",
    rootID: "root-mobile",
  });
});

test("resolveProjectFileReveal returns undefined for path outside roots", () => {
  const result = resolveProjectFileReveal(roots, {
    absolutePath: "/etc/passwd",
    serial: 1,
    sessionID: "s1",
  });
  assert.equal(result, undefined);
});

test("overlapping roots reuse an existing file identity, not a second draft", () => {
  const nested = [roots[0], { id: "nested", name: "Web", path: `${roots[0].path}/web` }];
  const existing = { rootID: roots[0].id, path: "web/README.md" };
  const target = { absolutePath: `${roots[0].path}/web/README.md` };
  assert.deepEqual(resolveProjectFileReveal(nested, target), { rootID: "nested", path: "README.md" });
  assert.deepEqual(resolveProjectFileReveal(nested, target, [existing]), existing);
  assert.deepEqual(resolveProjectFileReveal([...nested].reverse(), target, [existing]), existing);
});

test("Windows drops match drive and shared roots without crossing drive or share boundaries", () => {
  const windows = [
    { id: "drive", name: "Disk", path: "D:\\" },
    { id: "notes", name: "Notes", path: "D:\\Work\\Notes" },
    { id: "share", name: "Share", path: "\\\\Server\\Team\\Docs" },
  ];
  const open = (absolutePath: string) => resolveProjectFileReveal(windows, { absolutePath });
  assert.deepEqual(open("d:\\work\\NOTES\\子目录\\记录.txt"), { rootID: "notes", path: "子目录/记录.txt" });
  assert.deepEqual(open("d:\\other.txt"), { rootID: "drive", path: "other.txt" });
  assert.deepEqual(open("\\\\server\\team\\docs\\A.md"), { rootID: "share", path: "A.md" });
  assert.equal(open("\\\\server\\Team2\\Docs\\A.md"), undefined);
  assert.equal(open("/Server/Team/Docs/A.md"), undefined);
  assert.equal(open("E:\\Work\\Notes\\A.md"), undefined);
});

test("root directory and filesystem-root targets have valid tree selections", () => {
  assert.deepEqual(resolveProjectFileReveal(roots, { absolutePath: roots[0].path }), { rootID: roots[0].id, path: "." });
  assert.deepEqual(resolveProjectFileReveal([{ id: "all", name: "Disk", path: "/" }], { absolutePath: "/docs/a.md" }), { rootID: "all", path: "docs/a.md" });
});

test("stored links follow the matching workspace, including same-name recovered files", () => {
  const root = {
    id: "root-session", name: "s1", path: "/pudding/workspaces/s1", temporary: true,
    previousPaths: {
      "/pudding/local-agents/workspaces/s1": "",
      "/pudding/temp/.code/s1": "Recovered Code 2",
    },
  };
  const open = (absolutePath: string) => resolveProjectFileReveal([root], { absolutePath });
  assert.deepEqual(open("/pudding/local-agents/workspaces/s1/notes.md"), { rootID: root.id, path: "notes.md" });
  const code = { rootID: root.id, path: "Recovered Code 2/notes.md" };
  assert.deepEqual(open("/pudding/temp/.code/s1/notes.md"), code);
  assert.deepEqual(resolveProjectFileReveal([root], { rootPath: "/pudding/temp/.code/s1", relativePath: "notes.md" }), code);
  assert.equal(open("/pudding/temp/.code/s11/notes.md"), undefined);
  assert.equal(open("/pudding/temp/.code/s1/../s2/notes.md"), undefined);
  assert.equal(open("/other/temp/.code/s1/notes.md"), undefined);
  assert.equal(resolveProjectFileReveal([{ ...root, temporary: false }], { absolutePath: "/pudding/temp/.code/s1/notes.md" }), undefined);
});
