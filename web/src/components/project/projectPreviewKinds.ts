import fileTypes from "../../../../electron/local-file-types.json";

export type ProjectDataPreviewKind = "table";

const media: Readonly<Record<string, string>> = fileTypes.media;
const systemFiles = new Set(fileTypes.system);

function extension(path: string) {
  return path.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() ?? "";
}

export function projectMediaKind(path: string) {
  const ext = extension(path);
  if (!Object.hasOwn(media, ext)) return undefined;
  return media[ext].startsWith("video/") ? "video" : "audio";
}

export function isSystemFile(path: string) {
  return systemFiles.has(extension(path));
}

export function projectDataPreviewKind(path: string): ProjectDataPreviewKind | undefined {
  if (/\.(?:csv|tsv)$/i.test(path)) {
    return "table";
  }
  return undefined;
}

export function isProjectPDFPath(path: string) {
  return /\.pdf$/i.test(path);
}

export function isProjectImagePath(path: string) {
  return /\.(?:avif|gif|jpe?g|png|svg|webp)$/i.test(path);
}

export function isProjectSVGPath(path: string) {
  return /\.svg$/i.test(path);
}

export function projectFileSupportsPreview(path: string) {
  return /\.(?:md|markdown)$/i.test(path)
    || Boolean(projectDataPreviewKind(path))
    || Boolean(projectMediaKind(path))
    || isProjectImagePath(path)
    || isProjectPDFPath(path);
}

export function projectFileSupportsSource(path: string) {
  return isProjectSVGPath(path) || (!isProjectImagePath(path) && !isProjectPDFPath(path) && !projectMediaKind(path) && !isSystemFile(path));
}
