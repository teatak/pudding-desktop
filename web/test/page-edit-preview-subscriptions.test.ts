import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

// Exercise the real hook effect with mocked React/store primitives. This checks
// subscription ownership, not React rendering, SSE transport or editor GUI.
const source = ts.createSourceFile("usePageEditPreviews.ts", readFileSync(new URL("../src/studio/page/usePageEditPreviews.ts", import.meta.url), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const hook = source.statements.find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "usePageEditPreviews");
assert.ok(hook, "the production preview hook must exist");
const script = ts.transpileModule(hook.getText(source).replace(/^export\s+/, ""), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

function fixture() {
  const sessions: Record<string, string> = { "ordinary-conversation": "other" };
  let nextID = 0;
  let subscriptions = 0;
  const registry = { getState: () => ({ setSession: (key: string, sessionID?: string) => {
    if (sessionID) sessions[key] = sessionID;
    else delete sessions[key];
  } }) };
  function mount(visible = true) {
    let cleanup: (() => void) | undefined;
    const id = `surface-${++nextID}`;
    const primitives = {
      useId: () => id,
      useRef: (value: unknown) => ({ current: value }),
      useState: (value: unknown) => [value, () => {}],
      useEffect: (effect: () => (() => void) | undefined) => { cleanup = effect(); },
      useStudioConversationStore: registry,
      useOverlayStore: { getState: () => ({ assistants: {} }), subscribe: () => { subscriptions++; return () => { subscriptions--; }; } },
      currentPageToolName: (name: string) => name,
    };
    const run = new Function(...Object.keys(primitives), `${script}\nreturn usePageEditPreviews;`)(...Object.values(primitives));
    run("same-page", [{ operationID: "same-operation", state: "active", expiresAt: Date.now() + 10000, author: { sessionID: "author", turnID: "turn" } }], visible);
    return () => { const stop = cleanup; cleanup = undefined; stop?.(); };
  }
  return { sessions, mount, subscriptions: () => subscriptions, owners: () => Object.values(sessions).filter(session => session === "author").length };
}

for (const first of [0, 1]) {
  test(`two copies of a Page retain independent subscriptions when copy ${first} closes`, () => {
    const f = fixture();
    const close = [f.mount(), f.mount()];
    try {
      assert.equal(f.owners(), 2);
      assert.equal(f.subscriptions(), 2);
      close[first]();
      assert.equal(f.owners(), 1, "one unmount must not remove the other surface's SSE ownership");
      assert.equal(f.subscriptions(), 1);
      close[1 - first]();
      assert.equal(f.owners(), 0);
      assert.equal(f.subscriptions(), 0);
      assert.deepEqual(f.sessions, { "ordinary-conversation": "other" });
    } finally { close.forEach(stop => stop()); }
  });
}

test("a hidden copy does not register or unregister another Page surface", () => {
  const f = fixture();
  const visible = f.mount(), hidden = f.mount(false);
  try {
    assert.equal(f.owners(), 1);
    hidden();
    assert.equal(f.owners(), 1);
    assert.equal(f.subscriptions(), 1);
  } finally { visible(); hidden(); }
  assert.equal(f.owners(), 0);
  assert.equal(f.subscriptions(), 0);
});
