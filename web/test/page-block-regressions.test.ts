import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { QueryClient } from "@tanstack/react-query";
import type { PageContent, PageBlockHint } from "../contracts/studio.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
for (const key of ["window", "document", "navigator", "Node", "Element", "HTMLElement", "DocumentFragment", "DOMParser", "CustomEvent", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key] ?? ((cb: any) => setTimeout(cb, 0)) });
for (const key of ["addEventListener", "removeEventListener", "dispatchEvent"])
  Object.defineProperty(globalThis, key, { configurable: true, value: (dom.window as any)[key].bind(dom.window) });
const server = await createTestViteServer();
const { pageContent, pageDocument } = await server.ssrLoadModule("/contracts/studio.ts");
const { MarkdownSource, markdownSourcePlugins } = await server.ssrLoadModule("/src/components/markdown/crepe/markdownSource.ts");
const { storedPageBlockHints, remapPageBlockHints, mergePageBlockHints } = await server.ssrLoadModule("/src/studio/page/structure.ts");
const { mergeMarkdownDraft, mapSourceRange } = await server.ssrLoadModule("/src/components/markdown/sourceRanges.ts");
const drafts = await server.ssrLoadModule("/src/studio/page/drafts.ts");
const { Editor, rootCtx, schemaCtx, serializerCtx, remarkCtx, editorViewCtx } = await import("@milkdown/kit/core");
const { commonmark } = await import("@milkdown/kit/preset/commonmark");
const { gfm } = await import("@milkdown/kit/preset/gfm");
const { EditorState } = await import("@milkdown/kit/prose/state");
const editor = await Editor.make().config((ctx) => ctx.set(rootCtx, document.createElement("div")))
  .use(commonmark).use(gfm).use(markdownSourcePlugins).create();
after(async () => { await editor.destroy(); dom.window.close(); });
const codec = () => editor.action((ctx) => new MarkdownSource(ctx.get(schemaCtx), ctx.get(serializerCtx), ctx.get(remarkCtx)));
const hash = (body: string) => createHash("sha256").update(body).digest("hex");
const ids = ["block_alpha111", "block_beta2222", "block_tail3333"];
function content(chunks: string[], blockIDs = ids, generation = 1): PageContent {
  const body = chunks.join("");
  return { itemID: "page", body, contentHash: hash(body), revisionID: hash(`revision:${generation}:${body}`),
    structure: { schemaVersion: 1, generation, prefix: "", blocks: chunks.map((markdown, i) => ({ id: blockIDs[i], type: "paragraph", version: generation, markdown })) } };
}
function mergedHints(base: PageContent, local: PageContent, remote: PageContent) {
  const body = mergeMarkdownDraft(base.body, local.body, remote.body);
  assert.notEqual(body, undefined, "the body edits must be disjoint");
  const hints = mergePageBlockHints(local.body, body, storedPageBlockHints(local.structure), remote);
  return { body: body as string, hints: hints as PageBlockHint[] };
}

test("default generated Core contracts expose Page structures and block hints", () => {
  const snapshot = content(["Alpha\n\n", "Beta\n\n", "Tail"]);
  assert.deepEqual(pageDocument.parse(snapshot.structure), snapshot.structure);
  assert.deepEqual(pageContent.parse(snapshot).structure, snapshot.structure);
  const hints: PageBlockHint[] = storedPageBlockHints(snapshot.structure);
  assert.equal(hints[1].id, ids[1]);
});

test("Page parsing, empty pages and copied blocks work without crypto.randomUUID", () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto")!;
  const secureRandom = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: secureRandom } });
  try {
    const source = codec();
    const empty = source.parse("");
    assert.match(empty.firstChild.attrs.sourceID, /^block_[a-f0-9]{32}$/);
    const doc = source.parse("Alpha\n\nBeta");
    const plugins = editor.action((ctx) => ctx.get(editorViewCtx).state.plugins);
    const state = EditorState.create({ doc, plugins });
    const copied = state.applyTransaction(state.tr.insert(0, doc.firstChild)).state;
    const hints: PageBlockHint[] = source.identities(copied.doc);
    assert.equal(hints.length, 3);
    assert.equal(new Set(hints.map(h => h.id)).size, 3);
    for (const hint of hints) assert.match(hint.id, /^block_[a-f0-9]{32}$/);
  } finally { Object.defineProperty(globalThis, "crypto", descriptor); }
});

test("a three-way merge retains human and AI block IDs with UTF-8 and CRLF spans", () => {
  const base = content(["Alpha🙂.\r\n\r\n", "Beta target.\r\n\r\n", "Tail.\r\n"]);
  const local = content(["Alpha🙂 human.\r\n\r\n", "Beta target.\r\n\r\n", "Tail.\r\n"]);
  const remote = content(["Alpha🙂.\r\n\r\n", "Beta AI.\r\n\r\n", "Tail.\r\n"], ids, 2);
  const expected = content(["Alpha🙂 human.\r\n\r\n", "Beta AI.\r\n\r\n", "Tail.\r\n"]);
  const snapshot = JSON.stringify([local, remote]);
  const { body, hints } = mergedHints(base, local, remote);
  assert.equal(body, expected.body);
  assert.deepEqual(hints, storedPageBlockHints(expected.structure));
  const source = codec();
  assert.deepEqual(source.identities(source.parse(body, hints)), hints);
  assert.equal(JSON.stringify([local, remote]), snapshot, "mapping must not mutate either snapshot");
});

test("editing at the next block's start retains its preceding identity without relaxing locks", () => {
  const before = content(["Alpha\n\n", "Beta\n\n", "Tail"]);
  for (const replacement of ["Changed\n\n", "AI Beta\n\n"]) {
    const after = content(["Alpha\n\n", replacement, "Tail"]);
    const mapped: PageBlockHint[] = remapPageBlockHints(before.body, after.body, storedPageBlockHints(before.structure));
    assert.deepEqual(mapped.map(h => h.id), [ids[0], ids[2]]);
    assert.equal(mapSourceRange(before.body, after.body, 0, "Alpha\n\n".length), undefined,
      "inclusive editing-range protection stays unchanged");
  }
});

test("remote inserted and repeated-text blocks keep server identities after a local edit", () => {
  const base = content(["Alpha\n\n", "Same\n\n", "Tail"]);
  const local = content(["Human Alpha\n\n", "Same\n\n", "Tail"]);
  const remoteIDs = [ids[0], ids[1], "block_insert444", ids[2]];
  const remote = content(["Alpha\n\n", "Same\n\n", "Same\n\n", "Tail"], remoteIDs, 2);
  const expected = content(["Human Alpha\n\n", "Same\n\n", "Same\n\n", "Tail"], remoteIDs);
  const { body, hints } = mergedHints(base, local, remote);
  assert.equal(body, expected.body);
  assert.deepEqual(hints, storedPageBlockHints(expected.structure));
});

test("explicit local same-body moves win without duplicate or overlapping remote hints", () => {
  const remote = content(["Same\n\n", "Same\n\n", "Tail"]);
  const local = content(["Same\n\n", "Same\n\n", "Tail"], [ids[1], ids[0], ids[2]]);
  const hints = storedPageBlockHints(local.structure);
  assert.deepEqual(mergePageBlockHints(local.body, local.body, hints, remote), hints);
});

test("missing local hints use the server snapshot; legacy responses retain local hints", () => {
  const remote = content(["Alpha\n\n", "Beta\n\n", "Tail"]);
  const hints = storedPageBlockHints(remote.structure);
  assert.deepEqual(mergePageBlockHints(remote.body, remote.body, undefined, remote), hints);
  assert.deepEqual(mergePageBlockHints(remote.body, remote.body, hints, { ...remote, structure: undefined }), hints);
  assert.equal(mergePageBlockHints(remote.body, remote.body, undefined, { ...remote, structure: undefined }), undefined);
});

test("observe, parse, continue typing and save preserve the remotely edited block identity", async () => {
  const client = new QueryClient(), originalFetch = globalThis.fetch;
  const base = content(["Alpha🙂.\r\n\r\n", "Beta target.\r\n\r\n", "Tail.\r\n"]);
  const local = content(["Alpha🙂 human.\r\n\r\n", "Beta target.\r\n\r\n", "Tail.\r\n"]);
  const remote = content(["Alpha🙂.\r\n\r\n", "Beta AI.\r\n\r\n", "Tail.\r\n"], ids, 2);
  let writes = 0;
  try {
    drafts.changePageDraft("page", local.body, base, "token", client, storedPageBlockHints(local.structure));
    drafts.observePage("page", remote);
    const merged = drafts.usePageDrafts.getState().drafts.page;
    assert.equal(merged.conflict, false);
    assert.deepEqual(merged.blockHints.map((h: PageBlockHint) => h.id), ids);
    const source = codec();
    const doc = source.parse(merged.body, merged.blockHints);
    const first = source.segments(doc)[0];
    const continued = EditorState.create({ doc }).tr.insertText("More ", first.pos + 1).doc;
    const body = source.serialize(continued);
    const hints: PageBlockHint[] = source.identities(continued);
    assert.deepEqual(hints.map(h => h.id), ids);
    drafts.changePageDraft("page", body, remote, "token", client, hints);
    globalThis.fetch = async (_url, init) => {
      writes++;
      assert.equal(init?.method, "PUT");
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.expectedHash, remote.contentHash);
      assert.equal(payload.body, body);
      assert.deepEqual(payload.blockHints, hints);
      const chunks = source.segments(continued).map((s: { raw: string }) => s.raw);
      return Response.json(content(chunks, ids, 3));
    };
    assert.equal(await drafts.savePageDraft("page", "token", client), true);
    assert.equal(writes, 1);
    assert.equal(drafts.usePageDrafts.getState().drafts.page, undefined);
  } finally { drafts.discardPageDraft("page"); globalThis.fetch = originalFetch; client.clear(); }
});

test("overlapping body changes keep the conflict and original identity hints", () => {
  const client = new QueryClient();
  const base = content(["Alpha\n\n", "Beta\n\n", "Tail"]);
  const local = content(["Alpha\n\n", "Local replacement\n\n", "Tail"]);
  const remote = content(["Alpha\n\n", "Remote replacement\n\n", "Tail"], ids, 2);
  const hints = storedPageBlockHints(local.structure);
  try {
    drafts.changePageDraft("page", local.body, base, "token", client, hints);
    drafts.observePage("page", remote);
    const draft = drafts.usePageDrafts.getState().drafts.page;
    assert.equal(draft.conflict, true);
    assert.equal(draft.body, local.body);
    assert.deepEqual(draft.blockHints, hints);
  } finally { drafts.discardPageDraft("page"); client.clear(); }
});
