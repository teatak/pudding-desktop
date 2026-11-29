#!/usr/bin/env node

const { spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const path = require("node:path");

const { ensureCandidateTag } = require("./release-gate.cjs");
const { readCandidateFromEnv } = require("./release-candidate.cjs");
const {
  buildReleaseBody,
  buildVersionManifest,
  expectedAssetNames,
  readReleaseNotes,
  serializeVersionManifest,
  versionManifestPath,
} = require("./release-metadata.cjs");

const repository = "teatak/pudding";
const root = path.resolve(__dirname, "..");

if (require.main === module) {
  main(process.argv.slice(2), process.env).catch((error) => {
    console.error(`Release draft command failed: ${error.message}`);
    process.exitCode = 1;
  });
}

async function main(argv, env, projectRoot = root) {
  const [command] = argv;
  if (argv.length !== 1 || (command !== "status" && command !== "publish")) {
    throw new Error("usage: BUILD_RESULT=path/to/build-result.json node scripts/release-draft.cjs <status|publish>");
  }

  const candidate = readCandidateFromEnv(env, projectRoot);
  const {tag, channel} = candidate;
  const expectedManifest = candidateManifest(candidate, projectRoot);
  const releaseBody = buildReleaseBody(expectedManifest.releaseNotes);
  const token = resolveGitHubToken(env);
  const releases = await githubRequest("GET", `/repos/${repository}/releases?per_page=100`, token);
  const matching = releases.filter(
    (candidate) => candidate.tag_name === tag || isRecoverableDraft(candidate, tag),
  );
  if (matching.length > 1) {
    throw new Error(`multiple drafts exist for ${tag}; consolidate them before continuing`);
  }
  const release = matching[0];
  if (!release) {
    throw new Error(`draft ${tag} is not ready; signing or notarization may still be running`);
  }
  // Read-only checks first. In particular, never repair metadata or publish before
  // verifying the manifest at the immutable target and every uploaded digest.
  validateRelease(release, tag, channel, releaseBody, candidate.assets);
  assert.match(release.target_commitish || '', /^[a-f0-9]{40}$/, 'draft must target an exact manifest commit');
  const manifestFile = await githubRequest('GET',
    `/repos/${repository}/contents/${versionManifestPath(tag)}?ref=${release.target_commitish}`, token);
  assert.deepEqual(JSON.parse(Buffer.from(manifestFile.content || '', 'base64').toString('utf8')),
    expectedManifest, 'public manifest differs from the build receipt or release notes');
  const sourceTag = spawnSync('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}^{}`],
    {cwd:projectRoot, encoding:'utf8'});
  assert.ok(sourceTag.status === 0 && sourceTag.stdout.trim().split(/\s+/)[0] === candidate.source.desktop,
    'remote source tag does not identify this candidate');
  await assertPublicTagTarget(tag, release.target_commitish, token, {allowNotFound:release.draft});
  if (!release.draft) {
    console.log(`Release already published and verified: ${tag} ${release.html_url}`);
    return;
  }
  if (command === "status") {
    console.log(`Draft release is ready: ${tag} assets=${release.assets.length} ${release.html_url}`);
    return;
  }

  const published = await githubRequest(
    "PATCH",
    `/repos/${repository}/releases/${release.id}`,
    token,
    {
      draft: false,
      prerelease: channel === "preview",
      make_latest: channel === "stable" ? "true" : "false",
    },
  );
  await assertPublicTagTarget(tag, release.target_commitish, token);
  console.log(`Release published: ${tag} ${published.html_url}`);
}

async function createCandidateDraft(candidate, env, projectRoot = root) {
  const {tag,channel,assets,source} = candidate;
  const manifest = candidateManifest(candidate, projectRoot);
  const releaseBody = buildReleaseBody(manifest.releaseNotes);
  const token = resolveGitHubToken(env);
  const publicTag = await githubRequest("GET", `/repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`, token, undefined, {allowNotFound:true});
  if (publicTag) throw new Error(`public tag ${tag} already exists; published versions are immutable`);
  const releases = await githubRequest("GET", `/repos/${repository}/releases?per_page=100`, token);
  const matching = releases.filter(release => release.tag_name === tag || isRecoverableDraft(release, tag));
  if (matching.length > 1) throw new Error(`multiple drafts exist for ${tag}; consolidate them before continuing`);
  const existingRelease = matching[0];
  if (existingRelease && !existingRelease.draft) throw new Error(`release ${tag} is already published`);
  // Check uploaded content before any tag/manifest writes or resumed uploads.
  const upload = assets.filter(asset => !uploadedAssetMatches(existingRelease?.assets?.find(remote => remote.name === asset.name), asset));
  ensureCandidateTag(projectRoot, source);
  const manifestCommit = await ensureVersionManifest(tag, serializeVersionManifest(manifest), token);

  let release = existingRelease;
  if (!release) {
    release = await githubRequest(
      "POST",
      `/repos/${repository}/releases`,
      token,
      createDraftMetadata(tag, channel, manifestCommit, releaseBody),
    );
  } else if (release.draft) {
    release = await githubRequest(
      "PATCH",
      `/repos/${repository}/releases/${release.id}`,
      token,
      {
        tag_name: tag,
        target_commitish: manifestCommit,
        name: tag,
        body: releaseBody,
        prerelease: channel === "preview",
      },
    );
  }
  if (!release?.draft) {
    throw new Error(`draft ${tag} could not be created`);
  }

  for (const asset of upload) {
    const args = ["release", "upload", tag, asset.filePath, "--repo", repository];
    // A failed/partial upload may be replaced; completed mismatched bytes never are.
    if (existingRelease?.assets?.some(remote => remote.name === asset.name)) args.push("--clobber");
    runGh(args, token, env);
  }

  release = await githubRequest("GET", `/repos/${repository}/releases/${release.id}`, token);
  release = await repairDraftTag(release, tag, channel, manifestCommit, releaseBody, token);
  validateDraftRelease(release, tag, channel, releaseBody, assets);
  console.log(`Draft release assets ready: ${tag} ${release.html_url}`);
}

function candidateManifest({tag, channel, source, assets}, projectRoot) {
  return buildVersionManifest({tag, channel, sourceCommit:source.desktop, core:{commit:source.core},
    releaseNotes:readReleaseNotes(projectRoot, tag), assets});
}

function uploadedAssetMatches(remote, asset) {
  if (!remote || remote.state !== 'uploaded') return false;
  if (Number(remote.size) !== asset.size || remote.digest !== `sha256:${asset.sha256}`) {
    throw new Error(`uploaded ${asset.name} differs from the candidate; refusing to replace completed assets`);
  }
  return true;
}

function isRecoverableDraft(release, tag) {
  return (
    release?.draft === true &&
    release.name === tag &&
    String(release.tag_name || "").startsWith("untagged-")
  );
}

async function repairDraftTag(release, tag, channel, targetCommitish, body, token) {
  if (!isRecoverableDraft(release, tag)) {
    return release;
  }
  return githubRequest("PATCH", `/repos/${repository}/releases/${release.id}`, token, {
    tag_name: tag,
    target_commitish: targetCommitish,
    name: tag,
    body,
    draft: true,
    prerelease: channel === "preview",
  });
}

function createDraftMetadata(tag, channel, targetCommitish, body) {
  return {
    tag_name: tag,
    target_commitish: targetCommitish,
    name: tag,
    body,
    draft: true,
    prerelease: channel === "preview",
  };
}

function validateDraftRelease(release, tag, channel, expectedBody, expectedAssets) {
  if (release.draft !== true) {
    throw new Error(`release ${tag} is not a draft`);
  }
  validateRelease(release, tag, channel, expectedBody, expectedAssets);
}

function validateRelease(release, tag, channel, expectedBody, expectedAssets) {
  assert.equal(release.tag_name, tag, 'release tag differs from the candidate');
  assert.equal(typeof release.draft, 'boolean', 'release has no publication state');
  if (release.name !== tag) {
    throw new Error(`draft ${tag} must use ${tag} as its title`);
  }
  if (expectedBody && release.body !== expectedBody) {
    throw new Error(`draft ${tag} does not contain the expected feature list`);
  }
  assert.equal(release.prerelease, channel === 'preview', 'draft channel differs from the candidate');
  const names = expectedAssetNames(tag, channel).sort();
  assert.deepEqual(expectedAssets.map(asset => asset.name).sort(), names, 'invalid candidate asset set');
  assert.deepEqual((release.assets || []).map(asset => asset.name).sort(), names,
    'draft has missing, duplicate or unexpected assets');
  const assets = new Map((release.assets || []).map((asset) => [asset.name, asset]));
  for (const expected of expectedAssets) {
    const {name} = expected;
    assert.ok(Number.isSafeInteger(expected.size) && expected.size > 0, 'invalid candidate asset size');
    assert.match(expected.sha256 || '', /^[a-f0-9]{64}$/, 'invalid candidate checksum');
    if (!uploadedAssetMatches(assets.get(name), expected)) {
      throw new Error(`draft ${tag} is missing a complete ${name} asset`);
    }
  }
}

async function ensureVersionManifest(tag, manifest, token) {
  const manifestPath = versionManifestPath(tag);
  const encodedPath = manifestPath.split("/").map(encodeURIComponent).join("/");
  const endpoint = `/repos/${repository}/contents/${encodedPath}`;
  const existing = await githubRequest("GET", `${endpoint}?ref=main`, token, undefined, {
    allowNotFound: true,
  });

  if (existing) {
    const remoteManifest = Buffer.from(String(existing.content || "").replace(/\s+/g, ""), "base64").toString(
      "utf8",
    );
    if (remoteManifest !== manifest) {
      const publicTag = await githubRequest(
        "GET",
        `/repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`,
        token,
        undefined,
        { allowNotFound: true },
      );
      if (publicTag) {
        throw new Error(`public version manifest already exists with different content: ${manifestPath}`);
      }
      const updated = await githubRequest("PUT", endpoint, token, {
        message: `release: update ${tag} manifest before draft`,
        content: Buffer.from(manifest, "utf8").toString("base64"),
        branch: "main",
        sha: existing.sha,
      });
      if (!updated.commit?.sha) {
        throw new Error(`GitHub did not return an updated commit for ${manifestPath}`);
      }
      return updated.commit.sha;
    }
    const commits = await githubRequest(
      "GET",
      `/repos/${repository}/commits?path=${encodeURIComponent(manifestPath)}&sha=main&per_page=1`,
      token,
    );
    if (!commits[0]?.sha) {
      throw new Error(`could not resolve the public commit for ${manifestPath}`);
    }
    return commits[0].sha;
  }

  const created = await githubRequest("PUT", endpoint, token, {
    message: `release: add ${tag} manifest`,
    content: Buffer.from(manifest, "utf8").toString("base64"),
    branch: "main",
  });
  if (!created.commit?.sha) {
    throw new Error(`GitHub did not return a commit for ${manifestPath}`);
  }
  return created.commit.sha;
}

async function assertPublicTagTarget(tag, expectedCommit, token, options = {}) {
  const encodedTag = encodeURIComponent(tag);
  const ref = await githubRequest("GET", `/repos/${repository}/git/ref/tags/${encodedTag}`, token, undefined, options);
  if (!ref) return;
  let target = ref.object;
  if (target?.type === "tag") {
    const annotatedTag = await githubRequest("GET", `/repos/${repository}/git/tags/${target.sha}`, token);
    target = annotatedTag.object;
  }
  if (target?.type !== "commit" || target.sha !== expectedCommit) {
    throw new Error(`public tag ${tag} does not point to its version manifest commit`);
  }
}

function resolveGitHubToken(env) {
  const fromEnvironment = String(env.GH_TOKEN || "").trim();
  if (fromEnvironment) {
    return fromEnvironment;
  }
  const result = spawnSync("gh", ["auth", "token"], { encoding: "utf8" });
  const token = String(result.stdout || "").trim();
  if (result.status !== 0 || !token) {
    throw new Error("GH_TOKEN or an authenticated gh CLI is required");
  }
  return token;
}

function runGh(args, token, env) {
  const result = spawnSync("gh", args, {
    cwd: root,
    env: { ...env, GH_TOKEN: token },
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`gh ${args.join(" ")} failed`);
  }
}

async function githubRequest(method, endpoint, token, body, options = {}) {
  const response = await fetch(`https://api.github.com${endpoint}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "pudding-release-draft",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (options.allowNotFound && response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`GitHub API ${method} ${endpoint} failed (${response.status}): ${payload.message || "unknown error"}`);
  }
  return payload;
}

module.exports = {
  githubRequest,
  resolveGitHubToken,
  main,
  createCandidateDraft,
  uploadedAssetMatches,
  assertPublicTagTarget,
  createDraftMetadata,
  ensureVersionManifest,
  isRecoverableDraft,
  repairDraftTag,
  validateDraftRelease,
};
