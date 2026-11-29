export type PluginReleaseVersion = {
  version: string;
  preview?: boolean;
  package_sha256?: string;
};

export type InstalledPluginVersion = {
  version?: string;
  packageSHA256?: string;
};

type ParsedVersion = {
  core: number[];
  prerelease: string[] | null;
};

export function comparePluginVersions(a: string, b: string) {
  const parsedA = parsePluginVersion(a);
  const parsedB = parsePluginVersion(b);
  if (!parsedA || !parsedB) {
    return a.localeCompare(b, undefined, { numeric: true });
  }
  for (let index = 0; index < 3; index += 1) {
    const difference = parsedA.core[index] - parsedB.core[index];
    if (difference !== 0) {
      return difference;
    }
  }
  if (!parsedA.prerelease && !parsedB.prerelease) {
    return 0;
  }
  if (!parsedA.prerelease) {
    return 1;
  }
  if (!parsedB.prerelease) {
    return -1;
  }
  const length = Math.max(parsedA.prerelease.length, parsedB.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const partA = parsedA.prerelease[index];
    const partB = parsedB.prerelease[index];
    if (partA === undefined) {
      return -1;
    }
    if (partB === undefined) {
      return 1;
    }
    if (partA === partB) {
      continue;
    }
    const numericA = /^\d+$/.test(partA);
    const numericB = /^\d+$/.test(partB);
    if (numericA && numericB) {
      return Number(partA) - Number(partB);
    }
    if (numericA !== numericB) {
      return numericA ? -1 : 1;
    }
    return partA.localeCompare(partB);
  }
  return 0;
}

export function isPreviewRelease(release: PluginReleaseVersion) {
  return release.preview === true;
}

export function selectPluginInstallRelease<T extends PluginReleaseVersion>(
  releases: T[],
  includePreview: boolean,
  installed?: InstalledPluginVersion,
): T | undefined {
  const ordered = [...releases].sort((a, b) => comparePluginVersions(b.version, a.version));
  const stable = ordered.find((release) => !isPreviewRelease(release));
  if (!includePreview) {
    return stable;
  }
  const newerPreview = ordered.find(
    (release) =>
      isPreviewRelease(release) &&
      (!stable || comparePluginVersions(release.version, stable.version) > 0) &&
      (!installed?.version || comparePluginVersions(release.version, installed.version) >= 0),
  );
  return newerPreview || stable || ordered[0];
}

export function needsPluginUpgrade(installed: InstalledPluginVersion, release: PluginReleaseVersion) {
  if (!installed.version) {
    return false;
  }
  const comparison = comparePluginVersions(release.version, installed.version);
  if (comparison !== 0) {
    return comparison > 0;
  }
  const expectedSHA = release.package_sha256?.toLowerCase();
  return Boolean(expectedSHA && installed.packageSHA256?.toLowerCase() !== expectedSHA);
}

function parsePluginVersion(value: string): ParsedVersion | null {
  const match = value.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) {
    return null;
  }
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split(".") : null,
  };
}

export function pluginBaseVersion(value: string): string | null {
  const parsed = parsePluginVersion(value);
  if (!parsed) {
    return null;
  }
  return parsed.core.join(".");
}

export function isAllowedPluginDowngrade(
  current: { version: string; preview?: boolean },
  target: { version: string; preview?: boolean },
): boolean {
  if (!current.preview || !target.preview) {
    return false;
  }
  const currentBase = pluginBaseVersion(current.version);
  const targetBase = pluginBaseVersion(target.version);
  return Boolean(currentBase && targetBase && currentBase === targetBase);
}
