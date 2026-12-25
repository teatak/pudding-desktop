import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { startDraftPersistence } = await server.ssrLoadModule("/src/state/draftPersistence.ts");
const { useSessionDraftStore: sessions, queuedDraftKey } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
const { useDraftStore: drafts } = await server.ssrLoadModule("/src/state/draftStore.ts");
const { useOverlayStore: overlays } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const { configureRemoteAPIBase } = await server.ssrLoadModule("/src/state/apiBase.ts");
const { buildDraftSubmitParts } = await server.ssrLoadModule("/src/lib/submitParts.ts");
const { deleteSessionAndDrafts } = await server.ssrLoadModule("/src/lib/deleteSessionAndDrafts.ts");
let dom: JSDOM, stop: () => void;
const state = () => sessions.getState();
const draftState = () => drafts.getState();
const uploaded = (id: string) => ({ id, name: id + ".png", size: 12, status: "uploaded", previewURL: "blob:expired",
  attachment: { id: "server-" + id, name: id + ".png", size: 12, mime: "image/png", attachmentKey: "blobs/" + id, url: "/attachments/" + id } });
const input = (text = "send this") => ({ text, parts: [{ type: "text", text }], provider: "mock", model: "mock", title: "", reasoningEffort: "" });
const entries = () => Object.fromEntries(Object.entries(dom.window.localStorage));
const stored = () => JSON.stringify(entries());
function restart() {
  stop();
  overlays.setState({ pendingUsers: {} });
  sessions.setState({ drafts: {}, queueEdits: {} }); drafts.setState({ drafts: {} });
  stop = startDraftPersistence();
}
beforeEach(() => {
  dom = new JSDOM("", { url: "https://relay.example/d/desktop-a/" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document });
  configureRemoteAPIBase("desktop-a");
  sessions.setState({ drafts: {}, queueEdits: {} }); drafts.setState({ drafts: {} });
  stop = startDraftPersistence();
});
afterEach(() => {
  stop(); dom.window.close();
  Reflect.deleteProperty(globalThis, "window"); Reflect.deleteProperty(globalThis, "document");
});

test("reload restores independent session, new conversation and widget text drafts verbatim", () => {
  state().setText("a", "  中文\nTab suggestion edited 🥳  "); state().setText("b", " ");
  draftState().setText("chat", "New conversation"); draftState().setText("widget:item", "Widget draft");
  restart();
  assert.equal(state().ensure("a").text, "  中文\nTab suggestion edited 🥳  ");
  assert.equal(state().ensure("b").text, " ");
  assert.equal(draftState().drafts.chat.text, "New conversation");
  assert.equal(draftState().drafts["widget:item"].text, "Widget draft");
});

test("Codex binding belongs to the unsubmitted draft and is consumed with its first message", () => {
  const choice = { provider: "local_agent:codex", model: "fixture", codexAccountID: "work" };
  draftState().setModel(choice, "chat");
  draftState().setText("chat", "hello");
  draftState().prepareSubmission("chat", { ...choice, text: "hello", parts: [], reasoningEffort: "", title: "" });
  restart();
  const draft = draftState().drafts.chat;
  assert.deepEqual(draft.codexModel, choice);
  assert.equal(draft.submission.input.codexAccountID, "work");
  assert.equal(draftState().model.codexAccountID, undefined);
  draftState().acknowledgeSubmission("chat", draft.submission);
  assert.equal(draftState().drafts.chat.codexModel, undefined);
});

test("interrupted deliveries reload on their original message with their target and leave the later draft independent", () => {
  const overlay = overlays.getState();
  const input = {
    sessionID: "a", clientMessageID: "delivery-1", text: "first", parts: [{ type: "text", text: "first" }],
    createdAt: "2026-11-26T00:00:00Z", status: "steering", turnID: "original-turn",
    queuedSteer: true, delivery: { reasoningEffort: "low", onAccepted: () => {} },
  };
  state().setText("a", "second");
  overlay.addPendingUser(input);
  overlay.addPendingUser({ ...input, failure: { cause: new Error("private diagnostic") } });
  assert.ok(!stored().includes("private diagnostic") && !stored().includes("onAccepted"));
  restart();
  const [restored] = overlays.getState().pendingUsers.a;
  assert.deepEqual(restored, { ...input, delivery: { reasoningEffort: "low" }, failure: {} });
  assert.equal(state().ensure("a").text, "second");
  overlay.reconcileMessages("a", [{ role: "user", clientMessageID: input.clientMessageID }]);
  restart();
  assert.deepEqual(overlays.getState().pendingUsers.a ?? [], []);
  assert.equal(state().ensure("a").text, "second");
});

test("text writes are debounced and pagehide flushes the most recent input", async () => {
  state().setText("a", "first");
  state().setText("a", "second"); state().setText("a", "last before debounce");
  assert.ok(!stored().includes("last before debounce"));
  await delay(300);
  assert.ok(stored().includes("last before debounce"));
  state().setText("a", "last before exit");
  dom.window.dispatchEvent(new dom.window.Event("pagehide"));
  assert.ok(stored().includes("last before exit"));
  restart(); assert.equal(state().ensure("a").text, "last before exit");
});

test("only uploaded attachments survive; previews and unfinished bytes never reach storage", () => {
  const items = [uploaded("ready"), { id: "pending", name: "pending.txt", size: 8, status: "uploading", file: new File(["PRIVATE_BYTES"], "pending.txt") },
    { id: "failed", name: "failed.txt", size: 8, status: "error", file: new File(["PRIVATE_BYTES"], "failed.txt"), errorKey: "composer.uploadFailed" }];
  state().setAttachments("a", items); state().setPartOrder("a", items.map(({ id }) => ({ type: "attachment", id })));
  draftState().setAttachments("chat", items); draftState().setPartOrder("chat", items.map(({ id }) => ({ type: "attachment", id })));
  restart();
  for (const restored of [state().ensure("a"), draftState().drafts.chat]) {
    assert.equal(restored.attachments.length, 1);
    assert.equal(restored.attachments[0].attachment.attachmentKey, "blobs/ready");
    assert.equal(restored.attachments[0].previewURL, undefined);
    assert.equal(restored.attachments[0].file, undefined);
    assert.deepEqual(restored.partOrder, [{ type: "attachment", id: "ready" }]);
  }
  for (const value of ["blob:", "PRIVATE_BYTES", "pending.txt", "failed.txt", "uploading", "errorKey"]) assert.ok(!stored().includes(value));
});

test("uploaded references, local folders, project selections and Studio context retain their order", () => {
  const folder = { id: "folder", path: "/tmp/project", name: "project" };
  const project = { id: "ref", rootID: "root", path: "src/app.ts", sourcePath: "/tmp/project/src/app.ts", name: "app.ts", kind: "file", startLine: 2, endLine: 4 };
  const studio = { id: "studio", kind: "widget", itemID: "widget", revision: "v1", name: "Widget" };
  state().setAttachments("a", [uploaded("ready")]); state().setLocalFolders("a", [folder]);
  state().setProjectReferences("a", [project]); state().setStudioReferences("a", [studio]);
  const order = [{ type: "project_reference", id: "ref" }, { type: "attachment", id: "ready" }, { type: "local_folder", id: "folder" }];
  state().setPartOrder("a", order);
  restart();
  assert.deepEqual(state().ensure("a").localFolders, [folder]);
  assert.deepEqual(state().ensure("a").projectReferences, [project]);
  assert.deepEqual(state().ensure("a").studioReferences, [studio]);
  assert.deepEqual(state().ensure("a").partOrder, order);
});

test("different remote desktops sharing the same browser origin cannot share drafts", () => {
  state().setText("same-id", "Desktop A"); draftState().setText("chat", "New on A"); stop();
  configureRemoteAPIBase("desktop-b"); stop = startDraftPersistence();
  assert.equal(state().drafts["same-id"], undefined); assert.equal(draftState().drafts.chat, undefined);
  state().setText("same-id", "Desktop B"); stop();
  configureRemoteAPIBase("desktop-a"); stop = startDraftPersistence();
  assert.equal(state().ensure("same-id").text, "Desktop A");
  assert.equal(draftState().drafts.chat.text, "New on A");
});

test("unchanged session retry keeps its idempotency key across restart, then acknowledgement removes the saved draft", () => {
  state().setText("a", "send this"); state().setAttachments("a", [uploaded("ready")]);
  state().setPartOrder("a", [{ type: "attachment", id: "ready" }]);
  const sent = state().prepareSubmission("a");
  assert.ok(stored().includes(sent.clientMessageID), "persist before making the request");
  restart();
  const restored = state().ensure("a"), retry = state().prepareSubmission("a");
  assert.equal(retry.clientMessageID, sent.clientMessageID);
  assert.equal(retry, restored.submission);
  assert.equal(retry.attachments[0], restored.attachments[0]);
  state().acknowledgeSubmission("a", retry);
  assert.deepEqual(entries(), {}, "successful acknowledgement clears storage immediately");
  restart(); assert.equal(state().ensure("a").text, ""); assert.deepEqual(state().ensure("a").attachments, []);
});

test("acknowledging a restored snapshot preserves later text and uploaded attachments", () => {
  state().setText("a", "submitted"); state().setAttachments("a", [uploaded("sent")]);
  state().prepareSubmission("a");
  state().setText("a", "typed during send"); state().setAttachments("a", [...state().ensure("a").attachments, uploaded("later")]);
  restart();
  state().acknowledgeSubmission("a", state().ensure("a").submission);
  restart();
  assert.equal(state().ensure("a").text, "typed during send");
  assert.deepEqual(state().ensure("a").attachments.map((item: any) => item.id), ["later"]);
});

test("editing a failed submission after restart creates a new message ID", () => {
  state().setText("a", "first"); const sent = state().prepareSubmission("a"); restart();
  state().setText("a", "different");
  assert.notEqual(state().prepareSubmission("a").clientMessageID, sent.clientMessageID);
});

test("a project draft keeps its executor across reload and clears only the submitted selection", () => {
  const executionModel = { provider: "work", model: "edit", reasoningEffort: "medium" };
  draftState().setExecutionModel("project", executionModel);
  restart();
  assert.deepEqual(draftState().drafts.project.executionModel, executionModel);
  draftState().prepareSubmission("project", { ...input(), projectID: "demo", executionModel });
  restart();
  const restored = draftState().drafts.project.submission;
  assert.deepEqual(restored.input.executionModel, executionModel);
  draftState().acknowledgeSubmission("project", restored);
  assert.equal(draftState().drafts.project.executionModel, undefined);
  const pending = draftState().prepareSubmission("project", { ...input(), projectID: "demo" });
  draftState().setExecutionModel("project", executionModel);
  draftState().acknowledgeSubmission("project", pending);
  assert.deepEqual(draftState().drafts.project.executionModel, executionModel);
});

test("new-conversation retry preserves both IDs and retains later edits on success", () => {
  draftState().setText("chat", "send this"); draftState().setAttachments("chat", [uploaded("sent")]);
  const sent = draftState().prepareSubmission("chat", input());
  restart();
  const retry = draftState().prepareSubmission("chat", input());
  assert.equal(retry.clientRequestID, sent.clientRequestID); assert.equal(retry.clientMessageID, sent.clientMessageID);
  draftState().setText("chat", "later"); draftState().setAttachments("chat", [...draftState().drafts.chat.attachments, uploaded("later")]);
  restart();
  draftState().acknowledgeSubmission("chat", draftState().drafts.chat.submission);
  restart();
  assert.equal(draftState().drafts.chat.text, "later");
  assert.deepEqual(draftState().drafts.chat.attachments.map((item: any) => item.id), ["later"]);
});

test("retrying a restored new conversation with attachments and folders does not send a duplicate message", () => {
  draftState().setText("chat", "send this");
  draftState().setAttachments("chat", [uploaded("ready")]);
  draftState().setLocalFolders("chat", [{ id: "folder", name: "project", path: "/tmp/project" }]);
  const prepare = () => {
    const draft = draftState().drafts.chat;
    return draftState().prepareSubmission("chat", { ...input(),
      parts: buildDraftSubmitParts(draft.text, draft.attachments, draft.localFolders, draft.partOrder),
    });
  };
  const sent = prepare();
  restart();
  const retry = prepare();
  assert.equal(retry.clientRequestID, sent.clientRequestID);
  assert.equal(retry.clientMessageID, sent.clientMessageID);
  draftState().setLocalFolders("chat", [{ id: "folder", name: "other", path: "/tmp/other" }]);
  assert.notEqual(prepare().clientMessageID, sent.clientMessageID, "real content changes still get a new message ID");
});

test("queue edits restore their own draft, including an intentionally empty edit", () => {
  state().setText("a", "ordinary draft");
  state().beginQueueEdit("a", { clientMessageID: "queued", text: "old queued text", parts: [] });
  const key = queuedDraftKey("a", "queued"); state().setText(key, "");
  restart();
  assert.equal(state().queueEdits.a, "queued"); assert.equal(state().drafts[key].text, "");
  assert.equal(state().ensure("a").text, "ordinary draft");
  state().endQueueEdit("a"); restart();
  assert.equal(state().queueEdits.a, undefined); assert.equal(state().drafts[key], undefined);
  assert.equal(state().ensure("a").text, "ordinary draft");
});

test("explicit clearing is durable and does not remove another window's unrelated draft", () => {
  state().setText("a", "first"); stop();
  const [key, raw] = Object.entries(entries())[0];
  dom.window.localStorage.setItem(key.replace('["session","a"]', '["session","other-window"]'), raw);
  stop = startDraftPersistence(); state().clear("a"); restart();
  assert.equal(state().drafts.a, undefined); assert.equal(state().ensure("other-window").text, "first");
});

test("only a confirmed deletion discards the conversation and all its queue drafts, durably", async t => {
  const revoked = t.mock.method(URL, "revokeObjectURL", () => {});
  state().setText("a", "ordinary draft"); state().setAttachments("a", [uploaded("ready")]);
  const submission = state().prepareSubmission("a");
  state().beginQueueEdit("a", { clientMessageID: "earlier", text: "earlier edit", parts: [] });
  state().beginQueueEdit("a", { clientMessageID: "active", text: "active edit", parts: [] });
  state().setAttachments(queuedDraftKey("a", "active"), [uploaded("queued")]);
  state().setText("b", "another conversation");
  draftState().setText("chat", "new conversation");
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "unavailable" }, { status: 503 }));
  await assert.rejects(deleteSessionAndDrafts("fixture", "a"));
  assert.equal(state().ensure("a").text, "ordinary draft");
  assert.equal(state().queueEdits.a, "active");
  assert.ok(stored().includes("ordinary draft"));
  assert.equal(revoked.mock.callCount(), 0);
  fetch.mock.mockImplementation(async (url, options) => {
    assert.ok(String(url).endsWith("/sessions/a")); assert.equal(options.method, "DELETE");
    return Response.json(null);
  });
  await deleteSessionAndDrafts("fixture", "a");
  assert.equal(revoked.mock.callCount(), 2);
  assert.ok(!stored().includes("ordinary draft"));
  assert.ok(!stored().includes("earlier edit")); assert.ok(!stored().includes("active edit"));
  state().acknowledgeSubmission("a", submission);
  restart();
  assert.equal(state().drafts.a, undefined); assert.equal(state().queueEdits.a, undefined);
  assert.equal(state().drafts[queuedDraftKey("a", "earlier")], undefined);
  assert.equal(state().drafts[queuedDraftKey("a", "active")], undefined);
  assert.equal(state().ensure("b").text, "another conversation");
  assert.equal(draftState().drafts.chat.text, "new conversation");
});

test("malformed storage entries are isolated and quota failures leave memory usable", t => {
  state().setText("a", "recoverable"); stop();
  const key = Object.keys(entries())[0];
  dom.window.localStorage.setItem(key.replace('["session","a"]', '["session","broken"]'), '{"text":null}');
  stop = startDraftPersistence();
  assert.equal(state().ensure("a").text, "recoverable"); assert.equal(state().drafts.broken, undefined);
  const blocked = t.mock.method(dom.window.Storage.prototype, "setItem", () => { throw new Error("quota"); });
  assert.doesNotThrow(() => { state().setText("a", "unsaved in memory"); dom.window.dispatchEvent(new dom.window.Event("pagehide")); });
  assert.equal(state().ensure("a").text, "unsaved in memory");
  blocked.mock.restore(); dom.window.dispatchEvent(new dom.window.Event("pagehide"));
  restart(); assert.equal(state().ensure("a").text, "unsaved in memory");
});
