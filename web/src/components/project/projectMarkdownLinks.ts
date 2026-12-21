import type { ProjectBrowserRoot } from "@/api/client";
import { markdownPathReference, resolveMarkdownLink, type MarkdownLink } from "@/lib/markdownLinks";
import { resolveProjectFileReveal } from "./projectReveal";
import { isProjectImagePath, isProjectPDFPath } from "./projectPreviewKinds";
import type { ProjectSelection } from "./types";

export type ProjectMarkdownLink =
  | { kind: "file"; selection: ProjectSelection; anchor?: string }
  | { kind: "session-image"; path: string }
  | Exclude<MarkdownLink, { kind: "file" }>
  | { kind: "invalid"; reason: "outside_project" };

export function chatLinkPath(raw?: string): string | undefined {
  if (!raw) return;
  const link = resolveMarkdownLink(raw);
  if (link.kind === "file") return link.absolutePath;
  if (link.kind === "browser-file") return decodeURIComponent(new URL(link.url).pathname).replace(/^\/([a-z]:\/)/i, "$1");
  if (link.kind === "invalid" && link.reason === "missing_source") {
    return decodeURIComponent(markdownPathReference(raw).path);
  }
}

// Keep relative links relative until the session's current directory is known.
export function chatImageLinkPath(raw?: string): string | undefined {
  const path = chatLinkPath(raw);
  return path && isProjectImagePath(path) ? path : undefined;
}

export function chatTextLinkPath(raw?: string): string | undefined {
  const path = chatLinkPath(raw);
  if (!path || /\.html?$/i.test(path) || isProjectImagePath(path) || isProjectPDFPath(path)) return undefined;
  return path;
}

// A document supplies its file location. Chat supplies only the session's sole
// project directory; scratch roots are not a project base and we never pick the
// first of multiple roots or infer a file for a bare fragment.
export function resolveProjectMarkdownLink(raw: string, current: ProjectSelection | undefined, roots: ProjectBrowserRoot[], previewSessionImages = false): ProjectMarkdownLink {
  const sourceRoot = roots.find(root => root.id === current?.rootID);
  const source = sourceRoot && current ? `${sourceRoot.path.replace(/\/$/, "")}/${current.path}` : undefined;
  const projectRoots = roots.filter(root => !root.temporary);
  const base = source ? { kind: "file" as const, path: source }
    : !current && projectRoots.length === 1 ? { kind: "directory" as const, path: projectRoots[0].path } : undefined;
  const target = resolveMarkdownLink(raw, base);
  if (previewSessionImages && !current && projectRoots.length === 0 && target.kind === "invalid" && target.reason === "missing_source") {
    const relative = chatImageLinkPath(raw);
    if (relative) return { kind: "session-image", path: relative };
  }
  if (target.kind !== "file") return target;
  const selection = resolveProjectFileReveal(roots, { absolutePath: target.absolutePath });
  if (selection) return { kind: "file", selection, anchor: target.anchor };
  if (previewSessionImages && isProjectImagePath(target.absolutePath)) return { kind: "session-image", path: target.absolutePath };
  return { kind: "invalid", reason: "outside_project" };
}
