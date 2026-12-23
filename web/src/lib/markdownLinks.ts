export type MarkdownLink =
  | { kind: "file"; absolutePath: string; anchor?: string }
  | { kind: "session"; sessionID: string }
  | { kind: "browser-tab"; tabID: string }
  | { kind: "web" | "external"; url: string }
  | { kind: "browser-file"; url: string }
  | { kind: "invalid"; reason: "invalid" | "unsupported" | "missing_source" };

const controls = /[\u0000-\u001f\u007f]/;

type MarkdownLinkBase = { kind: "file" | "directory"; path: string };

// Base is a native absolute path with an explicit kind, never a renderer URL.
// Decode the URL path once, after separating query/hash from the filename.
export function resolveMarkdownLink(raw: string, base?: MarkdownLinkBase): MarkdownLink {
  const value = raw.trim();
  if (!value || controls.test(raw)) return { kind: "invalid", reason: "invalid" };
  try {
    if (/^session:/i.test(value)) {
      const match = /^session:\/\/([a-z\d_-]+)$/i.exec(value);
      return match ? { kind: "session", sessionID: match[1] } : { kind: "invalid", reason: "invalid" };
    }
    if (/^browser-tab:/i.test(value)) {
      const match = /^browser-tab:\/\/(tab_[a-z\d_-]+)$/i.exec(value);
      return match ? { kind: "browser-tab", tabID: match[1] } : { kind: "invalid", reason: "invalid" };
    }
    if (/^(https?:|\/\/)/i.test(value)) {
      const url = new URL(value.startsWith("//") ? `https:${value}` : value);
      return { kind: "web", url: url.href };
    }
    if (/^mailto:/i.test(value)) return { kind: "external", url: new URL(value).href };
    const hashIndex = value.indexOf("#");
    const anchor = hashIndex < 0 ? undefined : decodeURIComponent(value.slice(hashIndex + 1));
    if (anchor !== undefined && controls.test(anchor)) return { kind: "invalid", reason: "invalid" };
    if (/^file:/i.test(value)) {
      // URL() accepts file:relative and file:/path; neither is our file URL contract.
      if (!/^file:\/\/(?:localhost)?\//i.test(value) || value.includes("\\")) return { kind: "invalid", reason: "unsupported" };
      const url = new URL(value);
      if ((url.hostname && url.hostname !== "localhost") || url.pathname.startsWith("//")) return { kind: "invalid", reason: "unsupported" };
      const pathname = decodeURIComponent(url.pathname);
      if (!normalizeAbsolutePath(pathname) || /%2f|%5c/i.test(url.pathname)) return { kind: "invalid", reason: "invalid" };
      return { kind: "browser-file", url: url.href };
    }
    const { path: rawPath, anchor: lineAnchor } = markdownPathReference(value);
    const pathname = decodeURIComponent(rawPath);
    if (/^[a-z][a-z\d+.-]*:/i.test(rawPath) && !isAbsolutePath(pathname)) return { kind: "invalid", reason: "unsupported" };
    const source = base ? normalizeAbsolutePath(base.path) : undefined;
    const directory = base?.kind === "directory" ? source : source?.slice(0, source.lastIndexOf("/") + 1);
    const absolute = isAbsolutePath(pathname)
      ? pathname
      : !pathname ? (base?.kind === "file" ? source : undefined) : directory && `${directory}/${pathname}`;
    if (!absolute) return { kind: "invalid", reason: "missing_source" };
    const absolutePath = normalizeAbsolutePath(absolute);
    return absolutePath ? { kind: "file", absolutePath, anchor: anchor ?? lineAnchor } : { kind: "invalid", reason: "invalid" };
  } catch {
    return { kind: "invalid", reason: "invalid" };
  }
}

// Split before decoding so escaped hashes and colons still name the file.
export function markdownPathReference(value: string): { path: string; anchor?: string } {
  const path = value.trim().split(/[?#]/, 1)[0];
  return (!value.includes("#") && fileLineReference(path)) || { path };
}

function fileLineReference(path: string) {
  const match = /^(.+):([1-9]\d*)$/.exec(path);
  if (!match) return;
  const [, file, line] = match;
  const name = file.split(/[\\/]|%5c|%2f/i).pop() || "";
  // A directory also identifies an extensionless file. Keep bare schemes such as tel:123.
  if (looksLikeFileName(name) || (name && name !== file && !name.includes(":"))) {
    return { path: file, anchor: `L${line}` };
  }
}

function looksLikeFileName(name: string) {
  return /\.[a-z\d_]+$/i.test(name) || /^(dockerfile|makefile)$/i.test(name);
}

function isAbsolutePath(path: string) {
  return path.startsWith("/") || /^[a-z]:[\\/]/i.test(path);
}

function normalizeAbsolutePath(path: string) {
  if (controls.test(path) || !isAbsolutePath(path)) return undefined;
  // file:///C:/... and C:\... refer to the same Windows filename.
  let value = path.replace(/^\/([a-z]:\/)/i, "$1");
  const drive = value.match(/^[a-z]:[\\/]/i);
  if (drive) value = value.replace(/\\/g, "/");
  else if (value.includes("\\")) return undefined;
  const prefix = drive ? value.slice(0, 2) : "";
  const parts: string[] = [];
  for (const part of value.slice(prefix.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `${prefix}/${parts.join("/")}`;
}

// Keep the raw destination in the click callback; never put an executable URL
// or an empty href (which resolves to the application itself) into the DOM.
export function markdownLinkHref(raw: string) {
  const target = resolveMarkdownLink(raw);
  return target.kind === "web" || target.kind === "external" || target.kind === "browser-file" ? target.url : undefined;
}

// The native browser opener checks the actual file and its project scope.
// Encode path segments separately so literal %, # and ? remain filename text.
export function localFileBrowserURL(absolutePath: string, anchor?: string) {
  const path = absolutePath.replace(/\\/g, "/");
  const pathname = (path.startsWith("/") ? path : `/${path}`).split("/")
    .map((segment, index) => index === 1 && /^[a-z]:$/i.test(segment) ? segment : encodeURIComponent(segment))
    .join("/");
  const url = new URL(`file://${pathname}`);
  if (anchor !== undefined) url.hash = encodeURIComponent(anchor);
  return url.href;
}

export function extractFilePathFromHref(href?: string): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  if (/^(https?:|\/\/|mailto:|session:|browser-tab:|#)/i.test(trimmed)) return undefined;
  let cleanPath = trimmed.split(/[?#]/, 1)[0];
  if (/^file:\/\//i.test(cleanPath)) {
    try {
      cleanPath = decodeURIComponent(new URL(cleanPath).pathname);
    } catch {
      cleanPath = cleanPath.replace(/^file:\/\/(?:localhost)?/i, "");
    }
  } else if (!trimmed.includes("#")) {
    cleanPath = fileLineReference(cleanPath)?.path ?? cleanPath;
  }
  const filename = cleanPath.split(/[\\/]|%5c|%2f/i).pop() || "";
  return looksLikeFileName(filename) ? cleanPath : undefined;
}
