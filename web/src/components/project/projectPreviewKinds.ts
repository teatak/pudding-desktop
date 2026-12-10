export type ProjectDataPreviewKind = "table";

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
    || isProjectImagePath(path)
    || isProjectPDFPath(path);
}

export function projectFileSupportsSource(path: string) {
  return isProjectSVGPath(path) || (!isProjectImagePath(path) && !isProjectPDFPath(path));
}
