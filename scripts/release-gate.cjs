const { spawnSync } = require("node:child_process");
const { resolveReleaseChannel } = require("../packaging/release-channel.cjs");

function validateManifestVersions(packageMetadata, packageLock) {
  const packageVersion = String(packageMetadata?.version || "").trim();
  const lockVersion = String(packageLock?.version || "").trim();
  const lockRootVersion = String(packageLock?.packages?.[""]?.version || "").trim();
  if (!packageVersion) {
    throw new Error("package.json version is empty");
  }
  if (packageVersion !== lockVersion || packageVersion !== lockRootVersion) {
    throw new Error(
      `package versions differ: package.json=${packageVersion || "<empty>"}, ` +
        `package-lock.json=${lockVersion || "<empty>"}, lock root=${lockRootVersion || "<empty>"}`,
    );
  }
  return packageVersion;
}

function expectedTagForVersion(version) {
  return `v${String(version || "").trim()}`;
}

function inferReleaseChannelFromTag(tag) {
  const normalized = String(tag || "").trim();
  if (!normalized.startsWith("v")) {
    throw new Error(`release tag must start with v: ${normalized || "<empty>"}`);
  }
  const version = normalized.slice(1);
  const channel = version.includes("-") ? "preview" : "stable";
  resolveReleaseChannel(channel, version);
  if (expectedTagForVersion(version) !== normalized) {
    throw new Error(`invalid release tag: ${normalized}`);
  }
  return channel;
}

function assertCleanWorktree(projectRoot) {
  const status = git(projectRoot, ["status", "--porcelain=v1", "--untracked-files=all"]);
  if (status) {
    throw new Error("release requires a clean worktree");
  }
}

function assertPublishCheckout(projectRoot) {
  const branch = git(projectRoot, ["symbolic-ref", "--quiet", "--short", "HEAD"], {
    allowFailure: true,
  });
  if (!branch.ok || !branch.output) {
    throw new Error("release tag must be created from a branch checkout");
  }

  const upstream = git(
    projectRoot,
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
    { allowFailure: true },
  );
  if (!upstream.ok || !upstream.output) {
    throw new Error(`branch ${branch.output} has no upstream`);
  }

  const remote = git(projectRoot, ["config", "--get", `branch.${branch.output}.remote`], {
    allowFailure: true,
  });
  const mergeRef = git(projectRoot, ["config", "--get", `branch.${branch.output}.merge`], {
    allowFailure: true,
  });
  if (!remote.ok || !remote.output || !mergeRef.ok || !mergeRef.output) {
    throw new Error(`cannot resolve remote upstream for branch ${branch.output}`);
  }

  const remoteBranch = git(projectRoot, ["ls-remote", remote.output, mergeRef.output]);
  const remoteHead = remoteBranch.split(/\s+/)[0] || "";
  const head = git(projectRoot, ["rev-parse", "HEAD"]);
  if (!remoteHead || remoteHead !== head) {
    throw new Error(
      `branch ${branch.output} must be pushed and match ${upstream.output} before release`,
    );
  }
}

// A candidate can be promoted after report-only commits. It must still belong
// to this clean, pushed branch; neither local nor remote tags may move.
function ensureCandidateTag(projectRoot, source) {
  assertCleanWorktree(projectRoot);
  assertPublishCheckout(projectRoot);
  git(projectRoot, ["merge-base", "--is-ancestor", source.desktop, "HEAD"]);
  const tag = expectedTagForVersion(source.version);
  const local = git(projectRoot, ["cat-file", "-t", `refs/tags/${tag}`], { allowFailure: true });
  if (local.ok) {
    if (local.output !== "tag" || git(projectRoot, ["rev-list", "-n", "1", tag]) !== source.desktop) {
      throw new Error(`local ${tag} does not identify this candidate; release tags are immutable`);
    }
  }
  const remote = git(projectRoot, ["ls-remote", "--tags", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`]);
  if (remote) {
    const peeled = remote.split("\n").find(line => line.endsWith(`refs/tags/${tag}^{}`));
    if (peeled?.split(/\s+/)[0] !== source.desktop) {
      throw new Error(`remote ${tag} does not identify this candidate; release tags are immutable`);
    }
    return;
  }
  if (!local.ok) {
    git(projectRoot, ["tag", "--annotate", tag, "--message", `Pudding ${tag}`, source.desktop]);
  }
  git(projectRoot, ["push", "origin", `refs/tags/${tag}`], { inherit: true });
}

function git(projectRoot, args, options = {}) {
  const result = spawnSync("git", args, {
    cwd: projectRoot,
    encoding: "utf8",
    stdio: options.inherit ? "inherit" : "pipe",
  });
  const output = String(result.stdout || "").trim();
  if (result.status !== 0) {
    if (options.allowFailure) {
      return { ok: false, output };
    }
    const detail = String(result.stderr || result.error?.message || "").trim();
    throw new Error(`git ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return options.allowFailure ? { ok: true, output } : output;
}

module.exports = {
  ensureCandidateTag,
  expectedTagForVersion,
  inferReleaseChannelFromTag,
  validateManifestVersions,
};
