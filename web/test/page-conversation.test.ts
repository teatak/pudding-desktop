import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { captureSelection } = await server.ssrLoadModule("/src/lib/selectionComment.ts");
const { addPageQuote, pageQuoteReference, pageQuoteSelection } = await server.ssrLoadModule("/src/studio/page/conversation.ts");
const { readStudioReferenceMessage, studioReferenceMessage } = await server.ssrLoadModule("/src/lib/studioReferences.ts");
after(() => server.close());

test("multiple document quotes preserve order, Unicode coordinates and one canonical payload", () => {
  const body = "前😀后\n\nSecond paragraph.";
  const first = captureSelection(body, { startLine: 1, startColumn: 2, endLine: 1, endColumn: 3 });
  const second = captureSelection(body, { startLine: 3, startColumn: 1, endLine: 3, endColumn: 17 });
  const once = addPageQuote([], first);
  assert.equal(addPageQuote(once, first), once, "identical selections retain their retry identity");
  const quotes = addPageQuote(once, second);
  const references = quotes.map(quote => pageQuoteReference(quote, { body, itemID: "doc-one", name: "Document", revision: "saved" }));
  const result = readStudioReferenceMessage(studioReferenceMessage("Compare these", references));
  assert.equal(result.text, "Compare these");
  assert.deepEqual(result.references.map((reference: { selectedText: string }) => reference.selectedText), ["😀", "Second paragraph."]);
  assert.ok(result.references.every((reference: { revision: string }) => reference.revision === "saved"));
});

test("a changed body rejects the whole batch; explicitly reselecting refreshes a stale quote", () => {
  const range = { startLine: 1, startColumn: 1, endLine: 1, endColumn: 5 };
  const quotes = addPageQuote([], captureSelection("First\nOld", range));
  const source = { body: "First\nNew", itemID: "doc-one", name: "Document", revision: "updated" };
  assert.throws(() => quotes.map(quote => pageQuoteReference(quote, source)), /selectionComment.changed/);
  const refreshed = addPageQuote(quotes, captureSelection(source.body, range));
  assert.equal(refreshed.length, 1);
  assert.notEqual(refreshed[0].id, quotes[0].id, "a deliberate reselection invalidates the previous retry payload");
  assert.equal(pageQuoteReference(refreshed[0], source).revision, "updated");
  const mixed = [...quotes, ...refreshed];
  assert.throws(() => mixed.map(quote => pageQuoteReference(quote, source)), /selectionComment.changed/);
  assert.equal(mixed.length, 2, "validation never clears the user's draft");
});

test("a draft retains its source snapshot after another conversation consumes pending quotes", () => {
  const body = "Unsaved text";
  const selection = captureSelection(body, { startLine: 1, endLine: 1, startColumn: 1, endColumn: 7 });
  const quotes = addPageQuote([], selection);
  const reference = pageQuoteReference(quotes[0], { body, itemID: "note", name: "Note" });
  quotes.length = 0;
  assert.equal(pageQuoteSelection(reference), selection);
  assert.equal(pageQuoteSelection(reference).body, body);
  assert.equal(reference.revision, undefined);
});
