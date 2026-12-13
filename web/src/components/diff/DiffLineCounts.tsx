import { cn } from "@/lib/utils";

export function diffLineLabels(additions: number, deletions: number) {
  return [additions > 0 ? `+${additions}` : "", deletions > 0 ? `−${deletions}` : ""] as const;
}

export function DiffLineCounts({ additions, deletions, maxDeletionChars = 0, className }: {
  additions: number;
  deletions: number;
  maxDeletionChars?: number;
  className?: string;
}) {
  const [added, deleted] = diffLineLabels(additions, deletions);
  if (!added && !deleted) return null;

  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-right font-mono text-xs tabular-nums", className)}>
      {added && <span className="text-git-added">{added}</span>}
      {deleted || maxDeletionChars > 0 ? (
        <span className="text-git-deleted" style={maxDeletionChars ? { minWidth: `${maxDeletionChars}ch` } : undefined}>
          {deleted}
        </span>
      ) : null}
    </span>
  );
}
