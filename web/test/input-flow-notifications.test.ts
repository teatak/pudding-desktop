import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { createInputFlowTools } = await server.ssrLoadModule("/src/mcp/inputFlowTools.ts");
const { showInputFlow, useInputFlowStore } = await server.ssrLoadModule("/src/state/inputFlowStore.ts");
const { setLocale } = await server.ssrLoadModule("/src/i18n/index.ts");
const { InputFlowPanel } = await server.ssrLoadModule("/src/components/transcript/InputFlowToolPart.tsx");
type Notification = { kind: string; id: string; title: string; body: string; sessionID: string };

function nativeBridge(t: TestContext, notify: (request: Notification) => Promise<boolean>) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    localStorage: { setItem() {} },
    puddingElectronDesktop: { notifyIfBackground: notify },
  } });
  useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });
  t.after(() => {
    useInputFlowStore.setState({ requests: [], attentionRequests: [], drafts: {} });
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  });
}

const question = {
  title: "Which plan should I use?", type: "form",
  steps: [{ id: "plan", type: "text_input", title: "Plan" }],
  _pudding_session_id: "question-owner", _pudding_request_id: "turn:question",
};

test("new waiting and asynchronous questions carry their canonical identity to native delivery", async (t) => {
  const notifications: Notification[] = [];
  nativeBridge(t, async (request) => { notifications.push(request); return true; });
  const tool = createInputFlowTools()[0];
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    setLocale(locale);
    for (const waitSeconds of [60, 0]) {
      notifications.length = 0;
      const result = await tool.handler({ ...question, waitSeconds });
      assert.deepEqual(notifications, [{ kind: "input", id: question._pudding_request_id, title: "Pudding", body: question.title, sessionID: question._pudding_session_id }]);
      assert.equal(JSON.parse(result.content[0].text).status, "awaiting_user");
      const request = useInputFlowStore.getState().requests[0];
      assert.equal(request.id, question._pudding_request_id);
      showInputFlow(request);
      useInputFlowStore.getState().setDraft(request, "plan", "draft");
      assert.equal(notifications.length, 1, "reopening and editing a question do not send another notification");
    }
  }
});

test("invalid or credential questions never display a panel or notify", async (t) => {
  const notifications: Notification[] = [];
  nativeBridge(t, async (request) => { notifications.push(request); return true; });
  const tool = createInputFlowTools()[0];
  for (const invalid of [{ title: " " }, { type: "invalid" }, { steps: [] }, { steps: [{}] }, { steps: [null] },
    { steps: [{ id: "plan", title: "Plan", type: "unsupported" }] }, { steps: [{ id: "plan", type: "text_input" }] },
    { type: "repeat", repeatSteps: [{}] }, { type: "repeat", repeatSteps: [{ id: "plan", title: "Plan", type: "unsupported" }] },
    { waitSeconds: -1 }, { steps: [{ id: "password", title: "Password", type: "text_input" }] }]) {
    await assert.rejects(tool.handler({ ...question, ...invalid }));
  }
  assert.deepEqual(notifications, []);
  assert.deepEqual(useInputFlowStore.getState().requests, []);
});

test("tool acceptance and panel rendering share the same form and repeat step rules", async (t) => {
  const notifications: Notification[] = [];
  nativeBridge(t, async (request) => { notifications.push(request); return true; });
  const client = new QueryClient();
  t.after(() => client.clear());
  const tool = createInputFlowTools()[0];
  for (const [shape, visible] of [
    [{ steps: [{}] }, false],
    [{ type: "repeat", repeatSteps: [{}] }, false],
    [{ steps: [{ id: "plan", title: "Plan", type: "unsupported" }] }, false],
    [{ steps: question.steps }, true],
    [{ steps: [{}, ...question.steps] }, true],
    [{ steps: [{ title: "Confirm this plan?", type: "confirm" }] }, true],
    [{ type: "repeat", repeatSteps: question.steps, nextSteps: [{ title: "Confirm?", type: "confirm" }],
      afterItem: { title: "Continue?", actions: [{ id: "done", label: "Done" }] } }, true],
  ] as const) {
    const args = { ...question, ...shape };
    const request = { id: args._pudding_request_id, sessionID: args._pudding_session_id, title: args.title, args, createdAt: new Date().toISOString() };
    const html = renderToStaticMarkup(React.createElement(QueryClientProvider, { client },
      React.createElement(InputFlowPanel, { request, onSubmit() {} })));
    assert.equal(html.includes("data-input-flow-panel"), visible);
    const before = notifications.length;
    if (visible) {
      await tool.handler(args);
      assert.equal(notifications.length, before + 1);
    } else {
      await assert.rejects(tool.handler(args));
      assert.equal(notifications.length, before);
    }
  }
});

test("native notification suppression, delays and failures cannot block the question acknowledgement", { timeout: 2000 }, async (t) => {
  let notify = async (_request: Notification): Promise<boolean> => false;
  nativeBridge(t, (request) => notify(request));
  const tool = createInputFlowTools()[0];
  for (const delivery of [async () => false, () => new Promise<boolean>(() => {}), async () => { throw new Error("Notification unavailable"); }]) {
    notify = delivery;
    const result = await tool.handler(question);
    assert.equal(JSON.parse(result.content[0].text).requestID, question._pudding_request_id);
    assert.equal(useInputFlowStore.getState().requests[0].sessionID, question._pudding_session_id);
  }
});
