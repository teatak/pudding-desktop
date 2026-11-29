const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");
const { readCandidate } = require("../../scripts/release-candidate.cjs");
const { ensureCandidateTag } = require("../../scripts/release-gate.cjs");
const { createCandidateDraft, main: draftMain } = require("../../scripts/release-draft.cjs");
const { expectedAssetNames, sha256File, buildVersionManifest, buildReleaseBody, readReleaseNotes } = require("../../scripts/release-metadata.cjs");
const {resolveUpdateTestConfig} = require('../../scripts/run-update-test.cjs');
const { main } = require("../../scripts/release-local.cjs");

function fixture(t, version = "1.2.3", channel = "stable") {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pudding-candidate-test-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const repo = path.join(directory, "source");
  const remote = path.join(directory, "remote.git");
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "--initial-branch=main");
  git("config", "user.name", "Release Test");
  git("config", "user.email", "release-test@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgsign", "false");
  const writeJSON = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
  writeJSON(path.join(repo, "package.json"), { version });
  writeJSON(path.join(repo, "package-lock.json"), { version, packages: { "": { version } } });
  const core = "a".repeat(40);
  writeJSON(path.join(repo, "core.lock.json"), { commit: core });
  const report = path.join(repo, "docs", "archive", "releases");
  fs.mkdirSync(report, { recursive: true });
  fs.writeFileSync(path.join(report, `release-report-${version}.md`), "## Release Notes 草案\n\n### Fixed\n\n- Test fix.\n");
  git("add", ".");
  git("commit", "-m", "candidate");
  const source = { desktop: git("rev-parse", "HEAD"), core, version, channel };
  git("init", "--bare", remote);
  git("remote", "add", "origin", remote);
  git("push", "-u", "origin", "main");
  const request = { id: "candidate-test", source, architectures: ["x64", "arm64"] };
  const artifactsDirectory = path.join(directory, "build", "mac", "artifacts");
  fs.mkdirSync(artifactsDirectory, { recursive: true });
  const artifacts = expectedAssetNames(`v${version}`, channel).map(name => {
    const file = path.join(artifactsDirectory, name);
    fs.writeFileSync(file, `verified bytes for ${name}`);
    return { path: name, size: fs.statSync(file).size, sha256: sha256File(file) };
  });
  const receipt = {
    formatVersion: 1, request,
    results: [
      { platform: "mac", status: "passed", result: { formatVersion: 1, request: structuredClone(request), status: "passed", artifacts } },
      { platform: "windows", status: "failed", error: "VM unavailable" },
    ],
  };
  const file = path.join(directory, "build", "build-result.json");
  const save = () => writeJSON(file, receipt);
  save();
  return { repo, git, source, receipt, file, save, artifactsDirectory, read: () => readCandidate(file, repo) };
}

test("candidate promotion reuses exact source and assets even if Windows failed or HEAD advanced", t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.repo, "report.txt"), "later acceptance notes");
  f.git("add", ".");
  f.git("commit", "-m", "report only");
  const candidate = f.read();
  assert.deepEqual(candidate.source, f.source);
  assert.notEqual(candidate.source.desktop, f.git("rev-parse", "HEAD"));
  assert.equal(candidate.assets.length, 9);
  assert.ok(candidate.assets.every(asset => asset.filePath.startsWith(f.artifactsDirectory + path.sep)));
});

test("preview candidates carry their own version and update channel", t => {
  const f = fixture(t, "1.2.4-beta.1", "preview");
  assert.equal(f.read().tag, "v1.2.4-beta.1");
  assert.ok(f.read().assets.some(asset => asset.name === "beta-mac.yml"));
});

test("candidate validation rejects incomplete, mismatched and failed receipts", t => {
  const f = fixture(t);
  const original = structuredClone(f.receipt);
  const mutations = [
    r => { r.formatVersion = 2; },
    r => { r.request.source.desktop = "HEAD"; },
    r => { r.request.source.core = "b".repeat(40); },
    r => { r.request.source.version = "1.2.4"; },
    r => { r.request.source.channel = "preview"; },
    r => { r.results = []; },
    r => { r.results.push(r.results[0]); },
    r => { r.results[0].status = "failed"; },
    r => { r.results[0].result.status = "failed"; },
    r => { r.results[0].result.request.id = "other-job"; },
    r => { r.results[0].result.artifacts.pop(); },
    r => { r.results[0].result.artifacts[0] = r.results[0].result.artifacts[1]; },
    r => { r.results[0].result.artifacts[0].path = "../outside.zip"; },
    r => { r.results[0].result.artifacts[0].size = 0; },
    r => { r.results[0].result.artifacts[0].sha256 = "invalid"; },
  ];
  for (const mutate of mutations) {
    const receipt = structuredClone(original);
    mutate(receipt);
    fs.writeFileSync(f.file, JSON.stringify(receipt));
    assert.throws(f.read, undefined, String(mutate));
  }
});

test("modified, missing and symlinked artifacts cannot be promoted", t => {
  const f = fixture(t);
  const asset = f.receipt.results[0].result.artifacts[0];
  const file = path.join(f.artifactsDirectory, asset.path);
  const bytes = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.alloc(bytes.length, 120));
  assert.throws(f.read, /checksum mismatch/);
  fs.unlinkSync(file);
  assert.throws(f.read, /ENOENT/);
  if (process.platform !== "win32") {
    fs.symlinkSync(path.join(f.artifactsDirectory, f.receipt.results[0].result.artifacts[1].path), file);
    assert.throws(f.read, /regular file/);
    fs.unlinkSync(file);
  }
  fs.writeFileSync(file, bytes);
  assert.doesNotThrow(f.read);
});

test("source tags identify the receipt commit, are pushed once, and survive retries", t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.repo, "report.txt"), "report");
  f.git("add", ".");
  f.git("commit", "-m", "report");
  f.git("push");
  ensureCandidateTag(f.repo, f.source);
  const tag = `v${f.source.version}`;
  const tagObject = f.git("rev-parse", tag);
  assert.equal(f.git("cat-file", "-t", tag), "tag");
  assert.equal(f.git("rev-list", "-n", "1", tag), f.source.desktop);
  ensureCandidateTag(f.repo, f.source);
  assert.equal(f.git("rev-parse", tag), tagObject);
  f.git("tag", "-d", tag);
  assert.doesNotThrow(() => ensureCandidateTag(f.repo, f.source));
  assert.match(f.git("ls-remote", "--tags", "origin", `refs/tags/${tag}^{}`), new RegExp(f.source.desktop));
});

test("source tagging rejects dirty, unpushed, unrelated or conflicting candidates", t => {
  const f = fixture(t);
  const source = f.source;
  fs.writeFileSync(path.join(f.repo, "next.txt"), "next");
  assert.throws(() => ensureCandidateTag(f.repo, source), /clean worktree/);
  f.git("add", ".");
  f.git("commit", "-m", "next");
  assert.throws(() => ensureCandidateTag(f.repo, source), /must be pushed/);
  f.git("push");
  assert.throws(() => ensureCandidateTag(f.repo, { ...source, desktop: "c".repeat(40) }), /merge-base/);
  const tag = `v${source.version}`;
  f.git("tag", "--annotate", tag, "--message", "wrong source");
  assert.throws(() => ensureCandidateTag(f.repo, source), /local.*immutable/);
  f.git("push", "origin", tag);
  f.git("tag", "-d", tag);
  assert.throws(() => ensureCandidateTag(f.repo, source), /remote.*immutable/);
});

test("publishing rejects old workflow modes and requires an explicit build receipt", async () => {
  for (const argv of [["resume"], ["upload"], ["--plan", "extra"]]) {
    await assert.rejects(main(argv, {}), /usage/);
  }
  await assert.rejects(main([], {}), /BUILD_RESULT is required/);
  await assert.rejects(main([], { PUDDING_APP_VERSION: "1.2.4" }), /version overrides/);
});

test("draft promotion resumes completed assets without rebuilding or uploading again", async t => {
  const f = fixture(t);
  const candidate = f.read();
  const remoteAssets = candidate.assets.map(asset => ({ name: asset.name, size: asset.size, digest: `sha256:${asset.sha256}`, state: "uploaded" }));
  const release = { id: 1, tag_name: candidate.tag, name: candidate.tag, draft: true, assets: remoteAssets };
  let manifest;
  const writes = [];
  t.mock.method(global, "fetch", async (url, options) => {
    const endpoint = new URL(url).pathname;
    const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });
    if (options.method !== "GET") writes.push(endpoint);
    if (endpoint.includes("/git/ref/tags/")) return reply(404, {});
    if (endpoint.endsWith("/releases") || endpoint.endsWith("/releases/1")) {
      if (options.method === "PATCH") Object.assign(release, JSON.parse(options.body));
      return reply(200, endpoint.endsWith("/releases") ? [release] : release);
    }
    if (endpoint.includes("/contents/")) {
      if (options.method === "GET") return reply(manifest ? 200 : 404, manifest ? { content: manifest } : {});
      manifest = JSON.parse(options.body).content;
      return reply(200, { commit: { sha: "manifest-commit" } });
    }
    if (endpoint.endsWith("/commits")) return reply(200, [{ sha: "manifest-commit" }]);
    throw new Error(`unexpected request: ${options.method} ${url}`);
  });
  // No gh executable is needed: all assets already exist and match the receipt.
  await createCandidateDraft(candidate, { GH_TOKEN: "test", PATH: "" }, f.repo);
  await createCandidateDraft(candidate, { GH_TOKEN: "test", PATH: "" }, f.repo);
  assert.equal(writes.filter(endpoint => endpoint.includes("/contents/")).length, 1);
  const metadata = JSON.parse(Buffer.from(manifest, "base64").toString());
  assert.equal(metadata.source.commit, f.source.desktop);
  assert.equal(metadata.core.commit, f.source.core);
  assert.equal(release.draft, true);
  assert.equal(f.git("status", "--porcelain"), "");
});

test("published tags and mismatched completed uploads fail before source tagging", async t => {
  const f = fixture(t);
  const candidate = f.read();
  let publicTag = true;
  const writes = [];
  t.mock.method(global, "fetch", async (url, options) => {
    if (options.method !== "GET") writes.push(url);
    const tagRequest = url.includes("/git/ref/tags/");
    const status = tagRequest && !publicTag ? 404 : 200;
    return { status, ok: status === 200, json: async () => tagRequest ? {} : [
      { tag_name: candidate.tag, draft: true, assets: [{ name: candidate.assets[0].name, size: 1, state: "uploaded", digest: "sha256:wrong" }] },
    ] };
  });
  await assert.rejects(createCandidateDraft(candidate, { GH_TOKEN: "test" }, f.repo), /public tag.*immutable/);
  publicTag = false;
  await assert.rejects(createCandidateDraft(candidate, { GH_TOKEN: "test" }, f.repo), /refusing to replace/);
  assert.equal(f.git("tag", "--list"), "");
  assert.equal(writes.length, 0);
});

for (const [version, channel] of [['1.2.3','stable'], ['1.2.4-beta.1','preview']]) {
  test(`${channel} finalization checks receipt, remote manifest, source tag and asset digests before publication`, async t => {
    const f = fixture(t, version, channel);
    const candidate = f.read();
    ensureCandidateTag(f.repo, candidate.source);
    const manifestCommit = 'b'.repeat(40);
    const manifest = buildVersionManifest({tag:candidate.tag, channel, sourceCommit:f.source.desktop,
      core:{commit:f.source.core}, assets:candidate.assets, releaseNotes:readReleaseNotes(f.repo, candidate.tag)});
    const draft = {id:42, tag_name:candidate.tag, name:candidate.tag, body:buildReleaseBody(manifest.releaseNotes),
      draft:true, prerelease:channel === 'preview', target_commitish:manifestCommit,
      assets:candidate.assets.map(asset => ({name:asset.name, size:asset.size, digest:`sha256:${asset.sha256}`, state:'uploaded'}))};
    let release, remoteManifest, publicTag, published, requests, losePublishResponse;
    const reset = () => {
      release = structuredClone(draft); remoteManifest = structuredClone(manifest);
      publicTag = null; published = false; requests = []; losePublishResponse = false;
    };
    t.mock.method(global, 'fetch', async (url, options) => {
      requests.push({url, method:options.method});
      const reply = (status, value) => ({ok:status < 400, status, json:async () => value});
      const endpoint = new URL(url);
      if (endpoint.pathname.endsWith('/releases')) return reply(200, [release]);
      if (endpoint.pathname.includes('/contents/')) {
        assert.equal(endpoint.searchParams.get('ref'), manifestCommit);
        return reply(200, {content:Buffer.from(JSON.stringify(remoteManifest)).toString('base64')});
      }
      if (endpoint.pathname.includes('/git/ref/tags/')) {
        return publicTag ? reply(200, {object:{type:'commit', sha:publicTag}}) : reply(404, {});
      }
      if (endpoint.pathname.endsWith('/releases/42') && options.method === 'PATCH') {
        assert.deepEqual(JSON.parse(options.body), {draft:false, prerelease:channel === 'preview', make_latest:channel === 'stable' ? 'true' : 'false'});
        assert.ok(requests.some(request => request.url.includes('/contents/')));
        assert.ok(requests.some(request => request.url.includes('/git/ref/tags/')));
        published = true; publicTag = manifestCommit;
        release.draft = false;
        if (losePublishResponse) throw new Error('simulated lost publish response');
        return reply(200, release);
      }
      throw new Error(`unexpected request: ${options.method} ${url}`);
    });
    const run = (command = 'publish') => draftMain([command], {BUILD_RESULT:f.file, GH_TOKEN:'test-only'}, f.repo);
    for (const mutate of [
      () => { for (const asset of release.assets) asset.size = 1; },
      () => { release.assets[0].digest = 'sha256:'+'0'.repeat(64); },
      () => { release.assets.push({...release.assets[0]}); },
      () => { remoteManifest.source.commit = 'c'.repeat(40); },
      () => { remoteManifest.core.commit = 'c'.repeat(40); },
      () => { remoteManifest.assets[0].sha256 = 'c'.repeat(64); },
      () => { remoteManifest.channel = 'wrong'; },
      () => { remoteManifest.releaseNotes = 'wrong'; },
      () => { release.target_commitish = 'main'; },
      () => { publicTag = 'c'.repeat(40); },
      () => { release.tag_name = 'untagged-placeholder'; },
    ]) {
      reset(); mutate();
      await assert.rejects(run());
      assert.equal(published, false, String(mutate));
      assert.ok(requests.every(request => request.method === 'GET'), String(mutate));
    }
    reset();
    f.git('push', 'origin', `:refs/tags/${candidate.tag}`);
    await assert.rejects(run(), /remote source tag/);
    assert.ok(requests.every(request => request.method === 'GET'));
    f.git('push', 'origin', `refs/tags/${candidate.tag}`);
    reset();
    await run('status');
    assert.equal(published, false);
    assert.ok(requests.every(request => request.method === 'GET'));
    reset();
    await run();
    assert.equal(published, true);
    assert.equal(requests.filter(request => request.method === 'PATCH').length, 1);
    // Publication is irreversible: retries confirm the existing bytes and tag
    // without changing assets, prerelease or the global latest pointer again.
    requests = [];
    await run('status');
    await run();
    assert.ok(requests.every(request => request.method === 'GET'));
    reset();
    losePublishResponse = true;
    await assert.rejects(run(), /lost publish response/);
    assert.equal(release.draft, false);
    requests = [];
    await run('status');
    await run();
    assert.ok(requests.every(request => request.method === 'GET'));
    for (const mutate of [
      () => { publicTag = null; },
      () => { publicTag = 'c'.repeat(40); },
      () => { release.assets[0].digest = 'sha256:'+'0'.repeat(64); },
      () => { remoteManifest.core.commit = 'c'.repeat(40); },
    ]) {
      reset(); release.draft = false; publicTag = manifestCommit; mutate();
      await assert.rejects(run('status'));
      await assert.rejects(run());
      assert.ok(requests.every(request => request.method === 'GET'));
    }
  });

  test(`${channel} update acceptance derives artifacts, version and channel only from the receipt`, t => {
    const f = fixture(t, version, channel);
    const app = path.join(path.dirname(f.file), 'old-app', 'Pudding.app', 'Contents', 'MacOS', 'Pudding');
    fs.mkdirSync(path.dirname(app), {recursive:true});
    fs.writeFileSync(app, 'test-only, never executed');
    const env = {BUILD_RESULT:f.file, PUDDING_UPDATE_TEST_APP:app};
    // An advanced checkout must not select its own version or dist/release.
    fs.writeFileSync(path.join(f.repo, 'package.json'), JSON.stringify({version:'9.9.9'}));
    const config = resolveUpdateTestConfig(env, f.repo);
    assert.equal(config.expectedVersion, version);
    assert.equal(config.releaseChannel.channel, channel);
    assert.equal(config.root, f.artifactsDirectory);
    assert.equal(config.port, 0);
    assert.throws(() => resolveUpdateTestConfig({...env, PUDDING_APP_VERSION:'9.9.9'}, f.repo), /version overrides/);
    assert.throws(() => resolveUpdateTestConfig({...env, PUDDING_RELEASE_CHANNEL:'wrong'}, f.repo), /channel differs/);
    assert.throws(() => resolveUpdateTestConfig({BUILD_RESULT:f.file}, f.repo), /temporary directory/);
    // The checkout itself may live under /tmp in an isolated build. Use the
    // installed Node executable to exercise refusal outside temporary roots.
    assert.throws(() => resolveUpdateTestConfig({...env, PUDDING_UPDATE_TEST_APP:process.execPath}, f.repo), /temporary app copy/);
    fs.writeFileSync(path.join(f.artifactsDirectory, config.releaseChannel.updateInfoFile), 'tampered');
    assert.throws(() => resolveUpdateTestConfig(env, f.repo), /artifact (size|checksum) mismatch/);
  });
}

test('finalization cannot bypass the receipt with a tag or current package version', async () => {
  await assert.rejects(draftMain(['publish'], {}), /BUILD_RESULT is required/);
  await assert.rejects(draftMain(['publish', 'v1.2.3'], {}), /usage/);
});
