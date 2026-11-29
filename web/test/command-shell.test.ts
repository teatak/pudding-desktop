import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const commandShell = await server.ssrLoadModule("/src/lib/commandShell.ts");
const { CommandShellInstallNotice } = await server.ssrLoadModule("/src/components/CommandShellNotice.tsx");
const { CodeToolDetails } = await server.ssrLoadModule("/src/components/transcript/CodeToolDetails.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
after(() => server.close());

test("PowerShell status is polled only while a started installation may still finish", () => {
  const { commandShellInstallPollMs: pollMs, commandShellInstallPollWindowMs: windowMs, commandShellRefetchInterval: interval } = commandShell;
  const started = 1_000_000;
  assert.equal(interval("missing", undefined, started), false, "no installation started");
  assert.equal(interval("missing", started, started + 1000), pollMs);
  assert.equal(interval("missing", started, started + windowMs - 1), pollMs);
  assert.equal(interval("missing", started, started + windowMs), false, "stops after the polling window");
  assert.equal(interval("installed", started, started + 1000), false);
  assert.equal(interval("not_required", started, started + 1000), false);
  assert.equal(interval(undefined, started, started + 1000), false, "status not loaded yet");
});

test("missing-shell failures are detected before disclosure and keep the same key after reconciliation", () => {
  const content = JSON.stringify({ ok: false, reason: "shell_unavailable", detail: "Install PowerShell 7" });
  const message = { turnID: "turn", parts: [{ type: "tool_result", id: "command", name: "builtin_command_run", content }] };
  const overlay = { turnID: "turn", parts: [{ type: "tool", callID: "command", name: "builtin_command_run", resultContent: content }] };
  assert.equal(commandShell.liveCommandShellFailureKey([overlay]), "turn:command");
  assert.equal(commandShell.canonicalCommandShellFailureKey([message]), "turn:command");
  assert.equal(commandShell.liveCommandShellFailureKey([overlay]) ?? commandShell.canonicalCommandShellFailureKey([message]), "turn:command");
  for (const part of [
    { ...message.parts[0], name: "another_tool" },
    { ...message.parts[0], content: "Install PowerShell 7" },
    { ...message.parts[0], content: '{"reason":"start_failed"}' },
    { ...message.parts[0], content: "null" },
  ]) {
    assert.equal(commandShell.canonicalCommandShellFailureKey([{ ...message, parts: [part] }]), undefined);
  }
});

test("the standalone notice follows current daemon status and never appears on Mac or remote browsers", () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "document");
  const root = { dataset: { shell: "electron-windows" } };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { documentElement: root } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const render = () => renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(CommandShellInstallNotice, { required: true, token: "test" })));
  try {
    client.setQueryData(queryKeys.commandShell(), { state: "missing" });
    assert.match(render(), /Running commands requires PowerShell 7/);
    assert.match(render(), /Install PowerShell 7/);
    assert.match(render(), /role="status"/);
    for (const state of ["installed", "not_required"]) {
      client.setQueryData(queryKeys.commandShell(), { state });
      assert.equal(render(), "");
    }
    client.setQueryData(queryKeys.commandShell(), { state: "missing" });
    for (const shell of ["electron-mac", ""]) {
      root.dataset.shell = shell;
      assert.equal(render(), "");
    }
  } finally {
    client.clear();
    if (prior) Object.defineProperty(globalThis, "document", prior);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("failed command details retain the error without a duplicate installation action", () => {
  const html = renderToStaticMarkup(createElement(CodeToolDetails, {
    name: "builtin_command_run", args: { command: "Write-Output hello" },
    result: { ok: false, reason: "shell_unavailable", detail: "PowerShell 7 is required" },
  }));
  assert.match(html, /PowerShell 7 is required/);
  assert.doesNotMatch(html, /data-command-shell-notice|Install PowerShell 7/);
});
