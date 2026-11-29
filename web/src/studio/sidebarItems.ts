export function recentStudioItems<T extends { id: string }>(items: T[], openedIDs: readonly string[], favoriteIDs: readonly string[]): T[] {
  const listedIDs = new Set([...openedIDs, ...favoriteIDs]);
  return items.filter(item => !listedIDs.has(item.id));
}
