import type { ProjectBrowserRoot } from "@/api/client";
import type { ProjectFileReveal } from "@/state/projectRevealStore";

import type { ProjectSelection } from "./types";

export type ProjectCursor = { line: number; column: number };

export type ProjectEditorReveal = {
  source?: boolean;
  focus?: boolean;
  anchor?: string;
  column?: number;
  endLine?: number;
  key: string;
  line: number;
  serial: number;
};

export function resolveProjectFileReveal<T extends Pick<ProjectFileReveal, "rootPath" | "absolutePath" | "relativePath">>(
  roots: ProjectBrowserRoot[],
  reveal: T,
  openFiles: ProjectSelection[] = [],
): ProjectSelection | undefined {
  const rootPath = normalizedPath(reveal.rootPath);
  const absolutePath = normalizedPath(reveal.absolutePath);
  const explicitRoot = rootPath
    ? roots.find((root) => comparablePath(root.path) === comparablePath(rootPath))
    : undefined;
  const candidateAbsolute = absolutePath || (reveal.relativePath && isAbsolutePath(reveal.relativePath) ? normalizedPath(reveal.relativePath) : undefined);
  const link = candidateAbsolute || (rootPath && reveal.relativePath ? `${rootPath}/${reveal.relativePath}` : "");
  const previous = explicitRoot ? undefined : previousWorkspaceSelection(roots, link);
  const root = explicitRoot || previous?.root || roots
    .filter((candidate) => candidateAbsolute && pathIsWithin(candidate.path, candidateAbsolute))
    .sort((left, right) => normalizedPath(right.path).length - normalizedPath(left.path).length)[0];
  if (!root) {
    return undefined;
  }
  let rawRelative: string | undefined;
  if (previous) {
    rawRelative = previous.path;
  } else if (reveal.relativePath && pathIsWithin(root.path, reveal.relativePath)) {
    rawRelative = relativePathFromRoot(root.path, reveal.relativePath);
  } else if (candidateAbsolute && pathIsWithin(root.path, candidateAbsolute)) {
    rawRelative = relativePathFromRoot(root.path, candidateAbsolute);
  } else if (reveal.relativePath && !isAbsolutePath(reveal.relativePath)) {
    rawRelative = reveal.relativePath;
  }
  const relativePath = normalizedRelativePath(rawRelative);
  if (!relativePath || relativePath.startsWith("../")) {
    return undefined;
  }
  const targetPath = comparablePath(`${root.path}/${relativePath}`).replace(/\/\.$/, "");
  const existing = openFiles.find(file => {
    const fileRoot = roots.find(root => root.id === file.rootID);
    return fileRoot && comparablePath(`${fileRoot.path}/${file.path}`) === targetPath;
  });
  return existing ? { rootID: existing.rootID, path: existing.path } : { rootID: root.id, path: relativePath };
}

// Historical paths point into the already authorized session root. They
// never become project roots or a base for resolving unrelated relative links.
function previousWorkspaceSelection(roots: ProjectBrowserRoot[], path: string) {
  if (!isAbsolutePath(path)) return;
  for (const root of roots) {
    if (!root.temporary || !root.previousPaths) continue;
    for (const [previous, folder] of Object.entries(root.previousPaths)) {
      const suffix = relativePathFromRoot(previous, path);
      if (!suffix || suffix.split("/").includes("..")) continue;
      return { root, path: [folder, suffix === "." ? "" : suffix].filter(Boolean).join("/") || "." };
    }
  }
}

function relativePathFromRoot(rootPath: string, absolutePath?: string) {
  const root = normalizedPath(rootPath).replace(/\/$/, "") || "/";
  const absolute = normalizedPath(absolutePath);
  if (!root || !absolute || !pathIsWithin(root, absolute)) {
    return "";
  }
  return absolute.slice(root.length).replace(/^\/+/, "") || ".";
}

function pathIsWithin(rootPath: string, absolutePath: string) {
  const root = comparablePath(rootPath).replace(/\/$/, "");
  const absolute = comparablePath(absolutePath);
  return absolute === root || absolute.startsWith(`${root}/`);
}

function comparablePath(value?: string) {
  const normalized = normalizedPath(value).replace(/\/$/, "");
  return /^[a-z]:/i.test(normalized) || normalized.startsWith("//") ? normalized.toLowerCase() : normalized;
}

function normalizedPath(value?: string) {
  const path = (value || "").trim().replace(/\\/g, "/");
  // Keep the UNC prefix distinct from a local Unix path.
  return (path.startsWith("//") ? "/" : "") + path.replace(/\/{2,}/g, "/");
}

function normalizedRelativePath(value?: string) {
  return normalizedPath(value).replace(/^\.\//, "").replace(/^\/+/, "");
}

function isAbsolutePath(value?: string) {
  if (!value) return false;
  const normalized = normalizedPath(value);
  return normalized.startsWith("/") || /^[a-z]:\//i.test(normalized);
}
