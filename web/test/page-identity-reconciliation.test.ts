import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type { PageContent, PageBlockHint } from "../contracts/studio.ts";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { storedPageBlockHints, mergePageBlockHints } = await server.ssrLoadModule("/src/studio/page/structure.ts");
const { mergeMarkdownDraft, mapSourceRange } = await server.ssrLoadModule("/src/components/markdown/sourceRanges.ts");
const drafts = await server.ssrLoadModule("/src/studio/page/drafts.ts");
const client = new QueryClient();
const originalFetch = globalThis.fetch;
const ids = ["block_first111", "block_second22", "block_third333", "block_fourth44"];
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function content(chunks: string[], blockIDs = ids, generation = 1): PageContent {
  const body = chunks.join("");
  return { itemID: "page", body, contentHash: hash(body), revisionID: hash(`${generation}:${body}:${blockIDs.join()}`),
    structure: { schemaVersion: 1, generation, prefix: "", blocks: chunks.map((markdown, i) => ({
      id: blockIDs[i], type: "paragraph", version: generation, markdown,
    })) },
  };
}
const hints = (page: PageContent): PageBlockHint[] => storedPageBlockHints(page.structure);
const draft = () => drafts.usePageDrafts.getState().drafts.page;
function observe(base: PageContent, local: PageContent, remote: PageContent) {
  drafts.changePageDraft("page", local.body, base, "token", client, hints(local));
  drafts.observePage("page", remote);
  return draft();
}
async function saveAs(expected: PageContent, remote: PageContent) {
  let writes = 0;
  globalThis.fetch = async (_url, init) => {
    writes++;
    assert.equal(init?.method, "PUT");
    const input = JSON.parse(String(init?.body));
    assert.equal(input.expectedHash, remote.contentHash);
    assert.equal(input.body, expected.body);
    assert.deepEqual(input.blockHints, hints(expected));
    return Response.json(expected);
  };
  assert.equal(await drafts.savePageDraft("page", "token", client), true);
  assert.equal(writes, 1);
  assert.equal(draft(), undefined);
}
afterEach(() => { drafts.discardPageDraft("page"); globalThis.fetch = originalFetch; client.clear(); });

for (const eol of ["\n", "\r\n"]) test(`disjoint edits inside one block retain its ID and UTF-8 span (${JSON.stringify(eol)})`, async () => {
  const base = content([`Left🙂 aa middle bb Right${eol}${eol}`, "Tail"]);
  const local = content([`Left🙂 HUMAN middle bb Right${eol}${eol}`, "Tail"]);
  const remote = content([`Left🙂 aa middle AI Right${eol}${eol}`, "Tail"], ids, 2);
  const expected = content([`Left🙂 HUMAN middle AI Right${eol}${eol}`, "Tail"], ids, 3);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, false);
  assert.equal(next.body, expected.body);
  assert.deepEqual(next.blockHints, hints(expected));
  assert.equal(next.base.revisionID, remote.revisionID);
  // Another local callback before autosave must keep the reconciled identity.
  const continued = content([`More Left🙂 HUMAN middle AI Right${eol}${eol}`, "Tail"], ids, 4);
  drafts.changePageDraft("page", continued.body, remote, "token", client, hints(continued));
  await saveAs(continued, remote);
});

test("local same-body identity moves survive a remote edit and are saved", async () => {
  const base = content(["Same\n\n", "Same\n\n", "Old tail"]);
  const moved = [ids[1], ids[0], ids[2]];
  const local = content(["Same\n\n", "Same\n\n", "Old tail"], moved);
  const remote = content(["Same\n\n", "Same\n\n", "New tail"], ids, 2);
  const expected = content(["Same\n\n", "Same\n\n", "New tail"], moved, 3);
  const next = observe(base, local, remote);
  assert.ok(next, "body equality must not discard unsaved identity changes");
  assert.equal(next.body, remote.body);
  assert.deepEqual(next.blockHints, hints(expected));
  await saveAs(expected, remote);
});

test("remote identity-only revisions are merged without reverting them on the next save", async () => {
  const base = content(["Same\n\n", "Same\n\n", "Old tail"]);
  const local = content(["Same\n\n", "Same\n\n", "Human tail"]);
  const moved = [ids[1], ids[0], ids[2]];
  const remote = content(["Same\n\n", "Same\n\n", "Old tail"], moved, 2);
  assert.equal(remote.contentHash, base.contentHash);
  const next = observe(base, local, remote);
  assert.equal(next.base.revisionID, remote.revisionID);
  assert.equal(next.conflict, false);
  const expected = content(["Same\n\n", "Same\n\n", "Human tail"], moved, 3);
  assert.deepEqual(next.blockHints, hints(expected));
  await saveAs(expected, remote);
});

test("agreeing identity-only changes acknowledge the draft without another write", () => {
  const base = content(["Same\n\n", "Same\n\n", "Tail"]);
  const order = [ids[1], ids[0], ids[2]];
  const local = content(["Same\n\n", "Same\n\n", "Tail"], order);
  const remote = content(["Same\n\n", "Same\n\n", "Tail"], order, 2);
  assert.equal(observe(base, local, remote), undefined);
});

test("conflicting identity permutations keep the local buffer and block automatic saves", async () => {
  const chunks = ["Same\n\n", "Same\n\n", "Same\n\n", "Tail"];
  const base = content(chunks);
  const local = content(chunks, [ids[1], ids[0], ids[2], ids[3]]);
  const remote = content(chunks, [ids[0], ids[2], ids[1], ids[3]], 2);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, true);
  assert.equal(next.body, local.body);
  assert.deepEqual(next.blockHints, hints(local));
  assert.equal(next.base.revisionID, base.revisionID);
  globalThis.fetch = async () => { assert.fail("conflicting identities must not be written"); };
  assert.equal(await drafts.savePageDraft("page", "token", client), false);
});

for (const localMoves of [false, true]) test(`a move concurrent with an edit to that same identity is not guessed (${localMoves})`, () => {
  const base = content(["Same\n\n", "Same\n\n", "Tail"]);
  const moved = content(["Same\n\n", "Same\n\n", "Tail"], [ids[1], ids[0], ids[2]], 2);
  const edited = content(["Same human\n\n", "Same\n\n", "Tail"], ids, 2);
  const next = observe(base, localMoves ? moved : edited, localMoves ? edited : moved);
  assert.equal(next.conflict, true, "do not attach text to a different equal-text block");
});

test("compatible edits to different blocks still merge", () => {
  const base = content(["Alpha🙂\n\n", "Beta\n\n", "Tail"]);
  const local = content(["Human Alpha🙂\n\n", "Beta\n\n", "Tail"]);
  const remote = content(["Alpha🙂\n\n", "AI Beta\n\n", "Tail"], ids, 2);
  const expected = content(["Human Alpha🙂\n\n", "AI Beta\n\n", "Tail"]);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, false);
  assert.deepEqual(next.blockHints, hints(expected));
});

for (const remoteSplits of [false, true]) test(`one-sided splits retain original and new IDs (${remoteSplits})`, () => {
  const base = content(["Alpha middle\n\n", "Beta\n\n", "Tail"]);
  const splitIDs = [ids[0], "block_newsplit1", ids[1], ids[2]];
  const split = content(["Alpha\n\n", "middle\n\n", "Beta\n\n", "Tail"], splitIDs, 2);
  const edited = content(["Alpha middle\n\n", "Human Beta\n\n", "Tail"], ids, 2);
  const expected = content(["Alpha\n\n", "middle\n\n", "Human Beta\n\n", "Tail"], splitIDs, 3);
  const next = observe(base, remoteSplits ? edited : split, remoteSplits ? split : edited);
  assert.equal(next.conflict, false);
  assert.deepEqual(next.blockHints, hints(expected));
});

test("ambiguous concurrent restructuring never quietly drops a shared surviving ID", () => {
  const base = content(["Left aa middle bb Right\n\n", "Tail"]);
  const local = content(["HUMAN Left aa middle bb Right\n\n", "Tail"]);
  const remote = content(["Left aa\n\n", "middle bb Right\n\n", "Tail"], [ids[0], "block_newsplit1", ids[1]], 2);
  assert.notEqual(mergeMarkdownDraft(base.body, local.body, remote.body), undefined);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, true);
  assert.deepEqual(next.blockHints, hints(local));
});

test("remote inserted repeated text keeps server IDs", () => {
  const base = content(["Alpha\n\n", "Same\n\n", "Tail"]);
  const local = content(["Human Alpha\n\n", "Same\n\n", "Tail"]);
  const order = [ids[0], ids[1], "block_insert11", ids[2]];
  const remote = content(["Alpha\n\n", "Same\n\n", "Same\n\n", "Tail"], order, 2);
  const expected = content(["Human Alpha\n\n", "Same\n\n", "Same\n\n", "Tail"], order, 3);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, false);
  assert.deepEqual(next.blockHints, hints(expected));
});

test("body conflicts and inclusive range locks are unchanged", () => {
  const base = content(["Alpha\n\n", "Beta\n\n", "Tail"]);
  const local = content(["Alpha\n\n", "LOCAL\n\n", "Tail"]);
  const remote = content(["Alpha\n\n", "REMOTE\n\n", "Tail"], ids, 2);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, true);
  assert.equal(next.body, local.body);
  assert.deepEqual(next.blockHints, hints(local));
  assert.equal(mapSourceRange(base.body, remote.body, 0, "Alpha\n\n".length), undefined);
});

test("in-flight writes and unresolved receipts are not rebased underneath the request", () => {
  const base = content(["Same\n\n", "Same\n\n", "Tail"]);
  const remote = content(["Same\n\n", "Same\n\n", "Tail"], [ids[1], ids[0], ids[2]], 2);
  for (const state of [{ saving: true }, { pendingWrite: { clientRequestID: "lost-receipt", body: base.body } }]) {
    drafts.changePageDraft("page", base.body, base, "token", client, hints(base));
    drafts.usePageDrafts.setState({ drafts: { page: { ...draft(), ...state } } });
    const before = draft();
    drafts.observePage("page", remote);
    assert.equal(draft(), before);
    drafts.discardPageDraft("page");
  }
});

test("optional metadata stays optional and snapshots are not mutated", () => {
  const page = content(["Alpha\n\n", "Beta"]);
  const before = JSON.stringify(page);
  assert.deepEqual(mergePageBlockHints(page.body, page.body, undefined, page, page), hints(page));
  const legacy = { ...page, structure: undefined };
  assert.deepEqual(mergePageBlockHints(page.body, page.body, hints(page), legacy, page), hints(page));
  assert.equal(mergePageBlockHints(page.body, page.body, undefined, legacy, legacy), undefined);
  assert.equal(JSON.stringify(page), before);
});


test("independent identity-only swaps from both sides can be combined", () => {
  const chunks = ["Same\n\n", "Same\n\n", "Same\n\n", "Same"];
  const base = content(chunks);
  const local = content(chunks, [ids[1], ids[0], ids[2], ids[3]]);
  const remote = content(chunks, [ids[0], ids[1], ids[3], ids[2]], 2);
  const expected = content(chunks, [ids[1], ids[0], ids[3], ids[2]], 3);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, false);
  assert.deepEqual(next.blockHints, hints(expected));
});

test("deleted block separators remain owned by the surviving neighboring block", async () => {
  const base = content(["Alpha\n\n", "Beta\n\n", "Tail"]);
  const local = content(["Human Alpha\n\n", "Beta\n\n", "Tail"]);
  const remote = content(["Alpha\n\n\n\n", "Tail"], [ids[0], ids[2]], 2);
  const expected = content(["Human Alpha\n\n\n\n", "Tail"], [ids[0], ids[2]], 3);
  const next = observe(base, local, remote);
  assert.equal(next.conflict, false);
  assert.deepEqual(next.blockHints, hints(expected));
  await saveAs(expected, remote);
});
