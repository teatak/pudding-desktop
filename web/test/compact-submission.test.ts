import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost" });
for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { useCompactSession } = await server.ssrLoadModule("/src/hooks/useCompactSession.ts");
const { CompactRunMarker } = await server.ssrLoadModule("/src/components/transcript/AssistantOutput.tsx");
const { filterSlashCommands, parseSlashSubmitCommand } = await server.ssrLoadModule("/src/components/ComposerTextArea.tsx");
const { useSessionDraftStore: drafts } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
const { useOverlayStore: overlays } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
async function waitFor(check: () => boolean) {
  const deadline = Date.now() + 2000;
  while (!check()) {
    assert.ok(Date.now() < deadline, "expected compact state did not arrive");
    await tick();
  }
}
function gate<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }

async function panel(locale = "en") {
  setLocale(locale); drafts.setState({ drafts: {} }); overlays.setState({ compactRuns: {}, runningTurns: {} });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: 3, gcTime: Infinity } } });
  for (const id of ["a", "b"]) client.setQueryData(queryKeys.turns(id), { pages: [{ turns: [], hasMore: false }], pageParams: [undefined] });
  const turns: any[] = [], calls: { path: string; method: string; body?: any }[] = [];
  const accepted = (id: string, body: any) => {
    const turn = { id: `turn-${turns.length}`, sessionID: id, clientMessageID: body.clientMessageID, status: "completed", messages: [], createdAt: "2026-10-14T00:00:00Z", updatedAt: "2026-10-14T00:00:00Z" };
    turns.push(turn); return Response.json({ turnID: turn.id, summaryMessageID: "summary", status: "completed", sourceMessages: 2, tailMessages: 2, summaryChars: 5 });
  };
  let post = async (id: string, body: any) => accepted(id, body);
  let read = async (url: URL) => Response.json(url.pathname.endsWith("/turns") ? { turns: turns.filter(t => t.sessionID === url.pathname.split("/")[2]), hasMore: false } : turns.find(t => t.id === url.pathname.split("/").at(-1)));
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url), "http://localhost"), method = init?.method || "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path: parsed.pathname, method, body });
    return method === "POST" ? post(parsed.pathname.split("/")[2], body) : read(parsed);
  };
  let mutation: any;
  function View() {
    mutation = useCompactSession("fixture");
    const run = overlays((state: any) => state.compactRuns.a);
    return run ? createElement(CompactRunMarker, { run, token: "fixture" }) : null;
  }
  const container = document.createElement("div"); document.body.append(container); const root = createRoot(container);
  const render = () => act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(View))));
  await render();
  const startNotices = toast.getHistory().length;
  const snapshot = (id = "a", text = "/compact preserve the decision\nand its rationale") => {
    let submitted: any;
    act(() => { drafts.getState().setText(id, text); submitted = drafts.getState().prepareSubmission(id); });
    return submitted;
  };
  return {
    client, calls, turns, accepted, render, snapshot, container,
    post: (fn: typeof post) => { post = fn; }, read: (fn: typeof read) => { read = fn; },
    send: (submission: any, id = "a") => mutation.mutateAsync({ sessionID: id, draftKey: id, submission, hint: submission.text.trim().slice(9).trim() }).then(() => true, () => false),
    retry: (id = "a") => {
      const run = overlays.getState().compactRuns[id];
      return mutation.mutateAsync({ sessionID: id, clientMessageID: run.clientMessageID, hint: run.hint }).then(() => true, () => false);
    },
    notices: () => toast.getHistory().slice(startNotices).flatMap(item => "title" in item ? [String(item.title)] : []),
    cleanup: async () => { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = original; toast.dismiss(); },
  };
}

for (const locale of ["zh-CN", "zh-TW", "en"]) for (const failure of ["api", "network"]) {
  test(`${locale}: ${failure} clears the command and retains the transcript retry hint and ID`, async () => {
    const ui = await panel(locale), submitted = ui.snapshot();
    ui.post(async () => { if (failure === "network") throw new TypeError("offline"); return Response.json({ error: "compact_empty" }, { status: 400 }); });
    try {
      await act(async () => assert.equal(await ui.send(submitted), false));
      assert.equal(drafts.getState().ensure("a").text, "");
      assert.equal(drafts.getState().ensure("a").submission, undefined);
      assert.ok(overlays.getState().compactRuns.a.error);
      assert.equal(overlays.getState().compactRuns.a.hint, "preserve the decision\nand its rationale");
      assert.equal(ui.calls.filter(c => c.method === "POST").length, 1);
      if (failure === "api") assert.equal(overlays.getState().compactRuns.a.error.message, translate("composer.compactEmpty", locale));
      ui.post(async (id, body) => ui.accepted(id, body));
      await act(async () => assert.equal(await ui.retry(), true));
      const posts = ui.calls.filter(c => c.method === "POST"); assert.equal(posts.length, 2); assert.deepEqual(posts[1].body, posts[0].body);
      assert.equal(drafts.getState().ensure("a").text, ""); assert.equal(overlays.getState().compactRuns.a, undefined);
    } finally { await ui.cleanup(); }
  });
}

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  for (const failure of ["provider", "detail", "network", "known-detail"]) {
    test(`${locale}: expanded compact failure preserves ${failure} cause without an automatic retry`, async () => {
      const ui = await panel(locale), submitted = ui.snapshot();
      const cause = failure === "network" ? "Failed to fetch" : "openai responses: incomplete: max_output_tokens\nrequest_id: test-request";
      const code = failure === "known-detail" ? "compact_incomplete" : failure === "detail" ? "provider_error" : cause;
      const status = failure === "known-detail" ? 502 : 500;
      ui.post(async () => {
        if (failure === "network") throw new TypeError(cause);
        return Response.json({ error: code, ...(failure.includes("detail") ? { detail: cause } : {}) }, { status });
      });
      try {
        await act(async () => assert.equal(await ui.send(submitted), false));
        await act(async () => ui.container.querySelector("summary")!.click());
        const alert = ui.container.querySelector('[role="alert"]')!;
        assert.ok(alert.textContent?.includes(cause));
        assert.ok(alert.classList.contains("whitespace-pre-wrap"));
        assert.ok(alert.classList.contains("break-words"));
        if (failure === "network") assert.ok(!alert.textContent?.includes("HTTP"));
        else assert.ok(alert.textContent?.includes(`HTTP ${status}`));
        if (failure === "known-detail") assert.ok(alert.textContent?.includes(translate("composer.compactIncomplete", locale)));
        assert.equal(ui.calls.filter(c => c.method === "POST").length, 1);
      } finally { await ui.cleanup(); }
    });
  }
  test(`${locale}: an existing compact failure reveals its stored provider cause without a request`, async () => {
    const ui = await panel(locale);
    const cause = "openai responses: incomplete: max_output_tokens";
    try {
      act(() => {
        overlays.getState().startCompactRun("a", "old-compact");
        overlays.getState().failCompactRun("a", "old-compact", { code: cause, message: translate("composer.compactFailed", locale) });
      });
      await act(async () => ui.container.querySelector("summary")!.click());
      assert.equal(ui.container.querySelector('[role="alert"]')?.textContent, cause);
      assert.equal(ui.calls.length, 0);
    } finally { await ui.cleanup(); }
  });
  test(`${locale}: insufficient compaction capacity shows guidance and request details`, async () => {
    const ui = await panel(locale), submitted = ui.snapshot();
    const detail = "estimated summary input 8000 + margin 256 leaves no usable output space in window 8192";
    ui.post(async () => Response.json({ error: "context_budget_exceeded", detail }, { status: 413 }));
    try {
      await act(async () => assert.equal(await ui.send(submitted), false));
      await act(async () => ui.container.querySelector("summary")!.click());
      const message = ui.container.querySelector('[role="alert"]')!.textContent!;
      assert.ok(message.includes(translate("composer.compactContextBudgetExceeded", locale)));
      assert.ok(message.includes(detail));
      assert.ok(message.includes("HTTP 413"));
      assert.equal(ui.calls.filter(c => c.method === "POST").length, 1);
    } finally { await ui.cleanup(); }
  });
}

for (const result of ["success", "failure"]) test(`late ${result} preserves later text, attachments and another session`, async () => {
  const ui = await panel(), submitted = ui.snapshot(), held = gate<Response>();
  ui.post(async () => held.promise);
  try {
    let pending!: Promise<boolean>;
    await act(async () => { pending = ui.send(submitted); await tick(); });
    assert.equal(drafts.getState().ensure("a").text, "", "clear the command while pending");
    const attachment = { id: "new", name: "later.txt", status: "failed", size: 10, error: "offline" };
    act(() => { drafts.getState().setText("a", "later input"); drafts.getState().setAttachments("a", [attachment]); });
    ui.snapshot("b", "other session"); await ui.render();
    await act(async () => { held.resolve(result === "success" ? ui.accepted("a", { clientMessageID: `compact:${submitted.clientMessageID}` }) : Response.json({ error: "unavailable" }, { status: 503 })); await pending; });
    assert.equal(drafts.getState().ensure("a").text, "later input"); assert.deepEqual(drafts.getState().ensure("a").attachments, [attachment]);
    assert.equal(drafts.getState().ensure("b").text, "other session"); assert.equal(overlays.getState().compactRuns.b, undefined);
    if (result === "failure") {
      assert.equal(drafts.getState().ensure("a").submission, undefined);
      ui.post(async (id, body) => ui.accepted(id, body));
      await act(async () => assert.equal(await ui.retry(), true));
      assert.equal(drafts.getState().ensure("a").text, "later input");
    }
  } finally { await ui.cleanup(); }
});

test("a cleared and recreated draft cannot be acknowledged by an old response", async () => {
  const ui = await panel(), submitted = ui.snapshot(), held = gate<Response>(); ui.post(async () => held.promise);
  try {
    let pending!: Promise<boolean>; await act(async () => { pending = ui.send(submitted); await tick(); });
    act(() => { drafts.getState().clear("a"); }); const replacement = ui.snapshot("a", submitted.text);
    await act(async () => { held.resolve(ui.accepted("a", { clientMessageID: `compact:${submitted.clientMessageID}` })); await pending; });
    assert.equal(drafts.getState().ensure("a").submission, replacement); assert.equal(drafts.getState().ensure("a").text, submitted.text);
  } finally { await ui.cleanup(); }
});

test("a lost POST acknowledgement reconciles the canonical turn without another POST", async () => {
  const ui = await panel(), submitted = ui.snapshot();
  ui.post(async (id, body) => { ui.accepted(id, body); throw new TypeError("lost ACK"); });
  try {
    await act(async () => assert.equal(await ui.send(submitted), true));
    assert.equal(ui.calls.filter(c => c.method === "POST").length, 1); assert.equal(ui.turns.length, 1);
    assert.equal(drafts.getState().ensure("a").text, ""); assert.equal(overlays.getState().compactRuns.a, undefined);
    assert.equal(ui.client.getQueryData<any>(queryKeys.turns("a")).pages[0].turns[0].id, ui.turns[0].id);
  } finally { await ui.cleanup(); }
});

test("offline reconciliation blocks resubmission; later retry finds an older canonical page", async () => {
  const ui = await panel(), submitted = ui.snapshot(); let offline = false;
  ui.post(async (id, body) => { ui.accepted(id, body); offline = true; throw new TypeError("lost ACK"); });
  ui.read(async url => { if (offline) throw new TypeError("offline read"); return Response.json({ turns: [], hasMore: false }); });
  try {
    await act(async () => assert.equal(await ui.send(submitted), false));
    await act(async () => assert.equal(await ui.retry(), false));
    assert.equal(ui.calls.filter(c => c.method === "POST").length, 1); assert.equal(drafts.getState().ensure("a").text, "");
    assert.equal(overlays.getState().compactRuns.a.error.message, translate("composer.compactUnconfirmed", "en"));
    ui.read(async url => Response.json(url.searchParams.has("before") ? { turns: ui.turns, hasMore: false } : { turns: [{ ...ui.turns[0], id: "later", clientMessageID: "other" }], hasMore: true }));
    await act(async () => assert.equal(await ui.retry(), true));
    assert.equal(ui.calls.filter(c => c.method === "POST").length, 1); assert.equal(drafts.getState().ensure("a").text, "");
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) test(`${locale}: accepted POST with failed snapshot refresh is not a failed compact`, async () => {
  const ui = await panel(locale), submitted = ui.snapshot();
  ui.read(async url => { if (!url.pathname.endsWith("/turns")) throw new TypeError("snapshot failed"); return Response.json({ turns: [], hasMore: false }); });
  try {
    await act(async () => assert.equal(await ui.send(submitted), true));
    assert.equal(drafts.getState().ensure("a").text, ""); assert.equal(overlays.getState().compactRuns.a, undefined);
    assert.deepEqual(ui.notices(), [translate("composer.compactRefreshFailed", locale)]);
  } finally { await ui.cleanup(); }
});

test("compact consumes only command text and preserves unsent attachments and references", async () => {
  const ui = await panel();
  const attachment = { id: "file", name: "unsent.txt", size: 10, status: "uploaded", attachment: { id: "file", name: "unsent.txt", size: 10, mime: "text/plain" } };
  const reference = { id: "reference", rootID: "root", path: "README.md", kind: "file" };
  act(() => {
    drafts.getState().setAttachments("a", [attachment]);
    drafts.getState().setProjectReferences("a", [reference]);
  });
  const submitted = ui.snapshot();
  try {
    await act(async () => assert.equal(await ui.send(submitted), true));
    assert.equal(drafts.getState().ensure("a").text, "");
    assert.deepEqual(drafts.getState().ensure("a").attachments, [attachment]);
    assert.deepEqual(drafts.getState().ensure("a").projectReferences, [reference]);
    assert.notEqual(drafts.getState().ensure("a").clientMessageID, submitted.clientMessageID);
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) test(`${locale}: failed compact retries inline without touching a later prepared draft`, async () => {
  const ui = await panel(locale), submitted = ui.snapshot();
  ui.post(async () => Response.json({ error: "compact_not_reduced" }, { status: 400 }));
  try {
    await act(async () => assert.equal(await ui.send(submitted), false));
    const run = overlays.getState().compactRuns.a;
    const row = ui.container.querySelector("[data-compact-run-id]");
    const next = ui.snapshot("a", "next message");
    const retry = Array.from(ui.container.querySelectorAll("button")).find(button => button.textContent === translate("common.retry", locale))!;
    const cancel = Array.from(ui.container.querySelectorAll("button")).find(button => button.textContent === translate("common.cancel", locale))!;
    assert.ok(retry);
    const held = gate<Response>(); ui.post(async () => held.promise);
    await act(async () => { retry.click(); retry.click(); cancel.click(); await waitFor(() => ui.calls.filter(c => c.method === "POST").length === 2); });
    assert.equal(overlays.getState().compactRuns.a.error, undefined);
    assert.equal(overlays.getState().compactRuns.a.startedAt, run.startedAt);
    assert.equal(ui.container.querySelector("[data-compact-run-id]"), row);
    assert.equal(ui.calls.filter(c => c.method === "POST").length, 2, "double click must issue just one retry");
    await act(async () => {
      held.resolve(ui.accepted("a", { clientMessageID: run.clientMessageID }));
      await waitFor(() => !overlays.getState().compactRuns.a);
    });
    assert.equal(drafts.getState().ensure("a").text, "next message");
    assert.equal(drafts.getState().ensure("a").submission, next);
    assert.equal(overlays.getState().compactRuns.a, undefined);
    assert.deepEqual(ui.calls.filter(c => c.method === "POST").map(c => c.body), [
      { hint: "preserve the decision\nand its rationale", clientMessageID: run.clientMessageID },
      { hint: "preserve the decision\nand its rationale", clientMessageID: run.clientMessageID },
    ]);
  } finally { await ui.cleanup(); }
});

test("dismissing a failed compact leaves later input intact", async () => {
  const ui = await panel(), submitted = ui.snapshot();
  ui.post(async () => Response.json({ error: "compact_empty" }, { status: 400 }));
  try {
    await act(async () => assert.equal(await ui.send(submitted), false));
    act(() => { drafts.getState().setText("a", "later input"); });
    const cancel = Array.from(ui.container.querySelectorAll("button")).find(button => button.textContent === translate("common.cancel", "en"))!;
    await act(async () => cancel.click());
    assert.equal(overlays.getState().compactRuns.a, undefined);
    assert.equal(drafts.getState().ensure("a").text, "later input");
    assert.equal(ui.calls.filter(c => c.method === "POST").length, 1);
  } finally { await ui.cleanup(); }
});

test("a second compact submission cannot replace the active run", async () => {
  const ui = await panel(), submitted = ui.snapshot(), held = gate<Response>();
  ui.post(async () => held.promise);
  try {
    let pending!: Promise<boolean>;
    await act(async () => { pending = ui.send(submitted); await tick(); });
    const active = overlays.getState().compactRuns.a;
    const next = ui.snapshot("a", "/compact new hint");
    await act(async () => assert.equal(await ui.send(next), false));
    assert.equal(overlays.getState().compactRuns.a, active);
    assert.equal(drafts.getState().ensure("a").submission, next);
    assert.equal(ui.calls.filter(c => c.method === "POST").length, 1);
    await act(async () => { held.resolve(ui.accepted("a", { clientMessageID: active.clientMessageID })); await pending; });
    assert.equal(drafts.getState().ensure("a").text, "/compact new hint");
  } finally { await ui.cleanup(); }
});

test("a bare compact command clears immediately and retries with an empty hint", async () => {
  const ui = await panel(), submitted = ui.snapshot("a", "/compact");
  ui.post(async () => Response.json({ error: "compact_empty" }, { status: 400 }));
  try {
    await act(async () => assert.equal(await ui.send(submitted), false));
    assert.equal(drafts.getState().ensure("a").text, "");
    assert.equal(overlays.getState().compactRuns.a.hint, "");
    ui.post(async (id, body) => ui.accepted(id, body));
    await act(async () => assert.equal(await ui.retry(), true));
    assert.deepEqual(ui.calls.filter(c => c.method === "POST").map(c => c.body), [
      { clientMessageID: `compact:${submitted.clientMessageID}`, hint: "" },
      { clientMessageID: `compact:${submitted.clientMessageID}`, hint: "" },
    ]);
  } finally { await ui.cleanup(); }
});

test("local-agent sessions hide and skip the /compact slash command", () => {
  const commands = (["clear", "compact", "rename", "summary"] as const).map((id) => ({
    id,
    command: `/${id}`,
    label: id,
    description: id,
    hasArgs: id !== "clear",
    icon: (() => null) as never,
  }));

  assert.deepEqual(filterSlashCommands(commands, {}).map((c: { id: string }) => c.id), [
    "clear",
    "compact",
    "rename",
    "summary",
  ]);
  assert.deepEqual(
    filterSlashCommands(commands, { localAgentSession: true }).map((c: { id: string }) => c.id),
    ["clear", "rename", "summary"],
  );
  assert.deepEqual(
    filterSlashCommands(commands, { assistantConversation: true, localAgentSession: true }).map((c: { id: string }) => c.id),
    ["summary"],
  );

  assert.deepEqual(parseSlashSubmitCommand("/compact keep notes"), {
    id: "compact",
    hint: "keep notes",
  });
  assert.equal(parseSlashSubmitCommand("/compact keep notes", { allowCompact: false }), null);
  assert.equal(parseSlashSubmitCommand("/compact", { allowCompact: false }), null);
  assert.deepEqual(parseSlashSubmitCommand("/clear", { allowCompact: false }), { id: "clear" });
  assert.deepEqual(parseSlashSubmitCommand("/rename New title", { allowCompact: false }), {
    id: "rename",
    title: "New title",
  });
  assert.deepEqual(parseSlashSubmitCommand("/summary focus tests", { allowCompact: false }), {
    id: "summary",
    hint: "focus tests",
  });
});
