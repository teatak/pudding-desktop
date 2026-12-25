const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { BrowserHost } = require("../browser-host.cjs");
const { createLocalFileBrowserOpener } = require("../local-file-browser.cjs");
const { readLocalImageForPreview } = require("../local-image-preview.cjs");
const { readLocalFileForPreview, openSystemFile } = require("../local-file-preview.cjs");
const { createLocalMedia, openProjectMedia } = require("../local-media.cjs");

function fixture(t, nativeHost = false) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pudding-file-preview-")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = path.join(home, "project");
  fs.mkdirSync(project);
  // Windows forbids '?' in filenames; query/fragment preservation is tested in the URL below.
  const inside = path.join(project, process.platform === "win32" ? "中文 #%.html" : "中文 #?%.html"), outside = path.join(home, "outside.html");
  for (const file of [inside, outside]) fs.writeFileSync(file, "<h1>fixture</h1>");
  const state = { confirmations: [], creates: 0, grants: [], tabs: [], requests: [], allowed: true, hasProject: true, rootDirs: [project] };
  const owner = { isDestroyed: () => false };
  const requestAPI = async (route, method) => {
    state.requests.push([route, method]);
    if (method === "POST") { state.creates++; return { id: `tab-${state.creates}` }; }
    if (route.endsWith("/project/tree")) return { roots: [], workspaceLinks: state.links?.[route.split("/")[2]] };
    if (route.startsWith("/sessions/")) return { projectID: state.hasProject ? "project-1" : "" };
    await state.onProjectRead?.();
    return { rootDirs: state.rootDirs };
  };
  const host = nativeHost ? new BrowserHost() : {
    listTabs: ({ sessionID }) => ({ tabs: state.tabs.filter(tab => tab.sessionID === sessionID) }),
    allowsFileURL: () => false,
    ensure: async request => {
      state.grants.push(request);
      const tab = { ...request };
      const index = state.tabs.findIndex(item => item.sessionID === tab.sessionID && item.tabID === tab.tabID);
      if (index < 0) state.tabs.push(tab); else state.tabs[index] = tab;
      return tab;
    },
  };
  if (nativeHost) {
    // Exercise the real ensure path so existing tab grants are revalidated,
    // not createTab's new-tab grant check. Only guest rendering is simulated.
    host.requestWebview = () => {};
    host.requireWebContents = async () => {};
    host.navigate = async (slot, url) => { slot.displayURL = url; };
    const ensure = host.ensure.bind(host);
    host.ensure = async request => {
      state.grants.push(request);
      return ensure(request);
    };
  }
  const confirm = async (_owner, filename) => {
    state.confirmations.push(filename);
    if (state.onConfirm) return state.onConfirm();
    return state.allowed;
  };
  const open = createLocalFileBrowserOpener({ host, requestAPI, confirm });
  const request = (file, sessionID = "session-1") => ({ sessionID, url: pathToFileURL(file).href + "?q=1#intro" });
  return { home, project, inside, outside, state, owner, open, request, host };
}

test("image preview reads only the clicked file and detects replacement while opening it", async t => {
  const { home } = fixture(t);
  const image = path.join(home, "poster.svg");
  const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  fs.writeFileSync(image, bytes);
  const selection = { path: image, resolvedPath: image };
  const result = await readLocalImageForPreview(selection);
  assert.equal(result.ok, true);
  assert.equal(result.name, "poster.svg");
  assert.equal(result.type, "image/svg+xml");
  assert.deepEqual(Buffer.from(result.bytes), bytes);
  assert.deepEqual(await readLocalImageForPreview({ ...selection, resolvedPath: path.join(home, "other.svg") }), { ok: false, reason: "denied" });
  const open = fs.promises.open;
  t.mock.method(fs.promises, "open", (...args) => {
    fs.renameSync(image, path.join(home, "previous.svg"));
    fs.writeFileSync(image, "<svg/>");
    return open(...args);
  });
  assert.deepEqual(await readLocalImageForPreview(selection), { ok: false, reason: "changed" });
});

test("a clicked relative image uses the chat's only current directory", async t => {
  const { home, project } = fixture(t);
  const selection = { path: "../poster.svg", resolvedPath: path.join(home, "poster.svg") };
  fs.writeFileSync(selection.resolvedPath, "<svg/>");
  const roots = [{ path: project }, { path: home, temporary: true }];
  assert.equal((await readLocalImageForPreview(selection, () => roots)).ok, true);
  for (const current of [[], [...roots, { path: home }], [{ path: path.join(project, "moved") }]]) {
    assert.deepEqual(await readLocalImageForPreview(selection, () => current), { ok: false, reason: "denied" });
  }
});

test("image preview rejects unavailable, unsupported and oversized files", async t => {
  const { home, outside } = fixture(t);
  const large = path.join(home, "large.png");
  fs.closeSync(fs.openSync(large, "w"));
  fs.truncateSync(large, 25 * 1024 * 1024 + 1);
  for (const [filename, reason] of [
    ["relative.png", "denied"], [path.join(home, "absent.png"), "not_found"],
    [home, "unsupported"], [outside, "unsupported"], [large, "too_large"],
  ]) {
    assert.deepEqual(await readLocalImageForPreview({ path: filename, resolvedPath: filename }), { ok: false, reason });
  }
});

test("text preview reads a clicked UTF-8 file and rejects binary, HTML, mismatched and oversized files", async t => {
  const { home, outside } = fixture(t);
  const note = path.join(home, "3.txt");
  fs.writeFileSync(note, "line 1\nline 2\n", "utf8");
  const ok = await readLocalFileForPreview({ path: note, resolvedPath: note });
  assert.deepEqual(ok, { ok: true, content: "line 1\nline 2\n", name: "3.txt" });

  assert.deepEqual(await readLocalFileForPreview({ path: note, resolvedPath: path.join(home, "other.txt") }), { ok: false, reason: "denied" });

  const binary = path.join(home, "data.bin");
  fs.writeFileSync(binary, Buffer.from([0x41, 0x00, 0x42]));
  const large = path.join(home, "large.txt");
  fs.closeSync(fs.openSync(large, "w"));
  fs.truncateSync(large, 2 * 1024 * 1024 + 1);
  for (const [filename, reason] of [
    ["relative.txt", "denied"],
    [path.join(home, "absent.txt"), "not_found"],
    [home, "unsupported"],
    [outside, "unsupported"],
    [binary, "unsupported"],
    [large, "too_large"],
  ]) {
    const file = [binary, large].includes(filename) ? { file: { path: filename, size: fs.statSync(filename).size } } : {};
    assert.deepEqual(await readLocalFileForPreview({ path: filename, resolvedPath: filename }), { ok: false, reason, ...file });
  }
});

test("a media link grants one seekable file until its preview closes", async t => {
  const { project, home } = fixture(t);
  const filename = path.join(home, "movie #1.MP4");
  const file = fs.openSync(filename, "w");
  const offset = 30 * 1024 * 1024;
  fs.writeSync(file, Buffer.from("tail"), 0, 4, offset);
  fs.closeSync(file);
  const media = createLocalMedia();
  const clicked = { path: "../movie #1.MP4", resolvedPath: filename };
  const tree = () => ({ roots: [{ path: project }] });
  assert.deepEqual(await readLocalFileForPreview({ ...clicked, resolvedPath: path.join(home, "other.mp4") }, tree, media),
    { ok: false, reason: "denied" });
  const preview = await readLocalFileForPreview(clicked, tree, media);
  assert.equal(preview.ok, true);
  assert.equal(preview.file.size, offset + 4);
  const { src } = preview.file;
  assert.ok(!src.includes(home));
  const read = range => media.handle(new Request(src, { headers: { Range: range } }));
  const res = read("bytes=" + offset + "-");
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("Content-Type"), "video/mp4");
  assert.equal(res.headers.get("Content-Range"), `bytes ${offset}-${offset+3}/${offset+4}`);
  assert.equal(await res.text(), "tail");
  assert.equal(await read("bytes=-2").text(), "il");
  assert.equal(await read(`bytes=${offset}-${offset+1}`).text(), "ta");
  assert.equal(read("bytes=99999999-").status, 416);
  assert.equal(media.handle(new Request(src + "/extra")).status, 404);
  media.remove(src);
  assert.equal(read("bytes=0-").status, 404);
});

test("project playback uses only Core's current root and resolved media entry", async t => {
  const { home, project } = fixture(t);
  const media = createLocalMedia();
  const request = { sessionID: "s", rootID: "r", path: "film #1.MP4" };
  const root = { id: "r", path: project };
  let roots = [root];
  let entry = { rootID: "r", path: "resolved.mp4", type: "file" };
  const open = () => openProjectMedia(request, async route => {
    if (route === "/sessions/s/project/tree") return { roots };
    const url = new URL(route, "http://localhost");
    assert.equal(url.pathname, "/sessions/s/project/entry");
    assert.equal(url.searchParams.get("rootID"), "r");
    assert.equal(url.searchParams.get("path"), request.path);
    return entry;
  }, media);
  fs.writeFileSync(path.join(project, entry.path), "authorized");
  const { src } = await open();
  assert.equal(new URL(src).protocol, "pudding-media:");
  assert.equal(await media.handle(new Request(src)).text(), "authorized");
  media.remove(src);
  roots = [];
  assert.deepEqual(await open(), { reason: "denied" });
  roots = [root];
  entry.path = "readme.txt";
  fs.writeFileSync(path.join(project, entry.path), "other");
  assert.deepEqual(await open(), { reason: "unsupported" });
  entry.path = "escape.mp4";
  const outside = path.join(home, "outside.mp4");
  fs.writeFileSync(outside, "outside");
  fs.symlinkSync(outside, path.join(project, entry.path));
  assert.deepEqual(await open(), { reason: "denied" });
});

test("installer links return only file information and OS opening targets a regular local file", async t => {
  const { home } = fixture(t);
  const file = path.join(home, "Setup.dmg");
  fs.writeFileSync(file, "fixture");
  const preview = await readLocalFileForPreview({ path: file, resolvedPath: file });
  assert.deepEqual(preview, { ok: true, file: { path: file, size: 7 } });
  const opened = [];
  const shell = { openPath: async target => { opened.push(target); return ""; } };
  for (const target of [home, "Setup.dmg", file + ".missing", "file:///Setup.dmg", "//server/share/Setup.dmg"]) {
    assert.equal(await openSystemFile(target, shell), false);
  }
  assert.deepEqual(opened, []);
  assert.equal(await openSystemFile(file, shell), true);
  assert.deepEqual(opened, [file]);
  assert.equal(await openSystemFile(file, { openPath: async () => "no associated app" }), false);
});

test("old chat links open only the moved file, keep URL parameters and still require confirmation", async t => {
  const f = fixture(t);
  f.state.hasProject = false;
  const old = path.join(f.home, "temp", ".code", "session-1");
  const root = path.join(f.home, "workspaces", "session-1");
  const name = "中文 #.html";
  const folder = path.join(root, "Recovered Code");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name), "saved");
  const links = { root, previousPaths: { [old]: "Recovered Code" } };
  f.state.links = { "session-1": links };
  const previous = path.join(old, name);
  assert.deepEqual(await f.open(f.owner, f.request(previous, "other")), { ok: false, reason: "not_found" });
  assert.equal((await f.open(f.owner, f.request(previous))).ok, true);
  const moved = path.join(folder, name);
  assert.deepEqual(f.state.confirmations, [moved]);
  assert.equal(f.state.grants[0].url, f.request(moved).url);
  assert.deepEqual(f.state.grants[0].fileRoot, { file: moved });

  const blank = { sessionID: "session-1", tabID: "blank", url: "about:blank" };
  f.state.tabs.push(blank);
  const reopened = await f.open(f.owner, { ...f.request(previous), tabID: blank.tabID, fromStartPage: true });
  assert.equal(reopened.tab.tabID, f.state.tabs[0].tabID, "the old link selects the tab for the moved file");
  assert.deepEqual(f.state.tabs[1], blank);
  assert.deepEqual(f.state.confirmations, [moved], "switching tabs requires no new file grant");
  assert.equal(f.state.grants.length, 1);

  const note = path.join(old, "note.txt");
  fs.writeFileSync(path.join(folder, "note.txt"), "saved note");
  const clicked = { path: note, resolvedPath: note };
  const getTree = async () => ({ roots: [], workspaceLinks: links });
  const result = await readLocalFileForPreview(clicked, getTree);
  assert.equal(result.content, "saved note");
  assert.deepEqual(await readLocalFileForPreview({ ...clicked, resolvedPath: moved }, getTree),
    { ok: false, reason: "denied" });
});

test("project file opens without warning, keeps URL encoding/query/hash and reuses the live tab", async t => {
  const f = fixture(t), req = f.request(f.inside);
  assert.equal((await f.open(f.owner, req)).ok, true);
  assert.deepEqual(f.state.confirmations, []);
  assert.equal(f.state.grants[0].fileRoot, f.project);
  assert.equal(f.state.grants[0].url, req.url);
  assert.equal((await f.open(f.owner, req)).ok, true);
  assert.equal(f.state.creates, 1);
});

test("cancel never creates a tab; renderer-supplied approval cannot bypass confirmation", async t => {
  const f = fixture(t); f.state.allowed = false;
  const result = await f.open(f.owner, { ...f.request(f.outside), confirmed: true, fileRoot: f.home, _fileAuthorized: true });
  assert.deepEqual(result, { ok: false, cancelled: true });
  assert.deepEqual(f.state.confirmations, [f.outside]);
  assert.equal(f.state.creates, 0);
  assert.deepEqual(f.state.grants, []);
});

test("a native load failure after file validation returns its existing error page", async t => {
  const f = fixture(t), req = { ...f.request(f.inside), tabID: "current" };
  f.state.tabs = [{ ...req, url: "about:blank" }];
  const failed = { ...req, loadError: { code: "ERR_FILE_NOT_FOUND", description: "file removed during navigation" } };
  f.host.ensure = async () => {
    f.state.tabs = [failed];
    throw new Error("browser navigation failed: net::ERR_FILE_NOT_FOUND");
  };
  assert.deepEqual(await f.open(f.owner, req), { ok: false, reason: "failed", tab: failed });
  assert.equal(f.state.creates, 0);
});

test("a stale file error cannot silence a different failure after validation", async t => {
  const f = fixture(t), req = { ...f.request(f.inside), tabID: "current" };
  f.state.tabs = [{ ...req, loadError: { code: "ERR_FILE_NOT_FOUND", description: "old error" } }];
  f.host.ensure = async () => { throw new Error("browser webview target not found"); };
  assert.deepEqual(await f.open(f.owner, req), { ok: false, reason: "failed" });
});

test("outside confirmation grants exactly the file; close, new session and projectless preview prompt again", async t => {
  const f = fixture(t), req = f.request(f.outside);
  await f.open(f.owner, req);
  assert.deepEqual(f.state.grants[0].fileRoot, { file: f.outside });
  await f.open(f.owner, req);
  assert.equal(f.state.confirmations.length, 1);
  f.state.tabs = [];
  await f.open(f.owner, req);
  assert.equal(f.state.confirmations.length, 2);
  f.state.hasProject = false;
  await f.open(f.owner, f.request(f.inside, "other-session"));
  assert.equal(f.state.confirmations.length, 3);
  assert.equal(f.state.grants.at(-1).sessionID, "other-session");
  assert.ok(f.state.requests.every(([, method]) => !method || method === "POST"));
  assert.ok(f.state.requests.every(([route, method]) => !method || route.endsWith("/browser/tabs")));
});

test("symlink escaping project warns for the canonical file, and changing its target during confirmation aborts", async t => {
  const f = fixture(t), link = path.join(f.project, "link.html");
  fs.symlinkSync(f.outside, link);
  f.state.onConfirm = () => { fs.unlinkSync(link); fs.symlinkSync(f.inside, link); return true; };
  assert.deepEqual(await f.open(f.owner, f.request(link)), { ok: false, reason: "changed" });
  assert.deepEqual(f.state.confirmations, [f.outside]);
  assert.equal(f.state.creates, 0);
});

test("concurrent clicks share one pending confirmation, but do not retain permission afterward", async t => {
  const f = fixture(t); let complete;
  f.state.onConfirm = () => new Promise(resolve => { complete = resolve; });
  const first = f.open(f.owner, f.request(f.outside));
  const second = f.open(f.owner, f.request(f.outside));
  while (!complete) await new Promise(resolve => setImmediate(resolve));
  complete(true);
  assert.deepEqual(await first, await second);
  assert.equal(f.state.confirmations.length, 1);
  assert.equal(f.state.creates, 1);
});

test("invalid, remote, missing and non-file destinations never prompt or create a tab", async t => {
  const f = fixture(t);
  for (const url of ["https://example.com", "file:relative", "file://remote/tmp/a", "file:////remote/a", "file:///tmp/a%2Fb", "file:///tmp/a%5Cb", "file:///tmp/%00", "file:///tmp/a#%00", "file:///tmp/%XX", pathToFileURL(f.home).href, pathToFileURL(path.join(f.home, "missing")).href]) {
    assert.equal((await f.open(f.owner, { sessionID: "session-1", url })).ok, false, url);
  }
  assert.equal(f.state.creates, 0);
  assert.deepEqual(f.state.confirmations, []);
});

test("a destroyed owner does not open the file after confirmation", async t => {
  const f = fixture(t);
  f.state.onConfirm = () => { f.owner.isDestroyed = () => true; return true; };
  assert.deepEqual(await f.open(f.owner, f.request(f.outside)), { ok: false, cancelled: true });
  assert.equal(f.state.creates, 0);
});

test("address navigation uses the requested tab even when another tab has the same URL", async t => {
  const f = fixture(t), req = { ...f.request(f.inside), tabID: "current" };
  f.state.tabs = [
    { sessionID: req.sessionID, tabID: "current", url: "about:blank" },
    { sessionID: req.sessionID, tabID: "other", url: req.url },
  ];
  const result = await f.open(f.owner, req);
  assert.equal(result.ok, true);
  assert.equal(result.tab.tabID, "current");
  assert.equal(f.state.creates, 0);
  assert.equal(f.state.tabs.length, 2);
  assert.equal(f.state.grants[0].fileRoot, f.project);
  assert.deepEqual(f.state.confirmations, []);
});

test("outside address navigation preserves the original tab on cancel, then opens in place on confirmation", async t => {
  const f = fixture(t), req = { ...f.request(f.outside), tabID: "current" };
  const original = { sessionID: req.sessionID, tabID: "current", url: "https://example.com/" };
  f.state.tabs = [original]; f.state.allowed = false;
  assert.deepEqual(await f.open(f.owner, req), { ok: false, cancelled: true });
  assert.deepEqual(f.state.tabs, [original]);
  assert.equal(f.state.grants.length, 0);
  f.state.allowed = true;
  const result = await f.open(f.owner, req);
  assert.equal(result.tab.tabID, "current");
  assert.equal(result.tab.url, req.url);
  assert.deepEqual(f.state.grants[0].fileRoot, { file: f.outside });
  assert.equal(f.state.creates, 0);
  assert.equal(f.state.tabs.length, 1);
});

test("missing, foreign or closed target tabs are not created or resurrected by local navigation", async t => {
  const f = fixture(t), req = { ...f.request(f.outside), tabID: "current" };
  f.state.tabs = [{ sessionID: "other-session", tabID: "current", url: "about:blank" }];
  assert.deepEqual(await f.open(f.owner, req), { ok: false, reason: "tab_not_found" });
  assert.deepEqual(f.state.confirmations, []);
  f.state.tabs = [{ sessionID: req.sessionID, tabID: "current", url: "about:blank" }];
  f.state.onConfirm = () => { f.state.tabs = []; return true; };
  assert.deepEqual(await f.open(f.owner, req), { ok: false, reason: "tab_not_found" });
  assert.equal(f.state.creates, 0);
  assert.equal(f.state.grants.length, 0);
});

test("failed local navigation never releases the existing tab", async t => {
  const f = fixture(t), req = { ...f.request(f.inside), tabID: "current" };
  f.state.tabs = [{ sessionID: req.sessionID, tabID: "current", url: "about:blank" }];
  f.host.ensure = async () => { throw new Error("navigation failed"); };
  assert.equal((await f.open(f.owner, req)).ok, false);
  assert.equal(f.state.creates, 0);
  assert.equal(f.state.tabs.length, 1);
  assert.ok(f.state.requests.every(([, method]) => !method));
});

test("a missing address records a native error entry without approval or a new tab", async t => {
  const f = fixture(t);
  const req = { ...f.request(path.join(f.home, "missing.html")), tabID: "current" };
  const tab = { sessionID: req.sessionID, tabID: req.tabID, url: req.url, canGoBack: true };
  f.host.showNavigationError = async (request, error) => {
    assert.deepEqual(request, req);
    assert.equal(error.code, "ERR_FILE_NOT_FOUND");
    return tab;
  };
  assert.deepEqual(await f.open(f.owner, req), { ok: false, reason: "not_found", tab });
  assert.equal(f.state.creates, 0);
  assert.deepEqual(f.state.grants, []);
  assert.deepEqual(f.state.confirmations, []);
});

test("simultaneous navigation of two tabs is not merged into one target", async t => {
  const f = fixture(t), req = f.request(f.inside);
  f.state.tabs = ["a", "b"].map(tabID => ({ sessionID: req.sessionID, tabID, url: "about:blank" }));
  const results = await Promise.all(["a", "b"].map(tabID => f.open(f.owner, { ...req, tabID })));
  assert.deepEqual(results.map(result => result.tab.tabID), ["a", "b"]);
  assert.equal(f.state.creates, 0);
});

test("a tab reuses its native file grant across query, fragment and website navigation", async t => {
  const f = fixture(t, true), req = { ...f.request(f.outside), tabID: "current" };
  f.host.createTab({ ...req, url: "about:blank" });
  const url = pathToFileURL(f.outside).href;
  for (const suffix of ["", "#intro", "?q=2#intro"]) {
    const result = await f.open(f.owner, { ...req, url: url + suffix });
    assert.equal(result.ok, true);
    assert.equal(result.tab.url, url + suffix);
  }
  f.host.createTab({ ...req, url: "https://example.com/" });
  assert.equal((await f.open(f.owner, req)).ok, true);
  assert.equal(f.state.confirmations.length, 1);
  assert.equal(f.host.getSlot(req).fileRoots.length, 1, "reuse does not add duplicate grants");
});

test("native grant reuse cannot authorize siblings, other tabs or sessions, or a reopened tab", async t => {
  const f = fixture(t, true), req = { ...f.request(f.outside), tabID: "current" };
  f.host.createTab({ ...req, url: "about:blank" });
  await f.open(f.owner, req);
  const sibling = path.join(f.home, "sibling.html");
  fs.writeFileSync(sibling, "sibling");
  f.state.allowed = false;
  assert.deepEqual(await f.open(f.owner, { ...req, url: pathToFileURL(sibling).href }), { ok: false, cancelled: true });
  for (const next of [{ ...req, tabID: "other" }, { ...req, sessionID: "other-session" }]) {
    f.host.createTab({ ...next, url: "about:blank" });
    assert.deepEqual(await f.open(f.owner, next), { ok: false, cancelled: true });
  }
  await f.host.closeTab(req);
  f.host.createTab({ ...req, url: "about:blank" });
  assert.deepEqual(await f.open(f.owner, req), { ok: false, cancelled: true });
  assert.equal(f.state.confirmations.length, 5);
});

test("a grant revoked during revalidation is not silently restored by reuse", async t => {
  const f = fixture(t, true), req = { ...f.request(f.outside), tabID: "current" };
  f.host.createTab({ ...req, url: "about:blank" });
  await f.open(f.owner, req);
  f.host.createTab({ ...req, url: "https://example.com/" });
  let reads = 0;
  f.state.onProjectRead = async () => {
    if (++reads === 2) await f.host.revokeFileAccess({ sessionID: req.sessionID });
  };
  assert.equal((await f.open(f.owner, req)).ok, false);
  assert.equal(f.host.getSlot(req).fileRoots.length, 0);
  assert.equal(f.state.confirmations.length, 1);
  f.state.onProjectRead = undefined;
  assert.equal((await f.open(f.owner, req)).ok, true);
  assert.equal(f.state.confirmations.length, 2);
});

test("missing or non-directory project roots do not hide a file in a later valid root", async t => {
  const f = fixture(t);
  for (const invalid of [path.join(f.home, "removed"), path.join(f.outside, "not-a-directory"), f.inside]) {
    f.state.rootDirs = [invalid, f.project];
    f.state.tabs = [];
    const result = await f.open(f.owner, f.request(f.inside));
    assert.equal(result.ok, true, invalid);
    assert.equal(f.state.grants.at(-1).fileRoot, f.project);
  }
  assert.deepEqual(f.state.confirmations, []);
});

test("all project roots missing still requires outside confirmation; a missing target stays not_found", async t => {
  const f = fixture(t);
  f.state.rootDirs = [path.join(f.home, "removed")];
  f.state.allowed = false;
  assert.deepEqual(await f.open(f.owner, f.request(f.inside)), { ok: false, cancelled: true });
  assert.deepEqual(f.state.confirmations, [f.inside]);
  assert.deepEqual(await f.open(f.owner, f.request(path.join(f.project, "missing.html"))), { ok: false, reason: "not_found" });
  assert.equal(f.state.confirmations.length, 1);
});

test("project root permission errors remain denied rather than being ignored", async t => {
  const f = fixture(t), promises = require("node:fs/promises");
  const realpath = promises.realpath;
  t.mock.method(promises, "realpath", async (...args) => {
    if (args[0] === f.project) throw Object.assign(new Error("denied"), { code: "EACCES" });
    return realpath(...args);
  });
  assert.deepEqual(await f.open(f.owner, f.request(f.inside)), { ok: false, reason: "denied" });
  assert.deepEqual(f.state.confirmations, []);
  assert.equal(f.state.creates, 0);
});
