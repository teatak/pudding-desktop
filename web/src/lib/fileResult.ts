// Existence failures are recoverable target states. Preserve ok=false so they
// cannot be mistaken for successful reads or empty search results.
export function isMissingPathResult(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return result.ok === false && result.reason === "path_not_found";
}
