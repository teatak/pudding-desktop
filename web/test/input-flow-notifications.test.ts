import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { JSDOM } from "jsdom";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { createInputFlowTools } = await server.ssrLoadModule("/src/mcp/inputFlowTools.ts");
const { showInputFlow, useInputFlowStore } = await server.ssrLoadModule("/src/state/inputFlowStore.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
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

test("ACP forms preserve choice IDs, separate Other answers and typed field values", async () => {
  const dom = new JSDOM("<!doctype html><body></body>", {url: "http://localhost"});
  const globals = {window: dom.window, document: dom.window.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement, IS_REACT_ACT_ENVIRONMENT: true};
  const previous = Object.getOwnPropertyDescriptors(globalThis);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const {createRoot} = await import("react-dom/client");
  const {FormResultCard} = await server.ssrLoadModule("/src/components/transcript/FormResultCard.tsx");
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient();
  const results: Array<{result: Record<string, unknown>; formResult: object}> = [];
  const request = {id: "turn:acp:call", sessionID: "chat", title: "Two questions", args: {type: "form", title: "Two questions", steps: [
    {id: "q1", type: "single_select", title: "Color", options: [{title: "Blue", value: "2"}], customField: "q1_other", customLabel: "Other", required: false},
    {id: "q2", type: "multi_select", title: "Shapes", options: [{title: "Circle", value: "1"}, {title: "Square", value: "2"}], customField: "q2_other", customLabel: "Other", required: false},
  ]}};
  async function choose(label: string) {
    const option = Array.from(container.querySelectorAll<HTMLElement>('[role="option"]')).find(item => item.textContent.includes(label));
    assert.ok(option, label);
    await React.act(async () => { option.click(); });
  }
  async function enterValue(value: string) {
    const input = container.querySelector("input");
    assert.ok(input);
    await React.act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new dom.window.Event("input", {bubbles: true}));
    });
  }
  try {
    await React.act(async () => {
      await createInputFlowTools()[0].handler({...request.args, _pudding_request_id: request.id, _pudding_session_id: request.sessionID});
      root.render(React.createElement(QueryClientProvider, {client}, React.createElement(InputFlowPanel, {
        request: useInputFlowStore.getState().requests[0], onSubmit: submission => results.push(submission),
      })));
    });
    await choose("Blue");
    await choose("Circle");
    await choose("Square");
    await enterValue("Triangle");
    const confirm = Array.from(container.querySelectorAll("button")).find(button => button.textContent === translate("inputFlow.confirm"));
    assert.ok(confirm);
    await React.act(async () => { confirm.click(); });
    assert.equal(results.length, 1);
    assert.deepEqual(results[0].result, {type: "user_input_result", title: "Two questions", q1: "2", q2: ["1","2"], q2_other: "Triangle"});
    const card = renderToStaticMarkup(React.createElement(FormResultCard, {part: results[0].formResult}));
    assert.match(JSDOM.fragment(card).textContent!, /Circle、Square、Triangle/);
    const single = {...request, id: "turn:acp:single", args: {...request.args, steps: [request.args.steps[0]]}};
    await React.act(async () => {
      root.render(React.createElement(QueryClientProvider, {client}, React.createElement(InputFlowPanel, {
        key: single.id, request: single, onSubmit: submission => results.push(submission),
      })));
    });
    // A typed "2" is literal free text even when an option has that same wire ID.
    await enterValue("2");
    const send = Array.from(container.querySelectorAll("button")).find(button => button.textContent === translate("composer.send"));
    assert.ok(send);
    await React.act(async () => { send.click(); });
    assert.deepEqual(results[1].result, {type: "user_input_result", title: "Two questions", q1_other: "2"});
    const customCard = renderToStaticMarkup(React.createElement(FormResultCard, {part: results[1].formResult}));
    assert.match(JSDOM.fragment(customCard).textContent!, /Color2/);

    const typed = {...request, id: "turn:acp:typed", args: {...request.args, steps: [
      {id: "enabled", type: "single_select", title: "Enabled", options: [{value: true}, {value: false}]},
      {id: "count", type: "number_input", title: "Count", integer: true, min: 0, max: 2},
    ]}};
    await React.act(async () => {
      root.render(React.createElement(QueryClientProvider, {client}, React.createElement(InputFlowPanel, {
        key: typed.id, request: typed, onSubmit: submission => results.push(submission),
      })));
    });
    await choose(translate("inputFlow.no"));
    const submit = Array.from(container.querySelectorAll("button")).find(button => button.textContent === translate("composer.send"));
    assert.ok(submit);
    await enterValue("1.5");
    assert.equal(submit.disabled, true);
    await enterValue("0");
    await React.act(async () => { submit.click(); });
    assert.deepEqual(results[2].result, {type: "user_input_result", title: "Two questions", enabled: false, count: 0});
    const typedCard = renderToStaticMarkup(React.createElement(FormResultCard, {part: results[2].formResult}));
    assert.ok(JSDOM.fragment(typedCard).textContent!.includes(translate("inputFlow.no")));
  } finally {
    await React.act(async () => { root.unmount(); });
    client.clear();
    useInputFlowStore.setState({requests: [], attentionRequests: [], drafts: {}});
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else Reflect.deleteProperty(globalThis, key);
    }
    dom.window.close();
  }
});
