import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { createAttachmentUploads } = await server.ssrLoadModule("/src/lib/attachmentUploads.ts");
const { useDraftStore } = await server.ssrLoadModule("/src/state/draftStore.ts");
const { useSessionDraftStore } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
const { buildDraftSubmitParts } = await server.ssrLoadModule("/src/lib/submitParts.ts");
const body = "Long pasted content\n".repeat(300);
const reply = (file: File) => Response.json({ id: "server-" + file.name, name: file.name,
  size: file.size, mime: file.type, attachmentKey: "stored-" + file.name, url: "/attachment/" + file.name });
const fail = () => Response.json({ error: "unavailable" }, { status: 503 });
const pending = () => {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
};
beforeEach(() => {
  useDraftStore.setState({ drafts: {} });
  useSessionDraftStore.setState({ drafts: {}, queueEdits: {} });
});
for (const [label, store, key, sessionID] of [
  ["new conversation", useDraftStore, "chat", "draft"],
  ["widget draft", useDraftStore, "widget:one", "draft"],
  ["existing session", useSessionDraftStore, "session-a", "session-a"],
  ["queue editor", useSessionDraftStore, JSON.stringify(["session-a", "queued-a"]), "session-a"],
] as const) {
  const current = () => store.getState().drafts[key];
  const make = (errors: unknown[] = []) => createAttachmentUploads({ token: "test", sessionID,
    setAttachments: update => store.getState().setAttachments(key, update),
    setPartOrder: update => store.getState().setPartOrder(key, update), onError: item => errors.push(item) });
  test(`${label}: failure preserves bytes/order; retry sends original target/options once`, async t => {
    const calls: { url: string; form: FormData }[] = [], errors: unknown[] = [], held = pending();
    t.mock.method(globalThis, "fetch", async (url, init) => {
      calls.push({ url: String(url), form: init.body });
      if (calls.length === 1) throw new TypeError("offline");
      return held.promise;
    });
    const uploader = make(errors), file = new File([body], "pasted.txt", { type: "text/plain" });
    store.getState().setText(key, "keep typing");
    uploader.addFiles([file], { origin: "temp", uploadSessionID: "draft", sourcePaths: ["/tmp/original.txt"] });
    const id = current().attachments[0].id, order = current().partOrder;
    await setImmediate();
    const failed = current().attachments[0];
    assert.equal(failed.status, "error"); assert.equal(failed.file, file);
    assert.equal(await failed.file.text(), body); assert.equal(errors.length, 1);
    assert.equal(current().partOrder, order);
    uploader.retryAttachment(id); uploader.retryAttachment(id);
    assert.equal(current().attachments[0].status, "uploading"); assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.ok(call.url.endsWith("/sessions/draft/attachments"));
      assert.equal(call.form.get("origin"), "temp"); assert.equal(call.form.get("sourcePath"), "/tmp/original.txt");
      assert.equal(await (call.form.get("file") as File).text(), body);
    }
    store.getState().setText("other", "other draft"); store.getState().setText(key, "later text");
    held.resolve(reply(file)); await setImmediate();
    const saved = current().attachments[0];
    assert.equal(saved.status, "uploaded"); assert.equal(saved.id, id);
    assert.equal(saved.file, undefined); assert.equal(saved.upload, undefined);
    assert.equal(current().partOrder, order); assert.equal(current().text, "later text");
    assert.equal(store.getState().drafts.other.text, "other draft");
    const parts = buildDraftSubmitParts("", current().attachments, [], order);
    assert.equal(parts.length, 1); assert.equal(parts[0].attachmentKey, "stored-pasted.txt");
    uploader.retryAttachment(id); assert.equal(calls.length, 2);
  });
  test(`${label}: removed/replaced/deleted drafts reject late responses without recreation`, async t => {
    const errors: unknown[] = [], gates: ReturnType<typeof pending>[] = [];
    t.mock.method(globalThis, "fetch", () => { const gate = pending(); gates.push(gate); return gate.promise; });
    t.mock.method(URL, "createObjectURL", () => "blob:preview");
    const revoked = t.mock.method(URL, "revokeObjectURL", () => {});
    const uploader = make(errors), file = new File(["image"], "image.png", { type: "image/png" });
    uploader.addFiles([file]); const old = current().attachments[0], replacement = { ...old, status: "error" };
    store.getState().setAttachments(key, [replacement]);
    gates[0].resolve(reply(file)); await setImmediate();
    assert.equal(current().attachments[0], replacement);
    uploader.retryAttachment(old.id); store.getState().setAttachments(key, []); store.getState().setPartOrder(key, []);
    gates[1].resolve(fail()); await setImmediate();
    assert.deepEqual(current().attachments, []); assert.deepEqual(errors, []);
    for (const response of [reply(file), fail()]) {
      uploader.addFiles([file]); store.setState({ drafts: {} }); const state = store.getState();
      gates.at(-1)!.resolve(response); await setImmediate();
      assert.equal(store.getState(), state); assert.deepEqual(store.getState().drafts, {});
    }
    assert.equal(revoked.mock.callCount(), 0); // Preview cleanup belongs to removal/acknowledgement.
  });
}

test("mixed batch retains input order, successful siblings and preview across repeated failures", async t => {
  const gates: ReturnType<typeof pending>[] = [], errors: unknown[] = [];
  t.mock.method(globalThis, "fetch", () => { const gate = pending(); gates.push(gate); return gate.promise; });
  t.mock.method(URL, "createObjectURL", () => "blob:preview");
  const revoked = t.mock.method(URL, "revokeObjectURL", () => {}), state = useDraftStore.getState();
  const uploader = createAttachmentUploads({ token: "", sessionID: "draft",
    setAttachments: update => state.setAttachments("chat", update),
    setPartOrder: update => state.setPartOrder("chat", update), onError: item => errors.push(item) });
  const files = [new File(["image"], "a.png"), new File([body], "b.txt", { type: "text/plain" })];
  uploader.addFiles(files);
  const current = () => useDraftStore.getState().drafts.chat;
  const ids = current().attachments.map(item => item.id), order = current().partOrder;
  gates[1].resolve(reply(files[1])); gates[0].resolve(fail()); await setImmediate();
  const successful = current().attachments[1];
  assert.deepEqual(current().attachments.map(item => item.status), ["error", "uploaded"]);
  uploader.retryAttachment(ids[0]); gates[2].resolve(fail()); await setImmediate();
  assert.equal(current().attachments[0].file, files[0]); assert.equal(current().attachments[0].previewURL, "blob:preview");
  uploader.retryAttachment(ids[0]); gates[3].resolve(reply(files[0])); await setImmediate();
  assert.deepEqual(current().attachments.map(item => item.id), ids); assert.equal(current().partOrder, order);
  assert.equal(current().attachments[1], successful); assert.equal(errors.length, 2);
  assert.equal(current().attachments[0].previewURL, "blob:preview"); assert.equal(revoked.mock.callCount(), 0);
});

test("draft endpoint errors have persistent localized retry/remove controls", async t => {
  t.mock.method(globalThis, "fetch", () => Response.json({ error: "not_found" }, { status: 404 }));
  const state = useDraftStore.getState();
  createAttachmentUploads({ token: "", sessionID: "draft",
    setAttachments: update => state.setAttachments("chat", update),
    setPartOrder: update => state.setPartOrder("chat", update), onError: () => {} })
    .addFiles([new File([body], "pasted.txt", { type: "text/plain" })]); await setImmediate();
  const item = useDraftStore.getState().drafts.chat.attachments[0];
  assert.equal(item.errorKey, "composer.draftUploadUnavailable");
  const { createElement } = await import("react"), { renderToStaticMarkup } = await import("react-dom/server");
  const { ComposerAttachmentChip } = await server.ssrLoadModule("/src/components/ComposerAttachments.tsx");
  const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
  for (const locale of ["zh-CN", "zh-TW", "en"]) {
    setLocale(locale);
    const html = renderToStaticMarkup(createElement(ComposerAttachmentChip, { item, token: "", removeLabel: translate("composer.removeAttachment"),
      onRetry() {}, onRemove() {}, onPreview() {}, onRevealSource() {} }));
    assert.ok(html.includes(translate(item.errorKey)));
    assert.ok(html.includes(translate("composer.retryUpload"))); assert.ok(html.includes(translate("composer.removeAttachment")));
  }
});

test("composer drop batches run once per mounted input and preserve paths, failures and folder actions", async t => {
  const { JSDOM } = await import("jsdom");
  const { act, createElement, StrictMode } = await import("react");
  const dom = new JSDOM("<main></main>", { url: "http://localhost" });
  const values = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const originals = Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const { createRoot } = await import("react-dom/client");
  const host = document.querySelector("main")!;
  const root = createRoot(host);
  t.after(async () => {
    await act(() => root.unmount()); dom.window.close();
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  });
  const { useComposerDrop } = await server.ssrLoadModule("/src/hooks/useComposerDrop.ts");
  const { LocalFolderChip } = await server.ssrLoadModule("/src/components/ComposerAttachments.tsx");
  const { toast } = await server.ssrLoadModule("/src/lib/notifications.ts");
  const { translate } = await server.ssrLoadModule("/src/i18n/index.ts");
  const errors = t.mock.method(toast, "error", () => {});
  const calls: unknown[][] = [];
  function Probe({ batch }: { batch: any }) {
    useComposerDrop({ droppedFiles: batch,
      addFiles: (files: File[], options: unknown) => calls.push(["files", files, options]),
      addUploadedAttachments: (attachments: unknown) => calls.push(["uploaded", attachments]),
      addLocalFolderPaths: (paths: string[]) => calls.push(["folders", paths]),
      focusTextarea: () => calls.push(["focus"]),
    });
    return null;
  }
  const render = (batch: any, key = "current") => act(() => root.render(createElement(StrictMode, null, createElement(Probe, { batch, key }))));
  const file = new File(["hello"], "hello.txt");
  const batch = { nonce: 1, files: [file], fileSourcePaths: ["/tmp/hello.txt"], attachments: [{ id: "uploaded" }],
    folderPaths: ["/tmp/folder"], folderPathUnavailable: true, failedFileCount: 4,
    failedFiles: ["/one/a.txt", "C:\\two\\b.txt", "/three/c.txt", "/four/d.txt"] };
  await render(batch);
  assert.deepEqual(calls, [["files", [file], { sourcePaths: batch.fileSourcePaths }], ["uploaded", batch.attachments], ["folders", batch.folderPaths], ["focus"]]);
  assert.deepEqual(errors.mock.calls.map(call => call.arguments[0]), [
    `a.txt, b.txt, c.txt: ${translate("composer.uploadFailed")}`, translate("composer.folderDropPathUnavailable"),
  ]);
  await render({ ...batch });
  assert.equal(calls.length, 4); assert.equal(errors.mock.callCount(), 2);
  const empty = { nonce: 2, files: [], fileSourcePaths: [], folderPaths: [], folderPathUnavailable: false, failedFileCount: 1 };
  await render(empty);
  assert.deepEqual(calls.slice(4), [["focus"]]);
  assert.equal(errors.mock.calls[2].arguments[0], translate("composer.uploadFailed"));
  await render(null); assert.equal(calls.length, 5);
  await render(empty, "another-input"); assert.equal(calls.length, 6, "nonce state belongs to each input");

  const folder = { id: "folder-a", name: "Folder A", path: "/tmp/folder" };
  await act(() => root.render(createElement(LocalFolderChip, { folder, label: translate("composer.folderLabel"), removeLabel: translate("composer.removeFolder"),
    onReveal: () => calls.push(["reveal", folder.path]), onRemove: () => calls.push(["remove", folder.id]) })));
  const buttons = host.querySelectorAll<HTMLButtonElement>("button");
  assert.equal(buttons.length, 2);
  await act(() => { buttons[0].click(); buttons[1].click(); });
  assert.deepEqual(calls.slice(-2), [["reveal", folder.path], ["remove", folder.id]]);
});
