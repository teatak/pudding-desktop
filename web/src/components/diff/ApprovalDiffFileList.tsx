import { useI18n } from "@/i18n";
import { DiffLineCounts } from "./DiffLineCounts";

export type ApprovalDiffFile = {
  path: string;
  additions: number;
  deletions: number;
};

export type PatchApprovalFile = ApprovalDiffFile & { operation: "create" | "update" | "delete" };

export function ApprovalDiffFileList({ files }: { files: (ApprovalDiffFile | PatchApprovalFile)[] }) {
  const { t } = useI18n();
  const maxDeletionChars = files.reduce(
    (max, file) => Math.max(max, file.deletions > 0 ? String(file.deletions).length + 1 : 0),
    0,
  );

  return (
    <ul className="min-w-0 divide-y divide-transcript-divider text-[11px]">
      {files.map((file) => (
        <li key={file.path} className="flex min-h-8 items-center gap-3">
          <code className="min-w-0 flex-1 truncate font-mono text-foreground/90">{file.path}</code>
          {"operation" in file && <span className="shrink-0 text-muted-foreground">{t(`transcript.codePatchOperation.${file.operation}`)}</span>}
          <DiffLineCounts additions={file.additions} deletions={file.deletions} maxDeletionChars={maxDeletionChars} className="text-[11px]" />
        </li>
      ))}
    </ul>
  );
}
