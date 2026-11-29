import assert from "node:assert/strict";
import test from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";
import { fileCopyApprovalFromPayload } from "../src/lib/fileCopyApproval.ts";

const server = await createTestViteServer();
const { codeToolSummary } = await server.ssrLoadModule("/src/components/transcript/CodeToolDetails.tsx");
const args = { from: { scope: "temp", path: "page.html" }, to: { scope: "project", path: "page.html" } };
const t = (key: string) => key;

test("copy shows distinct scopes even when both filenames match, before execution and on error", () => {
  for (const result of [undefined, { ok: false, reason: "to_exists" }]) {
    assert.equal(codeToolSummary("builtin_file_copy", args, result, t), "[temp] page.html → [project] page.html");
  }
});

test("completed copy uses resolved paths and independent scope metadata", () => {
  assert.equal(codeToolSummary("builtin_file_copy", args, { fromScope: "temp", toScope: "project", from: "page.html", to: "/project/docs/page.html", toRelativePath: "docs/page.html" }, t), "[temp] page.html → [project] docs/page.html");
});

test("same-scope copy remains compact; move keeps its own schema", () => {
  assert.equal(codeToolSummary("builtin_file_copy", { from: { scope: "project", path: "a" }, to: { scope: "project", path: "b" } }, undefined, t), "a → b");
  assert.equal(codeToolSummary("builtin_file_move", { scope: "project", from_path: "a", to_path: "b" }, undefined, t), "a → b");
});

test("absolute endpoints remain visible without a caller-supplied scope", () => {
  const paths = { from: { path: "/tmp/source.html" }, to: { path: "/project/copy.html" } };
  assert.equal(codeToolSummary("builtin_file_copy", paths, undefined, t), "/tmp/source.html → /project/copy.html");
});

test("copy approval preserves read/write roles, external access and overwrite details", () => {
  const payload = { toolName: "builtin_file_copy", fileCopy: {
    from: { path: "/project/source.html", external: false },
    to: { path: "/outside/copy.html", external: true },
    externalAccess: true, replacesTarget: true, recursive: false,
  } };
  assert.deepEqual(fileCopyApprovalFromPayload(payload), {
    from: "/project/source.html", to: "/outside/copy.html", externalAccess: true,
    externalDestination: true, replacesTarget: true, recursive: false,
  });
  assert.equal(fileCopyApprovalFromPayload({ ...payload, toolName: "builtin_file_move" }), null);
  assert.equal(fileCopyApprovalFromPayload({ toolName: "builtin_file_copy", fileCopy: { from: { path: "/one" } } }), null);
});
