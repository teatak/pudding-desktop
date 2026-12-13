import { Check, X } from "@/components/icons";

import { Spinner } from "@/components/Spinner";
import { ApprovalDiffFileList, type ApprovalDiffFile } from "@/components/diff/ApprovalDiffFileList";
import { DiffLineCounts } from "@/components/diff/DiffLineCounts";
import { UnifiedDiffViewer } from "@/components/diff/UnifiedDiffViewer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { useI18n } from "@/i18n";

export type GitCommitApproval = {
  additions: number;
  branch: string;
  commitMessage: string;
  deletions: number;
  diff: string;
  fileCount: number;
  files: ApprovalDiffFile[];
  repoRoot: string;
  truncated: boolean;
};

export function GitCommitDiffDialog({
  approval,
  committing,
  onCommit,
  onOpenChange,
  onReject,
  rejecting,
}: {
  approval: GitCommitApproval | null;
  committing?: boolean;
  onCommit: () => void;
  onOpenChange: (open: boolean) => void;
  onReject: () => void;
  rejecting?: boolean;
}) {
  const { t } = useI18n();
  const busy = committing || rejecting;
  return (
    <Dialog open={Boolean(approval)} onOpenChange={onOpenChange}>
      <DialogContent className="grid max-h-[min(800px,calc(100svh-2rem))] w-[min(1040px,calc(100vw-2rem))] max-w-none grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="px-4 pt-4 pr-12">
          <DialogTitle>{t("transcript.approvalGitCommitReviewTitle")}</DialogTitle>
          <DialogDescription className="grid gap-0.5">
            <span className="truncate text-foreground/90">{approval?.commitMessage}</span>
            <span className="truncate font-mono text-[11px]">{approval?.repoRoot}</span>
          </DialogDescription>
        </DialogHeader>
        {approval ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-y border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
            {approval.branch ? <code className="font-mono">{approval.branch}</code> : null}
            <span>{t("transcript.approvalPatchFiles").replace("{count}", String(approval.fileCount))}</span>
            <DiffLineCounts additions={approval.additions} deletions={approval.deletions} className="text-[11px]" />
            {approval.truncated ? <span className="text-warning">{t("transcript.codeTruncated")}</span> : null}
          </div>
        ) : null}
        <div className="min-h-0 min-w-0 overflow-y-auto px-4 py-3">
          {approval ? (
            <div className="grid min-w-0 gap-3">
              <ApprovalDiffFileList files={approval.files} />
              <div className="h-[min(420px,45vh)] min-w-0 overflow-hidden border-t border-border/60"><UnifiedDiffViewer patch={approval.diff} truncated={approval.truncated} /></div>
            </div>
          ) : null}
        </div>
        <DialogFooter className="mx-0 mb-0 flex-row items-center justify-end gap-2 rounded-none rounded-b-xl px-4 py-3">
          <Button className="h-8 min-w-20 gap-1.5 px-3 leading-none [&_svg]:size-4" disabled={busy} type="button" variant="ghost" onClick={onReject}>
            {rejecting ? <Spinner /> : <X />}
            {t("transcript.approvalDeny")}
          </Button>
          <Button className="h-8 min-w-20 gap-1.5 px-3 leading-none [&_svg]:size-4" disabled={!approval?.diff || busy} type="button" onClick={onCommit}>
            {committing ? <Spinner /> : <Check />}
            {t("transcript.approvalGitCommit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
