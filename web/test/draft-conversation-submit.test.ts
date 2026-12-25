import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { submitDraftConversation } = await server.ssrLoadModule("/src/components/DraftConversation.tsx");
const { retryUserMessage } = await server.ssrLoadModule("/src/lib/messageDelivery.ts");
const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { configureCookieAuthentication } = await server.ssrLoadModule("/src/state/apiTransport.ts");
const { configureRemoteAPIBase } = await server.ssrLoadModule("/src/state/apiBase.ts");
const time = "2026-10-13T00:00:00Z";
const attachment = { type: "attachment", id: "file", attachmentKey: "draft-file", url: "/sessions/draft/attachments/file/note.txt", name: "note.txt", mime: "text/plain", size: 4 };
const input = { text: "first message", parts: [{ type: "text", text: "first message" }, attachment], provider: "mock", model: "mock", projectID: "project", reasoningEffort: "high", title: "" };
const draft = () => ({ text: input.text, attachments: [{ id: "upload", status: "uploaded", attachment, name: "note.txt", size: 4 }], localFolders: [], partOrder: [{ type: "attachment", id: "upload" }] });

const faults = ["create-before", "create-lost", "patch-before", "patch-lost", "submit-rejected", "submit-lost", "submit-503"];
for (const entry of ["desktop", "cookie", "widget", "local-agent", "relay", "codex"]) for (const fault of entry === "relay" ? ["create-lost"] : entry === "codex" ? ["create-lost", "patch-lost", "patch-before"] : faults) {
  test(`${entry}: ${fault} retries the same session/message with its upload`, async () => {
    const remote = entry === "cookie" || entry === "relay";
    const payload = { ...input, ...(entry === "cookie" ? {} : { approvalMode: "ask" }), ...(entry === "widget" ? { widgetDraft: "new" } : {}), ...(entry === "local-agent" ? { provider: "local_agent:antigravity", model: "gemini-4-neon" } : {}) };
    const desktopReviewer = { enabled: true, provider: "review", model: "safety" };
    const draftKey = payload.widgetDraft ? `widget:${payload.widgetDraft}` : "chat";
    if (entry === "desktop") {
      payload.executionModel = { provider: "work", model: "executor", reasoningEffort: "medium" };
      payload.approvalModel = desktopReviewer;
    }
    if (entry === "codex") {
      const sameModel = { provider: "local_agent:codex", model: "fixture" };
      Object.assign(payload, sameModel, { codexAccountID: "primary",
        executionModel: { ...sameModel, ...(fault !== "patch-before" && { codexAccountID: "worker" }), reasoningEffort: "low" },
        approvalModel: { ...sameModel, codexAccountID: "reviewer", enabled: true } });
    }
    const initialLocation = { draft: "1", project: "project", ...(payload.widgetDraft ? { widgetDraft: payload.widgetDraft } : {}) };
    configureRemoteAPIBase("draft-recovery"); configureCookieAuthentication(remote);
    useDraftStore.setState({ drafts: { [draftKey]: draft() } });
    useOverlayStore.setState(useOverlayStore.getInitialState(), true);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
    const sessions = new Map<string, any>(), messages = new Map<string, any>(), requests: any[] = [];
    let fail = true, location: any = initialLocation;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const method = init?.method || "GET", path = String(url), body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, path, body, credentials: init?.credentials, authorization: new Headers(init?.headers).get("authorization") });
      if (path.endsWith("/sessions") && method === "POST") {
        assert.equal(body.approvalMode, payload.approvalMode);
        assert.equal(body.codexAccountID, payload.codexAccountID);
        assert.deepEqual(body.approvalModel, payload.approvalModel);
        if (fail && fault === "create-before") { fail = false; return Response.json({ error: "unavailable" }, { status: 503 }); }
        if (!sessions.has(body.clientRequestID)) sessions.set(body.clientRequestID, { id: `session-${body.clientRequestID}`, title: "", provider: body.provider, model: body.model, codexAccountID: body.codexAccountID, projectID: body.projectID, activeMode: "chat", modeLease: "session", pinned: false, pinnedOrder: 0, createdAt: time, updatedAt: time, lastActivityAt: time, running: false, approvalMode: body.approvalMode || "auto", approvalModel: body.approvalModel, backgroundProcessCount: 0 });
        if ((entry === "desktop" || entry === "codex") && !sessions.get(body.clientRequestID).executionModel) {
          assert.deepEqual(body.executionModel, payload.executionModel);
          // Old drafts omitted the account. Core resolves the default during creation.
          sessions.get(body.clientRequestID).executionModel = entry === "codex" && !body.executionModel.codexAccountID
            ? { ...body.executionModel, codexAccountID: "worker" } : body.executionModel;
        }
        if (fail && fault === "create-lost") { fail = false; throw new TypeError("creation response lost"); }
        return Response.json(sessions.get(body.clientRequestID));
      }
      const session = [...sessions.values()].find(session => path.includes(session.id));
      assert.ok(session, `unknown session: ${path}`);
      if (method === "PATCH") {
        if (entry === "relay") assert.equal("approvalModel" in body, false);
        if (fail && fault === "patch-before") { fail = false; return Response.json({ error: "unavailable" }, { status: 503 }); }
        Object.assign(session, body);
        if (fail && fault === "patch-lost") { fail = false; throw new TypeError("configuration response lost"); }
        return Response.json(session);
      }
      if (method === "POST" && path.endsWith("/submit")) {
        if (entry === "local-agent") {
          assert.equal(useOverlayStore.getState().pendingUsers[session.id][0].text, input.text);
          assert.equal(useOverlayStore.getState().turnPhases[session.id].phase, "submitting");
          assert.equal(useDraftStore.getState().drafts[draftKey].text, "", "clear when the outgoing message appears");
        }
        if (fail && fault === "submit-rejected") { fail = false; return Response.json({ error: "provider_config" }, { status: 400 }); }
        messages.set(`${session.id}/${body.clientMessageID}`, body);
        if (fail && fault.startsWith("submit-")) {
          fail = false;
          if (fault === "submit-lost") throw new TypeError("submission response lost");
          return Response.json({ error: "unavailable" }, { status: 503 });
        }
        return Response.json({ queued: true, status: "queued", clientMessageID: body.clientMessageID });
      }
      throw Error(`unexpected request: ${method} ${path}`);
    };
    const send = (submission: any) => submitDraftConversation({ draftKey, submission, token: remote ? "" : "fixture", queryClient: client, navigate: async ({ search }: any) => {
      for (const navigatedAway of [{ session: "other" }, { view: "settings" }, { draft: "1", project: "different-project" }]) {
        assert.deepEqual(search(navigatedAway), navigatedAway, "late success must not navigate away from another context");
      }
      location = search(location);
    } });
    try {
      const first = useDraftStore.getState().prepareSubmission(draftKey, structuredClone(payload));
      if (fault.startsWith("submit-")) {
        await send(first);
        assert.equal(location.session, [...sessions.values()][0].id);
        const pending = useOverlayStore.getState().pendingUsers[location.session][0];
        assert.equal(pending.clientMessageID, first.clientMessageID);
        assert.equal(pending.parts[1].attachmentKey, "draft-file");
        assert.equal(useDraftStore.getState().drafts[draftKey].text, "");
        assert.ok(pending.failure);
        await retryUserMessage(remote ? "" : "fixture", client, pending);
      } else {
        await assert.rejects(send(first));
        assert.deepEqual(location, initialLocation);
        assert.equal(useDraftStore.getState().drafts[draftKey].text, input.text);
        assert.equal(useDraftStore.getState().drafts[draftKey].attachments[0].attachment.attachmentKey, "draft-file");
        assert.deepEqual(Object.values(useOverlayStore.getState().pendingUsers).flat(), []);
        if (entry === "desktop" && fault === "create-lost") {
          payload.approvalMode = "full";
          payload.approvalModel = { ...payload.approvalModel, enabled: false };
          payload.executionModel = { disabled: true };
        }
        if (entry === "codex" && fault === "create-lost") {
          payload.codexAccountID = "worker";
          payload.approvalModel.codexAccountID = "primary";
          payload.executionModel.codexAccountID = "reviewer";
        }
        if (entry === "relay") {
          // Desktop configured a reviewer after creation, before the browser retried.
          sessions.get(first.clientRequestID).approvalModel = desktopReviewer;
          payload.approvalMode = "full";
        }
        const retry = useDraftStore.getState().prepareSubmission(draftKey, structuredClone(payload));
        assert.equal(retry.clientRequestID, first.clientRequestID);
        assert.equal(retry.clientMessageID, first.clientMessageID);
        await send(retry);
      }
      assert.equal([...sessions.values()][0].codexAccountID, payload.codexAccountID);
      assert.equal([...sessions.values()][0].approvalMode, payload.approvalMode || "auto");
      assert.deepEqual([...sessions.values()][0].approvalModel, entry === "relay" ? desktopReviewer : payload.approvalModel);
      if (entry === "codex" && fault !== "create-lost") {
        assert.ok(requests.filter(request => request.method === "PATCH").every(request => !("executionModel" in request.body)));
      }
      const savedExecution = entry === "codex" && fault === "patch-before" ? { ...payload.executionModel, codexAccountID: "worker" } : payload.executionModel;
      assert.deepEqual([...sessions.values()][0].executionModel, savedExecution);
      assert.equal(sessions.size, 1); assert.equal(messages.size, 1);
      assert.equal(location.session, [...sessions.values()][0].id);
      assert.equal(useDraftStore.getState().drafts[draftKey].text, "");
      if (entry === "widget") assert.equal([...sessions.values()][0].activeMode, "code");
      assert.ok(requests.every(request => request.method !== "DELETE"));
      assert.ok(requests.every(request => remote ? request.authorization === null && request.credentials === "same-origin" : request.authorization === "Bearer fixture"));
      assert.equal([...messages.values()][0].parts[1].attachmentKey, "draft-file");
    } finally {
      globalThis.fetch = originalFetch; client.clear(); configureCookieAuthentication(false);
      useDraftStore.setState({ drafts: {} }); useOverlayStore.setState(useOverlayStore.getInitialState(), true);
    }
  });
}

test("edited retry retains its conversation identity but gets a new message ID; a new project starts a new conversation", () => {
  useDraftStore.setState({ drafts: { chat: draft() } });
  const first = useDraftStore.getState().prepareSubmission("chat", input);
  const reconfigured = useDraftStore.getState().prepareSubmission("chat", { ...input, model: "fixed-model" });
  assert.equal(reconfigured.clientRequestID, first.clientRequestID);
  assert.equal(reconfigured.clientMessageID, first.clientMessageID, "changing model must not duplicate an already accepted message");
  const edited = useDraftStore.getState().prepareSubmission("chat", { ...input, text: "edited", parts: [{ type: "text", text: "edited" }], model: "fixed-model" });
  assert.equal(edited.clientRequestID, first.clientRequestID);
  assert.notEqual(edited.clientMessageID, first.clientMessageID);
  const another = useDraftStore.getState().prepareSubmission("chat", { ...input, projectID: "different-project" });
  assert.notEqual(another.clientRequestID, first.clientRequestID);
  useDraftStore.getState().clear("chat");
  const next = useDraftStore.getState().prepareSubmission("chat", input);
  assert.notEqual(next.clientRequestID, first.clientRequestID);
  assert.notEqual(next.clientMessageID, first.clientMessageID);
  useDraftStore.setState({ drafts: {} });
});
