import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import { act, createElement, useEffect } from "react";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "localStorage", "HTMLElement", "HTMLInputElement", "HTMLButtonElement", "HTMLTextAreaElement", "Element", "Node", "NodeFilter", "DocumentFragment", "CustomEvent", "Event", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.defineProperty(window, "matchMedia", { value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });

// Bundle the real components without a dev server. Keep React and Radix external
// so their DOM events and portal handling use the same runtime as this test.
const bundle = await build({
  stdin: {
    contents: `
      export { WorkspaceActivityPreviewProvider, WorkspaceActivityPreview } from "./src/components/WorkspaceActivityPreview";
      export { WorkspaceFocusControl } from "./src/components/WorkspaceFocusControl";
      export { AppTooltipProvider } from "./src/components/AppTooltip";
      export { FloatingLayerScope } from "./src/components/ui/floating-layer";
      export { floatingLayers } from "./src/lib/floatingLayers";
      export { setWorkspacePresentation, getWorkspaceSessionUI, discardWorkspaceSession } from "./src/state/workspaceStore";
    `,
    resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    loader: "tsx",
  },
  tsconfig: fileURLToPath(new URL("../tsconfig.app.json", import.meta.url)),
  bundle: true,
  platform: "node",
  format: "cjs",
  packages: "external",
  write: false,
  define: { "import.meta.env.DEV": "false" },
});
const compiled = { exports: {} as Record<string, any> };
new Function("require", "module", "exports", bundle.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const {
  WorkspaceActivityPreviewProvider, WorkspaceActivityPreview, WorkspaceFocusControl,
  AppTooltipProvider, FloatingLayerScope, floatingLayers,
  setWorkspacePresentation, getWorkspaceSessionUI, discardWorkspaceSession,
} = compiled.exports;
const { createRoot } = await import("react-dom/client");
after(() => dom.window.close());

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const popup = () => document.querySelector<HTMLDivElement>('[data-workspace-activity-preview][data-state="open"]:not([hidden])');
function pointer(target: Element, type: string, relatedTarget: EventTarget | null = null, pointerType = "mouse") {
  const event = new dom.window.MouseEvent(type, { bubbles: !["pointerenter", "pointerleave"].includes(type), relatedTarget });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  Object.defineProperty(event, "pointerId", { value: 1 });
  target.dispatchEvent(event);
}

type FixtureState = { sessionID: string; sourceSessionID: string; enabled: boolean; included: boolean; scopeKey: string; revision: number };
async function fixture(name: string) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  let state: FixtureState = { sessionID: name, sourceSessionID: name, enabled: true, included: true, scopeKey: "conversation", revision: 1 };
  const sessions = new Set([name]);
  const opened: string[] = [];
  let mounts = 0;
  function Source({ sessionID, enabled, revision }: Pick<FixtureState, "sessionID" | "enabled" | "revision">) {
    useEffect(() => { mounts += 1; }, []);
    return createElement(WorkspaceActivityPreview, { sessionID, enabled },
      createElement("button", {
        type: "button", "data-resource-session": sessionID, "data-resource-revision": revision,
        onClick: () => { opened.push(sessionID); setWorkspacePresentation(sessionID, "standard"); },
      }, sessionID));
  }
  async function render(next: Partial<FixtureState> = {}) {
    state = { ...state, ...next };
    sessions.add(state.sessionID);
    sessions.add(state.sourceSessionID);
    await act(async () => root.render(
      createElement(FloatingLayerScope, { scopeKey: state.scopeKey },
        createElement(AppTooltipProvider, null,
          createElement(WorkspaceActivityPreviewProvider, { sessionID: state.sessionID },
            createElement("textarea", { "data-composer": "", defaultValue: "draft" }),
            state.included ? createElement(Source, { sessionID: state.sourceSessionID, enabled: state.enabled, revision: state.revision }) : null,
            createElement(WorkspaceFocusControl, { sessionID: state.sessionID }),
            createElement("button", { type: "button", "data-outside": "" }, "outside"),
          ),
        ),
      ),
    ));
  }
  await render();
  return {
    render, opened, mounts: () => mounts,
    trigger: () => container.querySelector<HTMLButtonElement>("[data-workspace-toggle]")!,
    composer: () => container.querySelector<HTMLTextAreaElement>("[data-composer]")!,
    outside: () => container.querySelector<HTMLButtonElement>("[data-outside]")!,
    async hover() {
      await act(async () => { pointer(this.trigger(), "pointerover"); await delay(240); });
      assert.ok(popup(), "hover should open the current conversation preview");
      return popup()!;
    },
    async dispose() {
      await act(async () => root.unmount());
      container.remove();
      for (const sessionID of sessions) discardWorkspaceSession(sessionID);
      assert.equal(floatingLayers.getSnapshot(), false, "unmount must release the native guest shield");
    },
  };
}

test("hover preserves the composer focus, stays open across the source portal and allows its item click", async () => {
  const f = await fixture("preview-pointer");
  try {
    await act(async () => f.composer().focus());
    const content = await f.hover();
    assert.equal(document.activeElement, f.composer(), "hover must not steal the draft focus");
    assert.equal(floatingLayers.getSnapshot(), true);
    await act(async () => {
      pointer(f.trigger(), "pointerout", content);
      pointer(content, "pointerenter", f.trigger());
      await delay(240);
    });
    assert.equal(popup(), content, "entering content must cancel the trigger's delayed close");
    const row = content.querySelector<HTMLButtonElement>("[data-resource-session]")!;
    await act(async () => { pointer(row, "pointerdown"); await delay(10); });
    assert.equal(popup(), content, "Radix must not treat a source-portal pointerdown as outside");
    await act(async () => row.click());
    assert.deepEqual(f.opened, ["preview-pointer"]);
    assert.equal(getWorkspaceSessionUI("preview-pointer").presentation, "standard");
    assert.equal(popup(), null, "opening the workspace removes the duplicate preview");
    assert.equal(floatingLayers.getSnapshot(), false);
  } finally { await f.dispose(); }
});

test("leaving both trigger and preview closes it without moving focus", async () => {
  const f = await fixture("preview-leave");
  try {
    await act(async () => f.composer().focus());
    const content = await f.hover();
    await act(async () => {
      pointer(f.trigger(), "pointerout", content);
      pointer(content, "pointerenter", f.trigger());
      pointer(content, "pointerleave", f.outside());
      await delay(240);
    });
    assert.equal(popup(), null);
    assert.equal(document.activeElement, f.composer());
    assert.equal(floatingLayers.getSnapshot(), false);
  } finally { await f.dispose(); }
});

test("content stays live, invalidation closes it and a new session never shows the old list", async () => {
  const f = await fixture("preview-first");
  try {
    await f.hover();
    await f.render({ revision: 2 });
    assert.equal(popup()?.querySelector("[data-resource-revision]")?.getAttribute("data-resource-revision"), "2");
    await f.render({ enabled: false });
    assert.equal(popup(), null, "wide cards or an empty source must suppress the toolbar preview");
    await f.render({ enabled: true });
    assert.equal(popup(), null, "eligibility returning must not reopen an old hover");
    await f.hover();
    await f.render({ sessionID: "preview-second" });
    assert.equal(popup(), null);
    await act(async () => { pointer(f.trigger(), "pointerover"); await delay(240); });
    assert.equal(popup(), null, "a mismatched source cannot appear under the next conversation's toolbar");
    await f.render({ sourceSessionID: "preview-second" });
    const content = await f.hover();
    assert.equal(content.querySelector("[data-resource-session]")?.getAttribute("data-resource-session"), "preview-second");
    assert.equal(f.mounts(), 1, "provider session changes must not remount retained conversation content");
    await f.render({ included: false });
    assert.equal(popup(), null, "removing the source must unregister its availability");
  } finally { await f.dispose(); }
});

test("scope changes and window blur dismiss previews and release the native shield", async () => {
  const f = await fixture("preview-scope");
  try {
    await f.hover();
    await f.render({ scopeKey: "other-view" });
    assert.equal(popup(), null);
    assert.equal(f.mounts(), 1);
    await f.hover();
    await act(async () => window.dispatchEvent(new dom.window.Event("blur")));
    assert.equal(popup(), null);
    assert.equal(floatingLayers.getSnapshot(), false);
  } finally { await f.dispose(); }
});

test("losing window focus during the hover delay cannot open a preview later", async () => {
  const f = await fixture("preview-delayed-blur");
  try {
    await act(async () => {
      pointer(f.trigger(), "pointerover");
      window.dispatchEvent(new dom.window.Event("blur"));
      await delay(240);
    });
    assert.equal(popup(), null);
    assert.equal(floatingLayers.getSnapshot(), false);
  } finally { await f.dispose(); }
});

test("Escape returns keyboard focus from the preview without reopening it; hover Escape keeps the composer focus", async () => {
  const f = await fixture("preview-keyboard");
  try {
    await act(async () => f.trigger().focus());
    assert.ok(popup(), "keyboard focus should expose the same preview");
    assert.equal(document.querySelector('[role="tooltip"]'), null, "the preview takes precedence over the workspace label");
    const row = popup()!.querySelector<HTMLButtonElement>("[data-resource-session]")!;
    await act(async () => row.focus());
    assert.ok(popup(), "focus in the source portal is still inside the preview");
    await act(async () => row.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(popup(), null);
    assert.equal(document.activeElement, f.trigger(), "Escape from an interactive row returns to its entry point");
    await act(async () => { await delay(240); });
    assert.equal(popup(), null, "focus restoration must not reopen the preview");
    await act(async () => f.composer().focus());
    await f.hover();
    await act(async () => f.composer().dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    assert.equal(popup(), null);
    assert.equal(document.activeElement, f.composer());
  } finally { await f.dispose(); }
});

test("touch and ordinary button activation keep the existing workspace toggle behavior", async () => {
  const f = await fixture("preview-touch");
  try {
    await act(async () => { pointer(f.trigger(), "pointerover", null, "touch"); await delay(240); });
    assert.equal(popup(), null);
    await act(async () => f.trigger().click());
    assert.equal(getWorkspaceSessionUI("preview-touch").presentation, "standard");
    assert.equal(f.trigger().getAttribute("aria-expanded"), "true");
    await act(async () => f.trigger().click());
    assert.equal(getWorkspaceSessionUI("preview-touch").presentation, "hidden");
    assert.equal(f.trigger().getAttribute("aria-expanded"), "false");
    assert.equal(popup(), null);
  } finally { await f.dispose(); }
});
