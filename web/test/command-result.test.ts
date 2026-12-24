import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { CodeToolDetails, codeToolSummary } = await server.ssrLoadModule("/src/components/transcript/CodeToolDetails.tsx");
const { mergeYieldedCommandParts } = await server.ssrLoadModule("/src/components/transcript/TurnParts.tsx");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
const t = (key: string) => translate(key, "en");
const args = { command: "example-command" };

test("search results explain omitted files even with zero matches", () => {
  const html = render({ ok: true, matchCount: 0, matches: [], complete: false, skipped: { file_too_large: 2, read_error: 1 } }, "builtin_file_search");
  assert.ok(html.includes(translate("project.browserSearchIncomplete")));
  assert.ok(html.includes(translate("project.browserSearchSkippedSize").replace("{count}", "2")));
  assert.ok(html.includes(translate("project.browserSearchSkippedRead").replace("{count}", "1")));
  const complete = render({ ok: true, matchCount: 0, matches: [], complete: true, skipped: {} }, "builtin_file_search");
  assert.ok(!complete.includes(translate("project.browserSearchIncomplete")));
});

test("file discovery renders paths without inventing content matches", () => {
  const files = ["/project/src/alpha.ts", "/project/test/alpha.ts"];
  const html = render({ ok: true, outputMode: "files", files, fileCount: 2, filesScanned: 8, complete: true }, "builtin_file_search");
  for (const path of files) assert.ok(html.includes(path));
  assert.ok(html.includes(t("transcript.codeFiles").replace("{count}", "2")));
  assert.ok(!html.includes(t("transcript.codeMatches").replace("{count}", "0")));
  const list = render({ ok: true, recursive: true, returnedCount: 2, complete: false, skipped: { symlink: 1 }, entries: files.map(path => ({ name: "alpha.ts", path, type: "file" })) }, "builtin_file_list");
  for (const path of files) assert.ok(list.includes(path));
  assert.ok(list.includes(t("project.browserSearchIncomplete")));
});

test("bounded command diagnostics show incompleteness independently of stdout", () => {
  const result = { ok: true, exitCode: 1, diagnosticsTruncated: true, stdoutTruncated: false, diagnostics: [{ path: "/project/app.ts", line: 4, severity: "error", message: "missing exported symbol" }] };
  const html = render(result);
  assert.ok(html.includes("missing exported symbol"));
  assert.ok(html.includes(t("transcript.codePartialResults")));
  assert.ok(!render({ ...result, diagnosticsTruncated: false }).includes(t("transcript.codePartialResults")));
});

test("test failures retain names and assertions without fabricating file links", () => {
  const failure = { name: "TestValue", package: "example.com/project/pkg", message: "expected: 2\nactual: 1", rawPath: "missing_test.go", line: 12, unresolved: true, severity: "error" };
  const html = render({ ok: true, exitCode: 1, testFailures: [failure], testFailureCount: 1, testFailuresTruncated: true });
  assert.ok(html.includes(failure.name));
  assert.ok(html.includes(failure.package));
  assert.ok(html.includes(failure.message));
  assert.ok(html.includes("missing_test.go:12"));
  assert.ok(html.includes(t("transcript.codePartialResults")));
  assert.ok(!html.includes('aria-label="' + t("transcript.codeOpenInWorkspace")));
  const diagnostics = render({ ok: true, exitCode: 1, diagnostics: [failure] });
  assert.ok(diagnostics.includes("missing_test.go:12"));
  assert.ok(diagnostics.includes("expected: 2"));
});

test("command output files distinguish complete, capped and failed capture", () => {
  for (const [info, key] of [
    [{ complete: true, path: "session-artifacts/example/command-output/stdout.txt" }, "transcript.codeOutputSaved"],
    [{ complete: false, reason: "session_limit" }, "transcript.codeOutputLimit"],
    [{ complete: false, reason: "storage_unavailable" }, "transcript.codeOutputSaveFailed"],
  ]) {
    const html = render({ ok: true, exitCode: 1, outputFiles: { stdout: info } });
    assert.ok(html.includes(translate(key)));
    assert.ok(html.includes('data-command-output-file="stdout"'));
    assert.ok(!html.includes('data-command-output-file="stderr"'));
    if (info.path) assert.ok(html.includes(info.path));
  }
});

function render(result: Record<string, unknown> | null, name = "builtin_command_run") {
  return renderToStaticMarkup(React.createElement(CodeToolDetails, { name, args, result, token: "" }));
}

test("a rejected command shows the approval decision in its summary and details", () => {
  const result = { ok: false, status: "denied", reason: "" };
  assert.equal(codeToolSummary("builtin_command_run", args, result, t), t("transcript.approvalDenied"));
  assert.ok(render(result).includes(t("transcript.approvalDenied")));
});

test("Git diff summaries show changed files without claiming there are no changes", () => {
  const output = { ok: true, summaryOnly: true, diff: "", fileCount: 1, additions: 2, deletions: 1, files: [{ path: "src/example.ts", additions: 2, deletions: 1 }] };
  const html = render(output, "builtin_git_diff");
  assert.ok(html.includes("src/example.ts"));
  assert.ok(!html.includes(t("transcript.codeNoChanges")));
  assert.ok(render({ ...output, files: [], fileCount: 0, additions: 0, deletions: 0 }, "builtin_git_diff").includes(t("transcript.codeNoChanges")));
});

test("Git diff cards match quoted filenames to the selected file in the summary", () => {
  const path = "\\350\\256\\260\\345\\275\\225.md";
  const diff = `diff --git "a/${path}" "b/${path}"\nnew file mode 100644\n--- /dev/null\n+++ "b/${path}"\n@@ -0,0 +1 @@\n+new note\n`;
  const files = [{ path: "记录.md", additions: 1, deletions: 0 }];
  const text = JSDOM.fragment(render({ ok: true, diff, files }, "builtin_git_diff")).textContent!;
  assert.ok(text.includes("new note"));
  assert.ok(!text.includes(path));
});

test("Git diff cards show the selected binary or empty file's patch without the neighboring text", () => {
  const notes = "diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n@@ -1 +1 @@\n-old\n+unrelated text\n";
  for (const [path, binary, detail] of [
    ["a.bin", true, "Binary files /dev/null and b/a.bin differ"],
    ["empty file.md", false, "new file mode 100644"],
  ] as const) {
    const files = [{ path, binary, additions: 0, deletions: 0 }, { path: "notes.txt", additions: 1, deletions: 1 }];
    const diff = `diff --git a/${path} b/${path}\n${detail}\n${notes}`;
    const text = JSDOM.fragment(render({ ok: true, diff, files }, "builtin_git_diff")).textContent!;
    assert.ok(text.includes(detail));
    assert.ok(!text.includes("unrelated text"));
    assert.ok(!text.includes(t("transcript.codeNoChanges")));
  }
});

test("a pure rename shows its own Git metadata alongside a new empty file", () => {
  const name = "\\350\\256\\260\\345\\275\\225.md";
  const rename = `diff --git a/old name.md "b/${name}"\nsimilarity index 100%\nrename from old name.md\nrename to "${name}"\n`;
  const diff = rename + "diff --git a/empty.md b/empty.md\nnew file mode 100644\n";
  const files = [{ path: "记录.md", originalPath: "old name.md" }, { path: "empty.md" }];
  const text = JSDOM.fragment(render({ ok: true, diff, files }, "builtin_git_diff")).textContent!;
  assert.ok(text.includes("rename from old name.md"));
  assert.ok(!text.includes("new file mode"));
  assert.ok(!text.includes(t("transcript.codeNoChanges")));
});

test("Git and patch cards omit zero line counts but keep files and operations", () => {
  const fileCount = t("transcript.codeFilesOne").replace("{count}", "1");
  for (const name of ["builtin_git_diff", "builtin_file_patch"]) {
    for (const [additions, deletions, counts] of [[2, 0, "+2"], [0, 3, "−3"], [2, 3, "+2 −3"], [0, 0, ""]] as const) {
      const operation = name === "builtin_file_patch" ? "update" : undefined;
      const files = [{ path: "demo.ts", additions, deletions, operation }];
      const output = { ok: true, fileCount: 1, files, additions, deletions };
      assert.equal(codeToolSummary(name, args, output, t), counts ? `${fileCount} · ${counts}` : fileCount);
      const text = JSDOM.fragment(render(output, name)).textContent || "";
      assert.ok(text.includes("demo.ts"));
      assert.doesNotMatch(text, /[+−-]0/);
      if (additions) assert.ok(text.includes(`+${additions}`));
      if (deletions) assert.ok(text.includes(`−${deletions}`));
      if (!counts && operation) assert.ok(text.includes(t("transcript.codePatchOperation.update")));
    }
  }
});

test("empty, skipped and collection-only test runs do not claim verification passed", async () => {
  const { hasIncompleteTestVerification } = await server.ssrLoadModule("/src/lib/commandResult.ts");
  for (const status of ["no_tests", "all_skipped", "collected", "completed"]) {
    const output = { ok: true, exitCode: 0, verificationKind: "test", verificationStatus: status, testExecutionStatus: status === "completed" ? "unknown" : status };
    const label = t(`transcript.codeVerificationStatus.${status}`);
    assert.equal(codeToolSummary("builtin_command_run", args, output, t), label);
    const background = { ...output, processID: "test-process", status: "exited", running: false, output: [] };
    assert.equal(codeToolSummary("builtin_command_session", args, background, t), label);
    assert.ok(render(output).includes(label));
    assert.ok(render(background, "builtin_command_session").includes(label));
    assert.ok(!render(output).includes(t("transcript.codeVerificationStatus.passed").replace("{kind}", t("transcript.codeVerificationKind.test"))));
    const renderedForeground = render(output);
    const renderedBackground = render(background, "builtin_command_session");
    assert.equal(renderedForeground.includes("text-success"), false);
    assert.equal(renderedBackground.includes("text-success"), false);
    assert.equal(renderedForeground.includes("text-warning"), status !== "completed");
    assert.equal(renderedBackground.includes("text-warning"), status !== "completed");
    assert.equal(hasIncompleteTestVerification(output), true);
    const failed = { ...output, exitCode: 1 };
    assert.equal(hasIncompleteTestVerification(failed), false);
    assert.equal(codeToolSummary("builtin_command_run", args, failed, t), t("transcript.codeVerificationStatus.failed").replace("{kind}", t("transcript.codeVerificationKind.test")));
  }
});

test("a completed command with exit -1 is an abnormal exit even when the tool succeeded", () => {
  const result = { ok: true, exitCode: -1, reason: "non_zero_exit", stdout: "", stderr: "" };
  const html = render(result);
  assert.match(html, /Exited abnormally/);
  assert.doesNotMatch(html, /lucide-clock/);
  assert.match(html, /text-destructive/);
  assert.equal(codeToolSummary("builtin_command_run", args, result, t), "Exited abnormally");
});

test("signal exit shows the signal and wait error with no process output", () => {
  const result = { ok: true, exitCode: -1, reason: "non_zero_exit", signal: "terminated", error: "signal: terminated", stdout: "", stderr: "" };
  const html = render(result);
  assert.match(html, /Terminated by signal: terminated/);
  assert.match(html, /signal: terminated/);
  assert.doesNotMatch(html, /lucide-clock|No output/);
  assert.equal(codeToolSummary("builtin_command_run", args, result, t), "Terminated by signal: terminated");
});

test("timeout and cancellation keep priority over signal and sandbox evidence", () => {
  for (const [flag, label] of [["timedOut", "Timed out"], ["cancelled", "Cancelled"]]) {
    const result = { ok: false, exitCode: -1, signal: "killed", sandboxDenied: true, [flag]: true, stdout: "", stderr: "" };
    assert.equal(codeToolSummary("builtin_command_run", args, result, t), label);
    const html = render(result);
    assert.ok(html.includes(label));
    assert.match(html, /lucide-clock/);
    assert.doesNotMatch(html, /Terminated by signal/);
  }
});

test("ordinary nonzero exits are neutral and never claim success, including stale verification data", () => {
  for (const result of [
    { ok: true, exitCode: 7, stderr: "linker: malformed file" },
    { ok: true, exitCode: 7, verificationKind: "test", verificationStatus: "passed" },
  ]) {
    for (const html of [render(result), render({ ...result, status: "non_zero_exit", processID: "process", running: false }, "builtin_command_session")]) {
      assert.doesNotMatch(html, /lucide-clock|Tests passed|text-success|text-destructive/);
      assert.ok(html.includes(t("transcript.codeExitCode").replace("{code}", "7")));
      assert.ok(!html.includes(t("transcript.codeSucceeded")));
      if (result.verificationKind) assert.ok(html.includes(t("transcript.codeVerificationStatus.failed").replace("{kind}", t("transcript.codeVerificationKind.test"))));
    }
  }
});

test("a successful command shows success without repeating exit code zero", () => {
  for (const name of ["builtin_command_run", "builtin_command_session"]) {
    const output = { ok: true, exitCode: 0, running: false, status: "exited" };
    assert.equal(codeToolSummary(name, args, output, t), t("transcript.codeSucceeded"));
    const text = JSDOM.fragment(render(output, name)).textContent!;
    assert.ok(text.includes(t("transcript.codeSucceeded")));
    assert.ok(!text.includes(t("transcript.codeExitCode").replace("{code}", "0")));
  }
});

test("generic EPERM is visible as the original error without a sandbox notice", () => {
  const html = render({ ok: true, exitCode: 1, reason: "non_zero_exit", stderr: "xcrun_db: operation not permitted\nld: malformed file", sandboxDenied: false });
  assert.match(html, /operation not permitted/);
  assert.match(html, /malformed file/);
  assert.doesNotMatch(html, /Limited by project access|Check the specific error/);
});

test("background signal exits show the same facts, while requested stops take priority", () => {
  const result = { ok: true, processID: "process", running: false, status: "non_zero_exit", reason: "non_zero_exit", exitCode: -1, signal: "terminated", error: "signal: terminated", output: [] };
  const html = render(result, "builtin_command_session");
  assert.match(html, /Terminated by signal: terminated/);
  assert.match(html, /signal: terminated/);
  assert.doesNotMatch(html, /lucide-clock|non_zero_exit/);
  assert.equal(codeToolSummary("builtin_command_session", args, result, t), "Terminated by signal: terminated");
  const stopped = { ...result, status: "stopped", sandboxDenied: true };
  assert.match(codeToolSummary("builtin_command_session", args, stopped, t), /Stopped/);
  assert.doesNotMatch(render(stopped, "builtin_command_session"), /Terminated by signal/);
});

test("pending commands remain running and start errors show their diagnostic", () => {
  assert.match(render(null), /lucide-clock/);
  const html = render({ ok: false, exitCode: -1, reason: "start_failed", error: "executable missing" });
  assert.match(html, /executable missing/);
  assert.match(html, /Processing failed/);
  assert.doesNotMatch(html, /lucide-clock/);
});

test("process cleanup failures remain failures after a zero root exit", () => {
  const error = "Could not terminate the remaining command processes";
  const stdout = "Root command completed";
  for (const name of ["builtin_command_run", "builtin_command_session"]) {
    for (const verification of [{}, { verificationKind: "build", verificationStatus: "passed" }]) {
      const result = {
        // Session polling succeeds as a tool call even when process cleanup
        // failed; a direct foreground command reports the execution failure.
        ok: name === "builtin_command_session", exitCode: 0, reason: "process_cleanup_failed", error, stdout, stderr: "", ...verification,
        ...(name === "builtin_command_session" ? { processID: "cleanup-process", status: "process_cleanup_failed", running: false, output: [{ stream: "stdout", content: stdout, offset: 0 }] } : {}),
      };
      const html = render(result, name);
      assert.equal(codeToolSummary(name, args, result, t), t("transcript.toolFailed"));
      assert.ok(html.includes(t("transcript.toolFailed")));
      assert.ok(html.includes(error));
      assert.ok(html.includes(stdout));
      assert.ok(!html.includes(t("transcript.codeSucceeded")));
      assert.ok(!html.includes(t("transcript.codeVerificationStatus.passed").replace("{kind}", t("transcript.codeVerificationKind.build"))));
      assert.doesNotMatch(html, /text-success/);
    }
  }
});

test("a verification pipeline reports unconfirmed results despite shell exit zero", () => {
  const result = {
    ok: true, exitCode: 0, command: "go test | tail", stdout: "", stderr: "test failed",
    verificationWarning: { code: "pipeline_exit_status", message: "Shell exit is not a test result." },
  };
  for (const name of ["builtin_command_run", "builtin_command_session"]) {
    const output = name === "builtin_command_session" ? { ...result, processID: "process", status: "exited", running: false } : result;
    const html = render(output, name);
    assert.match(html, /Pass\/fail not confirmed/);
    assert.match(html, /Log processing can succeed even when the check fails/);
    assert.doesNotMatch(html, /Tests passed|text-success|lucide-clock/);
    assert.equal(codeToolSummary(name, args, output, t), "Pass/fail not confirmed");
  }
  assert.doesNotMatch(render({ ...result, verificationKind: "test", verificationStatus: "passed" }), /Tests passed|text-success/);
  assert.equal(codeToolSummary("builtin_command_run", args, { ...result, exitCode: 2 }, t), "Exit code 2");
  assert.equal(codeToolSummary("builtin_command_run", args, { ...result, timedOut: true }, t), "Timed out");
});


test("yielded foreground commands stay running and completion exposes saved output", () => {
  const pending = { ok: true, processID: "proc-yield", background: false, running: true, yielded: true, status: "running", output: [] };
  const html = render(pending);
  assert.ok(html.includes(t("transcript.codeProcessStatus.running")));
  assert.ok(html.includes(t("transcript.codeTerminal")));
  assert.ok(!html.includes(t("transcript.codeBackgroundProcess")));
  assert.ok(codeToolSummary("builtin_command_run", args, pending, t).includes(t("transcript.codeProcessStatus.running")));
  const complete = { ...pending, running: false, status: "non_zero_exit", exitCode: 1, reason: "non_zero_exit", stdout: "failed assertion", stderr: "", outputFiles: { stdout: { complete: true, path: "session-artifacts/run/output.txt" } } };
  const completed = render(complete, "builtin_command_session");
  assert.ok(completed.includes("failed assertion"));
  assert.ok(completed.includes(t("transcript.codeOutputSaved")));
  assert.ok(!completed.includes(t("transcript.codeProcessStatus.running")));
});

test("process snapshots preserve timeout and cancellation labels", async () => {
  const { backgroundProcessResultLabel } = await server.ssrLoadModule("/src/lib/commandResult.ts");
  assert.equal(backgroundProcessResultLabel({ running: false, reason: "timed_out", signal: "SIGTERM" }, t), t("transcript.codeTimedOut"));
  assert.equal(backgroundProcessResultLabel({ running: false, reason: "turn_finished", signal: "SIGTERM" }, t), t("transcript.codeCancelled"));
});

test("code diagnostics left-align clickable items, suppress default code noise, and avoid duplicate count headers", () => {
  const html = renderToStaticMarkup(React.createElement(CodeToolDetails, {
    name: "builtin_code_diagnostics",
    args: { scope: "project", paths: ["/workspace/repo/internal/lsp/manager.go"] },
    sessionID: "sess",
    result: {
      ok: true,
      language: "go",
      server: "gopls",
      diagnosticCount: 1,
      diagnostics: [{
        path: "/workspace/repo/internal/lsp/manager.go",
        relativePath: "internal/lsp/manager.go",
        line: 128,
        column: 6,
        severity: "hint",
        code: "default",
        source: "rangeint",
        message: "for loop can be modernized using range over int",
        excerpt: "for attempt := 0; attempt < 2; attempt++ {",
      }],
    },
  }));
  assert.ok(html.includes("text-left"));
  assert.ok(html.includes(">rangeint</code>"));
  assert.ok(!html.includes(">default<"));
  assert.ok(!html.includes("range over int default"));
  assert.ok(!html.includes(t("transcript.codeDiagnostics").replace("{count}", "1")));
  assert.ok(!html.includes("text-warning"));
});

test("a clean diagnostic result identifies the files checked and the unsupported files skipped", () => {
  const name = "builtin_code_diagnostics";
  const result = {
    ok: true, languageRoot: "/project", fresh: true, diagnosticCount: 0, diagnostics: [],
    checkedPaths: ["/project/View.tsx"], unsupportedPaths: ["/project/styles.css"],
  };
  const skipped = t("transcript.codeDiagnosticsSkipped").replace("{count}", "1");
  assert.equal(codeToolSummary(name, {}, result, t), [t("transcript.codeDiagnostics").replace("{count}", "0"), skipped].join(" · "));
  const card = JSDOM.fragment(render(result, name));
  assert.equal(card.querySelector(`ul[aria-label="${t("transcript.codeDiagnosticsChecked")}"]`)?.textContent, "View.tsx");
  assert.equal(card.querySelector(`ul[aria-label="${t("transcript.codeErrorLanguageUnsupported")}"]`)?.textContent, "styles.css");

  const unsupported = { ok: false, reason: "language_not_supported", unsupportedPaths: ["styles.css", "index.html"] };
  const error = JSDOM.fragment(render(unsupported, name)).querySelector('[role="alert"]');
  assert.deepEqual(Array.from(error?.querySelectorAll("li") ?? [], row => row.textContent), unsupported.unsupportedPaths);
  assert.equal(codeToolSummary(name, {}, unsupported, t), t("transcript.codeDiagnosticsSkipped").replace("{count}", "2"));
});

test("file search matches left-align clickable rows and trim the authorized root prefix", () => {
  const html = renderToStaticMarkup(React.createElement(CodeToolDetails, {
    name: "builtin_file_search",
    args: { scope: "project", path: "/workspace/repo/internal/tool", query: "typeScriptDocumentDiagnostics" },
    sessionID: "sess",
    result: {
      ok: true,
      root: "/workspace/repo",
      matchCount: 1,
      filesScanned: 230,
      complete: true,
      matches: [{
        path: "/workspace/repo/internal/tool/code.go",
        line: 510,
        text: "items, err := r.typeScriptDocumentDiagnostics(ctx, target, uri)",
        excerpt: "items, err := r.typeScriptDocumentDiagnostics(ctx, target, uri)",
      }],
    },
  }));
  assert.ok(html.includes("text-left"));
  assert.ok(html.includes("internal/tool/code.go:510"));
  assert.ok(!html.includes("/workspace/repo/internal/tool/code.go:510"));
});

test("yielded foreground commands absorb poll results, hide poll rows, and render final status with duration", () => {
  const parts = [
    {
      type: "tool_use" as const,
      id: "call_run",
      turnID: "turn_1",
      name: "builtin_command_run",
      args: { command: "npm --prefix web run typecheck" },
      phase: "ok" as const,
      resultOk: true,
      resultContent: JSON.stringify({
        ok: true,
        processID: "proc_yield_1",
        background: false,
        running: true,
        yielded: true,
        status: "running",
        command: "npm --prefix web run typecheck",
        cwd: "/workspace/repo",
        output: [{ offset: 0, stream: "stdout", content: "> typecheck\n" }],
      }),
    },
    {
      type: "tool_use" as const,
      id: "call_poll_1",
      turnID: "turn_1",
      name: "builtin_command_session",
      args: { action: "poll", process_id: "proc_yield_1", wait_ms: 30000 },
      phase: "ok" as const,
      resultOk: true,
      resultContent: JSON.stringify({
        ok: true,
        processID: "proc_yield_1",
        background: false,
        running: true,
        status: "running",
        output: [
          { offset: 0, stream: "stdout", content: "> typecheck\n" },
          { offset: 12, stream: "stdout", content: "> node ../scripts/web-build.cjs --typecheck\n" },
        ],
      }),
    },
    {
      type: "tool_use" as const,
      id: "call_poll_2",
      turnID: "turn_1",
      name: "builtin_command_session",
      args: { action: "poll", process_id: "proc_yield_1", wait_ms: 30000 },
      phase: "ok" as const,
      resultOk: true,
      resultContent: JSON.stringify({
        ok: true,
        processID: "proc_yield_1",
        background: false,
        running: false,
        status: "exited",
        exitCode: 0,
        durationMs: 11800,
        verificationKind: "check",
        verificationStatus: "passed",
        output: [{ offset: 56, stream: "stdout", content: "Typecheck passed\n" }],
      }),
    },
  ];

  const merged = mergeYieldedCommandParts(parts);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].type, "tool_use");
  const result = JSON.parse(merged[0].resultContent!);
  assert.equal(result.running, false);
  assert.equal(result.status, "exited");
  assert.equal(result.exitCode, 0);
  assert.equal(result.command, "npm --prefix web run typecheck");
  assert.equal(result.cwd, "/workspace/repo");
  assert.equal(result.stdout, "> typecheck\n> node ../scripts/web-build.cjs --typecheck\nTypecheck passed\n");
  assert.equal(codeToolSummary("builtin_command_run", merged[0].args, result, t), "Check passed · 12s");
  const html = render(result, "builtin_command_run");
  assert.ok(html.includes("Typecheck passed"));
  assert.ok(!html.includes(t("transcript.codeProcessStatus.running")));
  assert.deepEqual(mergeYieldedCommandParts(merged), merged);
});

test("in-flight polls keep the yielded command active and turn end resolves unpolled foreground commands", () => {
  const runPart = {
    type: "tool_use" as const,
    id: "call_run",
    turnID: "turn_2",
    name: "builtin_command_run",
    args: { command: "npm test" },
    phase: "ok" as const,
    active: false,
    resultOk: true,
    resultContent: JSON.stringify({
      ok: true,
      processID: "proc_yield_2",
      background: false,
      running: true,
      yielded: true,
      status: "running",
      output: [],
    }),
  };
  const livePoll = {
    type: "tool_use" as const,
    id: "call_poll_live",
    turnID: "turn_2",
    name: "builtin_command_session",
    args: { action: "poll", process_id: "proc_yield_2" },
    phase: "running" as const,
    active: true,
  };

  const whilePolling = mergeYieldedCommandParts([runPart, livePoll]);
  assert.equal(whilePolling.length, 1);
  assert.equal(whilePolling[0].type, "tool_use");
  assert.equal(whilePolling[0].active, true);

  const afterTurnEnd = mergeYieldedCommandParts([runPart], { turnEnded: true });
  assert.equal(afterTurnEnd.length, 1);
  assert.equal(afterTurnEnd[0].type, "tool_use");
  const endedResult = JSON.parse(afterTurnEnd[0].resultContent!);
  assert.equal(endedResult.running, false);
  assert.equal(endedResult.reason, "turn_finished");
  assert.equal(codeToolSummary("builtin_command_run", runPart.args, endedResult, t), t("transcript.codeCancelled"));
});

test("explicit background processes and non-poll session actions stay separate in the transcript", () => {
  const parts = [
    {
      type: "tool_use" as const,
      id: "call_bg",
      turnID: "turn_3",
      name: "builtin_command_run",
      args: { command: "npm run dev", background: true },
      phase: "ok" as const,
      resultOk: true,
      resultContent: JSON.stringify({
        ok: true,
        processID: "proc_bg_1",
        background: true,
        running: true,
        status: "running",
      }),
    },
    {
      type: "tool_use" as const,
      id: "call_bg_poll",
      turnID: "turn_3",
      name: "builtin_command_session",
      args: { action: "poll", process_id: "proc_bg_1" },
      phase: "ok" as const,
      resultOk: true,
      resultContent: JSON.stringify({
        ok: true,
        processID: "proc_bg_1",
        background: true,
        running: true,
        status: "running",
      }),
    },
    {
      type: "tool_use" as const,
      id: "call_fg_yield",
      turnID: "turn_3",
      name: "builtin_command_run",
      args: { command: "sleep 10" },
      phase: "ok" as const,
      resultOk: true,
      resultContent: JSON.stringify({
        ok: true,
        processID: "proc_fg_stop",
        background: false,
        running: true,
        yielded: true,
        status: "running",
      }),
    },
    {
      type: "tool_use" as const,
      id: "call_fg_stop",
      turnID: "turn_3",
      name: "builtin_command_session",
      args: { action: "stop", process_id: "proc_fg_stop" },
      phase: "ok" as const,
      resultOk: true,
      resultContent: JSON.stringify({
        ok: true,
        processID: "proc_fg_stop",
        background: false,
        running: false,
        status: "stopped",
      }),
    },
  ];

  const merged = mergeYieldedCommandParts(parts);
  assert.equal(merged.length, 4);
});
