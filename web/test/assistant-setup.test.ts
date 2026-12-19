import assert from "node:assert/strict";
import { after, test } from "node:test";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { createTestViteServer } from "./vite-test-server.ts";

const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost", pretendToBeVisual: true });
for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "HTMLTextAreaElement", "HTMLButtonElement", "HTMLFormElement", "Event", "Element", "Node", "DocumentFragment", "CustomEvent", "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame"] as const) {
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
}
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class { observe() {} disconnect() {} },
  IntersectionObserver: class { observe() {} disconnect() {} },
});
const { createRoot } = await import("react-dom/client");
const { QueryClient, QueryClientProvider, notifyManager, defaultScheduler } = await import("@tanstack/react-query");
const server = await createTestViteServer();
const { AssistantSettingsForm } = await server.ssrLoadModule("/src/components/assistant/AssistantSettingsDialog.tsx");
const { AppTooltipProvider } = await server.ssrLoadModule("/src/components/AppTooltip.tsx");
const { DEFAULT_ASSISTANT_APPEARANCE } = await server.ssrLoadModule("/src/components/assistant/AssistantAvatar.tsx");
const { validateSceneLayers, isSceneLayerActive } = await server.ssrLoadModule("/src/components/mascot-scene/scene.ts");
const { assistantAppearance } = await server.ssrLoadModule("/src/lib/assistantAppearance.ts");
const { createMascotSceneV1 } = await server.ssrLoadModule("/src/components/mascot-scene/mascotSceneV1.ts");
const { setLocale, translate } = await server.ssrLoadModule("/src/i18n/index.ts");
after(() => dom.window.close());
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
async function waitFor(check: () => boolean, description: string) {
  const deadline = Date.now() + 5000;
  while (!check() && Date.now() < deadline) await act(tick);
  assert.ok(check(), description);
}
const empty = { assistant: null, memories: [] };
const persisted = { assistant: { id: "personal", appearanceHistory: [], appearanceFavorites: [], name: "小布", userName: "主人", appearance: { ...DEFAULT_ASSISTANT_APPEARANCE, palette: "mint" }, revision: 1, createdAt: "2026-10-23T00:00:00Z", updatedAt: "2026-10-23T00:00:00Z" }, memories: [] };

async function setup(locale = "zh-CN", initialSnapshot = empty) {
  setLocale(locale);
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity }, queries: { retry: false, gcTime: Infinity } } });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const saved: unknown[] = [];
  const completed: boolean[] = [];
  const requests: { url: string; method: string; body: any; resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (_url, init) => new Promise((resolve, reject) => requests.push({ url: String(_url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null, resolve, reject }));
  const render = async (snapshot = empty) => {
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppTooltipProvider, null, createElement(AssistantSettingsForm, { token: "test", snapshot, onSaved: (value: unknown) => saved.push(value), onSaveComplete: () => completed.push(true) })))));
  };
  await render(initialSnapshot);
  return {
    saved, completed, requests, render, client,
    saveButton: () => container.querySelector<HTMLButtonElement>('[data-assistant-save]')!,
    input: (name: string) => container.querySelector<HTMLInputElement>(`[name="${name}"]`)!,
    async change(name: string, value: string) {
      await act(async () => {
        const el = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
        const prototype = el.tagName === "TEXTAREA" ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(el, value);
        el.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    },
    async submit() { await act(async () => { container.querySelector("form")!.dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })); await tick(); }); },
    async blur(name: string) { await act(async () => { container.querySelector(`[name="${name}"]`)!.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true })); await tick(); }); },
    async select(option: string) {
      await act(async () => { container.querySelector('[data-assistant-editor-tab="outfit"]')!.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 })); await tick(); });
      await act(async () => { container.querySelector(`[data-assistant-part="${option.split(":")[0]}"]`)!.dispatchEvent(new dom.window.MouseEvent("mousedown", { bubbles: true, button: 0 })); await tick(); });
      await act(async () => { container.querySelector<HTMLInputElement>(`[data-assistant-option="${option}"]`)!.click(); await tick(); });
    },
    async retry() { await act(async () => { container.querySelector<HTMLButtonElement>("[data-assistant-retry]")!.click(); await tick(); }); },
    async close() { await act(async () => { root.unmount(); await tick(); }); },
    async acknowledge(index: number, revision: number) {
      const request = requests[index].body;
      const response = { assistant: { ...persisted.assistant, name: request.name, userName: request.userName, appearance: request.appearance, revision },
        memories: request.communicationPreference ? [{ id: "communication_preference", revision: 1, content: request.communicationPreference, source: "user_settings", scope: "personal", createdAt: persisted.assistant.createdAt, updatedAt: persisted.assistant.updatedAt }] : [] };
      await act(async () => { requests[index].resolve(Response.json(response)); await tick(); });
    },
    async resolve(index: number, payload: unknown, status = 200) { await act(async () => { requests[index].resolve(Response.json(payload, { status })); await tick(); }); },
    async reject(index: number) { await act(async () => { requests[index].reject(new TypeError("offline")); await tick(); }); },
    async cleanup() { await act(async () => root.unmount()); client.clear(); container.remove(); globalThis.fetch = originalFetch; },
  };
}

for (const snapshot of [empty, persisted]) test(`save requires an actual name or appearance change (${snapshot.assistant ? "existing" : "default"} assistant)`, async () => {
  const ui = await setup("zh-CN", snapshot as any);
  try {
    assert.equal(ui.saveButton().disabled, true);
    await ui.submit();
    assert.equal(ui.requests.length, 0, "unchanged form submission does not write");
    assert.equal(ui.completed.length, 0);
    await ui.change("assistantName", "新名字");
    assert.equal(ui.saveButton().disabled, false);
    await ui.change("assistantName", ` ${snapshot.assistant?.name ?? ""} `);
    assert.equal(ui.saveButton().disabled, true, "whitespace alone is not a change");
    await ui.select("palette:blue");
    assert.equal(ui.saveButton().disabled, false);
    await ui.select(`palette:${snapshot.assistant?.appearance.palette ?? DEFAULT_ASSISTANT_APPEARANCE.palette}`);
    assert.equal(ui.saveButton().disabled, true, "reverting all edits disables save again");
    await ui.submit();
    assert.equal(ui.requests.length, 0);
  } finally { await ui.cleanup(); }
});

test("custom color previews, saves and restores, while presets remove the custom override", async () => {
  const appearance = { ...DEFAULT_ASSISTANT_APPEARANCE, palette: "custom", customColor: "#c783ae" };
  const ui = await setup("zh-CN", { ...persisted, assistant: { ...persisted.assistant, appearance } } as any);
  try {
    assert.equal(document.querySelector<HTMLElement>('[data-assistant-preview] .assistant-appearance')!.style.getPropertyValue("--mascot-body"), "#c783ae");
    await ui.select("palette:teal");
    await ui.submit();
    assert.equal(ui.requests[0].body.appearance.palette, "teal");
    assert.equal("customColor" in ui.requests[0].body.appearance, false, "preset writes do not retain an unused custom override");
    await ui.acknowledge(0, 2);
    await ui.select("palette:custom");
    await ui.change("assistantCustomColor", "#47a9bb");
    assert.equal(document.querySelector<HTMLElement>('[data-assistant-preview] .assistant-appearance')!.style.getPropertyValue("--mascot-body"), "#47a9bb");
    await ui.select("body:cat");
    assert.equal(document.querySelector<HTMLElement>('[data-assistant-part-preview=body]')!.style.getPropertyValue("--mascot-body"), "#47a9bb");
    await ui.submit();
    assert.equal(ui.requests[1].body.appearance.palette, "custom");
    assert.equal(ui.requests[1].body.appearance.customColor, "#47a9bb");
    await ui.acknowledge(1, 3);
  } finally { await ui.cleanup(); }
});

for (const locale of ["zh-CN", "zh-TW", "en"]) test(`${locale}: explicit save preserves edits on failure and uses localized defaults`, async () => {
  const ui = await setup(locale);
  // Exercise observer updates arriving after the previous 20ms fixed wait.
  notifyManager.setScheduler(callback => { setTimeout(callback, 75); });
  try {
    assert.equal(ui.input("assistantName").value, "");
    assert.equal(ui.input("assistantName").placeholder, translate("assistant.defaultName"));
    assert.ok(document.querySelector('[data-assistant-save][type="submit"]'));
    assert.equal(ui.input("userName"), null);
    assert.equal(ui.input("communicationPreference"), null);
    assert.equal(document.querySelector('[data-assistant-editor-tab="recommended"]')?.textContent, translate("assistant.recommendedLooks"));
    assert.equal(document.querySelector('[data-assistant-editor-tab="outfit"]')?.textContent, translate("assistant.outfitTab"));
    await ui.change("assistantName", "小白"); await ui.blur("assistantName");
    await ui.select("palette:blue");
    assert.equal(ui.requests.length, 0, "typing, blur and part changes only preview");
    await ui.submit(); await ui.reject(0);
    await waitFor(() => document.querySelector('[role="alert"]')?.textContent === translate("assistant.saveFailed"), "failed save renders the localized error");
    assert.equal(document.querySelector('[role="alert"]')?.textContent, translate("assistant.saveFailed"));
    assert.equal(ui.input("assistantName").value, "小白");
    assert.deepEqual(ui.saved, []);
    assert.equal(ui.completed.length, 0, "failure keeps the editor open");
    await ui.retry(); assert.deepEqual(ui.requests[1].body, ui.requests[0].body);
    await ui.acknowledge(1, 1);
    await waitFor(() => ui.saveButton().textContent === translate("assistant.saved"), "successful retry renders the saved state");
    assert.equal(ui.saved.length, 1);
    assert.equal(ui.completed.length, 1, "successful retry closes the editor");
    assert.equal(ui.requests.length, 2, "retry does not duplicate a write");
    assert.equal(document.querySelector('[data-assistant-save]')?.textContent, translate("assistant.saved"));
    assert.equal(document.querySelector('[role="status"]'), null, "no extra success row");
    assert.equal(ui.requests[0].body.appearanceEditGroup, undefined, "one explicit save is an atomic history checkpoint");
  } finally { notifyManager.setScheduler(defaultScheduler); await ui.cleanup(); }
});

test("rapid part changes remain local and closing discards the draft", async () => {
  const ui = await setup("zh-CN", persisted as any);
  try {
    await ui.select("palette:blue"); await ui.select("body:round");
    await ui.change("assistantName", "未保存");
    assert.equal(ui.requests.length, 0);
    await ui.close();
    assert.equal(ui.requests.length, 0, "closing must not save or finish history");
  } finally { await ui.cleanup(); }
});

test("save submits one final outfit, preserves hidden profile fields and never saves later edits implicitly", async () => {
  const memory = { id: "communication_preference", content: "简短回答", scope: "personal", source: "conversation", revision: 1, createdAt: persisted.assistant.createdAt, updatedAt: persisted.assistant.updatedAt };
  const ui = await setup("zh-CN", { ...persisted, memories: [memory] } as any);
  try {
    await ui.select("palette:blue"); await ui.select("body:round");
    await ui.submit();
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.requests[0].body.appearance.palette, "blue");
    assert.equal(ui.requests[0].body.appearance.body, "round");
    assert.equal(ui.requests[0].body.userName, "主人");
    assert.equal(ui.requests[0].body.communicationPreference, "简短回答");
    await ui.select("mouth:grin");
    await ui.acknowledge(0, 2);
    assert.equal(ui.requests.length, 1);
    assert.equal(ui.completed.length, 0, "save completion must not discard newer edits");
    assert.equal(document.querySelector('[data-assistant-save]')?.textContent, translate("common.save"));
    await ui.submit();
    assert.equal(ui.requests[1].body.expectedRevision, 2);
    assert.equal(ui.requests[1].body.appearance.mouth, "grin");
    await ui.acknowledge(1, 3);
    assert.equal(ui.completed.length, 1);
    await ui.submit();
    assert.equal(ui.requests.length, 2, "unchanged save creates no history or request");
  } finally { await ui.cleanup(); }
});

test("an uncertain save is replayed before a later explicit save", async () => {
  const ui = await setup("zh-CN", persisted as any);
  try {
    await ui.select("palette:blue"); await ui.submit(); await ui.reject(0);
    await ui.select("body:cat"); await ui.submit();
    assert.deepEqual(ui.requests[1].body, ui.requests[0].body);
    await ui.acknowledge(1, 2);
    assert.equal(ui.completed.length, 0, "replayed write does not close before the latest draft is saved");
    assert.equal(ui.requests[2].body.expectedRevision, 2);
    assert.equal(ui.requests[2].body.appearance.body, "cat");
    await ui.acknowledge(2, 3);
    assert.equal(ui.completed.length, 1);
  } finally { await ui.cleanup(); }
});

test("refetch and concurrent tool changes cannot overwrite the draft or bypass its revision", async () => {
  const ui = await setup("zh-CN", persisted as any);
  notifyManager.setScheduler(callback => { setTimeout(callback, 75); });
  try {
    await ui.change("assistantName", "草稿");
    await ui.render({ ...persisted, assistant: { ...persisted.assistant, userName: "新称呼", revision: 2 } } as any);
    assert.equal(ui.input("assistantName").value, "草稿");
    await ui.submit(); assert.equal(ui.requests[0].body.expectedRevision, 1);
    await ui.resolve(0, { error: "assistant_conflict" }, 409);
    await waitFor(() => document.querySelector('[role="alert"]')?.textContent === translate("assistant.conflict"), "conflicting save renders the localized conflict");
    assert.equal(document.querySelector('[role="alert"]')?.textContent, translate("assistant.conflict"));
    assert.deepEqual(ui.saved, []); assert.equal(ui.input("assistantName").value, "草稿");
    assert.equal(ui.saveButton().disabled, true);
    await ui.submit();
    assert.equal(ui.requests.length, 1, "a conflict cannot resubmit the stale revision");
  } finally { notifyManager.setScheduler(defaultScheduler); await ui.cleanup(); }
});

test("voice bindings follow favorites and history, including when editing a preset's colors", async () => {
  const look = { ...DEFAULT_ASSISTANT_APPEARANCE, voice: "Lumi" };
  const other = { ...look, voice: "Bodi" };
  const profile = { ...persisted, assistant: { ...persisted.assistant,
    appearanceHistory: [other], appearanceFavorites: [{ id: "bound", appearance: look }] } };
  const ui = await setup("zh-CN", profile as any);
  const click = async (selector: string) => act(async () => {
    document.querySelector<HTMLButtonElement>(selector)!.click();
    await tick();
  });
  try {
    await click('[data-assistant-use-favorite="bound"]');
    await ui.select("palette:violet");
    await click("[data-assistant-favorite]");
    assert.deepEqual(ui.requests[0].body.appearance, { ...look, palette: "violet" });
    await ui.resolve(0, profile);
    await click('[data-assistant-restore="0"]');
    await ui.submit();
    assert.deepEqual(ui.requests[1].body.appearance, other);
    await ui.acknowledge(1, 2);
    await click('[data-assistant-recommendation="christmas"]');
    await ui.select("palette:blue");
    await ui.submit();
    assert.equal(ui.requests[2].body.appearance.voice, "Sadaltager");
    await ui.acknowledge(2, 3);
  } finally { await ui.cleanup(); }
});

test("recommended, favorite and history thumbnails share one page and remain stable while editing", async () => {
  const blue = { ...DEFAULT_ASSISTANT_APPEARANCE, palette: "blue" };
  const violet = { ...DEFAULT_ASSISTANT_APPEARANCE, palette: "violet" };
  const profile = { ...persisted, assistant: { ...persisted.assistant, appearanceHistory: [blue, violet], appearanceFavorites: [{ id: "blue", appearance: blue }] } };
  const ui = await setup("zh-CN", profile as any);
  try {
    assert.equal(document.querySelectorAll('[data-assistant-recommendation]').length, 7);
    assert.equal(document.querySelectorAll('[data-assistant-collection]').length, 3);
    const recent = document.querySelector<HTMLButtonElement>('[data-assistant-restore]')!;
    const favorite = document.querySelector<HTMLButtonElement>('[data-assistant-use-favorite]')!;
    await ui.select("mouth:grin");
    assert.equal(ui.requests.length, 0);
    assert.equal(document.querySelector('[data-assistant-restore]'), recent);
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-assistant-favorite]')!.click(); await tick(); });
    assert.equal(ui.requests[0].method, "POST");
    assert.equal(ui.requests[0].body.appearance.mouth, "grin");
    await ui.resolve(0, profile);
    assert.equal(ui.requests.length, 1, "favoriting a preview never saves the profile");
    assert.equal(ui.completed.length, 0, "favoriting keeps the editor open");
    assert.equal(document.querySelector('[data-assistant-use-favorite]'), favorite);
    await ui.submit();
    assert.equal(recent.disabled, false);
    assert.equal(favorite.disabled, false);
    await ui.acknowledge(1, 2);
    await ui.render({ ...profile, assistant: { ...profile.assistant, appearanceHistory: [persisted.assistant.appearance, blue, violet] } } as any);
    assert.equal(document.querySelectorAll('[data-assistant-restore]').length, 2, "save response does not flash a new history item while closing");
    assert.equal(document.querySelector('[data-assistant-restore]'), recent);
    await act(async () => { document.querySelector<HTMLButtonElement>('[data-assistant-remove-favorite]')!.click(); await tick(); });
    assert.equal(ui.requests[2].method, "DELETE");
    await ui.resolve(2, { ...profile, assistant: { ...profile.assistant, appearanceFavorites: [] } });
    assert.equal(ui.requests.length, 3, "unfavorite does not save appearance or history");
  } finally { await ui.cleanup(); }
});

test("backwear stays behind every body and remains independent of arms and shape", async () => {
  for (const shape of assistantAppearance.shape.body.options) for (const arms of ["none", "classic", "claw"]) {
    const scene = createMascotSceneV1({ ...DEFAULT_ASSISTANT_APPEARANCE, body: shape, arms, backwear: "wings" });
    const accessories = scene.layers.filter((layer: any) => /^(left|right)-back-wing$/.test(layer.assetID));
    const body = scene.layers.find((layer: any) => layer.id === "rear-plane");
    assert.equal(accessories.length, 2);
    assert.ok(accessories.every((accessory: any) => accessory.position.z < body.position.z));
    assert.ok(accessories[0].position.x < 0 && accessories[1].position.x > 0);
    assert.equal(scene.layers.filter((layer: any) => /^(left|right)-arm-plane$/.test(layer.id)).length, arms === "none" ? 0 : 2);
    assert.deepEqual(validateSceneLayers(scene.layers), []);
  }
  const ui = await setup("zh-CN", persisted);
  try {
    await ui.select("backwear:wings");
    assert.equal(document.querySelector('[data-assistant-part="backwear"]')!.getAttribute("data-state"), "active", "tooltips do not replace the selected tab state");
    const card = document.querySelector('[data-assistant-option="backwear:wings"]')!.closest("label")!;
    assert.equal(card.querySelectorAll('[data-part-asset$="back-wing"]').length, 2, "backwear thumbnail includes both wings");
    assert.equal(document.querySelectorAll('[data-assistant-preview] [data-asset-id$="back-wing"]').length, 2);
    for (const body of ["pudding", "devil", "cat"]) {
      await ui.select(`body:${body}`);
      assert.equal(document.querySelectorAll('[data-assistant-preview] [data-asset-id$="back-wing"]').length, 2, "body changes preserve selected backwear");
      assert.equal(document.querySelectorAll('[data-assistant-part-preview=body] [data-part-asset$="back-wing"]').length, 0, "shape thumbnails do not include backwear");
    }
    await ui.select("arms:claw");
    assert.equal(document.querySelectorAll('[data-assistant-preview] [data-asset-id$="back-wing"]').length, 2, "choosing arms keeps the back wings");
    assert.equal(document.querySelectorAll('[data-assistant-part]').length, 9);
    await ui.select("backwear:none");
    assert.equal(document.querySelectorAll('[data-assistant-preview] [data-asset-id$="back-wing"]').length, 0, "removing backwear removes both wings");
    await ui.select("backwear:wings");
    await ui.submit();
    assert.equal(ui.requests[0].body.appearance.body, "cat");
    assert.equal(ui.requests[0].body.appearance.arms, "claw");
    assert.equal(ui.requests[0].body.appearance.backwear, "wings");
    await ui.acknowledge(0, 2);
  } finally { await ui.cleanup(); }
});

test("all shape and part combinations keep required features, valid parenting and state expressions", () => {
  for (const body of ["classic", "round", "square", "pudding", "hexagon", "cat", "devil", "plump"]) for (const eyes of ["classic", "curved", "dots", "wink", "sleepy", "mischief", "jolly"]) for (const mouth of ["classic", "smile", "surprised", "grin", "mew", "fangs", "laugh"])
    for (const headwear of ["none", "antenna", "hat", "beacon", "crown", "bow", "horns", "santa"]) for (const arms of ["none", "classic", "short", "orb", "mitten", "claw", "wings", "santa"])
    for (const faceSticker of ["none", "blush", "freckles", "stars", "hearts", "lightning", "flames", "beard"]) for (const eyewear of ["none", "classic", "goggles", "glasses", "sunglasses", "domino", "halfmoon"]) {
    const appearance = { ...DEFAULT_ASSISTANT_APPEARANCE, body, eyes, mouth, headwear, arms, faceSticker, eyewear };
    assert.ok(assistantAppearance.safeParse(appearance).success);
    const scene = createMascotSceneV1(appearance);
    assert.deepEqual(validateSceneLayers(scene.layers), []);
    for (const mood of ["idle", "thinking", "error"]) {
      const active = scene.layers.filter((layer: any) => isSceneLayerActive(layer, mood));
      assert.equal(active.filter((layer: any) => layer.id.includes("eyes-plane")).length, 1);
      assert.equal(active.filter((layer: any) => layer.id.includes("mouth-plane")).length, 1);
    }
    assert.equal(scene.layers.find((layer: any) => layer.id === "face-eyes-plane").assetID, eyes === "classic" ? "face-eyes" : `face-eyes-${eyes}`);
    assert.equal(scene.layers.find((layer: any) => layer.id === "face-mouth-plane").assetID, mouth === "classic" ? "face-mouth" : `face-mouth-${mouth}`);
    const assets = scene.layers.filter((layer: any) => !layer.assetHidden).map((layer: any) => layer.assetID);
    assert.ok(assets.includes(body === "classic" ? "body-shell" : `body-${body}`));
    assert.ok(assets.includes(body === "classic" ? "body-highlight" : `body-${body}-highlight`));
    for (const asset of ["face-thinking-eyes", "face-error-eyes", "face-error-mouth"]) assert.ok(assets.includes(asset));
    assert.equal(assets.includes("antenna-stem"), headwear === "antenna");
    assert.equal(assets.includes("antenna-root"), headwear === "antenna");
    assert.equal(scene.layers.some((layer: any) => layer.id === "left-arm-plane"), arms !== "none");
    assert.equal(scene.layers.some((layer: any) => layer.id === "right-arm-plane"), arms !== "none");
    if (arms !== "none") assert.ok(assets.includes(arms === "classic" ? "left-arm" : `left-arm-${arms}`));
    assert.equal(scene.layers.some((layer: any) => layer.id === "face-blush-plane"), faceSticker !== "none");
    if (faceSticker !== "none") assert.ok(assets.includes(`face-${faceSticker}`));
    for (const head of ["hat", "beacon", "crown", "bow", "horns", "santa"]) assert.equal(assets.includes(`headwear-${head}`), headwear === head);
    for (const glasses of ["goggles", "glasses", "sunglasses", "domino", "halfmoon"]) assert.equal(assets.includes(`eyewear-${glasses}`), eyewear === glasses);
    for (const asset of ["face-frame", "face-glass", "face-reflection"]) assert.equal(assets.includes(asset), eyewear === "classic");
    for (const layer of scene.layers) assert.ok(!layer.parentID || scene.layers.some((parent: any) => parent.id === layer.parentID));
  }
});
