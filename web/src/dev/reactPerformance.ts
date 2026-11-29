// React 19.2's development Performance Tracks retain serialized prop copies in
// Chromium's User Timing buffer, outside the ordinary JS heap. Keep emitting
// the measures (DevTools/PerformanceObserver still receive them), then release
// their buffer entries, as in https://github.com/react/react/pull/34803.
// Remove this compatibility shim when our stable React build includes that fix.
function isReactMeasure(detail: unknown) {
  const tracks = (detail as { devtools?: { track?: string; trackGroup?: string } } | null)?.devtools;
  return tracks?.track === "Components ⚛" || tracks?.trackGroup === "Scheduler ⚛";
}

export function installReactPerformanceCleanup(target: Performance) {
  const original = target.measure;
  const measure: Performance["measure"] = function (this: Performance, ...args) {
    const entry = original.apply(this, args);
    const options = args[1];
    if (typeof options === "object" && isReactMeasure(options?.detail)) {
      this.clearMeasures(entry.name);
    }
    return entry;
  };
  target.measure = measure;
  // Also release records made before this module was loaded by hot replacement.
  const seen = new Set<string>();
  for (const entry of target.getEntriesByType("measure")) {
    // Reading detail deserializes the prop copy: inspect each name only once.
    if (seen.has(entry.name)) continue;
    seen.add(entry.name);
    if (isReactMeasure((entry as PerformanceMeasure).detail)) target.clearMeasures(entry.name);
  }
  return () => {
    if (target.measure === measure) target.measure = original;
  };
}

if (import.meta.env?.DEV) {
  const restore = installReactPerformanceCleanup(performance);
  import.meta.hot?.dispose(restore);
}
