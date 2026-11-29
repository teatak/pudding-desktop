import test from "node:test";
import assert from "node:assert/strict";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const {
  compatibleWidgetRelease,
  installableWidgetEntries,
  availableWidgetUpdate,
  hasWidgetUpdate,
  widgetUpdateIDs,
  widgetRegistryReleases,
  widgetPackageURL,
  fetchWidgetText,
  fetchWidgetRegistry,
  fetchWidgetPackage,
} = await server.ssrLoadModule("/src/studio/widgetCatalogClient.ts");
const { widgetRegistry } = await server.ssrLoadModule("/contracts/widget.ts");
test.after(() => server.close());
test("browse entries require an installable release while retaining compatible older versions and preview choice", () => {
  const stable = {
    version: "1.0.0", package: "./stable.json", packageHash: "a".repeat(64),
    requires: { protocolVersion: 18, sdkVersion: "1" },
  };
  const future = { ...stable, version: "2.0.0", requires: { ...stable.requires, protocolVersion: 999 } };
  const preview = { ...stable, version: "1.1.0-preview.1", preview: true };
  const entries = [
    { id: "future-protocol", releases: [future] },
    { id: "future-sdk", releases: [{ ...future, requires: { ...stable.requires, sdkVersion: "2" } }] },
    { id: "older-compatible", releases: [future, stable] },
    { id: "preview-only", releases: [preview] },
    { id: "empty", releases: [] },
  ];
  assert.deepEqual(installableWidgetEntries(entries).map(item => item.id), ["older-compatible"]);
  assert.deepEqual(installableWidgetEntries(entries, true).map(item => item.id), ["older-compatible", "preview-only"]);
  assert.equal(compatibleWidgetRelease(entries[2]).version, stable.version);
  assert.equal(entries.length, 5, "browse filtering preserves the original catalog for installed items");
  const installed = { origin: { version: "1.0.0", sourceHash: "a" }, headRevision: "a", activeRevision: "a" };
  assert.equal(availableWidgetUpdate(entries[0], installed, true), undefined);
  assert.equal(installed.origin.version, "1.0.0");
});
test("widget registry selects a compatible source release, never an old HTML or future SDK release", () => {
  const base = {
    version: "2.0.0",
    package: "./release.json",
    packageHash: "a".repeat(64),
    requires: { protocolVersion: 18, sdkVersion: "1" },
  };
  const item = {
    releases: [
      {
        ...base,
        version: "3.0.0",
        requires: { protocolVersion: 999, sdkVersion: "1" },
      },
      {
        ...base,
        version: "4.0.0",
        requires: { protocolVersion: 18, sdkVersion: "2" },
      },
      {
        ...base,
        version: "1.0.0",
        requires: { protocolVersion: 17, sdkVersion: "1" },
      },
      base,
    ],
  };
  assert.equal(compatibleWidgetRelease(item).version, "2.0.0");
  assert.equal(
    compatibleWidgetRelease({ releases: item.releases.slice(0, 3) }),
    undefined,
  );
  assert.equal(
    widgetRegistry.safeParse({
      kind: "pudding.widget.registry",
      schema_version: 1,
      items: [],
    }).success,
    false,
  );
});
test("widget preview releases use the plugin selection rules and remain opt-in", () => {
  const stable = {
    version: "1.0.0",
    package: "./stable.json",
    packageHash: "a".repeat(64),
    requires: { protocolVersion: 24, sdkVersion: "1" },
  };
  const preview = {
    ...stable,
    version: "1.1.0-preview.1",
    preview: true,
    channel: "preview",
  };
  const newest = { ...preview, version: "1.1.0-preview.2" };
  const incompatible = {
    ...preview,
    version: "9.0.0-preview.1",
    requires: { ...stable.requires, protocolVersion: 999 },
  };
  const item = { releases: [preview, stable, newest, incompatible] };
  assert.equal(compatibleWidgetRelease(item).version, stable.version);
  assert.equal(compatibleWidgetRelease(item, true).version, newest.version);
  assert.deepEqual(
    widgetRegistryReleases(item).map((r) => r.version),
    [stable.version],
  );
  assert.deepEqual(
    widgetRegistryReleases(item, true).map((r) => r.version),
    [newest.version, preview.version, stable.version],
  );
  assert.equal(compatibleWidgetRelease({ releases: [preview] }), undefined);
  assert.equal(
    compatibleWidgetRelease({ releases: [preview] }, true).version,
    preview.version,
  );
  assert.equal(
    compatibleWidgetRelease(item, false, { version: newest.version }).version,
    stable.version,
  );
  assert.equal(
    compatibleWidgetRelease(
      { releases: [{ ...stable, version: "2.0.0" }, newest] },
      true,
    ).version,
    "2.0.0",
  );
  assert.equal(
    compatibleWidgetRelease({ releases: [stable, newest] }, true, {
      version: "2.0.0",
    }).version,
    stable.version,
  );
  assert.equal(
    compatibleWidgetRelease({ releases: [stable, newest] }, true, {
      version: newest.version,
    }).version,
    newest.version,
  );
  const registry = {
    kind: "pudding.widget.registry",
    schemaVersion: 2,
    name: "test",
    title: { en: "Test" },
    items: [
      {
        id: "test/hub/widgets/todo",
        title: { en: "Todo" },
        description: { en: "List" },
        releases: [preview, stable],
      },
    ],
  };
  assert.equal(widgetRegistry.safeParse(registry).success, true);
  assert.equal(
    widgetRegistry.safeParse({
      ...registry,
      items: [
        { ...registry.items[0], releases: [{ ...preview, preview: "true" }] },
      ],
    }).success,
    false,
  );
});

test("catalog URLs reject local files, credentials and active schemes", () => {
  assert.equal(
    widgetPackageURL("./x.json", "https://hub.test/widgets/registry.json"),
    "https://hub.test/widgets/x.json",
  );
  for (const url of [
    "file:///tmp/x",
    "javascript:alert(1)",
    "https://fixture-user:fixture-secret@hub.test/x",
    "http://hub.test/x",
  ])
    assert.throws(() => widgetPackageURL(url, "https://hub.test/catalog"));
});
test("downloads enforce actual response bytes, even without content-length", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("0123456789");
    await assert.rejects(
      fetchWidgetText("https://hub.test/x", 5),
      /size limit/,
    );
    assert.equal(await fetchWidgetText("https://hub.test/x", 10), "0123456789");
  } finally {
    globalThis.fetch = original;
  }
});

test("third-party packages resolve relative to their own catalog, never the official one", async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  try {
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      return new Response(
        JSON.stringify({
          kind: "pudding.widget.registry",
          schemaVersion: 2,
          name: "external",
          title: { en: "External" },
          items: [],
        }),
      );
    };
    const registry = await fetchWidgetRegistry(
      "https://third.test/library/registry.json",
    );
    assert.equal(registry.name, "external");
    await fetchWidgetPackage(
      { package: "./release/pkg.json" },
      "https://third.test/library/registry.json",
    );
    assert.deepEqual(urls, [
      "https://third.test/library/registry.json",
      "https://third.test/library/release/pkg.json",
    ]);
  } finally {
    globalThis.fetch = original;
  }
});

test("registry artwork survives parsing and Studio renders it as an image", async () => {
  const icon =
    "data:image/svg+xml;base64," +
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"/>',
    ).toString("base64");
  const registry = {
    kind: "pudding.widget.registry",
    schemaVersion: 2,
    name: "test",
    title: {},
    items: [
      {
        id: "test/hub/widgets/game",
        title: { en: "Game" },
        description: {},
        icon,
        releases: [],
      },
    ],
  };
  assert.equal(widgetRegistry.parse(registry).items[0].icon, icon);
  const { StudioItemIcon } = await server.ssrLoadModule(
    "/src/components/studio/StudioItemIcon.tsx",
  );
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const markup = renderToStaticMarkup(createElement(StudioItemIcon, { icon }));
  assert.ok(markup.includes("<img"));
  assert.ok(markup.includes(icon));
  assert.ok(!markup.includes("<svg"));
  const structured = { svg: icon, color: { dark: "#FFFFFF" }, background: { light: "#2563EB" } };
  const structuredRegistry = { ...registry, items: [{ ...registry.items[0], icon: structured }] };
  assert.deepEqual(widgetRegistry.parse(structuredRegistry).items[0].icon, structured);
  const mono = renderToStaticMarkup(createElement(StudioItemIcon, { icon: structured }));
  assert.ok(mono.includes("mask-image"), "single-color SVG uses an image mask");
  assert.ok(!mono.includes("<svg"), "external SVG never becomes inline DOM");
  assert.ok(mono.includes("#FFFFFF") && mono.includes("#2563EB"), "one-sided theme colors reach the tile");
  const fullColor = renderToStaticMarkup(createElement(StudioItemIcon, { icon: { svg: icon } }));
  assert.ok(fullColor.includes("<img") && !fullColor.includes("mask-image"), "svg-only object retains the artwork's original colors");
  for (const invalid of [{ ...structured, svg: "https://bad.test/icon.svg" }, { ...structured, color: { light: "url(https://bad.test)" } }]) {
    assert.equal(widgetRegistry.safeParse({ ...registry, items: [{ ...registry.items[0], icon: invalid }] }).success, false);
  }

  for (const invalid of [
    "https://host/icon.svg",
    "javascript:alert(1)",
    "data:text/html;base64,PHN2Zz4=",
    "data:image/svg+xml;base64,???",
  ]) {
    registry.items[0].icon = invalid;
    assert.equal(widgetRegistry.safeParse(registry).success, false);
  }
});

test("preview downgrade is only permitted between different previews of the same base version", async () => {
  const { isAllowedPluginDowngrade } = await server.ssrLoadModule("/src/lib/pluginVersions.ts");
  assert.equal(
    isAllowedPluginDowngrade(
      { version: "1.0.0-preview.5", preview: true },
      { version: "1.0.0-preview.4", preview: true },
    ),
    true,
  );
  assert.equal(
    isAllowedPluginDowngrade(
      { version: "1.0.0", preview: false },
      { version: "0.9.0", preview: false },
    ),
    false,
  );
  assert.equal(
    isAllowedPluginDowngrade(
      { version: "1.0.0", preview: false },
      { version: "1.0.0-preview.5", preview: true },
    ),
    false,
  );
  assert.equal(
    isAllowedPluginDowngrade(
      { version: "1.0.0-preview.5", preview: true },
      { version: "0.9.0-preview.1", preview: true },
    ),
    false,
  );
});

test("catalog chooses a supported SDK minor without offering a newer minor or another major", () => {
  const release = (version: string, sdkVersion: string) => ({ version, package: './widget.json', packageHash: 'a'.repeat(64), requires: { protocolVersion: 24, sdkVersion } });
  const item = { id:'test/hub/widgets/sample',title:{en:'Sample'},description:{},releases:[release('1.4.0','2.0.0'),release('1.3.0','1.99.0'),release('1.2.0','1.1.0'),release('1.1.0','1.0.0'),release('1.0.0','1')] };
  assert.equal(compatibleWidgetRelease(item)?.version,'1.2.0');
});

test("automatic updates preserve sources, copies, edits, compatibility and preview preferences", async () => {
  const sourceHash = "a".repeat(64);
  const installed = { origin: { version: "1.0.0", sourceHash, copy: false }, headRevision: sourceHash, activeRevision: sourceHash };
  const stable = { version: "1.1.0", package: "./stable.json", packageHash: "b".repeat(64), requires: { protocolVersion: 24, sdkVersion: "1" } };
  const preview = { ...stable, version: "1.2.0-preview.1", preview: true, channel: "preview" };
  const entry = { releases: [preview, stable] };
  assert.equal(availableWidgetUpdate(entry, installed)?.release.version, stable.version);
  assert.equal(availableWidgetUpdate(entry, installed, true)?.release.version, preview.version);
  assert.equal(availableWidgetUpdate(entry, { ...installed, origin: { ...installed.origin, copy: true } }), undefined);
  assert.equal(availableWidgetUpdate(entry, { ...installed, headRevision: "local-edits" })?.modified, true);
  assert.equal(availableWidgetUpdate({ releases: [{ ...stable, requires: { ...stable.requires, sdkVersion: "99" } }] }, installed), undefined);
  assert.equal(availableWidgetUpdate(entry, { ...installed, origin: { ...installed.origin, version: "2.0.0" } }), undefined);
  const sameVersion = { ...installed, origin: { ...installed.origin, version: stable.version } };
  assert.equal(availableWidgetUpdate(entry, sameVersion), undefined);
  assert.equal(availableWidgetUpdate(entry, { ...sameVersion, activeRevision: "previous-active" })?.release.version, stable.version);
  assert.equal(hasWidgetUpdate(entry, installed), true);
  assert.equal(hasWidgetUpdate(entry, { ...installed, headRevision: "local-edits" }), false);
  assert.equal(hasWidgetUpdate(entry, sameVersion), false);
});

test("update dots use the matching source and disappear after all eligible items are updated", () => {
  const url = "https://third.test/catalog.json", sourceHash = "a".repeat(64);
  const release = { version: "2.0.0", package: "./release.json", packageHash: "b".repeat(64), requires: {protocolVersion:24,sdkVersion:"1"} };
  const item = { id:"one",kind:"widget",headRevision:sourceHash,activeRevision:sourceHash,
    origin:{registryURL:url,packageID:"example",version:"1.0.0",sourceHash,copy:false} };
  const catalog = {url:"https://THIRD.test:443/catalog.json",items:[{id:"example",releases:[release]}]};
  assert.deepEqual([...widgetUpdateIDs([item], [catalog])], [item.id]);
  assert.equal(widgetUpdateIDs([item], [{...catalog,url:"https://other.test/catalog.json"}]).size,0);
  const preview = {...release,version:"2.0.0-preview.1",preview:true};
  assert.equal(widgetUpdateIDs([item],[{...catalog,items:[{id:"example",releases:[preview]}]}]).size,0);
  assert.equal(widgetUpdateIDs([item],[{...catalog,items:[{id:"example",releases:[preview]}]}],true).size,1);
  assert.equal(widgetUpdateIDs([{...item,origin:{...item.origin,copy:true}}],[catalog]).size,0);
  assert.equal(widgetUpdateIDs([{...item,origin:{...item.origin,version:release.version}}],[catalog]).size,0);
});
