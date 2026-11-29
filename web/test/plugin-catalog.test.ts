import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const { fetchPluginRegistry, fetchPluginPackage, fetchPluginText, pluginPackageURL, pluginCatalogKey, pluginSourceMatches, pluginCatalogByInstalledID, pluginRegistryIconURL, availablePluginUpdate } = await server.ssrLoadModule("/src/lib/pluginCatalog.ts");
const { normalizePluginSourceURL } = await server.ssrLoadModule("/src/lib/pluginSources.ts");
const { comparePluginSidebarEntries } = await server.ssrLoadModule("/src/components/PluginIdentity.tsx");
const third = "https://third.test/library/registry.json";
const other = "https://other.test/plugins/registry.json";
const item = { id: "external/example", name: "example", version: "1.0.0", package: "./releases/1/package.json", sourceURL: third, icon: { svg: "./icon.svg" } };
const pkg = JSON.stringify({ kind: "pudding.plugin.package", schema_version: 1, plugin: { id: "example", version: "1.0.0" }, files: [] });
const sha = createHash("sha256").update(pkg).digest("hex");

test("installed sidebar entries follow localized display names, including numeric names", () => {
  const entries = [
    { plugin: { id: "first", source: "installed", name: "A" }, name: "工具 10" },
    { plugin: { id: "last", source: "installed", name: "Z" }, name: "工具 2" },
    { plugin: { id: "middle", source: "installed", name: "M" }, name: "工具 1" },
  ];
  assert.deepEqual(entries.sort((a, b) => comparePluginSidebarEntries(a, b, "zh-CN")).map(entry => entry.plugin.id), ["middle", "last", "first"]);
  const localized = [
    { plugin: { id: "b", source: "installed" }, name: "Zebra" },
    { plugin: { id: "a", source: "installed" }, name: "Äpfel" },
  ];
  assert.equal([...localized].sort((a, b) => comparePluginSidebarEntries(a, b, "de"))[0].plugin.id, "a");
  assert.equal([...localized].sort((a, b) => comparePluginSidebarEntries(a, b, "sv"))[0].plugin.id, "b");
});

test("builtin sidebar entries have stable functional order across languages and historical IDs", () => {
  const entries = ["unknown", "widget-interaction", "subagent", "plugin-authoring", "sheet-authoring", "page-authoring", "studio", "capture", "computer-use", "web", "browser"]
    .map(id => ({ plugin: { id, source: "builtin" }, name: id }));
  const expected = ["browser", "web", "computer-use", "capture", "studio", "page-authoring", "sheet-authoring", "plugin-authoring", "subagent", "widget-interaction", "unknown"];
  for (const locale of ["en", "zh-CN", "ja"]) {
    assert.deepEqual([...entries].sort((a, b) => comparePluginSidebarEntries(a, b, locale)).map(entry => entry.plugin.id), expected);
  }
});

test("plugin update indicators share compatibility, preview and source rules with update actions", () => {
  const installed = { id:"example",source:"installed",sourceURL:third,version:"1.0.0" };
  const stable = {version:"2.0.0",package:"./2.json"};
  const preview = {version:"3.0.0-preview.1",package:"./3.json",preview:true};
  const entry = {...item,releases:[preview,stable]};
  assert.equal(availablePluginUpdate(entry,installed).version,stable.version);
  assert.equal(availablePluginUpdate(entry,installed,true).version,preview.version);
  assert.equal(availablePluginUpdate({...entry,sourceURL:other},installed),undefined);
  assert.equal(availablePluginUpdate(entry,{...installed,version:preview.version}),undefined);
  assert.equal(availablePluginUpdate({...item,package:undefined,releases:[{...stable,requires:{pudding_plugin:"99.0.0"}}]},installed),undefined);
});

test("plugin sources normalize HTTPS URLs and reject credentials, fragments and local schemes", () => {
  assert.equal(normalizePluginSourceURL(" https://THIRD.test:443/library/registry.json "), third);
  for (const url of ["http://host/x", "file:///tmp/x", "https://fixture-user:fixture-pass@host/x", "https://host/x#foo", "javascript:alert(1)"]) {
    assert.throws(() => normalizePluginSourceURL(url));
    assert.throws(() => pluginPackageURL(url, third));
  }
  assert.equal(pluginPackageURL("./a.json", third), "https://third.test/library/a.json");
  assert.match(pluginRegistryIconURL(item, third), /^https:\/\/third.test\/library\/icon.svg/);
  assert.equal(pluginRegistryIconURL({ icon: { svg: "javascript:alert(1)" } }, third), undefined);
});

test("catalog entries, details and installed metadata stay scoped to their source", () => {
  const duplicate = { ...item, sourceURL: other, title: "Wrong library" };
  assert.notEqual(pluginCatalogKey(item), pluginCatalogKey(duplicate));
  const installed = { id: "example", sourceURL: third };
  assert.equal(pluginSourceMatches(installed, duplicate), false);
  assert.equal(pluginSourceMatches({ ...installed, sourceURL: "https://THIRD.test:443/library/registry.json" }, item), true);
  assert.equal(pluginCatalogByInstalledID([duplicate, item], [installed]).get("example"), item);
  assert.equal(pluginCatalogByInstalledID([duplicate], [installed]).get("example"), undefined);
  assert.equal(pluginSourceMatches({ id: "example" }, item), false);
});

test("third-party downloads use their own source, omit credentials, verify hash and package identity", async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  try {
    globalThis.fetch = async (url, options) => {
      urls.push(String(url));
      assert.equal(options?.credentials, "omit");
      assert.equal(options?.redirect, "error");
      return new Response(String(url) === third ? JSON.stringify({ items: [{ ...item, sourceURL: other }] }) : pkg);
    };
    const registry = await fetchPluginRegistry(third);
    assert.equal(registry.items[0].sourceURL, third);
    assert.equal(await fetchPluginPackage(registry.items[0], third, { ...item, package_sha256: sha }), pkg);
    assert.deepEqual(urls, [third, `https://third.test/library/releases/1/package.json?v=${sha}`]);
    await assert.rejects(fetchPluginPackage(item, third, { ...item, package_sha256: "a".repeat(64) }), /hash mismatch/);
    await assert.rejects(fetchPluginPackage({ ...item, name: "wrong" }, third), /identity mismatch/);
    await assert.rejects(fetchPluginPackage(item, third, { ...item, version: "2.0.0" }), /identity mismatch/);
  } finally { globalThis.fetch = original; }
});

test("invalid, duplicate-ID and oversized catalogs fail before a source is saved", async () => {
  const original = globalThis.fetch;
  try {
    for (const registry of [{}, { items: [item, item] }, { kind: "pudding.widget.registry", items: [] }, { items: [{ ...item, title: [] }] }]) {
      globalThis.fetch = async () => new Response(JSON.stringify(registry));
      await assert.rejects(fetchPluginRegistry(third));
    }
    globalThis.fetch = async () => new Response("0123456789");
    await assert.rejects(fetchPluginText(third, 9), /size limit/);
    assert.equal(await fetchPluginText(third, 10), "0123456789");
    globalThis.fetch = async () => new Response("missing", { status: 404 });
    await assert.rejects(fetchPluginRegistry(third), /404/);
  } finally { globalThis.fetch = original; }
});

test("Plugin API checks filter both release arrays and top-level fallback entries", async () => {
  const { normalizedPluginRegistryReleases, pluginRegistryDefaultRelease } = await server.ssrLoadModule('/src/lib/pluginCatalog.ts');
  const release = (version: string, api: string) => ({version,package:'./package.json',requires:{pudding_plugin:api}});
  const entry={id:'test/sample',name:'sample',...release('2.0.0','2.0.0'),releases:[release('2.0.0','2.0.0'),release('1.4.0','1.99.0'),release('1.3.0','1.1.0'),release('1.2.0','^1.0.0')]};
  assert.deepEqual(normalizedPluginRegistryReleases(entry).map((r: {version:string})=>r.version),['1.3.0','1.2.0']);
  assert.equal(pluginRegistryDefaultRelease(entry,true).version,'1.3.0');
  assert.equal(pluginRegistryDefaultRelease({...entry,releases:[]},true),undefined);
});

test("versioned plugin downloads reject catalog/package API mismatches and preserve official source identity", async () => {
  const { OFFICIAL_PLUGIN_CATALOG, OFFICIAL_PLUGIN_REGISTRY } = await server.ssrLoadModule('/src/lib/pluginCatalog.ts');
  const original=globalThis.fetch;
  const entry={id:'test/sample',name:'sample',version:'1.0.0',package:'./sample.json',requires:{pudding_plugin:'1.1.0'}};
  try {
    globalThis.fetch=async(url)=>new Response(JSON.stringify(String(url).includes('/index.json') ? {kind:'pudding.hub.index',schemaVersion:1,sources:[{id:'teatak/pudding-hub',title:{en:'Pudding'},repository:'https://github.com/teatak/pudding-hub',catalogs:[{type:'plugin',schemaVersion:2,url:OFFICIAL_PLUGIN_CATALOG}]}]} : {kind:'pudding.plugin.registry',schema_version:2,items:[entry]}));
    const registry=await fetchPluginRegistry(OFFICIAL_PLUGIN_CATALOG);
    assert.equal(registry.items[0].sourceURL,OFFICIAL_PLUGIN_REGISTRY);
    for (const api of ['2.0.0','1.0.0',undefined]) {
      globalThis.fetch=async()=>new Response(JSON.stringify({kind:'pudding.plugin.package',schema_version:2,plugin:{id:'sample',version:'1.0.0',api_version:api},files:[]}));
      await assert.rejects(fetchPluginPackage(entry,third), /plugin_api_incompatible|requirements differ/);
    }
    globalThis.fetch=async()=>new Response(JSON.stringify({kind:'pudding.plugin.package',schema_version:2,plugin:{id:'sample',version:'1.0.0',api_version:'1.1.0'},files:[]}));
    await fetchPluginPackage(entry,third);
  } finally {globalThis.fetch=original;}
});
