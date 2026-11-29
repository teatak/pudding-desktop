import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { captureSelection, selectedText, pageSelectionReference } =
  await server.ssrLoadModule("/src/lib/selectionComment.ts");
const { readSelectionCommentMessage } =
  await server.ssrLoadModule("/src/lib/selectionCommentMessage.ts");
const { sourceSelection } = await server.ssrLoadModule(
  "/src/components/markdown/markdownSelection.ts",
);

test("rendered Markdown selections map back to original blank lines and repeated paragraphs", () => {
  const source = "Target.\n\n\n\nTarget.\n";
  const rendered = "Target.\n\nTarget.\n";
  const range = sourceSelection(
    source,
    rendered,
    rendered.lastIndexOf("Target."),
    rendered.length - 1,
  );
  assert.deepEqual(range, {
    startLine: 5,
    startColumn: 1,
    endLine: 5,
    endColumn: 7,
  });
  assert.equal(selectedText(source, range), "Target.");
});

test("source selection retains CRLF, UTF-16 columns and normalized list indentation", () => {
  const source = "1. First.\r\n\r\n   中文🙂 Target.\r\n";
  const rendered = "1. First.\n\n    中文🙂 Target.\n";
  const start = rendered.indexOf("🙂");
  const range = sourceSelection(source, rendered, start, rendered.length - 1);
  assert.deepEqual(range, {
    startLine: 3,
    startColumn: 6,
    endLine: 3,
    endColumn: 15,
  });
  assert.equal(selectedText(source, range), "🙂 Target.");
});

test("multiline selection retains blank lines that serialization collapsed", () => {
  const source = "First.\n\n\n\nLast.";
  const rendered = "First.\n\nLast.\n";
  assert.equal(
    selectedText(
      source,
      sourceSelection(source, rendered, 0, rendered.length - 1),
    ),
    source,
  );
});

test("whole-editor selections preserve source edges despite marker-inserted whitespace", () => {
  for (const source of ["Only paragraph.", "# 月亮邮差\n\n正文。", "\n\n# Heading\n\nBody.\n\n"]) {
    const rendered = `\n${source.trim()}\n\n`;
    const range = sourceSelection(source, rendered, 0, rendered.length, {
      startOfDocument: true,
      endOfDocument: true,
    });
    assert.equal(selectedText(source, range), source);
  }
});

test("selection ending at the editor edge keeps the exact partial start", () => {
  const source = "First.\n\nLast paragraph.";
  const rendered = source + "\n\n";
  assert.equal(selectedText(source, sourceSelection(source, rendered, 8, rendered.length, {
    endOfDocument: true,
  })), "Last paragraph.");
});

test("a rendered-only selection has no invented source location", () => {
  assert.equal(
    sourceSelection("Before after", "Before GENERATED after", 7, 16),
    undefined,
  );
});

test("selection inside collapsed whitespace does not guess an original boundary", () => {
  assert.equal(
    sourceSelection("one\n\n\n\ntwo", "one\n\ntwo", 4, 8),
    undefined,
  );
});

test("comment captures an exact multiline UTF-16 selection with stable source and revision", () => {
  const body = "前言🙂内容\n第二行\n结尾";
  const range = { startLine: 1, startColumn: 3, endLine: 2, endColumn: 2 };
  const selected = captureSelection(body, range);
  assert.equal(selected.text, "🙂内容\n第二");
  const context = pageSelectionReference(selected, {
      body,
      revision: "r1",
      itemID: "doc-one", name: "文档",
    });
  assert.equal(context.itemID, "doc-one");
  assert.equal(context.revision, "r1");
  assert.equal(context.selectedText, selected.text);
  for (const [key, value] of Object.entries(range))
    assert.equal(context[key], value);
  assert.equal(context.body, undefined);
});

test("comment rejects a stale selection even if repeated source text still exists", () => {
  const selected = captureSelection("same\nsame", {
    startLine: 2,
    startColumn: 1,
    endLine: 2,
    endColumn: 4,
  });
  assert.throws(
    () =>
      pageSelectionReference(selected, {
        body: "new\nsame\nsame",
        revision: "r2",
        itemID: "doc-one", name: "文档",
      }),
    /selectionComment.changed/,
  );
});

test("selection ending at a newline preserves LF and CRLF exactly", () => {
  const range = { startLine: 1, startColumn: 1, endLine: 1, endColumn: 4 };
  assert.equal(selectedText("one\ntwo", range), "one\n");
  assert.equal(selectedText("one\r\ntwo", range), "one\r\n");
});

test("historical comment messages retain their canonical instruction and source identity", () => {
  for (const identity of [{ path: "文档.md" }, { itemID: "doc-one", name: "文档" }]) {
    const context = { ...identity, revision: "r1", startLine: 1, startColumn: 1, endLine: 1, endColumn: 5, selectedText: "选中文字" };
    const text = `优化一下文案\n\n<selection-comment>\n${JSON.stringify(context)}\n</selection-comment>\nRead the latest source.`;
    const comment = readSelectionCommentMessage(text);
    assert.equal(comment.instruction, "优化一下文案");
    assert.deepEqual(comment.context, context);
  }
});

test("ordinary messages and malformed comment metadata remain visible as ordinary text", () => {
  for (const text of [
    "Normal message",
    "Keep this\n\n<selection-comment>\n{}\n</selection-comment>\n",
    "<selection-comment>",
    "Keep this\n\n<selection-comment>\nnot JSON\n</selection-comment>\n",
  ]) {
    assert.equal(readSelectionCommentMessage(text), undefined);
  }
});

test("reference-only targets the visible queued draft and deduplicates within that draft", async () => {
  const {
    addProjectReferenceToSessionDraft,
    useSessionDraftStore,
    queuedDraftKey,
  } = await server.ssrLoadModule("/src/state/sessionDraftStore.ts");
  const state = useSessionDraftStore.getState();
  state.setText("reader", "Ordinary draft");
  state.beginQueueEdit("reader", {
    clientMessageID: "queued",
    text: "Queued draft",
    parts: [],
  });
  const reference = {
    name: "copy.md",
    path: "copy.md",
    rootID: "root",
    sourcePath: "/project/copy.md",
    kind: "file",
    startLine: 1,
    startColumn: 1,
    endLine: 1,
    endColumn: 4,
  };
  assert.equal(addProjectReferenceToSessionDraft("reader", reference), true);
  assert.equal(addProjectReferenceToSessionDraft("reader", reference), false);
  const drafts = useSessionDraftStore.getState().drafts;
  assert.equal(drafts.reader.text, "Ordinary draft");
  assert.equal(drafts.reader.projectReferences.length, 0);
  assert.equal(
    drafts[queuedDraftKey("reader", "queued")].projectReferences.length,
    1,
  );
  assert.equal(drafts[queuedDraftKey("reader", "queued")].text, "Queued draft");
  useSessionDraftStore.setState({ drafts: {}, queueEdits: {} });
});
