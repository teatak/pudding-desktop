const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

// Real settings, installation, compilation and storage; catalogs are local fixtures.
module.exports = async ({
  api,
  js,
  waitFor,
  click,
  clickText,
  check,
  screenshot,
}) => {
  const q = JSON.stringify,
    hash = (s) => createHash("sha256").update(s).digest("hex");
  const widgetURL =
    "https://teatak.github.io/pudding-hub/widgets/registry.json";
  const pluginURL = await js(
    "import('/src/lib/pluginCatalog.ts').then(m=>m.OFFICIAL_PLUGIN_REGISTRY)",
  );
  const id = "test/hub/widgets/preview-test",
    onlyID = "test/hub/widgets/preview-only";
  const files = {},
    requires = { protocolVersion: 24, sdkVersion: "1" };
  const makeRelease = (widgetID, version, preview = false) => {
    const source = {
      "widget.json": q({
        schemaVersion: 1,
        sdkVersion: "1",
        entry: "src/App.tsx",
        sources: {},
        operations: {},
      }),
      "src/App.tsx": `export default function App(){return <p>Preview acceptance ${version}</p>}`,
    };
    const pkg = {
      kind: "pudding.widget.source-package",
      schemaVersion: 2,
      id: widgetID,
      version,
      ...(preview ? { preview: true, channel: "preview" } : {}),
      title: { en: "Preview fixture" },
      description: { en: "Fixture" },
      requires,
      source: { files: source },
      fileHashes: Object.fromEntries(
        Object.entries(source).map(([file, text]) => [file, hash(text)]),
      ),
    };
    const url = `https://catalog-preview.test/${widgetID.split("/").pop()}/${version}.json`;
    files[url] = q(pkg);
    return {
      version,
      package: url,
      packageHash: hash(files[url]),
      requires,
      ...(preview ? { preview: true, channel: "preview" } : {}),
    };
  };
  const stable = makeRelease(id, "1.0.0"),
    preview = makeRelease(id, "1.1.0-preview.1", true),
    newerPreview = makeRelease(id, "1.1.0-preview.2", true);
  const registry = {
    kind: "pudding.widget.registry",
    schemaVersion: 2,
    name: "acceptance",
    title: { en: "Acceptance" },
    items: [
      {
        id,
        title: { en: "Preview widget fixture" },
        description: { en: "Preview acceptance" },
        releases: [newerPreview, preview, stable],
      },
      {
        id: onlyID,
        title: { en: "Preview-only widget" },
        description: { en: "Preview only" },
        releases: [makeRelease(onlyID, "1.0.0-preview.1", true)],
      },
    ],
  };
  files[pluginURL] = q({
    kind: "pudding.plugin.registry",
    schema_version: 1,
    items: [
      {
        id: "test/preview-fixture",
        name: "preview-fixture",
        title: "Preview plugin fixture",
        releases: [
          {
            version: "1.0.0-preview.1",
            preview: true,
            channel: "preview",
            package: "./preview-plugin.json",
          },
        ],
      },
    ],
  });
  const inject = () =>
    js(
      `(()=>{const base=window.__previewFetchBase ||= window.fetch.bind(window);const files=${q({ ...files, [widgetURL]: q(registry) })};window.fetch=(input,options)=>typeof input==='string'&&files[input]?Promise.resolve(new Response(files[input],{headers:{'content-type':'application/json'}})):base(input,options)})()`,
    );
  await inject();
  const navigate = (search) =>
    js(
      `import('/src/main.tsx').then(async({router})=>{await router.options.context.queryClient.invalidateQueries();await router.navigate({to:'/',search:${q(search)}})})`,
    );
  const advanced = () => navigate({ view: "settings", section: "advanced" });
  const library = () => navigate({ view: "studio", widgetLibrary: "browse" });
  const card = `[data-hub-widget="${id}"]`;
  const setting = async (kind, value) => {
    const selector = `#pudding-show-preview-${kind}-versions`,
      key = `show_${kind}_preview_versions`;
    await waitFor(
      () =>
        js(
          `!!document.querySelector(${q(selector)})&&!document.querySelector(${q(selector)}).disabled`,
        ),
      "enabled " + kind + " preview switch",
    );
    if (
      (await js(
        `document.querySelector(${q(selector)}).getAttribute('aria-checked')`,
      )) !== String(value)
    )
      await click(selector);
    await waitFor(
      async () => (await api("/settings")).settings[key] === String(value),
      "saved " + kind + " preview preference",
    );
    await waitFor(
      () =>
        js(
          `document.querySelector(${q(selector)}).getAttribute('aria-checked')===${q(String(value))}`,
        ),
      "switch reflects saved " + kind + " preference",
    );
  };
  const initial = (await api("/settings")).settings;
  assert.equal(initial.show_plugin_preview_versions, "false");
  assert.equal(initial.show_widget_preview_versions, "false");
  await library();
  await waitFor(
    () => js(`!!document.querySelector(${q(card)})`),
    "stable widget catalog",
  );
  assert.equal(
    await js(`!!document.querySelector('[data-hub-widget="${onlyID}"]')`),
    false,
  );
  assert.equal(
    await js(
      `document.querySelector(${q(card)}).textContent.includes('preview.')`,
    ),
    false,
  );
  await waitFor(
    () =>
      js(
        `!!document.querySelector(${q(card + " [data-hub-install]")})&&!document.querySelector(${q(card + " [data-hub-install]")}).disabled`,
      ),
    "stable install action ready",
  );
  await click(card + " [data-hub-install]");
  let item;
  await waitFor(async () => {
    item = (await api("/studio/items")).items.find(
      (i) => i.origin?.packageID === id,
    );
    return !!item?.activeRevision;
  }, "stable widget installed and compiled");
  assert.equal(item.origin.version, "1.0.0");
  assert.notEqual(item.origin.preview, true);
  const tasks = [{ id: "legacy", title: "Keep existing data", done: true }];
  await api(`/studio/items/${item.id}/data`, "PUT", {
    revisionHash: item.activeRevision,
    expectedVersion: 0,
    data: { tasks },
  });
  await advanced();
  await setting("plugin", true);
  assert.equal(
    (await api("/settings")).settings.show_widget_preview_versions,
    "false",
  );
  await navigate({ view: "plugins" });
  await waitFor(
    () => js("document.body.textContent.includes('Preview plugin fixture')"),
    "plugin previews appear after the real setting saves",
  );
  assert.equal(
    await js("document.body.textContent.includes('保存失败')"),
    false,
  );
  check(
    "Plugin preview toggle saves the canonical key through the real daemon and exposes preview catalog entries independently of widgets",
  );
  await advanced();
  await setting("widget", true);
  for (const [locale, label] of [
    ["en", "Show widget preview versions"],
    ["zh-TW", "顯示小組件預覽版"],
    ["zh-CN", "显示小组件预览版"],
  ]) {
    await js(`import('/src/i18n/index.ts').then(m=>m.setLocale(${q(locale)}))`);
    await waitFor(
      () => js(`document.body.textContent.includes(${q(label)})`),
      "preview setting translation " + locale,
    );
    await screenshot("preview-settings-" + locale);
  }
  await library();
  await waitFor(
    () =>
      js(
        `!!document.querySelector('[data-hub-widget="${onlyID}"]')&&!!document.querySelector(${q(card + " [data-widget-release]")})`,
      ),
    "opt-in preview widget catalog",
  );
  assert.ok(
    (await js(`document.querySelector(${q(card)}).textContent`)).includes(
      "1.1.0-preview.2",
    ),
  );
  await click(card + " [data-widget-release]");
  await clickText("v1.1.0-preview.1 · 预览", '[role="option"]');
  await waitFor(
    () =>
      js(
        `document.querySelector(${q(card + " [data-widget-release]")}).textContent.includes('1.1.0-preview.1')`,
      ),
    "explicit preview release selection",
  );
  await screenshot("preview-widget-catalog");
  await click(card + " [data-hub-update]");
  await waitFor(async () => {
    item = await api(`/studio/items/${item.id}`);
    return (
      item.origin.version === preview.version &&
      item.activeRevision === item.headRevision
    );
  }, "selected preview upgraded and activated");
  assert.equal(item.origin.preview, true);
  assert.deepEqual(
    (await api(`/studio/items/${item.id}/data`)).data.tasks,
    tasks,
  );
  check(
    "Widget preview versions are opt-in, clearly marked and selectable; upgrading preserves the existing item and stored data",
  );
  await advanced();
  await setting("plugin", false);
  await setting("widget", false);
  await js("location.reload()");
  await waitFor(
    () =>
      js("!!document.querySelector('#pudding-show-preview-widget-versions')"),
    "settings restored after renderer reload",
  );
  for (const kind of ["plugin", "widget"])
    assert.equal(
      await js(
        `document.querySelector('#pudding-show-preview-${kind}-versions').getAttribute('aria-checked')`,
      ),
      "false",
    );
  await inject();
  await library();
  await waitFor(
    () => js(`!!document.querySelector(${q(card)})`),
    "stable catalog restored",
  );
  assert.equal(
    await js(`!!document.querySelector('[data-hub-widget="${onlyID}"]')`),
    false,
  );
  assert.equal(
    await js(`!!document.querySelector(${q(card + " [data-hub-update]")})`),
    false,
  );
  assert.ok(
    (await js(`document.querySelector(${q(card)}).textContent`)).includes(
      preview.version,
    ),
  );
  await navigate({ view: "studio", widgetLibrary: "installed" });
  await waitFor(
    () =>
      js(
        `document.querySelector('[data-hub-installed="${item.id}"]')?.textContent.includes('预览')`,
      ),
    "installed preview retains its marker after opting out",
  );
  assert.equal(
    (await api(`/studio/items/${item.id}`)).origin.version,
    preview.version,
  );
  assert.deepEqual(
    (await api(`/studio/items/${item.id}/data`)).data.tasks,
    tasks,
  );
  await navigate({ view: "plugins" });
  await waitFor(
    () => js("!!document.querySelector('[data-plugins-catalog]')"),
    "plugin catalog restored",
  );
  await click('[data-plugins-catalog]');
  await waitFor(
    () => js("document.querySelector('[data-plugins-catalog]')?.dataset.state === 'active'"),
    "catalog tab active",
  );
  assert.equal(
    await js("document.body.textContent.includes('Preview plugin fixture')"),
    false,
  );
  check(
    "Both preferences survive reload; opting out hides preview-only entries but retains the installed preview, its label and data without downgrading",
  );
  registry.items[0].releases.unshift(makeRelease(id, "2.0.0"));
  await inject();
  await library();
  await waitFor(
    () => js(`!!document.querySelector(${q(card + " [data-hub-update]")})`),
    "newer stable release offered",
  );
  await click(card + " [data-hub-update]");
  await waitFor(async () => {
    item = await api(`/studio/items/${item.id}`);
    return (
      item.origin.version === "2.0.0" &&
      item.activeRevision === item.headRevision
    );
  }, "preview returns to a newer stable release");
  assert.notEqual(item.origin.preview, true);
  assert.deepEqual(
    (await api(`/studio/items/${item.id}/data`)).data.tasks,
    tasks,
  );
  await screenshot("preview-returned-to-stable");
  check(
    "A later stable release replaces the installed preview, clears the preview marker and preserves widget data",
  );
};
