export function searchCoverageSummary(complete: unknown, skipped: unknown, t: (key: string) => string): string {
  if (complete !== false) return "";
  const counts = skipped && typeof skipped === "object" ? skipped as Record<string, unknown> : {};
  const reasons = [
    ["file_too_large", "project.browserSearchSkippedSize"],
    ["read_error", "project.browserSearchSkippedRead"],
    ["symlink", "project.browserSearchSkippedSymlink"],
  ].flatMap(([reason, key]) => {
    const count = counts[reason];
    return typeof count === "number" && count > 0 ? [t(key).replace("{count}", String(count))] : [];
  });
  return [t("project.browserSearchIncomplete"), ...reasons].join(" · ");
}
