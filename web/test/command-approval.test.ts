import assert from "node:assert/strict";
import test from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { commandSessionGrantFromPayload } = await server.ssrLoadModule("/src/components/ComposerApprovalBar.tsx");
const payload = {
  toolName: "builtin_command_run", execution: "host",
  sessionGrant: { kind: "chrome_headless_screenshot", execution: "host", executable: "/Applications/Chrome", cwd: "/project", inputPath: "/project/page.html", outputDirectory: "/project", profilePath: "/project/.preview" },
};

test("Chrome session reuse requires a bounded host screenshot approval", () => {
  assert.deepEqual(commandSessionGrantFromPayload(payload), payload.sessionGrant);
  for (const invalid of [null, {}, { ...payload, execution: "sandbox" }, { ...payload, toolName: "builtin_file_patch" }, { ...payload, sessionGrant: {} }, { ...payload, sessionGrant: { ...payload.sessionGrant, kind: "any_command" } }]) {
    assert.equal(commandSessionGrantFromPayload(invalid), null);
  }
  for (const field of ["executable", "cwd", "inputPath", "outputDirectory", "profilePath"]) {
    assert.equal(commandSessionGrantFromPayload({ ...payload, sessionGrant: { ...payload.sessionGrant, [field]: "" } }), null);
  }
});

test("sandbox reuse requires an explicitly matching execution boundary", () => {
  const sandbox = { toolName: "builtin_command_run", execution: "sandbox", sessionGrant: { kind: "sandbox_command", execution: "sandbox", executable: "/usr/bin/python3", cwd: "/project" } };
  assert.deepEqual(commandSessionGrantFromPayload(sandbox), sandbox.sessionGrant);
  for (const invalid of [{ ...sandbox, execution: "host" }, { ...sandbox, sessionGrant: { ...sandbox.sessionGrant, execution: "host" } }, { ...sandbox, sessionGrant: { ...sandbox.sessionGrant, cwd: "" } }]) {
    assert.equal(commandSessionGrantFromPayload(invalid), null);
  }
});

test("host script reuse requires matching host boundary and pinned scriptPath", () => {
  const hostScript = {
    toolName: "builtin_command_run",
    execution: "host",
    sessionGrant: { kind: "host_script", execution: "host", executable: "/bin/bash", scriptPath: "/project/Tools/BuildMac.sh", cwd: "/project" },
  };
  assert.deepEqual(commandSessionGrantFromPayload(hostScript), hostScript.sessionGrant);
  for (const invalid of [
    { ...hostScript, execution: "sandbox" },
    { ...hostScript, sessionGrant: { ...hostScript.sessionGrant, execution: "sandbox" } },
    { ...hostScript, sessionGrant: { ...hostScript.sessionGrant, scriptPath: "" } },
    { ...hostScript, sessionGrant: { ...hostScript.sessionGrant, executable: "" } },
    { ...hostScript, sessionGrant: { ...hostScript.sessionGrant, cwd: "" } },
  ]) {
    assert.equal(commandSessionGrantFromPayload(invalid), null);
  }
});

test("approval reasons only render known server codes, once each", async () => {
  const { commandApprovalReasonLabels } = await server.ssrLoadModule("/src/lib/commandApprovalReasons.ts");
  const diagnostic = { toolName: "builtin_command_run", approvalReasons: ["host_execution", "custom_environment", "host_execution", "constructor", "unknown", null] };
  assert.deepEqual(commandApprovalReasonLabels(diagnostic, (key) => key, true), ["commandApproval.reason.host", "commandApproval.reason.environment"]);
  assert.deepEqual(commandApprovalReasonLabels(diagnostic, (key) => key, false), []);
  assert.deepEqual(commandApprovalReasonLabels({ approvalReasons: ["host_execution"] }, (key) => key, true), []);
  const explained = { ...diagnostic, commandApprovalTriggers: { destructive_command: ["rm"], custom_environment: ["PATH"], unknown: ["unused"] } };
  assert.deepEqual(commandApprovalReasonLabels(explained, (key) => key, false), ["commandApproval.reason.destructive · rm", "commandApproval.reason.environment · PATH"]);
  assert.deepEqual(commandApprovalReasonLabels(explained, (key) => key, true), ["commandApproval.reason.destructive · rm", "commandApproval.reason.environment · PATH", "commandApproval.reason.host"]);
});

test("reuse failures show only recognized diagnostic codes", async () => {
  const { commandReuseMissReasonKey, commandReuseMissReasonLabel } = await server.ssrLoadModule("/src/lib/commandApprovalReasons.ts");
  assert.equal(commandReuseMissReasonLabel({ toolName: "builtin_command_run", sessionGrantMissReason: "environment_changed" }, (key) => key), "commandApproval.reuse.environment");
  for (const reason of ["constructor", "__proto__", "unknown"]) {
    assert.equal(commandReuseMissReasonKey(reason), null);
    assert.equal(commandReuseMissReasonLabel({ toolName: "builtin_command_run", sessionGrantMissReason: reason }, (key) => key), null);
  }
  assert.equal(commandReuseMissReasonLabel({ toolName: "builtin_file_write", sessionGrantMissReason: "arguments_changed" }, (key) => key), null);
});
