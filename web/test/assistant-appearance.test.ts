import assert from "node:assert/strict";
import { test } from "node:test";
import { createTestViteServer } from "./vite-test-server.ts";
import { JSDOM } from "jsdom";

const server = await createTestViteServer();
const { assistantAppearance, DEFAULT_ASSISTANT_APPEARANCE, sameAssistantAppearance } = await server.ssrLoadModule("/src/lib/assistantAppearance.ts");
const { assistantAppearance: wireAppearance } = await server.ssrLoadModule("@/contracts/api");
const { saveAssistant } = await server.ssrLoadModule("/src/api/assistant.ts");
const { assistantIconDataURL } = await server.ssrLoadModule("/src/components/assistant/assistantIcon.tsx");
const { createMascotSceneV1 } = await server.ssrLoadModule("/src/components/mascot-scene/mascotSceneV1.ts");

test("widget assistant icons retain the chosen appearance and theme as a standalone image", () => {
  const appearance = { ...DEFAULT_ASSISTANT_APPEARANCE, palette:"custom",customColor:"#cc2244",body:"devil",headwear:"horns",backwear:"wings" };
  const theme = { dark:false,variables:{"--mascot-body":"#dddddd","--foreground":"#222222"} };
  const icon = assistantIconDataURL(appearance,theme);
  assert.ok(icon.startsWith("data:image/svg+xml,"));
  assert.equal(assistantIconDataURL(appearance,theme),icon);
  assert.notEqual(assistantIconDataURL(DEFAULT_ASSISTANT_APPEARANCE,theme),icon);
  assert.notEqual(assistantIconDataURL(appearance,{...theme,dark:true}),icon);
  const dom = new JSDOM("");
  try {
    const svg = new dom.window.DOMParser().parseFromString(decodeURIComponent(icon.slice(icon.indexOf(",")+1)),"image/svg+xml");
    assert.equal(svg.querySelector("parsererror"),null);
    assert.equal(svg.documentElement.namespaceURI,"http://www.w3.org/2000/svg");
    assert.equal(svg.querySelector("[data-palette]")!.getAttribute("data-palette"),"custom");
    assert.ok(svg.querySelector("[data-palette]")!.getAttribute("style")!.includes("#cc2244"));
    const expected = createMascotSceneV1(appearance).layers.filter((layer: {assetID:string|null})=>layer.assetID).map((layer: {assetID:string})=>layer.assetID).sort();
    assert.deepEqual([...svg.querySelectorAll("[data-asset-id]")].map(node=>node.getAttribute("data-asset-id")).sort(),expected);
    assert.ok([...svg.querySelectorAll("svg")].every(node=>node.namespaceURI==="http://www.w3.org/2000/svg"));
  } finally { dom.window.close(); }
});

test("Desktop owns part validation while the wire accepts future versions and fields", () => {
  const future = { version: 9, palette: "new-color", antenna: { material: "glass" } };
  assert.deepEqual(wireAppearance.parse(future), future);
  assert.equal(assistantAppearance.safeParse(future).success, false);
  assert.equal(assistantAppearance.safeParse({ ...DEFAULT_ASSISTANT_APPEARANCE, headwear: "unknown-hat" }).success, false);
  assert.equal(assistantAppearance.safeParse({ ...DEFAULT_ASSISTANT_APPEARANCE, version: 2 }).success, false);
});

test("version 1 preserves every selection and opaque client extension", () => {
  const current = { ...DEFAULT_ASSISTANT_APPEARANCE, palette: "gold", headwear: "tang", extension: { value: 42 } };
  assert.deepEqual(assistantAppearance.parse(wireAppearance.parse(current)), current);
});

test("existing looks have a recommended voice and custom voice bindings round-trip with the look", async () => {
  const { assistantLooks, appearanceVoice } = await server.ssrLoadModule("/src/lib/assistantLooks.ts");
  const { voiceGender } = await server.ssrLoadModule("/src/lib/liveVoices.ts");
  for (const { id, appearance, voice } of assistantLooks) {
    assert.equal(appearanceVoice(assistantAppearance.parse(appearance)), voice, id);
    assert.equal(voiceGender[appearanceVoice(appearance, "openai")], voiceGender[voice], id);
    assert.equal(appearanceVoice({ ...appearance, openaiVoice: "marin" }), voice, id);
    assert.ok(voiceGender[voice], id);
    if (id === "christmas" || id === "springFestival") assert.equal(voiceGender[voice], "male", id);
  }
  const custom = { ...DEFAULT_ASSISTANT_APPEARANCE, palette: "teal", body: "square" };
  assert.equal(appearanceVoice(custom), appearanceVoice(DEFAULT_ASSISTANT_APPEARANCE));
  const bound = { ...custom, voice: "Lumi", openaiVoice: "quartz" };
  assert.deepEqual(assistantAppearance.parse(wireAppearance.parse(bound)), bound);
  assert.equal(appearanceVoice(bound), "Lumi");
  assert.equal(appearanceVoice(bound, "openai"), "quartz");
  assert.equal(sameAssistantAppearance(bound, { ...bound, openaiVoice: "bailin" }), false);
  assert.equal(sameAssistantAppearance(bound, { ...custom, voice: "Bodi" }), false);
});

test("backwear defaults to none for existing appearances and survives profile validation", () => {
  const { backwear: _, ...existing } = DEFAULT_ASSISTANT_APPEARANCE;
  assert.equal(assistantAppearance.parse(existing).backwear, "none");
  const winged = { ...existing, backwear: "wings" };
  assert.deepEqual(assistantAppearance.parse(wireAppearance.parse(winged)), winged);
  assert.equal(assistantAppearance.safeParse({ ...existing, backwear: "unknown" }).success, false);
  const moved = assistantAppearance.parse({ ...existing, arms: "wings" });
  assert.equal(moved.backwear, "wings", "existing wing outfits keep their wings in the new slot");
  assert.equal(moved.arms, "claw", "moved wings leave independent hands");
});

test("custom colors survive the wire format and require a six-digit hex color", () => {
  const appearance = { ...DEFAULT_ASSISTANT_APPEARANCE, palette: "custom", customColor: "#c783ae" };
  assert.deepEqual(assistantAppearance.parse(wireAppearance.parse(appearance)), appearance);
  for (const customColor of [undefined, "red", "#abc", "#12345678", "#gggggg", "url(https://example.com)"]) {
    assert.equal(assistantAppearance.safeParse({ ...appearance, customColor }).success, false, String(customColor));
  }
});

test("invalid parts fail before sending a profile write", () => {
  assert.throws(() => saveAssistant("test", {
    expectedRevision: 1, name: "小布", userName: "", communicationPreference: "",
    appearance: { ...DEFAULT_ASSISTANT_APPEARANCE, eyes: "unknown-eyes" },
  }));
});

test("favorite matching ignores object key order but preserves extension differences", () => {
  const left = { ...DEFAULT_ASSISTANT_APPEARANCE, extension: { a: 1, b: 2 } };
  const right = { extension: { b: 2, a: 1 }, ...DEFAULT_ASSISTANT_APPEARANCE };
  assert.equal(sameAssistantAppearance(left, right), true);
  assert.equal(sameAssistantAppearance(left, { ...right, extension: { b: 3, a: 1 } }), false);
});


test("wire and Desktop snapshots accept six history entries and reject seven", async (t) => {
  const { assistant: wireAssistant } = await server.ssrLoadModule("@/contracts/api");
  const { getAssistant } = await server.ssrLoadModule("/src/api/assistant.ts");
  const history = ["mint", "blue", "gold", "coral", "violet", "apricot"].map(palette => ({ ...DEFAULT_ASSISTANT_APPEARANCE, palette }));
  const assistant = { id: "personal", name: "", userName: "", revision: 1, createdAt: "2026-10-25T00:00:00Z", updatedAt: "2026-10-25T00:00:00Z", appearance: DEFAULT_ASSISTANT_APPEARANCE, appearanceHistory: history, appearanceFavorites: [] };
  t.mock.method(globalThis, "fetch", async () => Response.json({ assistant, memories: [] }));
  assert.equal(wireAssistant.safeParse(assistant).success, true);
  assert.deepEqual((await getAssistant("test")).assistant.appearanceHistory, history);
  history.push({ ...DEFAULT_ASSISTANT_APPEARANCE, palette: "emerald" });
  assert.equal(wireAssistant.safeParse(assistant).success, false);
  await assert.rejects(getAssistant("test"));
});
