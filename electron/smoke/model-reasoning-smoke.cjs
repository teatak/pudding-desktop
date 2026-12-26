const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");

const webRoot = path.resolve(__dirname, "../../web");
const smokeHome = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-reasoning-smoke-"));
const catalogTrigger = ".pudding-composer-model-picker .pudding-composer-model-label";
const effortTrigger = ".pudding-composer-model-picker [data-effort-trigger]";
app.setPath("userData", path.join(smokeHome, "user-data"));
app.disableHardwareAcceleration();

let window;
let server;
let finishing = false;
let currentCheck = "startup";
const timeout = setTimeout(() => finish(new Error(`Timed out during ${currentCheck}`)), 90_000);
void app.whenReady().then(run).then(() => finish()).catch(finish);

async function run() {
  assert.equal(process.execPath, path.join(webRoot, "node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"));
  const { createServer } = await import(pathToFileURL(require.resolve("vite", { paths: [webRoot] })).href);
  server = await createServer({
    root: webRoot,
    configFile: path.join(webRoot, "vite.config.ts"),
    cacheDir: path.join(smokeHome, "vite-cache"),
    server: { host: "127.0.0.1", port: 0, watch: null, hmr: false, ws: false },
  });
  await server.listen();
  const address = server.httpServer.address();
  assert.ok(address && typeof address === "object");
  const baseURL = `http://127.0.0.1:${address.port}`;
  window = new BrowserWindow({
    width: 620,
    height: 700,
    show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    void finish(new Error(`Renderer exited: ${details.reason}`));
  });
  // Test both motion settings explicitly instead of inheriting the CI host's
  // accessibility preference. Keep CDP attached so the override survives loads.
  await window.loadURL("about:blank");
  window.webContents.debugger.attach("1.3");
  // Keep native desktop focus changes from dismissing a menu mid-assertion.
  // DOM focus still moves through the real controls and keyboard handlers.
  await window.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
  await window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  });

  const loadFixture = async (mode) => {
    await window.loadURL(`${baseURL}/test/fixtures/model-reasoning.html?mode=${mode}`);
    await waitFor(`new URL(location.href).searchParams.get("mode") === ${JSON.stringify(mode)} && Boolean(window.modelReasoningSmoke && document.querySelector(".pudding-composer-model-picker"))`);
    window.webContents.focus();
    await evaluate('document.querySelector("#composer-a").focus()');
    await waitFor('document.hasFocus() && document.activeElement?.id === "composer-a"');
    await frames();
  };

  currentCheck = "picker height transitions";
  for (const theme of ["light", "dark"]) {
    window.setContentSize(920, 700);
    await loadFixture("catalog-height");
    await evaluate(`window.modelReasoningSmoke.setTheme(${JSON.stringify(theme)})`);
    await clickSelector(effortTrigger);
    const resetLabel = await evaluate('import("/src/i18n/index.ts").then(({translate}) => translate("provider.reasoningEffort.reset"))');
    await waitFor(`Boolean(document.querySelector(${JSON.stringify(`button[aria-label=${JSON.stringify(resetLabel)}] svg`)}))`);
    await clickSelector(catalogTrigger);
    await beginHeightTransition('[data-model-source="buzzhive-smoke"]');
    const compact = await heightTransitionFrame(0);
    assert.equal(compact.height, 328, "the two-model catalog uses the shared minimum height");
    const expanding = await heightTransitionFrame(0.25);
    const catalog = await heightTransitionFrame(1);
    assert.ok(Math.min(compact.height, catalog.height) < expanding.height && expanding.height < Math.max(compact.height, catalog.height), `${theme}: catalog transition has intermediate heights`);
    for (const rect of [compact, expanding, catalog]) {
      assert.ok(Math.abs(rect.bottom - compact.bottom) < 1, `${theme}: popover bottom stays anchored`);
      assert.ok(rect.top >= 7, `${theme}: popover stays inside the viewport`);
    }
    await finishHeightTransition();
    await beginHeightTransition('[data-model-source="google-smoke"]');
    const collapsing = await heightTransitionFrame(0.25);
    const collapsed = await heightTransitionFrame(1);
    assert.equal(collapsed.height, compact.height, "one and two models share the same minimum picker height");
    assert.ok(collapsing.height > collapsed.height && collapsing.height < catalog.height, `${theme}: return transition has intermediate heights`);
    assert.ok(Math.abs(collapsing.bottom - compact.bottom) < 1, `${theme}: collapse stays anchored`);

    // Reverse a partially completed animation through real pointer input.
    await heightTransitionFrame(0.25);
    await beginHeightTransition('[data-model-source="buzzhive-smoke"]');
    const reversed = await heightTransitionFrame(0);
    assert.ok(Math.abs(reversed.height - collapsing.height) < 1, `${theme}: reversal starts at the visible height`);
    await finishHeightTransition();
    await beginHeightTransition('[data-model-source="google-smoke"]');
    await finishHeightTransition();
    const singleProfileHeight = await evaluate('document.querySelector("[data-slot=popover-content]").getBoundingClientRect().height');
    assert.ok(singleProfileHeight < catalog.height, "switching to fewer models reduces the panel height");
    assert.equal(await evaluate('document.querySelector("[data-app-floating-content]").style.height'), "", "no fixed height remains after the transition");
    await clickSelector('[data-model-option="google-smoke:gemini-3.1-pro-preview"]');
    await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "gemini-3.1-pro-preview" && document.querySelector(".pudding-composer-model-picker").getAttribute("aria-expanded") === "false"');
    await clickSelector(effortTrigger);
    await waitFor('Boolean(document.querySelector("[data-effort-heading=low]"))');

    window.setContentSize(620, 700);
    await loadFixture("catalog-height");
    await evaluate(`window.modelReasoningSmoke.setTheme(${JSON.stringify(theme)})`);
    await clickSelector(catalogTrigger);
    await checkProfileIconColors();
    await checkProfileTransition("BuzzHive smoke");
    const bottomGap = await evaluate(`(() => {
      const panel = document.querySelector('[data-slot="popover-content"]');
      const rows = panel.querySelectorAll('[data-model-option]');
      rows[rows.length - 1].scrollIntoView({ block: "start" });
      return panel.getBoundingClientRect().bottom - rows[rows.length - 1].getBoundingClientRect().bottom;
    })()`);
    assert.ok(bottomGap >= 0 && bottomGap <= 8, "the narrow catalog leaves only padding below the last model at the scroll limit");
    await checkProfileTransition("Google smoke");
    assert.equal(await evaluate('document.querySelector("[data-slot=popover-content]").getBoundingClientRect().height'),
      compact.height, "short catalogs have the same minimum height with or without the profile rail");
  }
  console.log("PASS picker expands, collapses and reverses smoothly in both themes with its bottom anchored");

  currentCheck = "picker transition in a short window";
  window.setContentSize(620, 430);
  await loadFixture("catalog-height");
  await evaluate('document.querySelector("#composer-a").parentElement.parentElement.style.paddingTop = "310px"');
  await clickSelector(catalogTrigger);
  await selectProfile("Google smoke");
  await checkProfileTransition("BuzzHive smoke", 430);

  currentCheck = "reopen a long catalog with the last model selected";
  const lastOption = '[data-model-option="buzzhive-smoke:extra-4"]';
  await evaluate(`document.querySelector('${lastOption}').scrollIntoView({ block: "end" })`);
  await clickSelector(lastOption);
  await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "extra-4" && !document.querySelector("[data-model-option]")');
  await clickSelector(catalogTrigger);
  const selectedOption = `document.querySelector('${lastOption}[aria-current="true"]')`;
  await actionablePoint(selectedOption, false);
  assert.ok(await evaluate(`(() => {
    const row = ${selectedOption};
    const bounds = row.getBoundingClientRect();
    return bounds.top >= document.querySelector("[data-model-profile-header]").getBoundingClientRect().bottom &&
      bounds.bottom <= row.closest('[role="dialog"]').getBoundingClientRect().bottom;
  })()`), "the selected model is fully visible below the header without scrolling again");
  console.log("PASS reopening a long catalog reveals the selected model");

  currentCheck = "picker scroll in a short window";
  window.setContentSize(620, 300);
  await loadFixture("draft");
  await evaluate('document.querySelector("#composer-a").parentElement.parentElement.style.paddingTop = "140px"');
  await clickSelector(catalogTrigger);
  await selectProfile("Google smoke");
  const panelBounds = 'document.querySelector("[data-slot=popover-content]").getBoundingClientRect().toJSON()';
  const shortPanel = await evaluate(panelBounds);
  assert.ok(shortPanel.top >= 7 && shortPanel.bottom < 300, "the minimum height is capped by available space");
  await selectProfile("BuzzHive smoke");
  assert.deepEqual(await evaluate(panelBounds), shortPanel, "a constrained picker stays anchored across profiles");
  const scrollPoint = await evaluate(`(() => {
    const list = Array.from(document.querySelectorAll("[data-app-floating-content] .overflow-y-auto"))
      .find((element) => element.textContent.includes("DeepSeek smoke"));
    const rect = list.getBoundingClientRect();
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2), scrollable: list.scrollHeight > list.clientHeight };
  })()`);
  assert.ok(scrollPoint.scrollable, "catalog retains its scroll container when height is constrained");
  window.webContents.sendInputEvent({ type: "mouseMove", x: scrollPoint.x, y: scrollPoint.y });
  await frames();
  window.webContents.sendInputEvent({ type: "mouseWheel", x: scrollPoint.x, y: scrollPoint.y, deltaX: 0, deltaY: -150 });
  await waitFor('Array.from(document.querySelectorAll("[data-app-floating-content] .overflow-y-auto")).some((element) => element.scrollTop > 0)');
  console.log("PASS short-window transitions stay within the viewport and the model list still scrolls");

  currentCheck = "reduced motion picker transition";
  window.setContentSize(920, 700);
  try {
    await window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await loadFixture("catalog-height");
    await clickSelector(catalogTrigger);
    await captureHeightTransition();
    for (const profile of ["buzzhive-smoke", "google-smoke", "anthropic-smoke"]) {
      await clickSelector(`[data-model-source="${profile}"]`);
      assert.equal(await evaluate("Boolean(window.modelPickerHeightAnimation)"), false);
      assert.equal(await evaluate(`document.querySelector('[data-model-source="${profile}"]').getAttribute("aria-pressed")`), "true");
      assert.deepEqual(await evaluate(`document.querySelector("[data-slot=popover-content]").getAnimations()
        .map(a => ({ name: a.animationName ?? a.transitionProperty, state: a.playState, duration: a.effect.getTiming().duration }))`),
        [], `no animations when switching to ${profile} with reduced motion`);
    }
    await evaluate("window.restoreModelPickerAnimate()");
  } finally {
    await window.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
    });
    window.setContentSize(620, 700);
  }
  console.log("PASS reduced motion switches panels without a height animation");

  currentCheck = "draft model preferences";
  await loadFixture("draft");
  await pickGoogleModel();
  await waitFor(`window.modelReasoningSmoke.snapshot().selection.model === "gemini-3.1-pro-preview"`);
  await frames();
  let snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(snapshot.preferences["anthropic-smoke:claude-opus-4-6"], "max");
  assert.equal(snapshot.preferences["google-smoke:gemini-3.1-pro-preview"], "low");
  assert.deepEqual(snapshot.reasoningChanges, [
    { modelKey: "google-smoke:gemini-3.1-pro-preview", effort: "low" },
  ]);
  assert.equal(snapshot.patches.length, 0);
  console.log("PASS draft model switch preserves the previous model and uses the target preference");

  currentCheck = "session model transaction";
  await loadFixture("session-slow-usage");
  await clickSelector(catalogTrigger);
  await clickSelector('[data-model-option="anthropic-smoke:claude-opus-4-6"]');
  await waitFor('!document.querySelector("[data-model-option]") && document.activeElement?.id === "composer-a"');
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).patches, [], "reselecting the current model just closes the picker");
  await pickGoogleModel();
  await waitFor(`window.modelReasoningSmoke.snapshot().selection.model === "gemini-3.1-pro-preview"`);
  await frames();
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.deepEqual(snapshot.patches, [
    { provider: "google-smoke", model: "gemini-3.1-pro-preview", reasoningEffort: "low" },
  ]);
  assert.deepEqual(snapshot.reasoningChanges, []);
  assert.equal(snapshot.preferences["anthropic-smoke:claude-opus-4-6"], "max");
  console.log("PASS session model switch sends one model-and-effort PATCH");
  await waitFor("window.modelReasoningSmoke.snapshot().usageFetching");
  await clickSelector(effortTrigger);
  await clickSelector('[data-slot="popover-content"] button[aria-pressed="false"]');
  await waitFor("window.modelReasoningSmoke.snapshot().patches.length === 2 && !window.modelReasoningSmoke.snapshot().pending");
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(snapshot.usageFetching, true);
  assert.equal(snapshot.session.model, "gemini-3.1-pro-preview");
  assert.notEqual(snapshot.session.reasoningEffort, "low");
  await evaluate("window.modelReasoningSmoke.releaseUsage()");
  await waitFor("!window.modelReasoningSmoke.snapshot().usageFetching");
  console.log("PASS the saved model's effort can change while its context estimate is loading");

  currentCheck = "queued settings updates";
  await loadFixture("session");
  await evaluate(`(() => {
    const smoke = window.modelReasoningSmoke;
    smoke.respond({ hold: true });
    void smoke.update({ provider: "anthropic-smoke", model: "claude-opus-4-6", reasoningEffort: "high" });
    void smoke.update({ provider: "google-smoke", model: "gemini-3.1-pro-preview", reasoningEffort: "low" });
    return true;
  })()`);
  await waitFor("window.modelReasoningSmoke.snapshot().heldResponses === 1 && window.modelReasoningSmoke.snapshot().pending");
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(snapshot.patches.length, 1);
  assert.equal(snapshot.session.reasoningEffort, "max");
  assert.equal(snapshot.preferences["anthropic-smoke:claude-opus-4-6"], "max");
  await evaluate("window.modelReasoningSmoke.release()");
  await waitFor("window.modelReasoningSmoke.snapshot().patches.length === 2 && window.modelReasoningSmoke.snapshot().heldResponses === 1");
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(snapshot.session.model, "claude-opus-4-6");
  assert.equal(snapshot.session.reasoningEffort, "high");
  await evaluate("window.modelReasoningSmoke.release()");
  await waitFor("!window.modelReasoningSmoke.snapshot().pending");
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(snapshot.session.model, "gemini-3.1-pro-preview");
  assert.equal(snapshot.session.reasoningEffort, "low");
  console.log("PASS queued settings updates preserve canonical values until each request succeeds");

  currentCheck = "failed settings retry";
  await loadFixture("session");
  const retryPatch = { provider: "google-smoke", model: "gemini-3.1-pro-preview", reasoningEffort: "high" };
  await evaluate("window.modelReasoningSmoke.respond({ failNext: true })");
  await evaluate(`window.modelReasoningSmoke.update(${JSON.stringify(retryPatch)})`);
  await frames();
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(snapshot.pending, false);
  assert.equal(snapshot.session.model, "claude-opus-4-6");
  assert.equal(snapshot.session.reasoningEffort, "max");
  assert.equal(snapshot.preferences["google-smoke:gemini-3.1-pro-preview"], "low");
  assert.ok(snapshot.lastError);
  await evaluate(`window.modelReasoningSmoke.update(${JSON.stringify(retryPatch)})`);
  await frames();
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(snapshot.pending, false);
  assert.equal(snapshot.session.model, "gemini-3.1-pro-preview");
  assert.equal(snapshot.session.reasoningEffort, "high");
  assert.equal(snapshot.preferences["google-smoke:gemini-3.1-pro-preview"], "high");
  assert.deepEqual(snapshot.patches, [retryPatch, retryPatch]);
  console.log("PASS a failed update preserves model and effort and allows an explicit retry");

  currentCheck = "Escape focus";
  await loadFixture("draft");
  await clickSelector("#composer-a");
  await clickSelector(".pudding-composer-model-picker");
  await waitFor(`document.querySelector(".pudding-composer-model-picker")?.getAttribute("aria-expanded") === "true"`);
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(`document.activeElement?.id === "composer-a" && document.querySelector(".pudding-composer-model-picker")?.getAttribute("aria-expanded") === "false"`);
  console.log("PASS Escape returns focus to the originating composer");

  currentCheck = "outside focus";
  await clickSelector(".pudding-composer-model-picker");
  await waitFor(`document.querySelector(".pudding-composer-model-picker")?.getAttribute("aria-expanded") === "true"`);
  await clickSelector("#composer-b");
  await waitFor(`document.querySelector(".pudding-composer-model-picker")?.getAttribute("aria-expanded") === "false"`);
  await frames();
  assert.equal(await evaluate("document.activeElement?.id"), "composer-b");
  await window.webContents.insertText("outside click");
  assert.equal(await evaluate('document.querySelector("#composer-b").value'), "outside click");
  assert.equal(await evaluate('document.querySelector("#composer-a").value'), "");
  console.log("PASS clicking another composer keeps focus and text in that composer");

  currentCheck = "model catalog stays open during automatic and manual sync";
  await loadFixture("sync");
  await clickSelector(catalogTrigger);
  await waitFor("window.modelReasoningSmoke.snapshot().syncRequests === 1");
  await selectProfile("Google smoke");
  const viewedGoogle = `document.querySelector("[data-model-profile-trigger]")?.textContent.trim() === "Google smoke"`;
  const geminiVisible = `Array.from(document.querySelectorAll("[data-app-floating-content] button")).some((button) => button.textContent.includes("Gemini smoke"))`;
  for (const count of [1, 2]) {
    if (count === 2) {
      await clickButton("Sync models");
      await waitFor("window.modelReasoningSmoke.snapshot().syncRequests === 2");
    }
    await evaluate("window.modelReasoningSmoke.releaseSync()");
    await waitFor(`window.modelReasoningSmoke.snapshot().providers.find((p) => p.id === "google-smoke").models[0].costMultiplier === ${count / 10}`);
    await frames();
    assert.equal(await evaluate(viewedGoogle), true);
    assert.equal(await evaluate(geminiVisible), true);
  }
  console.log("PASS automatic and manual model sync preserve the catalog view and viewed provider");

  currentCheck = "reopen initializes model picker; deleted viewed provider does not leave a blank pane";
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(`document.querySelector(".pudding-composer-model-picker")?.getAttribute("aria-expanded") === "false"`);
  await clickSelector(catalogTrigger);
  assert.equal(await evaluate('document.querySelector("[data-model-profile-trigger]")?.textContent.trim()'), "Anthropic smoke");
  await selectProfile("Google smoke");
  await evaluate('window.modelReasoningSmoke.removeProfile("google-smoke")');
  await waitFor(`Array.from(document.querySelectorAll("[data-app-floating-content] button")).some((button) => button.textContent.trim() === "Haiku smoke")`);
  console.log("PASS reopening selects the current provider and removing a viewed provider keeps the catalog usable");

  currentCheck = "single profile header and empty catalog";
  const singleProfileMenu = await openProfileMenu();
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(`!${singleProfileMenu}`);
  assert.equal(await evaluate('document.querySelector(".pudding-composer-model-picker").getAttribute("aria-expanded")'), "true");
  assert.equal(await evaluate('document.activeElement?.hasAttribute("data-model-profile-trigger")'), true);
  await evaluate('window.modelReasoningSmoke.removeProfile("buzzhive-smoke")');
  await waitFor('!document.querySelector("[data-model-profile-trigger]")');
  assert.equal(await evaluate('document.querySelector("[data-model-profile-header]").textContent.trim()'), "Anthropic smoke");
  assert.equal(await evaluate('document.querySelectorAll("[data-model-option]").length'), 2);
  await clickSelector('[data-model-option="anthropic-smoke:claude-haiku-4-5"]');
  await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "claude-haiku-4-5"');
  await evaluate('window.modelReasoningSmoke.removeProfile("anthropic-smoke")');
  await clickSelector(catalogTrigger);
  const emptyCatalog = await evaluate('import("/src/i18n/index.ts").then(({translate}) => translate("picker.noModels"))');
  await waitFor(`document.querySelector('[role="dialog"] [role="status"]')?.textContent === ${JSON.stringify(emptyCatalog)} && document.querySelectorAll("[data-model-option]").length === 0`);
  console.log("PASS a single profile has a static header and remains selectable, and removing the last profile clears the catalog");

  currentCheck = "single aggregator model icons and sync";
  await loadFixture("gpt");
  await evaluate('window.modelReasoningSmoke.removeProfile("anthropic-smoke")');
  await evaluate('window.modelReasoningSmoke.removeProfile("google-smoke")');
  await clickSelector(catalogTrigger);
  assert.equal(await evaluate('Boolean(document.querySelector("[data-model-profile-trigger]"))'), false);
  assert.equal(await evaluate('Boolean(document.querySelector(\'[data-model-profile-header] button[aria-label="Sync models"]\'))'), true);
  const icons = await evaluate(`Array.from(document.querySelectorAll('[data-model-option]')).map(row => {
    const icon = row.querySelector('[data-brand-icon]');
    return {
      brand: icon?.dataset.brandIcon,
      background: icon && getComputedStyle(icon).backgroundColor,
      drawn: (icon?.querySelector('svg')?.getBoundingClientRect().width ?? 0) > 0,
      selected: row.getAttribute('aria-current') === 'true',
      check: Boolean(row.querySelector('svg.lucide-check')),
    };
  })`);
  assert.deepEqual(icons.map(item => item.brand), ["mimo", "mimo", "moonshot", "zhipu", "openai", "deepseek"]);
  assert.ok(icons.every(item => item.drawn), "each model renders its brand mark");
  assert.deepEqual(icons.map(item => item.background), [
    "rgb(255, 105, 0)", "rgb(255, 105, 0)", ...Array(4).fill("rgba(0, 0, 0, 0)"),
  ]);
  assert.equal(icons.filter(item => item.selected).length, 1);
  assert.ok(icons.every(item => !item.check), "selection does not reserve a column after the cost");
  const costAlignment = await evaluate(`(() => {
    const row = document.querySelector('[data-model-option="buzzhive-smoke:gpt-5.5"][aria-current="true"]');
    const labels = Array.from(row.querySelectorAll("span")).filter(label => !label.childElementCount);
    const model = labels.find(label => label.textContent.trim() === "GPT smoke");
    const cost = labels.find(label => label.textContent.trim() === "2.4x");
    const effort = labels.find(label => label.textContent.trim() === "Max");
    return {
      costVisible: Boolean(cost?.getBoundingClientRect().width),
      costBetweenModelAndEffort: Boolean(model && cost && effort &&
        model.getBoundingClientRect().right < cost.getBoundingClientRect().left &&
        cost.getBoundingClientRect().right < effort.getBoundingClientRect().left),
      effortTrigger: Boolean(document.querySelector('[data-effort-trigger]')),
    };
  })()`);
  assert.equal(costAlignment.costVisible, true);
  assert.equal(costAlignment.costBetweenModelAndEffort, true, "cost fits between the model name and effort label");
  assert.equal(costAlignment.effortTrigger, true);
  const otherRow = `document.querySelector('[data-model-option="buzzhive-smoke:glm-5.2"]')`;
  window.webContents.sendInputEvent({ type: "mouseMove", ...await actionablePoint(otherRow, false) });
  await waitFor(`${otherRow}.matches(":hover")`);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll("[data-model-option]"))
    .filter(row => getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)")
    .map(row => row.dataset.modelOption)`), ["buzzhive-smoke:glm-5.2"], "only the hovered model has a background");
  const selectedRow = 'document.querySelector(\'[data-model-option="buzzhive-smoke:gpt-5.5"]\')';
  window.webContents.sendInputEvent({ type: "mouseMove", ...await actionablePoint(selectedRow, false) });
  const flyout = 'document.querySelector(\'[data-model-effort-flyout="buzzhive-smoke:gpt-5.5"]\')';
  await waitFor(`Boolean(${flyout})`);
  assert.equal(await evaluate(`(${flyout}).querySelector('[aria-checked="true"]').dataset.modelEffortOption`), "buzzhive-smoke:gpt-5.5:max");
  assert.equal(await evaluate(`(() => { const box=(${flyout}).getBoundingClientRect(); return box.left>=8 && box.right<=innerWidth-8; })()`), true, "effort choices stay inside the narrow window");
  if (process.env.PUDDING_REASONING_SMOKE_OUTPUT) {
    for (const theme of ["light", "dark"]) {
      await evaluate(`window.modelReasoningSmoke.setTheme(${JSON.stringify(theme)})`);
      await saveScreenshot(`model-catalog-${theme}.png`);
    }
  }
  console.log("PASS aggregator rows show the model brands, with sync available for a single profile");

  const effortButtons = 'Array.from(document.querySelectorAll("[data-app-floating-content] button[aria-pressed]"))';
  const effortLabels = `${effortButtons}.map(button => button.textContent.trim())`;
  const selectedEffort = 'document.querySelector("[data-app-floating-content] button[aria-pressed=true]")?.textContent.trim()';
  const clickEffort = (label) => clickElement(`${effortButtons}.find(button => button.textContent.trim() === ${JSON.stringify(label)})`);

  currentCheck = "dragging previews effort and saves it on release";
  await loadFixture("mimo");
  await clickSelector(effortTrigger);
  const thumb = await actionablePoint('document.querySelector("[data-app-floating-content] .pudding-effort-thumb")', false);
  const target = await actionablePoint('document.querySelector("[data-app-floating-content] button[aria-label=High]")', false);
  window.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...thumb });
  window.webContents.sendInputEvent({ type: "mouseMove", button: "left", modifiers: ["leftButtonDown"], ...target });
  await waitFor('Boolean(document.querySelector("[data-effort-heading=high]"))');
  const savedEffort = 'window.modelReasoningSmoke.snapshot().preferences["buzzhive-smoke:mimo-v2.6-pro"]';
  assert.equal(await evaluate(savedEffort), "xhigh", "dragging previews without saving");
  window.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...target });
  await waitFor(`${savedEffort} === "high"`);
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).reasoningChanges,
    [{ modelKey: "buzzhive-smoke:mimo-v2.6-pro", effort: "high" }]);

  for (const [mode, model, saved] of [
    ["mimo", "mimo-v2.6-pro", "Extra high"],
    ["mimo-chat", "mimo-v2.6-flash", "Extra high"],
    ["kimi", "kimi-k3", "Extra high"],
    ["glm", "glm-5.2", "Medium"],
    ["gpt", "gpt-5.5", "Max"],
  ]) {
    currentCheck = `${mode} effort choices`;
    await loadFixture(mode);
    await clickSelector(effortTrigger);
    await waitFor(`Boolean(document.querySelector("[data-app-floating-content] button[aria-pressed=true]"))`);
    assert.deepEqual(await evaluate(effortLabels), ["Low", "Medium", "High", "Extra high", "Max"]);
    assert.equal(await evaluate(selectedEffort), saved);
    const modelKey = `buzzhive-smoke:${model}`;
    for (const [label, effort] of [["High", "high"], ["Max", "max"], ["Medium", "medium"], ["Extra high", "xhigh"], ["Low", "low"]]) {
      await clickEffort(label);
      await waitFor(`window.modelReasoningSmoke.snapshot().preferences[${JSON.stringify(modelKey)}] === ${JSON.stringify(effort)}`);
    }
    snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
    assert.deepEqual(snapshot.reasoningChanges.map(change => change.effort), ["high", "max", "medium", "xhigh", "low"]);
    console.log(`PASS ${mode} exposes all five levels and preserves each selected product preference`);
  }

  currentCheck = "Anthropic and Google model-specific session preferences";
  await loadFixture("session");
  await clickSelector(effortTrigger);
  await clickButton("Extra high");
  await waitFor('window.modelReasoningSmoke.snapshot().session.reasoningEffort === "xhigh" && !window.modelReasoningSmoke.snapshot().pending');
  await pickGoogleModel();
  await waitFor('window.modelReasoningSmoke.snapshot().session.model === "gemini-3.1-pro-preview" && !window.modelReasoningSmoke.snapshot().pending');
  await clickSelector(effortTrigger);
  assert.deepEqual(await evaluate(effortLabels), ["Low", "Medium", "High"]);
  await clickButton("High");
  await waitFor('window.modelReasoningSmoke.snapshot().session.reasoningEffort === "high" && !window.modelReasoningSmoke.snapshot().pending');
  assert.equal((await evaluate("window.modelReasoningSmoke.snapshot()")).preferences["google-smoke:gemini-3.1-pro-preview"], "high");
  console.log("PASS Anthropic xhigh and Google high survive canonical session updates");

  for (const mode of ["deepseek", "deepseek-chat", "deepseek-anthropic"]) {
    currentCheck = `${mode} effort aliases`;
    await loadFixture(mode);
    await clickSelector(effortTrigger);
    await waitFor(`Boolean(document.querySelector("[data-app-floating-content] button[aria-pressed=true]"))`);
    assert.deepEqual(await evaluate(effortLabels), ["Low", "Medium", "High", "Extra high", "Max"]);
    assert.equal(await evaluate(selectedEffort), "Extra high");
    await clickButton("Medium");
    await waitFor('window.modelReasoningSmoke.snapshot().preferences["buzzhive-smoke:deepseek-flash"] === "medium"');
    assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).reasoningChanges, [{ modelKey: "buzzhive-smoke:deepseek-flash", effort: "medium" }]);
    console.log(`PASS ${mode} keeps all five levels and preserves saved xhigh and selected medium`);
  }

  for (const mode of ["deepseek-offline-draft", "deepseek-offline-session"]) {
    currentCheck = `${mode} model switching`;
    await loadFixture(mode);
    await clickSelector(catalogTrigger);
    await waitFor("window.modelReasoningSmoke.snapshot().syncRequests === 1");
    await clickSelector('[data-model-option="buzzhive-smoke:deepseek-v4-flash"]');
    await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "deepseek-v4-flash" && !window.modelReasoningSmoke.snapshot().pending');
    await clickSelector(effortTrigger);
    await waitFor(`${selectedEffort} === "High"`);
    // Completing an unsuccessful background sync must not undo the slider view.
    await evaluate("window.modelReasoningSmoke.releaseSync()");
    await frames();
    assert.deepEqual(await evaluate(effortLabels), ["Low", "Medium", "High", "Extra high", "Max"]);
    await clickButton("Extra high");
    await waitFor('window.modelReasoningSmoke.snapshot().preferences["buzzhive-smoke:deepseek-v4-flash"] === "xhigh" && !window.modelReasoningSmoke.snapshot().pending');
    await clickSelector(catalogTrigger);
    await clickSelector('[data-model-option="buzzhive-smoke:deepseek-v4-pro"]');
    await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "deepseek-v4-pro" && !window.modelReasoningSmoke.snapshot().pending');
    await clickSelector(effortTrigger);
    await waitFor(`${selectedEffort} === "High" && !window.modelReasoningSmoke.snapshot().pending`);
    await clickSelector(catalogTrigger);
    await clickSelector('[data-model-option="buzzhive-smoke:deepseek-v4-flash"]');
    await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "deepseek-v4-flash" && !window.modelReasoningSmoke.snapshot().pending');
    await clickSelector(effortTrigger);
    await waitFor(`${selectedEffort} === "Extra high" && !window.modelReasoningSmoke.snapshot().pending`);
    snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
    assert.equal(snapshot.selection.model, "deepseek-v4-flash");
    assert.equal(snapshot.syncRequests, 1);
    if (mode.endsWith("session")) {
      assert.deepEqual(snapshot.patches.map(patch => [patch.model, patch.reasoningEffort]), [
        ["deepseek-v4-flash", "high"], ["deepseek-v4-flash", "xhigh"],
        ["deepseek-v4-pro", "high"], ["deepseek-v4-flash", "xhigh"],
      ]);
    } else {
      assert.equal(snapshot.patches.length, 0);
    }
    console.log(`PASS ${mode} returns to five-level effort selection during and after failed sync, preserving saved effort`);
  }

  currentCheck = "unsupported reasoning model";
  await loadFixture("haiku");
  await clickSelector(catalogTrigger);
  await waitFor(`Boolean(document.querySelector("[data-app-floating-content]"))`);
  const unsupportedSnapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.deepEqual(unsupportedSnapshot.reasoningChanges, []);
  assert.deepEqual(unsupportedSnapshot.patches, []);
  assert.equal(await evaluate('Boolean(document.querySelector("[data-app-floating-content] button[aria-label=Medium]"))'), false);
  assert.equal(await evaluate('Boolean(document.querySelector("[data-effort-trigger]"))'), false);
  console.log("PASS Haiku has no reasoning slider and opening it does not persist an effort");

  currentCheck = "stop active audio while model settings are pending";
  await loadFixture("audio-active");
  assert.equal(await evaluate('document.querySelector("#audio-controls button").disabled'), false);
  await clickSelector("#audio-controls button");
  await waitFor("window.modelReasoningSmoke.snapshot().audioRequests.length === 1 && window.modelReasoningSmoke.snapshot().audioBindings.inputOwner === ''");
  await frames();
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.deepEqual(snapshot.audioRequests, [{ enabled: false, mode: "transcribe" }]);
  assert.equal(snapshot.audioBindings.inputMode, "");
  assert.equal(await evaluate('document.querySelector("#audio-controls button").disabled'), true);
  console.log("PASS an active microphone can stop while model settings block new input");

  currentCheck = "block idle audio while model settings are pending";
  await loadFixture("audio-idle");
  assert.equal(await evaluate('document.querySelector("#audio-controls button").disabled'), true);
  await clickSelector("#audio-controls button", { allowDisabled: true });
  snapshot = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.deepEqual(snapshot.audioRequests, []);
  assert.equal(snapshot.audioBindings.inputOwner, "");
  console.log("PASS an idle microphone cannot start until model settings are ready");

  currentCheck = "local Agent catalog, two columns, errors and zero API profiles";
  window.setContentSize(920, 700);
  for (const theme of ["light", "dark"]) {
    await loadFixture("local-agent");
    await evaluate(`window.modelReasoningSmoke.setTheme(${JSON.stringify(theme)})`);
    await window.webContents.insertText("Keep this draft");
    await clickSelector(catalogTrigger);
    const before = await evaluate("window.modelReasoningSmoke.snapshot().selection");
    const agentSource = `document.querySelector('[data-model-source="local_agent:antigravity"]')`;
    const sourceLabel = await evaluate(`${agentSource}.getAttribute("aria-label")`);
    assert.ok(sourceLabel);
    window.webContents.sendInputEvent({ type: "mouseMove", ...await actionablePoint(agentSource, false) });
    await waitFor(`document.querySelector('[role="tooltip"]')?.textContent === ${JSON.stringify(sourceLabel)}`);
    await clickSelector('[data-model-source="local_agent:antigravity"]');
    await waitFor('Boolean(document.querySelector(\'[data-model-option="local_agent:antigravity:flash"]\'))');
    const sourceIcon = `document.querySelector('[data-model-source="local_agent:antigravity"] [data-brand-icon="antigravity"] svg')`;
    await waitFor(`${sourceIcon}?.getBoundingClientRect().width > 0`);
    await evaluate('document.querySelector(\'[data-model-option="local_agent:antigravity:flash"]\').focus()');
    await waitFor('!document.querySelector(\'[role="tooltip"]\')');
    assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().selection"), before);
    assert.equal(await evaluate(`(() => {
      const left = document.querySelector('[data-model-source="local_agent:antigravity"]').getBoundingClientRect();
      const right = document.querySelector('[data-model-option="local_agent:antigravity:flash"]').getBoundingClientRect();
      return left.right <= right.left && right.width > 0;
    })()`), true, "source and model are displayed in separate columns");
    const catalogWidth = await evaluate('document.querySelector("[data-app-floating-content]").getBoundingClientRect().width');
    assert.equal(catalogWidth, 320, "compact profile rail preserves the model column width");
    await clickSelector('[data-model-option="local_agent:antigravity:flash"]');
    await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "flash"');
    await clickSelector(effortTrigger);
    assert.deepEqual(await evaluate(effortLabels), ["Low", "High"]);
    await clickButton("Low");
    assert.equal((await evaluate("window.modelReasoningSmoke.snapshot()")).preferences["local_agent:antigravity:flash"], "low");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await waitFor('document.activeElement?.id === "composer-a"');
    assert.equal(await evaluate('document.querySelector("#composer-a").value'), "Keep this draft");
    await clickSelector(catalogTrigger);
    await clickSelector('[data-model-option="local_agent:antigravity:orchestrator"]');
    await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "orchestrator" && document.querySelector(".pudding-composer-model-picker").getAttribute("aria-expanded") === "false" && document.activeElement?.id === "composer-a"');
    assert.equal(await evaluate('document.querySelector("#composer-a").value'), "Keep this draft");
    await clickSelector(catalogTrigger);
    await waitFor(`${agentSource}?.getAttribute("aria-pressed") === "true"`);
    assert.equal(await evaluate('Boolean(document.activeElement?.matches("[data-model-source]") || document.querySelector(\'[role="tooltip"]\'))'), false, "opening the catalog does not highlight or describe the first profile");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Tab" });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Tab" });
    await waitFor(`document.activeElement === document.querySelector('[data-model-source]') && document.querySelector('[role="tooltip"]')?.textContent === document.activeElement.getAttribute('aria-label')`);
  }
  for (const mode of ["local-agent-empty", "local-agent-missing", "local-agent-error"]) {
    await loadFixture(mode);
    await clickSelector(catalogTrigger);
    await clickSelector('[data-model-source="local_agent:antigravity"]');
    if (mode === "local-agent-empty") {
      const [view, account, refresh, fiveHours, inactive] = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) =>
        ["picker.viewQuota", "picker.quotaAccount", "picker.quotaRefresh", "picker.quotaFiveHours", "picker.quotaInactive"].map(key => translate(key)))`);
      const trigger = `button[aria-label=${JSON.stringify(view)}]`;
      const dialogSelector = `[role="dialog"][aria-label=${JSON.stringify(account)}]`;
      const dialog = `document.querySelector(${JSON.stringify(dialogSelector)})`;
      const requests = "window.modelReasoningSmoke.snapshot().quotaRequests";
      const layout = 'document.querySelector("#composer-a").parentElement.parentElement';
      await evaluate(`${layout}.style.paddingTop = "575px"`);
      assert.deepEqual(await evaluate(requests), []);
      await clickSelector(trigger);
      await waitFor(`${dialog}?.textContent.includes("50%")`);
      await waitFor(`${dialog}.getAnimations().length === 0`);
      assert.ok(await evaluate(`(() => {
        const quota = ${dialog};
        const header = document.querySelector("[data-model-profile-header]");
        const picker = header.closest('[role="dialog"]').getBoundingClientRect();
        const bounds = quota.getBoundingClientRect();
        return picker.height === 328 && bounds.top >= header.getBoundingClientRect().bottom - 1 &&
          bounds.bottom <= picker.bottom && picker.bottom <= innerHeight - 7 &&
          quota.scrollHeight <= quota.clientHeight;
      })()`), "both quota groups fit inside the two-model picker near the bottom of the window");
      for (const text of ["Gemini Models", "7%", "Claude and GPT models", "0%"]) {
        assert.ok((await evaluate(`${dialog}.textContent`)).includes(text));
      }
      const claudeGroup = `[...${dialog}.querySelectorAll("section")].find(group => group.querySelector("h4")?.textContent === "Claude and GPT models")`;
      const fiveHourSelector = `[role="meter"][aria-label=${JSON.stringify(fiveHours)}]`;
      const fiveHourRing = `${claudeGroup}.querySelector(${JSON.stringify(fiveHourSelector)})`;
      assert.equal(await evaluate(`Number(${fiveHourRing}.getAttribute("aria-valuenow"))`), 0.01646759919822216);
      assert.ok((await evaluate(`${fiveHourRing}.getAttribute("aria-valuetext")`)).includes("2%"));
      assert.ok((await evaluate(`${claudeGroup}.textContent`)).includes(inactive));
      assert.equal(await evaluate(`${claudeGroup}.querySelector("time") === null`), true);
      assert.equal(await evaluate(`[...${dialog}.querySelectorAll('[role="meter"]')].filter(meter => meter.getBoundingClientRect().width > 0).length`), 4);
      assert.equal(await evaluate(`${dialog}.querySelectorAll("time[datetime]").length`), 2);
      await clickSelector(`button[aria-label=${JSON.stringify(refresh)}]`);
      await waitFor(`${dialog}?.textContent.includes("75%")`);
      window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      await waitFor(`!${dialog} && document.activeElement?.matches(${JSON.stringify(trigger)})`);
      await evaluate(`${layout}.style.paddingTop = "60px"`);
      window.setContentSize(620, 240);
      await clickSelector(trigger);
      await waitFor(`${dialog}?.textContent.includes("75%")`);
      assert.deepEqual(await evaluate(requests), [false, true], "quota loads on demand and reuses the refreshed result");
      await checkShortQuotaScroll(dialog, inactive, refresh);
      await clickSelector(trigger);
      window.setContentSize(920, 700);
      await evaluate(`${layout}.style.paddingTop = "360px"`);
      await clickSelector('[data-model-option="local_agent:antigravity:pro"]');
      await waitFor('window.modelReasoningSmoke.snapshot().selection.model === "pro"');
      await clickSelector(effortTrigger);
      const [low, high] = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) =>
        ["provider.reasoningEffort.low", "provider.reasoningEffort.high"].map(key => translate(key)))`);
      await waitFor(`${selectedEffort} === ${JSON.stringify(low)}`);
      await clickButton(high);
      assert.equal((await evaluate("window.modelReasoningSmoke.snapshot()")).preferences["local_agent:antigravity:pro"], "high");
      await clickEffort(low);
      await waitFor(`${selectedEffort} === ${JSON.stringify(low)} && window.modelReasoningSmoke.snapshot().preferences["local_agent:antigravity:pro"] === "low"`);
    } else {
      await waitFor('Boolean(document.querySelector("[role=status]"))');
      assert.match(await evaluate('document.querySelector("[role=status]").textContent'), mode.endsWith("error") ? /Authentication required/ : /not found/);
      assert.equal(await evaluate('document.querySelectorAll("[data-model-option]").length'), 0);
      if (mode === "local-agent-missing") {
        await saveScreenshot("agy-not-installed.png");
        await clickSelector('[data-model-source="local_agent:codex"]');
        const missingCodex = await evaluate('import("/src/i18n/index.ts").then(({ translate }) => translate("codex.notInstalled"))');
        await waitFor(`Array.from(document.querySelectorAll('[role="status"]')).some(el => el.textContent.includes(${JSON.stringify(missingCodex)}))`);
        assert.equal(await evaluate('document.querySelectorAll("[data-model-option]").length'), 0);
        await saveScreenshot("codex-not-installed.png");
      }
    }
  }
  currentCheck = "Qoder sign-in, refresh and selection";
  await loadFixture("local-agent");
  await clickSelector(catalogTrigger);
  await clickSelector('[data-model-source="local_agent:antigravity"]');
  await waitFor('Boolean(document.querySelector(\'[data-model-option="local_agent:antigravity:flash"]\'))');
  assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().qoderRequests"), []);
  for (const [id, agent, command] of [["qoder", "Qoder", "qodercli login"], ["qoder-cn", "Qoder CN", "qoderclicn login"]]) {
    if (id === "qoder-cn") await clickSelector(catalogTrigger);
    await clickSelector(`[data-model-source="local_agent:${id}"]`);
    const [login, refresh, capabilities] = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) =>
      [translate("picker.acpLogin", ${JSON.stringify({ agent, command })}), translate("picker.syncModels"), translate("agents.capabilities")])`);
    await waitFor(`Array.from(document.querySelectorAll('[role="status"]')).some(el => el.textContent.includes(${JSON.stringify(login)}))`);
    await clickSelector(`[data-model-profile-header] button[aria-label="${refresh}"]`);
    const info = JSON.stringify(`[data-model-profile-header] button[aria-label="${capabilities}"]`);
    await waitFor(`Boolean(document.querySelector('[data-model-option="local_agent:${id}:quick"]'))`);
    assert.equal(await evaluate(`Boolean(document.querySelector(${info}))`), false);
    assert.ok(await evaluate(`document.querySelector('[data-model-option="local_agent:${id}:quick"]').textContent.includes("0.18x")`));
    const quotaLabel = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) => translate("picker.viewQuota"))`);
    const trigger = `[data-model-profile-header] button[aria-label="${quotaLabel}"]`;
    await clickSelector(trigger);
    await waitFor(`Boolean(document.querySelector('[role="meter"][aria-valuenow="${id === "qoder" ? 0.8 : 0.35}"]'))`);
    const balances = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) => {
      const panel = document.querySelector('[role="dialog"][aria-label="' + translate("picker.quotaAccount") + '"]');
      return { text: panel.innerText, meters: panel.querySelectorAll('[role="meter"]').length };
    })`);
    assert.match(balances.text, /99\.7%/);
    assert.ok(balances.text.includes("2,991 / 3,000"));
    assert.ok(balances.text.includes("5,285"));
    assert.equal(balances.meters, 2, "an unknown total must not produce a percentage ring");
    await clickSelector(trigger);
    await clickSelector(`[data-model-option="local_agent:${id}:quick"]`);
    await waitFor(`window.modelReasoningSmoke.snapshot().selection.provider === "local_agent:${id}"`);
    assert.equal(await evaluate("window.modelReasoningSmoke.snapshot().selection.model"), "quick");
  }
  console.log("PASS Qoder and Qoder CN load on demand and keep separate login, refresh and model selections");
  currentCheck = "Codex account catalog";
  await loadFixture("local-agent-codex");
  await clickSelector(catalogTrigger);
  await clickSelector('[data-model-source="local_agent:codex"]');
  const accountInHeader = "[data-model-profile-header] [data-codex-account-trigger]";
  await waitFor(`document.querySelector('${accountInHeader}')?.textContent === "codex@example.test" && document.querySelector('[data-model-option="local_agent:codex:fixture-model"]')`);
  assert.equal(await evaluate('document.querySelector("[data-model-profile-header]").innerText.trim()'), "codex@example.test");
  const codexActions = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) =>
    ["codex.manageUsage", "picker.syncModels"].map(key => translate(key)))`);
  for (const action of codexActions) {
    assert.ok(await evaluate(`Boolean(document.querySelector('[data-model-profile-header] button[aria-label="${action}"]'))`));
  }
  await clickSelector(accountInHeader);
  await waitFor('document.querySelector(\'[role="menuitemradio"][aria-checked="true"]\')?.textContent === "codex@example.test"');
  const [addAccountLabel, manageUsageLabel, signOutLabel, loginLabel] = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) =>
    ["codex.addAccount", "codex.manageUsage", "remote.signOut", "codex.continue"].map(key => translate(key)))`);
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(\'[role="menuitem"]\'), item => item.textContent)'), [addAccountLabel, manageUsageLabel, signOutLabel]);
  await clickSelector('[role="menuitemradio"][aria-checked="false"]');
  await waitFor(`document.querySelector('${accountInHeader}')?.textContent === "work@example.test" && !document.querySelector('[data-model-option="local_agent:codex:fixture-model"]')`);
  window.setContentSize(580, 700);
  await frames();
  await clickSelector("[data-model-profile-trigger]");
  await clickSelector('[role="menuitemradio"][title="Antigravity"]');
  await waitFor('Boolean(document.querySelector(\'[data-model-option="local_agent:antigravity:flash"]\'))');
  await clickSelector("[data-model-profile-trigger]");
  await clickSelector('[role="menuitemradio"][title="Codex"]');
  await waitFor(`document.querySelector('${accountInHeader}')?.textContent === "work@example.test"`);
  await clickSelector(accountInHeader);
  await clickElement(`Array.from(document.querySelectorAll('[role="menuitem"]')).find(item => item.textContent === ${JSON.stringify(signOutLabel)})`);
  await waitFor(`Array.from(document.querySelectorAll('[data-codex-account] button')).some(button => button.textContent === ${JSON.stringify(loginLabel)})`);
  assert.equal(await evaluate('document.querySelectorAll("[data-model-option]").length'), 0);
  assert.deepEqual(await evaluate(`fetch("/desktop/codex/account").then(res => res.json()).then(state => state.accounts.map(({ id, signedIn }) => [id, signedIn]))`),
    [["fixture", true], ["work", false]], "signing out affects only the selected account");
  await clickSelector(accountInHeader);
  await waitFor('Boolean(document.querySelector(\'[role="menuitemradio"]\'))');
  assert.equal(await evaluate('Boolean(document.querySelector(\'[role="menuitemradio"][aria-checked="true"]\'))'), false);
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(\'[role="menuitem"]\'), item => item.textContent)'), [addAccountLabel]);
  await clickElement(`Array.from(document.querySelectorAll('[role="menuitemradio"]')).find(item => item.textContent === "work@example.test")`);
  await waitFor(`document.querySelector('${accountInHeader}')?.textContent === "work@example.test"`);
  await clickSelector('[data-model-option="local_agent:codex:work-model"]');
  await waitFor('window.modelReasoningSmoke.snapshot().selection.provider === "local_agent:codex" && window.modelReasoningSmoke.snapshot().selection.model === "work-model"');
  await clickSelector(effortTrigger);
  const ultraLabel = await evaluate('import("/src/i18n/index.ts").then(({ translate }) => translate("provider.reasoningEffort.ultra"))');
  await clickButton(ultraLabel);
  await waitFor('window.modelReasoningSmoke.snapshot().preferences["local_agent:codex:work-model"] === "ultra"');
  assert.equal(await evaluate('document.querySelector(\'[data-effort-heading="ultra"]\').textContent'), ultraLabel);
  console.log("PASS Codex account header, current-account logout and re-login, narrow-window source switching, per-account models and localized Ultra");
  console.log("PASS two-column browsing, actual ACP effort choices, draft/focus preservation, zero API profiles and CLI errors");

  currentCheck = "all effort levels in light and dark themes";
  window.setContentSize(1120, 820);
  await loadFixture("palette");
  const appearances = {};
  for (const theme of ["light", "dark"]) {
    await evaluate(`window.modelReasoningSmoke.setTheme(${JSON.stringify(theme)})`);
    await frames();
    await evaluate(`Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished.catch(() => {})))`);
    appearances[theme] = await evaluate(`Array.from(document.querySelectorAll("[data-effort-example]")).map((example) => {
      const style = (selector) => getComputedStyle(example.querySelector(selector));
      const expectedPalette = [
        ["from-zinc-400 to-zinc-500", "text-zinc-600"],
        ["from-emerald-400 to-emerald-500", "text-emerald-600"],
        ["from-sky-400 to-blue-500", "text-blue-600"],
        ["from-purple-400 to-purple-500", "text-purple-600"],
        ["from-amber-400 to-amber-500", "text-amber-600"],
      ];
      const labels = Array.from(example.querySelectorAll("button[aria-pressed]"));
      const selectedIndex = labels.findIndex((label) => label.getAttribute("aria-pressed") === "true");
      const expected = expectedPalette[Math.round(selectedIndex / (labels.length - 1) * 4)];
      const referenceStyle = (className, property) => {
        const reference = document.createElement("div");
        reference.className = className;
        example.append(reference);
        const value = getComputedStyle(reference)[property];
        reference.remove();
        return value;
      };
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext("2d");
      const rgb = (color) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
      };
      const luminance = (color) => {
        const linear = rgb(color).map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
      };
      const surface = luminance(getComputedStyle(example).backgroundColor);
      const labelContrasts = Array.from(example.querySelectorAll("button[aria-pressed]")).map((label) => {
        const text = luminance(getComputedStyle(label).color);
        return (Math.max(surface, text) + 0.05) / (Math.min(surface, text) + 0.05);
      });
      return {
        id: example.dataset.effortExample,
        fill: style(".pudding-effort-fill").backgroundImage,
        fillRGB: rgb(style(".pudding-effort-fill").getPropertyValue("--tw-gradient-to")),
        track: style(".pudding-effort-track").backgroundColor,
        thumb: style(".pudding-effort-thumb").backgroundImage,
        label: style('[aria-pressed="true"]').color,
        inactiveLabel: style('[aria-pressed="false"]').color,
        labelContrasts,
        expectedLight: {
          fill: referenceStyle("bg-gradient-to-b " + expected[0], "backgroundImage"),
          label: referenceStyle(expected[1], "color"),
          inactiveLabel: referenceStyle("text-muted-foreground/65", "color"),
          track: referenceStyle("bg-muted/80", "backgroundColor"),
          thumb: referenceStyle("bg-gradient-to-b from-white to-zinc-50", "backgroundImage"),
        },
      };
    })`);
    assert.equal(appearances[theme].length, 12);
    for (const appearance of appearances[theme]) {
      if (theme === "light") {
        for (const [part, expected] of Object.entries(appearance.expectedLight)) {
          assert.equal(appearance[part], expected, `${appearance.id}: expected light-mode ${part}`);
        }
      } else {
        assert.ok(appearance.labelContrasts.every((contrast) => contrast >= 4.5), `${theme}/${appearance.id}: label contrast ${appearance.labelContrasts}`);
      }
    }
    const fiveLevels = appearances[theme].filter((appearance) => appearance.id.startsWith("5-"));
    assert.equal(new Set(fiveLevels.map((appearance) => appearance.fill)).size, 5, `${theme}: every effort level has its own fill`);
    const [gray, green, blue, purple, gold] = fiveLevels.map((appearance) => appearance.fillRGB);
    assert.ok(Math.max(...gray) - Math.min(...gray) < 20, `${theme}: gray stays neutral`);
    assert.ok(green[1] > green[0] * 1.2 && green[1] > green[2] * 1.05, `${theme}: green does not shift yellow`);
    assert.ok(blue[2] > blue[0] * 1.25 && blue[2] > blue[1] * 1.05, `${theme}: blue does not shift purple`);
    assert.ok(purple[2] > purple[1] * 1.2 && purple[0] > purple[1] * 1.1, `${theme}: purple stays purple`);
    assert.ok(purple[0] / purple[2] > 0.6 && purple[0] / purple[2] < 0.8, `${theme}: purple is distinct from blue-violet without becoming pink`);
    const purpleAppearance = fiveLevels.find((appearance) => appearance.id === "5-xhigh");
    assert.ok(purpleAppearance.labelContrasts[3] >= 4.5, `${theme}: the purple effort label remains readable`);
    assert.ok(gold[0] > gold[1] && gold[1] > gold[2] * 1.5, `${theme}: gold stays golden`);
    if (theme === "dark") assert.ok(gold[0] >= 200 && gold[1] >= 160, "dark: gold must not darken into muddy brown");
    const triggerLabel = await evaluate(`(() => {
      const label = document.querySelector('.pudding-composer-model-picker [data-effort-level="max"]');
      const selected = document.querySelector('[data-effort-example="5-max"] [aria-pressed="true"]');
      const style = getComputedStyle(label);
      const reference = document.createElement("span");
      reference.className = "text-muted-foreground/70";
      label.after(reference);
      const expectedColor = getComputedStyle(reference).color;
      reference.remove();
      return {
        text: label.textContent.trim(), selectedText: selected.textContent.trim(),
        color: style.color, expectedColor, borderWidth: style.borderTopWidth, shadow: style.boxShadow,
      };
    })()`);
    assert.ok(triggerLabel.text);
    assert.equal(triggerLabel.text, triggerLabel.selectedText, `${theme}: the trigger displays the selected effort`);
    assert.equal(triggerLabel.color, triggerLabel.expectedColor, `${theme}: the inline label follows the theme`);
    assert.equal(triggerLabel.borderWidth, "0px");
    assert.equal(triggerLabel.shadow, "none");
    await saveScreenshot(`effort-${theme}.png`);
  }
  for (const [index, light] of appearances.light.entries()) {
    const dark = appearances.dark[index];
    for (const part of ["fill", "track", "thumb", "label"]) {
      assert.notEqual(light[part], dark[part], `${light.id}: ${part} must adapt to the theme`);
    }
  }
  console.log("PASS distinct purple and readable labels in both themes; other light colors and neutral trigger preserved at all 3/4/5 levels");

  currentCheck = "theme switches preserve selected effort and geometry";
  const example = '[data-effort-example="5-max"]';
  await clickSelector(`${example} button[aria-pressed]:first-child`);
  await waitFor(`document.querySelector('${example} button[aria-pressed="true"]').textContent.trim() === "Low"`);
  const before = await evaluate(`document.querySelector('${example}').getBoundingClientRect().toJSON()`);
  await evaluate('window.modelReasoningSmoke.setTheme("light")');
  await frames();
  assert.equal(await evaluate(`document.querySelector('${example} button[aria-pressed="true"]').textContent.trim()`), "Low");
  assert.deepEqual(await evaluate(`document.querySelector('${example}').getBoundingClientRect().toJSON()`), before);
  console.log("PASS selecting effort still works and theme changes preserve selection and layout");

  currentCheck = "orchestration with independent effort and model selections";
  window.setContentSize(920, 700);
  await loadFixture("orchestration");
  await clickSelector(catalogTrigger);
  const back = "[data-execution-back]";
  const toggle = '[data-execution-actions] [role="switch"]';
  const reopenAfterExecutorPick = async () => {
    await waitFor(`document.querySelector("[data-orchestration]")?.closest("button")?.getAttribute("aria-expanded") === "false"
      && !document.querySelector("[data-execution-actions]") && !document.querySelector("[data-model-effort-option]")
      && !window.modelReasoningSmoke.snapshot().pending && document.activeElement?.id === "composer-a"`);
    await clickSelector(catalogTrigger);
    await waitFor('document.querySelector("[data-execution-picker]")');
  };
  const menuPosition = async () => {
    await actionablePoint(`document.querySelector('${toggle}')`, false);
    return evaluate(`["[data-app-floating-content]", '${toggle}'].map(selector => {
      const { x, y } = document.querySelector(selector).getBoundingClientRect();
      return [x, y];
    })`);
  };
  const actionBottom = async selector => {
    const element = `document.querySelector('${selector}')`;
    await actionablePoint(element, false);
    return evaluate(`${element}.getBoundingClientRect().bottom`);
  };
  const catalogBottom = await actionBottom("[data-execution-picker]");
  await clickSelector(toggle);
  assert.ok(Math.abs(await actionBottom(back) - catalogBottom) < 2);
  await saveScreenshot("execution-model-back.png");
  await clickSelector(back);
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).patches, []);
  await clickSelector("[data-execution-picker]");
  const opus = "anthropic-smoke:claude-opus-4-6";
  const executorRow = `document.querySelector('[data-model-option="${opus}"]')`;
  await evaluate("window.modelReasoningSmoke.respond({ hold: true })");
  window.webContents.sendInputEvent({ type: "mouseMove", ...await actionablePoint(executorRow, false) });
  await clickSelector(`[data-model-effort-option="${opus}:low"]`);
  await waitFor("window.modelReasoningSmoke.snapshot().heldResponses === 1");
  assert.equal(await evaluate(`document.querySelector('[data-model-effort-option="${opus}:low"]')?.disabled`), true,
    "the effort flyout stays visible and disabled until the model is saved");
  await evaluate("window.modelReasoningSmoke.respond({ hold: false }); window.modelReasoningSmoke.release()");
  await reopenAfterExecutorPick();
  assert.ok(await evaluate('Boolean(document.querySelector("[data-execution-effort]"))'));
  await clickSelector("[data-execution-picker]");
  await clickSelector(`[data-model-option="${opus}"]`);
  await reopenAfterExecutorPick();
  const initial = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.deepEqual(initial.patches, [{ executionModel: { provider: "anthropic-smoke", model: "claude-opus-4-6", reasoningEffort: "low" } }]);
  assert.equal(initial.session.reasoningEffort, "max");
  for (const theme of ["light", "dark"]) {
    await evaluate(`window.modelReasoningSmoke.setTheme(${JSON.stringify(theme)})`);
    await frames();
    await saveScreenshot(`orchestration-${theme}.png`);
  }
  await clickSelector("[data-execution-effort]");
  assert.ok(Math.abs(await actionBottom(back) - catalogBottom) < 2);
  await saveScreenshot("execution-effort-back.png");
  await clickSelector(back);
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).patches, initial.patches);
  await clickSelector("[data-execution-effort]");
  await clickButton("Medium");
  await waitFor('window.modelReasoningSmoke.snapshot().session.executionModel?.reasoningEffort === "medium" && !window.modelReasoningSmoke.snapshot().pending');
  const independent = await evaluate("window.modelReasoningSmoke.snapshot()");
  assert.equal(independent.preferences[opus], "max");
  assert.equal(independent.preferences["execution:" + opus], "medium");
  await clickSelector(catalogTrigger);
  await clickSelector("[data-execution-picker]");
  await clickSelector('[data-model-source="google-smoke"]');
  await evaluate("window.modelReasoningSmoke.respond({ failNext: true })");
  await clickSelector('[data-model-option="google-smoke:gemini-3.1-pro-preview"]');
  await waitFor("window.modelReasoningSmoke.snapshot().patches.length === " + (independent.patches.length + 1) + " && !window.modelReasoningSmoke.snapshot().pending");
  assert.ok(await evaluate('Boolean(document.querySelector("[data-execution-back]"))'));
  assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().session.executionModel"), independent.session.executionModel);
  await clickSelector('[data-model-option="google-smoke:gemini-3.1-pro-preview"]');
  await waitFor('window.modelReasoningSmoke.snapshot().session.executionModel?.provider === "google-smoke" && !window.modelReasoningSmoke.snapshot().pending');
  await reopenAfterExecutorPick();
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).selection, initial.selection);
  const beforePause = await evaluate("window.modelReasoningSmoke.snapshot().session.executionModel");
  const beforeToggle = await menuPosition();
  await clickSelector(toggle);
  await waitFor('!document.querySelector("[data-orchestration]") && window.modelReasoningSmoke.snapshot().session.executionModel?.disabled && !window.modelReasoningSmoke.snapshot().pending');
  assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().session.executionModel"), { ...beforePause, disabled: true });
  assert.deepEqual(await menuPosition(), beforeToggle);
  await clickSelector(toggle);
  await waitFor('document.querySelector("[data-orchestration]") && !window.modelReasoningSmoke.snapshot().pending');
  assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().session.executionModel"), beforePause);
  assert.deepEqual(await menuPosition(), beforeToggle);
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).selection, initial.selection);
  console.log("PASS executor picks close on success, remain open on failure, and preserve bottom navigation, efforts and off/on");

  currentCheck = "same-brand execution badge";
  await loadFixture("deepseek-pair");
  await evaluate('window.modelReasoningSmoke.setTheme("light")');
  await clickSelector(catalogTrigger);
  const singlePosition = await menuPosition();
  await clickSelector("[data-execution-picker]");
  await clickSelector('[data-model-option="buzzhive-smoke:deepseek-v4-pro"]');
  await reopenAfterExecutorPick();
  const checkMarks = async () => {
    const marks = await evaluate(`Array.from(document.querySelectorAll('[data-orchestration] [data-brand-icon="deepseek"]'), icon => icon.getBoundingClientRect().toJSON())`);
    const button = await evaluate('document.querySelector(".pudding-composer-model-picker").getBoundingClientRect().toJSON()');
    assert.equal(marks.length, 2);
    const [planner, badge] = marks;
    assert.ok(badge.height >= 10 && badge.height < planner.height, JSON.stringify(marks));
    assert.ok(planner.left < badge.left && badge.left < planner.right && planner.right < badge.right, JSON.stringify(marks));
    assert.ok(planner.top < badge.top && badge.top < planner.bottom && planner.bottom < badge.bottom, JSON.stringify(marks));
    assert.ok(planner.left >= button.left && planner.top >= button.top && badge.right <= button.right && badge.bottom <= button.bottom);
    return button.width;
  };
  const fullWidth = await checkMarks();
  const doublePosition = await menuPosition();
  await saveScreenshot("orchestration-deepseek.png", true);
  await evaluate('window.modelReasoningSmoke.setTheme("dark")');
  await frames();
  assert.equal(await checkMarks(), fullWidth);
  await saveScreenshot("orchestration-deepseek-dark.png", true);
  await evaluate('document.querySelector("#composer-a").parentElement.style.containerType = "inline-size"');
  await frames();
  assert.ok(await checkMarks() < fullWidth);
  await evaluate('document.querySelector("#composer-a").parentElement.style.containerType = ""');
  await frames();
  await clickSelector(toggle);
  await waitFor('!document.querySelector("[data-orchestration]") && !window.modelReasoningSmoke.snapshot().pending');
  await saveScreenshot("orchestration-deepseek-off.png", true);
  assert.deepEqual(await menuPosition(), doublePosition);
  await clickSelector(catalogTrigger);
  await waitFor('!document.querySelector("[data-execution-actions]")');
  await clickSelector(catalogTrigger);
  assert.deepEqual(await menuPosition(), singlePosition);
  console.log("PASS same-brand executor badge overlaps the planner at bottom right in full and compact layouts");

  currentCheck = "Antigravity planning with a dedicated Codex executor";
  await loadFixture("local-agent-pair");
  const agyOptions = () => evaluate(`Array.from(document.querySelectorAll('[data-model-option^="local_agent:antigravity:"]'),
    row => [row.dataset.modelOption.split(":").at(-1), row.disabled])`);
  await clickSelector(catalogTrigger);
  await clickSelector('[data-model-source="local_agent:antigravity"]');
  await clickSelector('[data-model-option="local_agent:antigravity:flash"]');
  await waitFor('window.modelReasoningSmoke.snapshot().session.model === "flash" && !window.modelReasoningSmoke.snapshot().pending');
  await clickSelector(catalogTrigger);
  await clickSelector("[data-execution-picker]");
  assert.deepEqual(await agyOptions(), [["flash", false], ["pro", false]]);
  await clickSelector('[data-model-source="local_agent:codex"]');
  await clickSelector('[data-model-option="local_agent:codex:fixture-model"]');
  await reopenAfterExecutorPick();
  const pair = await evaluate("window.modelReasoningSmoke.snapshot().session");
  assert.equal(pair.provider, "local_agent:antigravity");
  assert.equal(pair.reasoningEffort, "high");
  assert.deepEqual(pair.executionModel, { provider: "local_agent:codex", model: "fixture-model", codexAccountID: "fixture", reasoningEffort: "low" });
  const [plannerLabel, executorLabel] = await evaluate(`import("/src/i18n/index.ts").then(({ translate }) =>
    ["picker.planner", "picker.executor"].map(key => translate(key)))`);
  const pairTrigger = 'document.querySelector("[data-orchestration]").closest("button")';
  const roleLines = () => evaluate(`${pairTrigger}.getAttribute("aria-label").split("\\n").slice(-2)`);
  const codexModel = "Codex · Codex fixture model";
  const [planLine, workLine] = await roleLines();
  assert.ok(planLine.startsWith(`${plannerLabel} · Antigravity · ACP Flash`), planLine);
  assert.ok(workLine.startsWith(`${executorLabel} · ${codexModel}`), workLine);
  assert.deepEqual(await agyOptions(), [["flash", false]]);
  await saveScreenshot("orchestration-agy-codex.png");
  await clickSelector("[data-execution-picker]");
  await saveScreenshot("orchestration-agy-codex-back.png");
  await clickSelector(back);
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).session.executionModel, pair.executionModel);
  const agyPairPosition = await menuPosition();
  await clickSelector(toggle);
  await waitFor('!document.querySelector("[data-orchestration]") && window.modelReasoningSmoke.snapshot().session.executionModel?.disabled');
  assert.deepEqual(await agyOptions(), [["flash", false], ["pro", false], ["orchestrator", false]]);
  assert.deepEqual(await menuPosition(), agyPairPosition);
  const measureHandoffLayout = async () => {
    const footer = 'document.querySelector("[data-execution-actions]")';
    const dialog = `${footer}.closest('[role="dialog"]')`;
    await evaluate(`Promise.all(${dialog}.getAnimations().map(animation => animation.finished))`);
    return evaluate(`(() => {
      const footer = ${footer}.getBoundingClientRect();
      const dialog = ${dialog};
      const panel = dialog.getBoundingClientRect();
      const header = dialog.querySelector("[data-model-profile-header]").getBoundingClientRect();
      return {
        left: panel.left,
        footer: footer.height,
        popover: panel.height,
        list: Math.round(footer.top - header.bottom),
      };
    })()`);
  };
  const supportedLayout = await measureHandoffLayout();
  for (const model of ["orchestrator", "flash"]) {
    await clickSelector(`[data-model-option="local_agent:antigravity:${model}"]`);
    await waitFor(`window.modelReasoningSmoke.snapshot().session.model === "${model}"
      && !window.modelReasoningSmoke.snapshot().pending && !document.querySelector("[data-execution-actions]")`);
    await clickSelector(catalogTrigger);
    await waitFor('Boolean(document.querySelector("[data-execution-actions]"))');
    assert.deepEqual(await measureHandoffLayout(), supportedLayout, `handoff layout after selecting ${model}`);
    assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().session.executionModel"), { ...pair.executionModel, disabled: true });
  }
  console.log("PASS Antigravity → Codex, Orchestrator exclusion and stable handoff layout");

  currentCheck = "change either role without resetting the other";
  await clickSelector(toggle);
  await waitFor('document.querySelector("[data-orchestration]") && !window.modelReasoningSmoke.snapshot().pending');
  await clickSelector('[data-model-source="local_agent:codex"]');
  await clickSelector('[data-model-option="local_agent:codex:fixture-model"]');
  await waitFor('window.modelReasoningSmoke.snapshot().session.provider === "local_agent:codex" && !window.modelReasoningSmoke.snapshot().pending');
  assert.deepEqual((await evaluate("window.modelReasoningSmoke.snapshot()")).session.executionModel, pair.executionModel);
  window.webContents.sendInputEvent({ type: "mouseMove", ...await actionablePoint(pairTrigger, false) });
  await waitFor('document.querySelector(\'[role="tooltip"]\')?.textContent.includes(' + JSON.stringify(executorLabel) + ')');
  const tooltipLines = await evaluate(`document.querySelector('[role="tooltip"]').textContent.split("\\n").slice(-2)`);
  assert.deepEqual(tooltipLines, await roleLines());
  assert.ok(tooltipLines[0].startsWith(`${plannerLabel} · ${codexModel} · `), tooltipLines[0]);
  assert.equal(tooltipLines[1], workLine);
  await saveScreenshot("handoff-codex-tooltip.png");
  await clickSelector(catalogTrigger);
  await clickSelector("[data-execution-picker]");
  await clickSelector('[data-model-source="local_agent:antigravity"]');
  await clickSelector('[data-model-option="local_agent:antigravity:pro"]');
  await waitFor('window.modelReasoningSmoke.snapshot().session.executionModel.model === "pro" && !window.modelReasoningSmoke.snapshot().pending');
  await reopenAfterExecutorPick();
  const [, agyLine] = await roleLines();
  assert.ok(agyLine.startsWith(`${executorLabel} · Antigravity · ACP Pro`), agyLine);
  await clickSelector('[data-model-source="local_agent:antigravity"]');
  assert.deepEqual(await agyOptions(), [["flash", false]]);
  await clickSelector('[data-model-source="anthropic-smoke"]');
  await clickSelector(`[data-model-option="${opus}"]`);
  await waitFor('window.modelReasoningSmoke.snapshot().session.provider === "anthropic-smoke" && !window.modelReasoningSmoke.snapshot().pending');
  const agyExecutor = await evaluate("window.modelReasoningSmoke.snapshot().session.executionModel");
  assert.equal(agyExecutor.provider, "local_agent:antigravity");
  console.log("PASS Codex → Codex, Codex → AGY and API → AGY with independent role capabilities");

  currentCheck = "Qoder CN planning";
  const cn = "local_agent:qoder-cn";
  await clickSelector(catalogTrigger);
  await clickSelector(`[data-model-source="${cn}"]`);
  await clickSelector(`[data-model-option="${cn}:quick"]`);
  await waitFor(`window.modelReasoningSmoke.snapshot().session.provider === "${cn}" && !window.modelReasoningSmoke.snapshot().pending`);
  const cnPair = await evaluate("window.modelReasoningSmoke.snapshot().session");
  assert.equal(cnPair.model, "quick");
  assert.deepEqual(cnPair.executionModel, agyExecutor);
  console.log("PASS Qoder CN planning preserves the AGY executor");

  currentCheck = "Qoder CN with an execution-only catalog";
  await loadFixture("local-agent-qoder-executor");
  await waitFor(`${pairTrigger}?.getAttribute("aria-label").endsWith("Qoder CN · Quick")`);
  assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().qoderRequests"), [cn]);
  await clickSelector(catalogTrigger);
  await clickSelector(`[data-model-source="${cn}"]`);
  const hint = await evaluate('import("/src/i18n/index.ts").then(({ translate }) => translate("picker.orchestrationPairs"))');
  await waitFor(`Array.from(document.querySelectorAll('[role="status"]')).some(el => el.textContent === ${JSON.stringify(hint)})`);
  assert.equal(await evaluate(`Boolean(document.querySelector('[data-model-option="${cn}:quick"]'))`), false);
  await clickSelector("[data-execution-picker]");
  await clickSelector('[data-model-source="local_agent:antigravity"]');
  await clickSelector('[data-model-option="local_agent:antigravity:pro"]');
  await reopenAfterExecutorPick();
  await clickSelector("[data-execution-picker]");
  await clickSelector(`[data-model-source="${cn}"]`);
  await clickSelector(`[data-model-option="${cn}:quick"]`);
  await reopenAfterExecutorPick();
  const saved = await evaluate("window.modelReasoningSmoke.snapshot().session");
  assert.equal(saved.provider, "anthropic-smoke");
  assert.deepEqual(saved.executionModel, { provider: cn, model: "quick" });
  console.log("PASS Qoder CN respects execution-only catalogs and restores a saved executor");
}

async function openProfileMenu() {
  await clickSelector("[data-model-profile-trigger]");
  // The model effort flyout also has a menu role and can be open at the same time.
  const menuID = await evaluate('document.querySelector("[data-model-profile-trigger]").getAttribute("aria-controls")');
  assert.ok(menuID, "the profile trigger controls an open menu");
  const menu = `document.getElementById(${JSON.stringify(menuID)})`;
  await waitFor(`Boolean(${menu})`);
  return menu;
}

function profileMenuItem(menu, name) {
  return `Array.from(${menu}?.querySelectorAll('[role="menuitemradio"]') ?? []).find(item => item.textContent.trim() === ${JSON.stringify(name)})`;
}

async function selectProfile(name) {
  const before = await evaluate("window.modelReasoningSmoke.snapshot().selection");
  const menu = await openProfileMenu();
  assert.equal(await evaluate(`Array.from(${menu}.querySelectorAll('[role="menuitemradio"]')).every(item => item.querySelector('[data-brand-icon] svg'))`), true, "each profile option shows its brand icon");
  await clickElement(profileMenuItem(menu, name));
  await waitFor(`!${menu} && document.querySelector('[data-model-profile-trigger]')?.textContent.trim() === ${JSON.stringify(name)}`);
  await evaluate('Promise.all(document.querySelector("[data-slot=popover-content]").getAnimations().map(animation => animation.finished.catch(() => {})))');
  await frames();
  assert.deepEqual(await evaluate("window.modelReasoningSmoke.snapshot().selection"), before, "browsing a profile does not change the selected model");
}

async function checkShortQuotaScroll(dialog, inactive, refresh) {
  const point = await actionablePoint(dialog, false);
  const refreshButton = `${dialog}.querySelector('button[aria-label=${JSON.stringify(refresh)}]')`;
  const refreshPoint = await actionablePoint(refreshButton, false);
  const firstModelTop = 'document.querySelector("[data-model-option]").getBoundingClientRect().top';
  const before = await evaluate(firstModelTop);
  const lastLineVisible = `(() => {
    const quota = ${dialog};
    const line = [...quota.querySelectorAll("dd")].find(item => item.textContent.trim() === ${JSON.stringify(inactive)});
    const rect = line.getBoundingClientRect();
    const bounds = quota.getBoundingClientRect();
    return rect.top >= bounds.top && rect.bottom <= Math.min(bounds.bottom, innerHeight);
  })()`;
  assert.equal(await evaluate(lastLineVisible), false, "the last quota detail starts below the visible area");
  window.webContents.sendInputEvent({ type: "mouseMove", ...point });
  await frames();
  window.webContents.sendInputEvent({ type: "mouseWheel", ...point, deltaX: 0, deltaY: -400 });
  await waitFor(`${dialog}.scrollTop > 0 && ${lastLineVisible}`);
  assert.deepEqual(await actionablePoint(refreshButton, false), refreshPoint, "the quota refresh button stays visible and in place");
  assert.equal(await evaluate(firstModelTop), before, "scrolling quota leaves the model list in place");
  await saveScreenshot("quota-short-scrolled.png");
  window.webContents.sendInputEvent({ type: "mouseWheel", ...point, deltaX: 0, deltaY: 400 });
  await waitFor(`${dialog}.scrollTop === 0`);
  console.log("PASS wheel scrolling reveals the last quota detail and returns to the top in a short window");
}

async function checkProfileTransition(name, viewportHeight) {
  const before = await evaluate(`({
    profile: document.querySelector('[data-model-profile-trigger]').textContent.trim(),
    panel: document.querySelector('[data-slot=popover-content]').getBoundingClientRect().toJSON(),
    selection: window.modelReasoningSmoke.snapshot().selection,
  })`);
  const menu = await openProfileMenu();
  const menuItem = profileMenuItem(menu, name);
  await actionablePoint(menuItem);
  const menuBefore = await evaluate(`${menu}.getBoundingClientRect().toJSON()`);
  await captureHeightTransition();
  await evaluate(`(() => {
    const menu = ${menu};
    const playState = menu.style.animationPlayState;
    // Pause the real CSS animation before the click can start its 40 ms fade.
    menu.style.animationPlayState = 'paused';
    window.captureProfileMenuExit = () => {
      window.profileMenuExitAnimation = menu.getAnimations().find(item => item.animationName === 'pudding-model-profile-menu-exit');
      return Boolean(window.profileMenuExitAnimation);
    };
    window.restoreProfileMenuPlayback = () => { menu.style.animationPlayState = playState; };
  })()`);
  try {
    await clickElement(menuItem);
    await waitFor('window.captureProfileMenuExit()');
    assert.equal(await evaluate('window.profileMenuExitAnimation.effect.getTiming().duration'), 40);
    await evaluate('window.profileMenuExitAnimation.currentTime = 20');
    await frames();
    const closing = await evaluate(`({
      profile: document.querySelector('[data-model-profile-trigger]').textContent.trim(),
      panel: document.querySelector('[data-slot=popover-content]').getBoundingClientRect().toJSON(),
      menu: ${menu}.getBoundingClientRect().toJSON(),
      opacity: Number(getComputedStyle(${menu}).opacity),
      resizing: Boolean(window.modelPickerHeightAnimation),
    })`);
    assert.equal(closing.profile, before.profile, "old profile stays visible during menu exit");
    assert.deepEqual(closing.panel, before.panel, "outer panel stays still during menu exit");
    assert.deepEqual(closing.menu, menuBefore, "menu fades without moving or scaling");
    assert.ok(closing.opacity > 0 && closing.opacity < 1);
    assert.equal(closing.resizing, false);
    await evaluate('window.profileMenuExitAnimation.finish()');
    await waitFor(`!${menu} && Boolean(window.modelPickerHeightAnimation)`);
    assert.equal(await evaluate('window.modelPickerHeightAnimation.effect.getTiming().duration'), 120);
    const start = await heightTransitionFrame(0);
    const middle = await heightTransitionFrame(0.5);
    const end = await heightTransitionFrame(1);
    assert.ok(Math.abs(start.height - before.panel.height) < 1);
    assert.ok(middle.height > Math.min(start.height, end.height) && middle.height < Math.max(start.height, end.height));
    for (const rect of [start, middle, end]) {
      assert.ok(Math.abs(rect.bottom - before.panel.bottom) < 1, "height transition stays bottom anchored");
      if (viewportHeight) assert.ok(rect.top >= 7 && rect.bottom < viewportHeight, "animated panel respects the available height");
    }
    await finishHeightTransition();
    assert.deepEqual(await evaluate('window.modelReasoningSmoke.snapshot().selection'), before.selection);
  } finally {
    await evaluate('window.restoreProfileMenuPlayback(); window.restoreModelPickerAnimate()');
  }
}

async function checkProfileIconColors() {
  const menu = await openProfileMenu();
  const appearance = (name) => evaluate(`(() => {
    const icon = (${profileMenuItem(menu, name)}).querySelector('[data-brand-icon]');
    return [...icon.querySelectorAll('svg, svg *')].map(node => {
      const style = getComputedStyle(node);
      return [style.fill, style.stroke, style.stopColor];
    });
  })()`);
  const buzzBefore = await appearance("BuzzHive smoke");
  const googleBefore = await appearance("Google smoke");
  assert.ok(buzzBefore.length && googleBefore.length, "both profile marks have painted content");
  const point = await actionablePoint(profileMenuItem(menu, "BuzzHive smoke"));
  window.webContents.sendInputEvent({ type: "mouseMove", ...point });
  await waitFor('document.activeElement?.title === "BuzzHive smoke"');
  assert.deepEqual(await appearance("BuzzHive smoke"), buzzBefore, "hover keeps the brand icon's colors");
  window.webContents.focus();
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Down" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Down" });
  await waitFor('document.activeElement?.title === "Google smoke"');
  assert.deepEqual(await appearance("Google smoke"), googleBefore, "keyboard focus keeps the brand icon's colors");
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await waitFor(`!${menu}`);
}

async function pickGoogleModel() {
  await clickSelector(catalogTrigger);
  await selectProfile("Google smoke");
  await clickSelector('[data-model-option="google-smoke:gemini-3.1-pro-preview"]');
}

async function captureHeightTransition() {
  // Capture and pause the real animation synchronously when it is created.
  // An observer on a later frame can miss the entire 200 ms transition on CI.
  await evaluate(`(() => {
    window.modelPickerHeightAnimation = null;
    const panel = document.querySelector("[data-app-floating-content]");
    const animate = panel.animate;
    panel.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (animation.effect.getKeyframes().some((frame) => frame.height != null)) {
        animation.pause();
        animation.currentTime = 0;
        window.modelPickerHeightAnimation = animation;
      }
      return animation;
    };
    window.restoreModelPickerAnimate = () => { panel.animate = animate; };
  })()`);
}

async function beginHeightTransition(selector) {
  await captureHeightTransition();
  try {
    await clickSelector(selector);
  } finally {
    await evaluate("window.restoreModelPickerAnimate()");
  }
  assert.equal(await evaluate("Boolean(window.modelPickerHeightAnimation)"), true, `${selector}: starts a height animation`);
}

async function heightTransitionFrame(progress) {
  await evaluate(`window.modelPickerHeightAnimation.currentTime = window.modelPickerHeightAnimation.effect.getTiming().duration * ${progress}`);
  await frames();
  return evaluate('document.querySelector("[data-app-floating-content]").getBoundingClientRect().toJSON()');
}

async function finishHeightTransition() {
  await evaluate("window.modelPickerHeightAnimation.finish()");
  await frames();
}

async function clickSelector(selector, options) {
  return clickElement(`document.querySelector(${JSON.stringify(selector)})`, options);
}

async function clickButton(text) {
  return clickElement(`Array.from(document.querySelectorAll("[data-app-floating-content] button")).find((button) => button.textContent.trim() === ${JSON.stringify(text)} || button.getAttribute("aria-label") === ${JSON.stringify(text)} || button.getAttribute("title") === ${JSON.stringify(text)})`);
}

async function clickElement(expression, { allowDisabled = false } = {}) {
  let point = await actionablePoint(expression, allowDisabled);
  window.webContents.sendInputEvent({ type: "mouseMove", ...point });
  // Hover may change styles. Recheck actionability without repeating a click.
  point = await actionablePoint(expression, allowDisabled);
  window.webContents.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
  window.webContents.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
  await frames();
}

function actionablePoint(expression, allowDisabled) {
  // Radix mounts content before positioning it, and the popover then animates
  // for 100 ms. DOM presence or two elapsed frames cannot establish a hit target.
  return evaluate(`(async () => {
    const deadline = Date.now() + 10_000;
    let previousElement;
    let previousBounds;
    let stableFrames = 0;
    while (Date.now() < deadline) {
      const element = ${expression};
      let reason = "missing element";
      let bounds;
      let point;
      if (element?.isConnected) {
        const rect = element.getBoundingClientRect();
        bounds = [rect.x, rect.y, rect.width, rect.height];
        point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
        const visible = element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && rect.width > 0 && rect.height > 0;
        const disabled = element.matches(":disabled") || element.getAttribute("aria-disabled") === "true" || Boolean(element.closest("[inert]"));
        const hit = document.elementFromPoint(point.x, point.y);
        const receivesPointer = hit && (element.contains(hit) || (${allowDisabled} && disabled && hit.contains(element)));
        const animatedElements = new Set(document.querySelectorAll("[data-app-floating-content]"));
        for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) animatedElements.add(ancestor);
        const moving = Array.from(animatedElements).some((target) => target.getAnimations().some((animation) =>
          (animation.pending || animation.playState === "running") && animation.effect?.getComputedTiming().endTime !== Infinity));
        reason = !visible ? "not visible"
          : disabled && !${allowDisabled} ? "disabled"
          : point.x < 0 || point.y < 0 || point.x >= innerWidth || point.y >= innerHeight ? "outside viewport"
          : !receivesPointer ? "center is covered"
          : moving ? "animation running"
          : "waiting for stable bounds";
        const unchanged = previousElement === element && previousBounds && bounds.every((value, index) => Math.abs(value - previousBounds[index]) < 0.1);
        stableFrames = visible && (!disabled || ${allowDisabled}) && receivesPointer && !moving && unchanged ? stableFrames + 1 : 0;
        if (stableFrames >= 2) {
          window.modelReasoningSmokeLastAction = { expression: ${JSON.stringify(expression)}, bounds, point, reason: "ready" };
          return point;
        }
      } else {
        stableFrames = 0;
      }
      window.modelReasoningSmokeLastAction = { expression: ${JSON.stringify(expression)}, bounds, point, reason };
      previousElement = element;
      previousBounds = bounds;
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    throw new Error("Actionability timeout: " + JSON.stringify(window.modelReasoningSmokeLastAction));
  })()`);
}

function evaluate(code) {
  return window.webContents.executeJavaScript(code);
}

function frames() {
  return evaluate("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
}

async function saveScreenshot(filename, pickerOnly = false) {
  const dir = process.env.PUDDING_REASONING_SMOKE_OUTPUT;
  if (!dir) return;
  await evaluate(`Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity).map((animation) => animation.finished.catch(() => {})))`);
  await frames();
  fs.mkdirSync(dir, { recursive: true });
  const bounds = pickerOnly ? await evaluate(`(() => {
    const menu = document.querySelector("[data-execution-actions]").getBoundingClientRect();
    const trigger = document.querySelector(".pudding-composer-model-picker").getBoundingClientRect();
    const x = Math.max(0, Math.floor(Math.min(menu.left, trigger.left)) - 12);
    const y = Math.floor(menu.top) - 4;
    return { x, y, width: Math.ceil(Math.max(menu.right, trigger.right)) - x + 12, height: Math.ceil(trigger.bottom) - y + 8 };
  })()`) : undefined;
  fs.writeFileSync(path.join(dir, filename), (await window.webContents.capturePage(bounds)).toPNG());
}

async function waitFor(expression) {
  const deadline = Date.now() + 10_000;
  do {
    if (await evaluate(expression)) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  } while (Date.now() < deadline);
  throw new Error(`Timed out during ${currentCheck}: ${expression}`);
}

async function finish(error) {
  if (finishing) return;
  finishing = true;
  clearTimeout(timeout);
  if (error) {
    console.error(error);
    if (window && !window.webContents.isDestroyed()) {
      let diagnosticTimeout;
      try {
        const diagnosticsRequest = evaluate(`(() => {
          const describe = (element) => {
            if (!element) return null;
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return { tag: element.tagName, id: element.id, text: element.textContent?.trim().slice(0, 160), label: element.getAttribute("aria-label"), state: element.getAttribute("data-state"), expanded: element.getAttribute("aria-expanded"), disabled: element.matches(":disabled"), bounds: [rect.x, rect.y, rect.width, rect.height], opacity: style.opacity, transform: style.transform };
          };
          return {
            url: location.href,
            focused: document.hasFocus(),
            activeElement: describe(document.activeElement),
            lastAction: window.modelReasoningSmokeLastAction,
            state: window.modelReasoningSmoke?.snapshot(),
            buttons: Array.from(document.querySelectorAll("button")).map(describe),
            popovers: Array.from(document.querySelectorAll("[data-app-floating-content]")).map(describe),
          };
        })()`);
        const diagnostics = await Promise.race([
          diagnosticsRequest,
          new Promise((_resolve, reject) => {
            diagnosticTimeout = setTimeout(() => reject(new Error("Smoke diagnostics timed out")), 2_000);
          }),
        ]);
        console.error("SMOKE_DIAGNOSTICS", JSON.stringify({ currentCheck, windowFocused: window.isFocused(), ...diagnostics }));
      } catch (diagnosticError) {
        console.error("Could not capture smoke diagnostics", diagnosticError);
      } finally {
        clearTimeout(diagnosticTimeout);
      }
    }
  }
  window?.destroy();
  await server?.close();
  fs.rmSync(smokeHome, { recursive: true, force: true });
  app.exit(error ? 1 : 0);
}
