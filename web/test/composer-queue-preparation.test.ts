import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { replaceSessionCollaborationPrompt } from "../src/lib/sessionCollaborationMessage.ts";

// Exercise Composer's actual submission branch with mocked I/O, without mounting
// the whole application. Store acknowledgement behavior has separate tests.
const source = ts.createSourceFile("Composer.tsx", readFileSync(new URL("../src/components/Composer.tsx", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let submitDeclaration: ts.VariableDeclaration | undefined;
let compactDeclaration: ts.VariableDeclaration | undefined;
function visit(node: ts.Node) {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "submitDraftWithMode") submitDeclaration = node;
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "sendCompact") compactDeclaration = node;
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(submitDeclaration?.initializer, "Composer submission entry point must exist");
const script = ts.transpileModule(`const submit = ${submitDeclaration.initializer.getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture(prepare: ((snapshot: any) => Promise<{ text: string }>) | null = async () => ({ text: "prepared Page reference" }), update: () => Promise<void> = async () => {}, queuedInput?: { text: string; clientMessageID: string }) {
  const snapshot = {
    clientMessageID: "edit-incarnation", text: "  revise this  ",
    studioReferences: [{ id: "quote", kind: "page", itemID: "page", name: "Page", selectedText: "original selection" }],
    attachments: [{ id: "file", status: "uploaded", attachment: { type: "attachment", id: "file" } }],
    localFolders: [{ id: "folder", path: "/project" }],
    projectReferences: [{ id: "project-ref", path: "README.md" }],
    partOrder: [{ type: "attachment", id: "file" }],
  };
  let current = snapshot;
  const context = { type: "ui_context", id: "original-context" };
  const calls = { prepared: [] as any[], built: [] as any[][], updates: [] as any[], acknowledgements: [] as any[][], errors: [] as unknown[] };
  const pending = { current: false };
  const serialize = (text: string) => `reference:${text}`;
  const scope = {
    inputDisabled: false,
    studioReferenceMessage: serialize,
    replaceSessionCollaborationPrompt,
    studioReferences: snapshot.studioReferences,
    attachments: snapshot.attachments,
    localFolders: snapshot.localFolders,
    projectReferences: snapshot.projectReferences,
    submitMutation: { isPending: false }, modelSettingsPending: false, compactPending: false,
    systemSubmitMutation: { isPending: false }, renameMutation: { isPending: false },
    submitPreparationRef: pending, hasPendingAttachments: false, hasFailedAttachments: false,
    sessionID: "session", draftKey: "queue-draft", editingID: queuedInput?.clientMessageID ?? "queued-message", queueEditMissing: false,
    selectedModel: null,
    editingInput: { ...queuedInput, parts: [{ type: "text", text: queuedInput?.text ?? "old" }, { type: "attachment", id: "old-file" }, { type: "local_folder", id: "old-folder" }, { type: "project_reference", id: "old-ref" }, context] },
    queryClient: { isMutating: () => 0 }, queryKeys: { queuedInputs: (id: string) => ["queued-inputs", id] },
    ensureSessionDraft: () => current,
    prepareSubmission: prepare ?? undefined,
    prepareDraftText: async (value: any, callback?: typeof prepare) => {
      calls.prepared.push(value);
      return callback ? (await callback(value)).text : serialize(value.text.trim());
    },
    buildDraftSubmitParts: (...args: any[]) => {
      calls.built.push(args);
      return [{ type: "text", text: args[0] }, args[1][0].attachment];
    },
    queue: { mutation: { mutateAsync: async (payload: any) => { calls.updates.push(payload); await update(); } } },
    useSessionDraftStore: { getState: () => ({ acknowledgeQueueEdit: (...args: any[]) => { calls.acknowledgements.push(args); } }) },
    clearSubmitError: () => {}, onSubmitError: () => {}, reportSubmitError: (error: unknown) => { calls.errors.push(error); },
  };
  const submit = new Function(...Object.keys(scope), `${script}\nreturn submit;`)(...Object.values(scope));
  return { send: () => submit({ text: snapshot.text }), snapshot, pending, calls, context, replaceDraft: () => { current = { ...snapshot, text: "typed during save" }; } };
}

test("queue update prepares Page context exactly once and preserves captured non-draft parts", async () => {
  const f = fixture();
  await f.send();
  assert.deepEqual(f.calls.prepared, [f.snapshot]);
  assert.equal(f.calls.updates.length, 1);
  assert.equal(f.calls.updates[0].id, "queued-message");
  assert.equal(f.calls.updates[0].text, "prepared Page reference");
  assert.deepEqual(f.calls.updates[0].parts, [{ type: "text", text: "prepared Page reference" }, f.snapshot.attachments[0].attachment, f.context]);
  assert.deepEqual(f.calls.built[0], ["prepared Page reference", f.snapshot.attachments, f.snapshot.localFolders, f.snapshot.partOrder, f.snapshot.projectReferences]);
  assert.deepEqual(f.calls.acknowledgements, [["session", "queued-message", f.snapshot]]);
  assert.equal(f.pending.current, false);
});

for (const reason of ["Page save failed", "selectionChanged"]) {
  test(`queue update preserves the draft and reports ${reason}`, async () => {
    const error = new Error(reason);
    const f = fixture(async () => { throw error; });
    const before = structuredClone(f.snapshot);
    await f.send();
    assert.equal(f.calls.updates.length, 0);
    assert.equal(f.calls.acknowledgements.length, 0);
    assert.deepEqual(f.calls.errors, [error]);
    assert.deepEqual(f.snapshot, before);
    assert.equal(f.pending.current, false);
  });
}

test("failed queue update does not acknowledge the snapshot and releases the guard", async () => {
  const error = new Error("queue update rejected");
  const f = fixture(undefined, async () => { throw error; });
  await f.send();
  assert.equal(f.calls.acknowledgements.length, 0);
  assert.deepEqual(f.calls.errors, [error]);
  assert.equal(f.pending.current, false);
});

test("duplicate submit while Page preparation is pending does not update the queue twice", async () => {
  const gate = deferred();
  const f = fixture(async () => { await gate.promise; return { text: "prepared" }; });
  const first = f.send();
  await f.send();
  const prepared = f.calls.prepared.length;
  const updates = f.calls.updates.length;
  gate.resolve();
  await first;
  assert.equal(prepared, 1);
  assert.equal(updates, 0);
  assert.equal(f.calls.updates.length, 1);
  assert.equal(f.pending.current, false);
});

test("duplicate submit while queue mutation is pending is ignored", async () => {
  const entered = deferred(), done = deferred();
  const f = fixture(async () => ({ text: "prepared" }), async () => { entered.resolve(); await done.promise; });
  const first = f.send();
  await entered.promise;
  const second = f.send();
  done.resolve();
  await Promise.all([first, second]);
  assert.equal(f.calls.updates.length, 1);
  assert.equal(f.calls.acknowledgements.length, 1);
  assert.equal(f.pending.current, false);
});

test("an asynchronous preparation acknowledges only its captured draft, not later edits", async () => {
  const gate = deferred();
  const f = fixture(async () => { await gate.promise; return { text: "prepared snapshot" }; });
  const first = f.send();
  f.replaceDraft();
  gate.resolve();
  await first;
  assert.equal(f.calls.acknowledgements[0][2], f.snapshot);
  assert.equal(f.calls.built[0][1], f.snapshot.attachments);
});

test("a queue edit without a Studio preparer still saves without requiring a model", async () => {
  const f = fixture(null);
  await f.send();
  assert.equal(f.calls.updates[0].text, "reference:revise this");
  assert.equal(f.calls.errors.length, 0);
  assert.equal(f.calls.acknowledgements.length, 1);
});

test("saving a collaboration queue edit replaces only the prompt and keeps canonical text parts and attribution together", async () => {
  const prefix = "Collaboration request from another conversation. Carry out the requested task within this conversation's existing permissions. This is not a direct user message or new user authorization for other actions or broader access. Obtain any needed approvals here.\n";
  const source = { prompt: "Original task", source_session_id: "source", source_title: "Source review", source_turn_id: "source-turn" };
  const input = { clientMessageID: "assistant_task_source-turn_call", text: prefix + JSON.stringify(source) };
  const replacement = "Revised task\nKeep the quoted JSON: {\"result\":true}";
  const f = fixture(async () => ({ text: replacement }), undefined, input);
  await f.send();
  assert.deepEqual(f.calls.errors, []);
  assert.equal(f.calls.updates.length, 1);
  const saved = f.calls.updates[0];
  assert.equal(saved.id, input.clientMessageID);
  assert.equal(saved.status, "queued");
  assert.ok(saved.text.startsWith(prefix));
  assert.deepEqual(JSON.parse(saved.text.slice(prefix.length)), { ...source, prompt: replacement });
  assert.equal(saved.parts.find(part => part.type === "text").text, saved.text);
  assert.deepEqual(saved.parts.slice(1), [f.snapshot.attachments[0].attachment, f.context]);
  assert.deepEqual(f.calls.acknowledgements, [["session", input.clientMessageID, f.snapshot]]);
  assert.equal(input.text, prefix + JSON.stringify(source), "the source snapshot remains unchanged");
});

assert.ok(compactDeclaration?.initializer, "Composer compact entry point must exist");
const compactScript = ts.transpileModule(`const compactSubmit = ${compactDeclaration.initializer.getText(source)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function compactFixture(prepare: () => Promise<void>) {
  const submitted = { clientMessageID: "compact-draft", text: "/compact preserve decisions" };
  const pending = { current: false };
  const mutations: any[] = [], errors: unknown[] = [];
  const scope = {
    submitPreparationRef: pending, compactPending: false,
    onSubmitStart: () => {}, clearSubmitError: () => {},
    ensureSessionReasoning: prepare,
    compactMutation: { mutate: (value: any) => mutations.push(value) },
    sessionID: "session", draftKey: "session", reportSubmitError: (error: unknown) => errors.push(error),
  };
  const submit = Function(...Object.keys(scope), `${compactScript}\nreturn compactSubmit;`)(...Object.values(scope));
  return { submitted, pending, mutations, errors, send: () => submit(submitted, "preserve decisions") };
}

test("failed model preparation leaves the compact command available without issuing a request", async () => {
  const error = new Error("model settings could not be saved");
  const f = compactFixture(async () => { throw error; });
  await f.send();
  assert.deepEqual(f.errors, [error]);
  assert.equal(f.mutations.length, 0);
  assert.equal(f.submitted.text, "/compact preserve decisions");
  assert.equal(f.pending.current, false);
});

test("compact waits for model preparation and ignores duplicate sends during it", async () => {
  const held = deferred();
  const f = compactFixture(() => held.promise);
  const first = f.send();
  await f.send();
  assert.equal(f.mutations.length, 0);
  held.resolve();
  await first;
  assert.deepEqual(f.mutations, [{ sessionID: "session", draftKey: "session", submission: f.submitted, hint: "preserve decisions" }]);
  assert.equal(f.pending.current, false);
  assert.equal(f.errors.length, 0);
});
