import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { syncProjectFromEvent } from "../src/components/project/projectEvents.ts";

test("file mutations refresh open files and Git before the model finishes its turn", async () => {
  const client = new QueryClient();
  const file = ["session", "one", "project", "file", "root", "README.md"];
  const tree = ["session", "one", "project", "tree", "root"];
  const git = ["session", "one", "project", "git", "root"];
  const other = ["session", "two", "project", "file", "root", "README.md"];
  for (const name of ["builtin_file_write", "builtin_file_patch", "builtin_file_delete", "builtin_file_move", "builtin_file_copy", "builtin_attachment_export", "builtin_command_run", "builtin_git_checkout", "codex.fileChange"]) {
    for (const key of [file, tree, git, other]) client.setQueryData(key, "current");
    syncProjectFromEvent(client, { kind: "turn.tool", sessionID: "one", turnID: "turn", callID: "call", name, phase: "ok" });
    assert.equal(client.getQueryState(file)?.isInvalidated, true, name);
    assert.equal(client.getQueryState(tree)?.isInvalidated, true, name);
    assert.equal(client.getQueryState(git)?.isInvalidated, true, name);
    assert.equal(client.getQueryState(other)?.isInvalidated, false, "other sessions remain independent");
  }
  client.clear();
});

test("partial failures and background command completion also reconcile file snapshots", () => {
  const client = new QueryClient();
  const key = ["session", "one", "project", "file", "root", "README.md"];
  for (const event of [
    { kind: "turn.tool", sessionID: "one", turnID: "turn", callID: "call", name: "builtin_file_patch", phase: "error" },
    { kind: "process.finished", sessionID: "one", processID: "process" },
    { kind: "process.stopped", sessionID: "one", processID: "process" },
  ]) {
    client.setQueryData(key, "current");
    syncProjectFromEvent(client, event as Parameters<typeof syncProjectFromEvent>[1]);
    assert.equal(client.getQueryState(key)?.isInvalidated, true);
  }
  client.clear();
});

test("streamed tool arguments and read-only tools do not repeatedly reload editors", () => {
  const client = new QueryClient();
  const key = ["session", "one", "project", "file", "root", "README.md"];
  for (const [name, phase] of [["builtin_file_patch", "streaming_args"], ["builtin_file_patch", "running"], ["codex.fileChange", "running"], ["builtin_file_read", "ok"], ["builtin_page_edit", "ok"]] as const) {
    client.setQueryData(key, "current");
    syncProjectFromEvent(client, { kind: "turn.tool", sessionID: "one", turnID: "turn", callID: "call", name, phase });
    assert.equal(client.getQueryState(key)?.isInvalidated, false);
  }
  client.clear();
});


test("directory consent changes refresh roots and grants without touching other conversations", () => {
  const client = new QueryClient();
  const roots = ["session", "one", "project", "roots"];
  const grants = ["session", "one", "directories"];
  const other = ["session", "two", "project", "roots"];
  for (const event of [
    { kind: "session.directories.changed", sessionID: "one" },
    { kind: "approval.resolved", sessionID: "one", turnID: "turn", callID: "call", approvalID: "approval", approvalKind: "capability", status: "approved" },
  ]) {
    for (const key of [roots, grants, other]) client.setQueryData(key, []);
    syncProjectFromEvent(client, event as Parameters<typeof syncProjectFromEvent>[1]);
    assert.equal(client.getQueryState(roots)?.isInvalidated, true);
    assert.equal(client.getQueryState(grants)?.isInvalidated, true);
    assert.equal(client.getQueryState(other)?.isInvalidated, false);
  }
  client.clear();
});
