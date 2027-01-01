import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement, Fragment } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { self: dom.window, IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const { createRoot } = await import("react-dom/client");
const { QueryClient, useQuery } = await import("@tanstack/react-query");
const { TestProviders } = await import("./transcript-providers.ts");
const server = await createTestViteServer();
const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
const { ComposerApprovalBar } = await server.ssrLoadModule("/src/components/ComposerApprovalBar.tsx");
const { ClientCapabilitiesContext, browserCapabilities } = await server.ssrLoadModule("/src/lib/clientCapabilities.tsx");
const { useConversationSummary } = await server.ssrLoadModule("/src/studio/useConversationSummary.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const approvedSession = { id: "child", title: "Child", provider: "fixture", model: "fixture", activeMode: "code", modeLease: "session", pinned: false, pinnedOrder: 0, createdAt: "2026-10-13T00:00:00Z", updatedAt: "2026-10-13T00:00:00Z", lastActivityAt: "2026-10-13T00:00:00Z", running: false, approvalMode: "auto", backgroundProcessCount: 0 };
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

async function panel(kind: "tool" | "capability" | "app" | "relay-app" | "task" | "project" | "agent", post: typeof fetch, locale = "en", withSummary = false, taskPayload = {}, diagnostics = false) {
  setLocale(locale);
  const app = kind === "app" || kind === "relay-app";
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } });
  const approval = {
    type: "approval", approvalID: "approval", sessionID: kind === "task" || kind === "project" ? "assistant" : "child", approvalKind: kind === "agent" ? "agent_permission" : kind === "capability" ? "capability" : "tool_call",
    payload: kind === "agent" ? taskPayload : app ? { toolName: "builtin_computer_use_app", scope: "computer", operation: "use_app", appID: "fixture.app" }
      : kind === "task" ? { toolName: "builtin_assistant_task_dispatch", scope: "session", operation: "assistant_task_dispatch", projectName: "Example project", targetSessionTitle: "Project conversation", taskPrompt: "First line\n<script>literal task text</script>", ...taskPayload }
      : kind === "project" ? { toolName: "builtin_assistant_project", scope: "project", operation: "assistant_project_create", projectName: "pudding-core", rootDirs: ["/workspace/pudding-core"], paths: ["/workspace/pudding-core"], approvalMode: "auto", ...taskPayload }
      : kind === "capability" ? { targetMode: "code" } : { toolName: "builtin_command_run", scope: "project", operation: "shell", command: "pwd", execution: "sandbox", ...taskPayload },
  };
  if (kind === "app") queryClient.setQueryData(queryKeys.desktopApplicationIdentity("fixture.app", locale), { appID: "fixture.app", name: "Fixture app", iconURL: "" });
  queryClient.setQueryData(queryKeys.settings(), { settings: { developer_approval_diagnostics: String(diagnostics) } });
  let latest = [approval];
  let refresh: () => Promise<{ approvals: typeof latest }> = async () => ({ approvals: latest });
  let reads = 0;
  const posts: string[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (withSummary && init?.method !== "POST") {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path === "/sessions/parent/turns") return Response.json({ turns: [], hasMore: false });
      if (path === "/sessions/parent/approvals") { reads++; return Response.json(await refresh()); }
    }
    assert.equal(init?.method, "POST");
    posts.push(String(input));
    return post(input, init);
  };
  const toastStart = toast.getHistory().length;
  function Summary() {
    const summary = useConversationSummary("fixture", { ...approvedSession, id: "parent" }, []);
    return createElement("span", { "data-summary-ready": summary.ready }, summary.status);
  }
  function View() {
    const { data } = useQuery({ queryKey: queryKeys.approvals("parent"), queryFn: () => { reads++; return refresh(); }, initialData: { approvals: latest } });
    const current = data?.approvals[0];
    return createElement(Fragment, null,
      current ? createElement(ComposerApprovalBar, { key: current.approvalID, approval: current, token: "fixture" }) : null,
      withSummary ? createElement(Summary) : null);
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const view = kind === "relay-app"
    ? createElement(ClientCapabilitiesContext.Provider, { value: browserCapabilities({ device: { mode: "relay" } }, false) }, createElement(View))
    : createElement(View);
  await act(async () => root.render(createElement(TestProviders, { client: queryClient }, view)));
  const button = (action: "approve" | "deny") => {
    const buttons = [...container.querySelectorAll<HTMLButtonElement>(app ? "button" : '[role="option"]')];
    return action === "approve" ? buttons[0] : buttons.at(-1)!;
  };
  // Query completion and its observer render can occur on separate tasks.
  const ready = () => queryClient.isFetching() === 0 && (latest.length === 0
    ? !container.querySelector('[data-approval-panel]')
    : [button("approve"), button("deny")].every(element => element && !element.disabled && element.getAttribute("aria-disabled") !== "true"));
  const settled = async () => {
    const deadline = Date.now() + 5000;
    while (!ready() && Date.now() < deadline) await act(async () => { await settle(); });
    assert.equal(ready(), true, "approval controls and canonical refresh must settle");
    await act(async () => { await settle(); });
  };
  return {
    posts, queryClient, approval, button, settled, get reads() { return reads; },
    messages: () => toast.getHistory().slice(toastStart).flatMap(item => "title" in item ? [String(item.title)] : []),
    complete: () => { latest = []; },
    setRefresh: (fn: typeof refresh) => { refresh = fn; },
    click: async (action: "approve" | "deny", waitForRefresh = true) => { assert.ok(button(action) && !button(action).disabled && button(action).getAttribute("aria-disabled") !== "true"); await act(async () => { if (app) button(action).click(); else button(action).dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true })); await settle(); }); if (waitForRefresh) await settled(); },
    cleanup: async () => { await act(async () => root.unmount()); queryClient.clear(); container.remove(); globalThis.fetch = originalFetch; toast.dismiss(); },
  };
}

for (const locale of ["zh-CN", "zh-TW", "en"]) for (const inProject of [false, true]) {
  test(`${locale}/${inProject ? "project" : "standalone"}: existing conversation dispatch shows the full task and only approves one call in the assistant`, async () => {
    const ui = await panel("task", async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { scope: "turn" });
      ui.complete();
      return Response.json({ status: "approved", session: { ...approvedSession, id: "assistant", activeMode: "chat" } }, { status: 202 });
    }, locale, false, { projectName: inProject ? "Example project" : undefined });
    try {
      const details = document.querySelector('[data-assistant-task-approval]')!;
      assert.equal(details.textContent?.includes("Example project"), inProject);
      assert.ok(details.textContent?.includes("Project conversation"));
      assert.ok(details.textContent?.includes("First line\n<script>literal task text</script>"));
      assert.equal(details.querySelector("script"), null, "task text is never executed as HTML");
      assert.ok(details.textContent?.includes(translate("assistantTaskApproval.conversation", locale)));
      assert.equal(document.querySelectorAll('[data-approval-panel] [role="option"]').length, 2, "no persistent or whole-session dispatch grant");
      assert.ok(ui.button("approve").textContent?.includes(translate("assistantTaskApproval.approve", locale)));
      await ui.click("approve");
      assert.deepEqual(ui.posts, ["/sessions/assistant/approvals/approval/approve"]);
    } finally { await ui.cleanup(); }
  });
}

test("follow-up dispatch can be rejected directly from the assistant", async () => {
  const ui = await panel("task", async () => {
    ui.complete();
    return Response.json({ status: "denied" }, { status: 202 });
  }, "en", false, { toolName: "builtin_assistant_task_send" });
  try {
    await ui.click("deny");
    assert.deepEqual(ui.posts, ["/sessions/assistant/approvals/approval/deny"]);
  } finally { await ui.cleanup(); }
});

test("keyboard navigation scrolls the approval body to reveal the last choice", async () => {
  const ui = await panel("capability", async () => { throw new Error("navigation must not submit approval"); });
  try {
    const body = document.querySelector<HTMLElement>("[data-approval-body]")!;
    const list = body.querySelector<HTMLElement>('[role="listbox"]')!;
    const last = ui.button("deny");
    body.getBoundingClientRect = () => ({ top: 100, bottom: 300 } as DOMRect);
    list.getBoundingClientRect = () => ({ top: 200, bottom: 500 } as DOMRect);
    last.getBoundingClientRect = () => ({ top: 420, bottom: 500 } as DOMRect);
    body.scrollTop = 0;
    await act(async () => { list.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "End", bubbles: true })); });
    assert.equal(body.scrollTop, 204, "the last choice is scrolled into the panel's viewport");
    assert.equal(list.scrollTop, 0, "the menu has no separate scrolling region");
    assert.deepEqual(ui.posts, []);
  } finally { await ui.cleanup(); }
});

for (const action of ["approve", "deny"] as const) {
  test(`Relay app ${action}: show the requested app ID and allow a decision without desktop identity lookup`, async () => {
    let submittedScope: string | undefined;
    const ui = await panel("relay-app", async (_input, init) => {
      submittedScope = JSON.parse(String(init?.body)).scope;
      ui.complete();
      return Response.json(action === "approve" ? { status: "approved", session: approvedSession } : { status: "denied" }, { status: 202 });
    });
    try {
      const card = document.querySelector("[data-approval-panel]")!;
      assert.ok(card.textContent?.includes("fixture.app"));
      assert.ok(card.querySelector('[data-slot="identity-icon"] svg'));
      assert.equal(ui.button("approve").disabled, false);
      assert.equal(ui.button("deny").disabled, false);
      await ui.click(action);
      assert.deepEqual(ui.posts, [`/sessions/child/approvals/approval/${action}`]);
      if (action === "approve") assert.equal(submittedScope, "session");
      assert.deepEqual(ui.messages(), []);
      assert.equal(document.querySelector("[data-approval-panel]"), null);
    } finally { await ui.cleanup(); }
  });
}

for (const kind of ["tool", "capability", "app"] as const) for (const action of ["approve", "deny"] as const) {
  test(`${kind} ${action}: a failed submission is reported, targets the child, refreshes the parent and allows deliberate retry`, async () => {
    let attempt = 0;
    const ui = await panel(kind, async () => {
      if (++attempt === 1) throw new TypeError("Failed to fetch");
      ui.complete();
      return Response.json(action === "deny" ? { status: "denied" } : { status: "approved", session: approvedSession }, { status: 202 });
    });
    try {
      await ui.click(action);
      assert.equal(ui.posts.length, 1, "never automatically repeats a decision");
      assert.equal(ui.posts[0], `/sessions/child/approvals/approval/${action}`);
      assert.equal(ui.reads, 1, "parent approval list is refreshed for a child decision");
      assert.ok(ui.messages().some(message => message.includes(translate(action === "deny" ? "transcript.approvalDenyFailed" : "transcript.approvalApproveFailed"))));
      await ui.click(action);
      assert.equal(ui.posts.length, 2);
      assert.equal(ui.messages().length, 1, "successful retry must not report another failure");
      assert.equal(Boolean(document.querySelector('[data-approval-panel]')), false, "only the authoritative empty list removes the panel");
    } finally { await ui.cleanup(); }
  });
}

test("controls stay busy until the refreshed snapshot arrives after a failed request", async () => {
  let release!: (value: { approvals: any[] }) => void;
  const ui = await panel("tool", async () => Response.json({ error: "unavailable" }, { status: 503 }));
  ui.setRefresh(() => new Promise(resolve => { release = resolve; }));
  try {
    await ui.click("approve", false);
    assert.equal(ui.button("approve").getAttribute("aria-disabled"), "true");
    assert.equal(ui.button("deny").getAttribute("aria-disabled"), "true");
    assert.equal(ui.posts.length, 1);
    await act(async () => { release({ approvals: [ui.approval] }); await settle(); });
    await ui.settled();
    assert.notEqual(ui.button("approve").getAttribute("aria-disabled"), "true");
  } finally { await ui.cleanup(); }
});

test("a mounted conversation summary does not replace the approval query's refresh function", async () => {
  const ui = await panel("tool", async () => {
    ui.complete();
    return Response.json({ status: "approved", session: approvedSession }, { status: 202 });
  }, "en", true);
  try {
    await act(settle);
    assert.ok(document.querySelector('[data-summary-ready="true"]'));
    await ui.click("approve", false);
    await act(settle);
    assert.deepEqual(ui.messages(), [], "successful approval and refresh must not report an uncertain result");
    assert.equal(Boolean(document.querySelector('[data-approval-panel]')), false);
    assert.equal(ui.posts.length, 1);
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  test(`${locale}: expired context and an already handled request keep distinct feedback after the panel disappears`, async () => {
    for (const [status, error, key] of [[409, "approval_context_changed", "transcript.approvalContextChanged"], [404, "not_found", "transcript.approvalUnavailable"]] as const) {
      const ui = await panel("capability", async () => { ui.complete(); return Response.json({ error }, { status }); }, locale);
      try {
        await ui.click("approve");
        assert.equal(Boolean(document.querySelector('[data-approval-panel]')), false);
        assert.deepEqual(ui.messages(), [translate(key, locale)]);
        assert.equal(ui.posts.length, 1);
      } finally { await ui.cleanup(); }
    }
  });
}

test("a newer snapshot can replace the approval refresh without reporting failure or repeating the decision", async () => {
  let releaseReplacement!: (value: { approvals: any[] }) => void;
  let reads = 0;
  const ui = await panel("tool", async () => {
    ui.complete();
    return Response.json({ status: "approved", session: approvedSession });
  });
  ui.setRefresh(() => ++reads === 1 ? new Promise(() => {}) : new Promise(resolve => { releaseReplacement = resolve; }));
  try {
    await ui.click("approve", false);
    assert.equal(reads, 1);
    let replacement!: Promise<void>;
    await act(async () => {
      replacement = ui.queryClient.invalidateQueries({ queryKey: queryKeys.approvals("parent"), exact: true });
      await settle();
      // Consecutive SSE events can replace the replacement before it settles.
      replacement = ui.queryClient.invalidateQueries({ queryKey: queryKeys.approvals("parent"), exact: true });
      await settle();
    });
    assert.equal(reads, 3);
    assert.deepEqual(ui.messages(), [], "query cancellation is not a refresh failure");
    assert.equal(ui.button("approve").getAttribute("aria-disabled"), "true", "wait for the replacement snapshot before allowing another decision");
    await act(async () => { releaseReplacement({ approvals: [] }); await replacement; await settle(); });
    await ui.settled();
    assert.equal(Boolean(document.querySelector('[data-approval-panel]')), false);
    assert.deepEqual(ui.messages(), []);
    assert.equal(ui.posts.length, 1, "never automatically repeat an approval decision");
  } finally { await ui.cleanup(); }
});

test("a rejected refresh is reported without claiming success or dropping the pending request", async () => {
  const ui = await panel("tool", async () => { throw new TypeError("Failed to fetch"); });
  ui.setRefresh(async () => { throw new Error("Still offline"); });
  try {
    await ui.click("deny");
    assert.equal(ui.posts.length, 1);
    assert.ok(document.querySelector('[data-approval-panel]'));
    assert.ok(ui.messages().some(message => message.includes(translate("transcript.approvalDenyFailed"))));
    assert.ok(ui.messages().some(message => message.includes(translate("transcript.approvalRefreshFailed"))));
  } finally { await ui.cleanup(); }
});

test("access errors tell the user to reconnect rather than treating the decision as accepted", async () => {
  const ui = await panel("tool", async () => Response.json({ error: "unauthorized" }, { status: 401 }));
  try {
    await ui.click("approve");
    assert.ok(ui.messages().some(message => message.includes(translate("transcript.approvalAccessFailed"))));
    assert.ok(document.querySelector('[data-approval-panel]'));
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  test(`${locale}: unsupported session scope reports the limitation and keeps approval pending`, async () => {
    const ui = await panel("tool", async () => Response.json({ error: "approval_scope_unsupported" }, { status: 400 }), locale);
    try {
      await ui.click("approve");
      assert.ok(document.querySelector('[data-approval-panel]'), "unsupported scope must remain pending");
      assert.deepEqual(ui.messages(), [translate("transcript.approvalScopeUnsupported", locale)]);
      assert.equal(ui.posts.length, 1);
    } finally { await ui.cleanup(); }
  });
}

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  test(`${locale}: assistant project creation approval renders localized copy, policy and directories without duplicate paths`, async () => {
    const ui = await panel("project", async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { scope: "turn" });
      ui.complete();
      return Response.json({ status: "approved", session: { ...approvedSession, id: "assistant", activeMode: "chat" } }, { status: 202 });
    }, locale);
    try {
      const panelNode = document.querySelector("[data-approval-panel]")!;
      const details = document.querySelector("[data-assistant-project-approval]")!;
      assert.ok(panelNode.textContent?.includes(translate("assistantProjectApproval.title", locale)));
      assert.ok(panelNode.textContent?.includes(translate("assistantProjectApproval.reason", locale)));
      assert.ok(details.textContent?.includes("pudding-core"));
      assert.ok(details.textContent?.includes(translate("composer.projectApproval.auto", locale)));
      assert.deepEqual([...panelNode.querySelectorAll("code")].map((node) => node.textContent), ["/workspace/pudding-core"]);
      assert.ok(ui.button("approve").textContent?.includes(translate("assistantProjectApproval.approve", locale)));
      assert.ok(ui.button("deny").textContent?.includes(translate("assistantProjectApproval.deny", locale)));
      await ui.click("approve");
      assert.deepEqual(ui.posts, ["/sessions/assistant/approvals/approval/approve"]);
    } finally { await ui.cleanup(); }
  });
}

test("assistant project creation without directories renders an empty-directory label and can be denied", async () => {
  const ui = await panel("project", async () => {
    ui.complete();
    return Response.json({ status: "denied" }, { status: 202 });
  }, "zh-CN", false, { rootDirs: [], paths: [] });
  try {
    const details = document.querySelector("[data-assistant-project-approval]")!;
    assert.ok(details.textContent?.includes(translate("assistantProjectApproval.noDirectories", "zh-CN")));
    await ui.click("deny");
    assert.deepEqual(ui.posts, ["/sessions/assistant/approvals/approval/deny"]);
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) {
  test(`${locale}: command approval explains why the previous authorization was not reused`, async () => {
    const ui = await panel("tool", async () => Response.json({ status: "approved", session: approvedSession }), locale, false, { sessionGrantMissReason: "arguments_changed" }, true);
    try {
      assert.equal(document.querySelector("[data-command-reuse-miss]")?.textContent, translate("commandApproval.reuse.detail", locale).replace("{reason}", translate("commandApproval.reuse.arguments", locale)));
    } finally { await ui.cleanup(); }
  });
}

test("approval diagnostics stay hidden by default and respond to the developer switch", async () => {
  const ui = await panel("tool", async () => Response.json({ status: "approved", session: approvedSession }), "en", false, { sessionGrantMissReason: "arguments_changed" });
  try {
    assert.equal(document.querySelector("[data-command-reuse-miss]"), null);
    for (const enabled of [true, false]) {
      await act(async () => {
        ui.queryClient.setQueryData(queryKeys.settings(), { settings: { developer_approval_diagnostics: String(enabled) } });
        await settle();
      });
      assert.equal(Boolean(document.querySelector("[data-command-reuse-miss]")), enabled);
      assert.ok(document.querySelector("[data-approval-panel]"), "diagnostics must not remove approval controls");
    }
  } finally { await ui.cleanup(); }
});

for (const action of ["approve", "deny"] as const) test(`ACP permission ${action} keeps exact option IDs and native arguments`, async () => {
  const ui = await panel("agent", async (url, init) => {
    assert.equal(JSON.parse(String(init?.body)).optionID, action === "approve" ? "opaque-allow-id" : "opaque-deny-id");
    ui.complete();
    return Response.json({ status: "approved", session: approvedSession }, { status: 202 });
  }, "en", false, { source: "Antigravity", toolCall: { name: "run_command", rawInput: { command: "echo fixture" } }, options: [ {optionId:"opaque-allow-id",name:"Allow exactly once",kind:"allow_once"}, {optionId:"opaque-deny-id",name:"Reject exactly once",kind:"reject_once"} ] });
  try {
    const text = document.body.textContent || "";
    assert.ok(text.includes("Allow exactly once"));
    assert.ok(text.includes("Reject exactly once"));
    assert.ok(text.includes("echo fixture"));
    assert.ok(!text.includes(translate("transcript.approvalAllowSession", "en")));
    await ui.click(action);
  } finally { await ui.cleanup(); }
});

test("native ACP prompts explain why approval stayed manual alongside the actual command", async () => {
  const ui = await panel("agent", async () => assert.fail("prompt must wait for a decision"), "zh-CN", false, {
    source: "Custom CLI", approvalReason: "no_reviewer",
    toolCall: { kind: "execute", rawInput: { command: "echo fixture" } },
    options: [{ optionId: "once", name: "Allow", kind: "allow_once" }, { optionId: "reject", name: "Reject", kind: "reject_once" }],
  });
  try {
    assert.ok(document.querySelector("[data-approval-panel]")?.textContent?.includes(translate("transcript.audit.policy.no_reviewer", "zh-CN")));
    assert.ok(document.querySelector("[data-approval-command]")?.textContent?.includes("echo fixture"));
  } finally { await ui.cleanup(); }
});

test("command approval merges command and full non-truncated paths into one container", async () => {
  const longPath = "/Users/developer/workspace/github.com/teatak/pudding-desktop/.codex-tmp/acp-permissions/workspace";
  const ui = await panel("tool", async () => Response.json({ status: "approved", session: approvedSession }), "zh-CN", false, {
    command: "npm --prefix web run typecheck",
    paths: [longPath],
  });
  try {
    const commandBox = document.querySelector("[data-approval-command]")!;
    assert.ok(commandBox);
    const pathsBlock = commandBox.querySelector("[data-approval-paths]")!;
    assert.ok(pathsBlock);
    assert.ok(pathsBlock.textContent?.includes(longPath));
    assert.equal(pathsBlock.querySelector(".truncate"), null);
    assert.ok(pathsBlock.querySelector(".break-all"));
  } finally { await ui.cleanup(); }
});

test("an Antigravity plan is readable before choosing the agent's permission option", async () => {
  const plan = "## Proposed changes\n\n1. Review the diff.";
  const ui = await panel("agent", async (_url, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { optionID: "reject-plan" });
    ui.complete();
    return Response.json({ status: "denied", session: approvedSession });
  }, "en", false, {
    source: "Antigravity",
    toolCall: { name: "exit_plan_mode", title: "Run exit_plan_mode", rawInput: {
      plan, reason: "Ready for review",
    } },
    options: [
      { optionId: "allow-plan", name: "Allow", kind: "allow_once" },
      { optionId: "reject-plan", name: "Deny", kind: "reject_once" },
    ],
  });
  try {
    const panelNode = document.querySelector("[data-approval-panel]")!;
    assert.equal(panelNode.querySelector("h2")?.textContent, "Proposed changes");
    assert.equal(panelNode.querySelector("ol li")?.textContent, "Review the diff.");
    assert.deepEqual(JSON.parse(panelNode.querySelector("[data-agent-permission-details]")!.textContent!), { reason: "Ready for review" });
    const source = [...panelNode.querySelectorAll("button")].find(node => node.getAttribute("aria-label") === translate("project.browserSource", "en"));
    assert.ok(source);
    await act(async () => source.click());
    assert.equal(panelNode.querySelector("pre code")?.textContent, plan);
    assert.equal(ui.posts.length, 0);
    await ui.click("deny");
    assert.equal(ui.posts.length, 1);
  } finally { await ui.cleanup(); }
});

test("ACP command approval renders source badge, combined command/cwd, native flags, and structured options without content:null", async () => {
  const cwd = "/Users/developer/workspace/github.com/teatak/pudding-desktop/.codex-tmp/acp-probe/workspace";
  const ui = await panel("agent", async (_url, init) => {
    assert.equal(JSON.parse(String(init?.body)).optionID, "allow-always-opaque");
    ui.complete();
    return Response.json({ status: "approved", session: approvedSession }, { status: 202 });
  }, "zh-CN", false, {
    source: "Antigravity",
    toolCall: {
      name: "run_command",
      title: "npm test",
      kind: "execute",
      content: null,
      rawInput: {
        CommandLine: "npm test",
        Cwd: cwd,
        BypassSandbox: true,
        toolSummary: "运行单元测试",
      },
    },
    options: [
      { optionId: "allow-always-opaque", name: "Allow Always", kind: "allow_always" },
      { optionId: "reject-once-opaque", name: "Deny Once", kind: "reject_once" },
    ],
  });
  try {
    const panelNode = document.querySelector("[data-approval-panel]")!;
    const text = panelNode.textContent || "";
    assert.equal(document.querySelector("[data-approval-source]")?.textContent, "Antigravity");
    assert.ok(text.includes(translate("transcript.approvalToolCallTitle", "zh-CN")));
    assert.ok(text.includes("运行单元测试"));
    assert.ok(text.includes(translate("transcript.toolCommandRun", "zh-CN")));
    const original = document.querySelector<HTMLDetailsElement>("[data-agent-permission-original]")!;
    assert.equal(original.open, false);
    assert.ok(original.textContent?.includes("run_command"));
    const commandBox = document.querySelector("[data-approval-command]")!;
    assert.ok(commandBox.textContent?.includes("npm test"));
    assert.ok(commandBox.querySelector("[data-approval-paths]")?.textContent?.includes(cwd));
    const details = document.querySelector("[data-agent-permission-details]")?.textContent || "";
    assert.ok(details.includes("BypassSandbox"));
    assert.equal(details.includes("content"), false);
    assert.ok(ui.button("approve").textContent?.includes(translate("transcript.approvalAgentLabel.allowAlways", "zh-CN")));
    assert.ok(ui.button("deny").textContent?.includes(translate("transcript.approvalAgentLabel.rejectOnce", "zh-CN")));
    assert.equal(text.includes("Allow Always"), false);
    assert.equal(text.includes("Deny Once"), false);
    assert.ok(text.includes(translate("transcript.approvalAgentOption.allowAlways", "zh-CN")));
    assert.ok(text.includes(translate("transcript.approvalAgentOption.rejectOnce", "zh-CN")));
    assert.equal(text.includes(translate("transcript.approvalAllowSession", "zh-CN")), false);
    await ui.click("approve");
  } finally { await ui.cleanup(); }
});

test("ACP can remember a verified project script using its one-time option", async () => {
  const scriptPath = "/project/Tools/build.sh";
  const permission = {
    source: "Antigravity",
    toolCall: { name: "run_command", kind: "execute", rawInput: { CommandLine: "bash Tools/build.sh", BypassSandbox: true } },
    options: [
      { optionId: "single", name: "Allow Once", kind: "allow_once" },
      { optionId: "skip", name: "Deny Once", kind: "reject_once" },
    ],
  };
  for (const remember of [true, false]) {
    let body: unknown;
    const ui = await panel("agent", async (_input, init) => {
      body = JSON.parse(String(init?.body));
      ui.complete();
      return Response.json({ status: "approved", session: approvedSession }, { status: 202 });
    }, "zh-CN", false, {
      ...permission,
      sessionGrant: remember ? { kind: "host_script", execution: "host", scriptPath, cwd: "/project" } : undefined,
    });
    try {
      const choice = [...document.querySelectorAll('[data-approval-panel] [role="option"]')]
        .find(option => option.textContent?.includes(translate("commandApproval.allowHostScriptSession", "zh-CN")));
      assert.equal(Boolean(choice), remember);
      if (remember) {
        assert.ok(document.querySelector("[data-approval-panel]")?.textContent?.includes(scriptPath));
        assert.ok(choice?.textContent?.includes(translate("commandApproval.allowAgentScriptDescription", "zh-CN")));
        await act(async () => { choice.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true })); });
        await ui.settled();
      } else {
        await ui.click("approve");
      }
      assert.deepEqual(body, { scope: remember ? "session" : "turn", projectDirs: [], optionID: "single" });
    } finally { await ui.cleanup(); }
  }
});

test("host scripts require explicit session consent and keep the one-time default", async () => {
  const sessionGrant = { kind: "host_script", execution: "host", executable: "/bin/bash", scriptPath: "/project/Tools/BuildMac.sh", cwd: "/project" };
  for (const action of ["once", "remember", "no-grant"]) {
    let body: unknown;
    const ui = await panel("tool", async (_input, init) => {
      body = JSON.parse(String(init?.body));
      ui.complete();
      return Response.json({ status: "approved", session: approvedSession }, { status: 202 });
    }, "zh-CN", false, {
      command: "bash Tools/BuildMac.sh release", execution: "host",
      sessionGrant: action === "no-grant" ? undefined : sessionGrant,
    });
    try {
      const options = [...document.querySelectorAll('[data-approval-panel] [role="option"]')];
      const remember = options.find(option => option.textContent?.includes(translate("commandApproval.allowHostScriptSession", "zh-CN")));
      assert.equal(Boolean(remember), action !== "no-grant");
      if (action === "remember") {
        assert.ok(remember?.textContent?.includes(translate("commandApproval.allowHostScriptSessionDescription", "zh-CN")));
        assert.ok(document.querySelector("[data-approval-panel]")?.textContent?.includes(sessionGrant.scriptPath));
        await act(async () => { remember.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true })); });
        await ui.settled();
      } else {
        await ui.click("approve");
      }
      assert.deepEqual(body, { scope: action === "remember" ? "session" : "turn", projectDirs: [] });
      assert.deepEqual(ui.posts, ["/sessions/child/approvals/approval/approve"]);
    } finally { await ui.cleanup(); }
  }
});

test("Antigravity push approval only remembers an offered target by explicit choice", async () => {
  const repository = "/projects/account-server";
  const permission = {
    source: "Antigravity",
    toolCall: { name: "run_command", kind: "execute", rawInput: { CommandLine: `git -C ${repository} push origin test`, BypassSandbox: true } },
    options: [
      { optionId: "opaque-once", name: "Allow Once", kind: "allow_once" },
      { optionId: "opaque-deny", name: "Deny Once", kind: "reject_once" },
    ],
  };
  const gitPushGrant = { repository, remote: "origin", branch: "test" };
  for (const action of ["remember", "approve", "deny", "no-grant"] as const) {
    let body: unknown;
    const ui = await panel("agent", async (_input, init) => {
      body = JSON.parse(String(init?.body));
      ui.complete();
      return Response.json({ status: "approved", session: approvedSession }, { status: 202 });
    }, "zh-CN", false, action === "no-grant" ? permission : { ...permission, gitPushGrant });
    try {
      const choices = [...document.querySelectorAll('[data-approval-panel] [role="option"]')];
      const remember = choices.find(choice => choice.textContent?.includes(translate("commandApproval.rememberPush", "zh-CN")));
      assert.equal(choices.length, action === "no-grant" ? 2 : 3);
      assert.equal(Boolean(remember), action !== "no-grant");
      if (action === "remember") {
        assert.ok(remember?.textContent?.includes("account-server"));
        assert.ok(remember.textContent.includes("origin/test"));
        await act(async () => { remember.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true })); });
        await ui.settled();
      } else {
        await ui.click(action === "deny" ? "deny" : "approve");
      }
      assert.deepEqual(body, {
        scope: action === "remember" ? "session" : "turn",
        projectDirs: [],
        optionID: action === "deny" ? "opaque-deny" : "opaque-once",
      });
      assert.deepEqual(ui.posts, ["/sessions/child/approvals/approval/approve"]);
    } finally { await ui.cleanup(); }
  }
});

for (const locale of ["zh-CN", "zh-TW", "en", "ja", "ko", "es", "de", "fr"]) test(`${locale}: ACP standard permission options are localized without losing custom scopes`, async () => {
  const options = [
    { optionId: "once", name: "Allow", kind: "allow_once", key: "allowOnce" },
    { optionId: "session", name: "Allow for session", kind: "allow_session", key: "allowSession" },
    { optionId: "always", name: "Always Allow", kind: "allow_always", key: "allowAlways" },
    { optionId: "reject-once", name: "Deny", kind: "reject_once", key: "rejectOnce" },
    { optionId: "reject-always", name: "Always Deny", kind: "reject_always", key: "rejectAlways" },
    { optionId: "session-target", name: "python3 -c 'print(42)'", kind: "allow_session", key: "allowSession" },
    { optionId: "custom-scope", name: "Allow commands in this directory", kind: "allow_always", key: "allowAlways" },
    { optionId: "custom-kind", name: "Inspect before deciding", kind: "custom", key: null },
  ];
  const ui = await panel("agent", async () => Response.json({ status: "approved", session: approvedSession }), locale, false, {
    source: "Antigravity", toolCall: { name: "run_command", rawInput: { CommandLine: "echo fixture" } }, options,
  });
  try {
    const choices = [...document.querySelectorAll('[data-approval-panel] [role="option"]')];
    assert.equal(choices.length, options.length);
    for (const [index, option] of options.entries()) {
      if (option.key) {
        const key = `transcript.approvalAgentLabel.${option.key}`;
        assert.notEqual(translate(key, locale), key);
        assert.ok(choices[index].textContent?.includes(translate(key, locale)));
      }
      if (index >= 5) assert.ok(choices[index].textContent?.includes(option.name), "custom semantics must remain visible");
    }
  } finally { await ui.cleanup(); }
});

test("ACP file tool approval renders non-duplicated paths and extra native fields without content:null", async () => {
  const filePath = "/Users/developer/workspace/github.com/teatak/pudding-desktop/web/src/styles.css";
  const ui = await panel("agent", async () => Response.json({ status: "approved", session: approvedSession }), "en", false, {
    source: "Antigravity",
    toolCall: {
      name: "view_file",
      title: "Read styles.css",
      kind: "read",
      content: null,
      rawInput: {
        AbsolutePath: filePath,
        path: filePath,
        StartLine: 1,
        EndLine: 40,
      },
    },
    options: [
      { optionId: "allow-once", name: "Allow", kind: "allow_once" },
      { optionId: "reject-once", name: "Deny", kind: "reject_once" },
    ],
  });
  try {
    const pathsBlock = document.querySelector("[data-approval-paths]")!;
    assert.ok(pathsBlock);
    assert.ok(pathsBlock.textContent?.includes(filePath));
    assert.equal(pathsBlock.querySelector(".break-all")?.textContent, filePath);
    const details = document.querySelector("[data-agent-permission-details]")?.textContent || "";
    assert.ok(details.includes("StartLine"));
    assert.ok(details.includes("EndLine"));
    assert.equal(details.includes("content"), false);
  } finally { await ui.cleanup(); }
});
