import type { ScheduledTaskRun } from "@/api/client";

// Runs are paged newest acceptedAt first. Read through the local day boundary,
// including records whose skipped range ends today, rather than just latestRun.
export async function loadScheduledTaskDayRuns(
  page: (offset: number) => Promise<{ runs: ScheduledTaskRun[]; hasMore: boolean }>,
  start: number,
  end: number,
): Promise<ScheduledTaskRun[]> {
  const runs = new Map<string, ScheduledTaskRun>();
  let offset = 0;
  for (;;) {
    const result = await page(offset);
    for (const run of result.runs) {
      const at = scheduledRunTimelineTime(run);
      if (at >= start && at < end) runs.set(run.id, run);
    }
    if (!result.hasMore || result.runs.some(run => Date.parse(run.acceptedAt) < start)) break;
    offset += result.runs.length;
  }
  return [...runs.values()].sort((a, b) => scheduledRunTimelineTime(a) - scheduledRunTimelineTime(b));
}

export function scheduledRunTimelineTime(run: ScheduledTaskRun) {
  return Date.parse(run.skippedThrough || run.scheduledFor);
}

// Cluster by rendered distance, so nearby runs remain accessible as the axis resizes.
export function groupTimelinePoints<T extends { at: number }>(points: T[], start: number, end: number, width: number) {
  const groups: Array<{ points: T[]; left: number }> = [];
  const position = (at: number) => Math.max(12, Math.min(width - 12, (at - start) / (end - start) * width));
  let previous = -Infinity;
  for (const point of [...points].sort((a, b) => a.at - b.at)) {
    const left = position(point.at);
    if (left - previous < 28) {
      const group = groups[groups.length - 1];
      group.points.push(point);
      group.left = (position(group.points[0].at) + left) / 2;
    } else {
      groups.push({ points: [point], left });
    }
    previous = left;
  }
  return groups;
}
