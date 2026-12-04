import type { ProjectBrowserRoot } from "@/api/client";
import { markdownPathReference, resolveMarkdownLink, type MarkdownLink } from "@/lib/markdownLinks";
import { resolveProjectFileReveal } from "./projectReveal";
import { isProjectImagePath } from "./projectPreviewKinds";
import type { ProjectSelection } from "./types";

export type ProjectMarkdownLink =
  | { kind: "file"; selection: ProjectSelection; anchor?: string }
  | { kind: "session-image"; path: string }
  | Exclude<MarkdownLink, { kind: "file" }>
  | { kind: "invalid"; reason: "outside_project" };

// Keep relative links relative until the session's current directory is known.
export function chatImageLinkPath(raw?: string): string | undefined {
  if (!raw) return;
  const link = resolveMarkdownLink(raw);
  let path: string | undefined;
  if (link.kind === "file") path = link.absolutePath;
  else if (link.kind === "browser-file") path = decodeURIComponent(new URL(link.url).pathname).replace(/^\/([a-z]:\/)/i, "$1");
  else if (link.kind === "invalid" && link.reason === "missing_source") {
    path = decodeURIComponent(markdownPathReference(raw).path);
  }
  return path && isProjectImagePath(path) ? path : undefined;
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
