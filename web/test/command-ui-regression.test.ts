import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { createElement, act } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><html data-shell='electron-windows'><body></body></html>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, focusManager } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { useTranscriptData } = await server.ssrLoadModule("/src/components/transcript/useTranscriptData.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { useCommandShellStatus } = await server.ssrLoadModule("/src/hooks/useCommandShellStatus.ts");
const { BackgroundProcessControl } = await server.ssrLoadModule("/src/components/BackgroundProcessControl.tsx");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { getCommandShellStatus } = await server.ssrLoadModule("/src/api/client.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
setLocale("en");
after(() => dom.window.close());

function client() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } });
}

async function mount(queryClient: InstanceType<typeof QueryClient>, component: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(createElement(QueryClientProvider, { client: queryClient }, component)));
  return async () => { await act(async () => root.unmount()); queryClient.clear(); container.remove(); };
}

test("text streaming does not reparse unchanged canonical command results", async () => {
  const queryClient = client();
  const messages = Array.from({ length: 20 }, (_, i) => ({
    id: `message-${i}`, sessionID: "perf", turnID: "history", role: "tool", createdAt: "2026-10-11T00:00:00Z",
    parts: [{ type: "tool_result", id: `call-${i}`, name: "builtin_command_run", content: JSON.stringify({ shellPerf: i, exitCode: 0 }) }],
  }));
  const turn = { id: "history", sessionID: "perf", status: "completed", messages, createdAt: "2026-10-11T00:00:00Z" };
  queryClient.setQueryData(queryKeys.turns("perf"), { pages: [{ turns: [turn], hasMore: false }], pageParams: [undefined] });
  function Transcript() { useTranscriptData({ sessionID: "perf", sessionRunning: true, token: "" }); return null; }
  const parse = JSON.parse;
  let parses = 0;
  JSON.parse = (text, ...args) => { if (typeof text === "string" && text.includes('"shellPerf"')) parses++; return parse(text, ...args); };
  let cleanup: (() => Promise<void>) | undefined;
  try {
    cleanup = await mount(queryClient, createElement(Transcript));
    assert.equal(parses, 20);
    for (let i = 0; i < 40; i++) {
      await act(async () => useOverlayStore.setState({ assistants: { live: {
        id: "live", sessionID: "perf", turnID: "live", status: "streaming", revealed: true,
        parts: [{ type: "text", text: `stream ${i}` }],
      } } }));
    }
    assert.equal(parses, 20, "40 text updates must reuse the canonical result scan");
    await act(async () => {
      queryClient.setQueryData(queryKeys.turns("perf"), { pages: [{ turns: [{ ...turn, messages: [...messages, { ...messages[0], id: "new" }] }], hasMore: false }], pageParams: [undefined] });
      await new Promise(resolve => setTimeout(resolve, 10));
    });
    assert.equal(parses, 41, "new canonical messages must be scanned");
  } finally {
    JSON.parse = parse;
    await cleanup?.();
    useOverlayStore.setState({ assistants: {} });
  }
});

test("Chat mode can recover a failed shell-status query on focus without starting unsolicited polling", async () => {
  const queryClient = client();
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return requests <= 2 ? new Response("temporarily unavailable", { status: 503 }) : Response.json({ state: "installed", shell: "pwsh" });
  };
  function Status() { useCommandShellStatus("fixture", false); return null; }
  const cleanup = await mount(queryClient, createElement(Status));
  try {
    assert.equal(requests, 0, "Chat mode does not start a shell check itself");
    await act(async () => {
      await assert.rejects(queryClient.fetchQuery({ queryKey: queryKeys.commandShell(), queryFn: () => getCommandShellStatus("fixture"), retry: 1, retryDelay: 0 }));
    });
    assert.equal(requests, 2, "initial request and one retry fail without looping");
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    assert.equal(requests, 3, "focus retries a previously requested status");
    assert.equal(queryClient.getQueryData<{state: string}>(queryKeys.commandShell())?.state, "installed");
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true); });
    assert.equal(requests, 3, "installed status ends Chat-mode checks");
  } finally { await cleanup(); globalThis.fetch = originalFetch; focusManager.setFocused(undefined); }
});

test("background panel shows signal errors and unconfirmed pipeline verification", async () => {
  const queryClient = client();
  const base = { running: false, cwd: "/project", startedAt: "2026-10-11T00:00:00Z", execution: "sandbox" };
  const processes = [
    { ...base, processID: "signal", command: "signal fixture", status: "non_zero_exit", reason: "non_zero_exit", exitCode: -1, signal: "terminated", error: "signal: terminated" },
    { ...base, processID: "pipeline", command: "go test | tail", status: "exited", exitCode: 0, verificationWarning: { code: "pipeline_exit_status", message: "Shell exit is not a test result." } },
  ];
  queryClient.setQueryData(queryKeys.backgroundProcesses("panel"), { processes });
  for (const process of processes) queryClient.setQueryData(queryKeys.backgroundProcess("panel", process.processID), { process, output: [], truncated: false });
  const cleanup = await mount(queryClient, createElement(BackgroundProcessControl, { token: "", sessionID: "panel" }));
  const click = async (selector: string) => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    assert.ok(button, selector);
    await act(async () => button.click());
  };
  try {
    await click('button[aria-haspopup="dialog"]');
    await click('[data-state="closed"] > button');
    const button = [...document.querySelectorAll("button")].find(node => node.textContent?.includes("signal fixture"));
    assert.ok(button);
    await act(async () => button.click());
    assert.ok(document.body.textContent?.includes(translate("transcript.codeSignalExit", { signal: "terminated" })));
    assert.match(document.body.textContent || "", /signal: terminated/);
    assert.ok(!document.body.textContent?.includes(translate("composer.backgroundProcessNoOutput")));
    const pipeline = [...document.querySelectorAll("button")].find(node => node.textContent?.includes("go test | tail"));
    assert.ok(pipeline);
    await act(async () => pipeline.click());
    assert.ok(document.body.textContent?.includes(translate("transcript.codeVerificationUnconfirmed")));
    assert.ok(document.body.textContent?.includes(translate("transcript.codePipelineVerificationHint")));
  } finally { await cleanup(); }
});

test("background process refresh keeps empty controls hidden and preserves real processes and errors", async () => {
  const queryClient = client(), key = queryKeys.backgroundProcesses("switching");
  const cleanup = await mount(queryClient, createElement(BackgroundProcessControl, { token: "", sessionID: "switching" }));
  const button = () => document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  async function refresh() {
    let resolve!: (value: { processes: any[] }) => void;
    const pending = new Promise<{ processes: any[] }>(r => { resolve = r; });
    const request = queryClient.fetchQuery({ queryKey: key, queryFn: () => pending, staleTime: 0 });
    await settle();
    return { resolve, request };
  }
  try {
    const initial = await refresh();
    assert.equal(button(), null, "initial loading alone must not suggest a terminal exists");
    initial.resolve({ processes: [] }); await initial.request; await settle();
    const empty = await refresh();
    assert.equal(button(), null, "cached empty lists stay hidden during entry-switch refetches");
    empty.resolve({ processes: [{ processID: "real", running: true, command: "sleep 60" }] });
    await empty.request; await settle();
    assert.ok(button(), "a real background process creates the entry");
    const running = await refresh();
    assert.ok(button(), "refreshing keeps the existing process accessible");
    running.resolve({ processes: [] }); await running.request; await settle();
    assert.equal(button(), null);
    await assert.rejects(queryClient.fetchQuery({ queryKey: key, staleTime: 0, queryFn: async () => { throw new Error("offline"); } }));
    await settle();
    assert.ok(button(), "read errors must remain accessible instead of looking like an empty list");
    await act(async () => button()!.click());
    assert.ok(document.querySelector('[role="alert"]'));
    const retry = await refresh();
    assert.ok(button(), "retry must not remove the error entry before it succeeds");
    retry.resolve({ processes: [] }); await retry.request; await settle();
    assert.equal(button(), null);
  } finally { await cleanup(); }
});
