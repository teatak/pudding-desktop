// Loading a page selection is not an explicit request to preview history.
export function isWidgetHistoryPreview(
  selectedRevision: string | undefined,
  pinnedRevision: string | undefined,
  activeRevision: string | undefined,
): boolean {
  const currentRevision = pinnedRevision || activeRevision;
  return Boolean(selectedRevision && currentRevision && selectedRevision !== currentRevision);
}
