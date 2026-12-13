import { Check, X } from "@/components/icons";

import { Spinner } from "@/components/Spinner";
import { ApprovalDiffFileList, type PatchApprovalFile } from "@/components/diff/ApprovalDiffFileList";
import { DiffLineCounts } from "@/components/diff/DiffLineCounts";
import { UnifiedDiffViewer } from "@/components/diff/UnifiedDiffViewer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { useI18n } from "@/i18n";

export type PatchApproval = {
  additions: number;
  deletions: number;
  diff: string;
  fileCount: number;
  files: PatchApprovalFile[];
  projectRoot: string;
};

export function PatchDiffDialog({
  applying,
  onApply,
  onOpenChange,
  onReject,
  approval,
  rejecting,
}: {
  applying?: boolean;
  onApply: () => void;
  onOpenChange: (open: boolean) => void;
  onReject: () => void;
  approval: PatchApproval | null;
  rejecting?: boolean;
}) {
  const { t } = useI18n();
  const busy = applying || rejecting;
  const deleteOnly = Boolean(approval?.files.length && approval.files.every((file) => file.operation === "delete"));
  return (
    <Dialog open={Boolean(approval)} onOpenChange={onOpenChange}>
      <DialogContent className="grid max-h-[min(800px,calc(100svh-2rem))] w-[min(1040px,calc(100vw-2rem))] max-w-none grid-rows-[auto_auto_minmax(0,1fr)_auto] overflow-hidden p-0 sm:max-w-none">
        <DialogHeader className="px-4 pt-4 pr-12">
          <DialogTitle>{t("transcript.approvalPatchReviewTitle")}</DialogTitle>
          <DialogDescription className="truncate font-mono text-[11px]">{approval?.projectRoot}</DialogDescription>
        </DialogHeader>
        {approval ? (
          <div className="flex flex-wrap gap-x-4 gap-y-1 border-y border-border/60 px-4 py-2 text-[11px] text-muted-foreground">
            <span>{t("transcript.approvalPatchFiles").replace("{count}", String(approval.fileCount))}</span>
            <DiffLineCounts additions={approval.additions} deletions={approval.deletions} className="text-[11px]" />
          </div>
        ) : null}
        <div className="min-h-0 min-w-0 overflow-y-auto px-4 py-3">
          {approval ? (
            <div className="grid min-w-0 gap-3">
              <ApprovalDiffFileList files={approval.files} />
              <div className="h-[min(420px,45vh)] min-w-0 overflow-hidden border-t border-border/60"><UnifiedDiffViewer patch={approval.diff} /></div>
            </div>
          ) : null}
        </div>
        <DialogFooter className="mx-0 mb-0 flex-row items-center justify-end gap-2 rounded-none rounded-b-xl px-4 py-3">
          <Button className="h-8 min-w-20 gap-1.5 px-3 leading-none [&_svg]:size-4" disabled={busy} type="button" variant="ghost" onClick={onReject}>
            {rejecting ? <Spinner /> : <X />}
            {t("transcript.approvalDeny")}
          </Button>
          <Button className="h-8 min-w-20 gap-1.5 px-3 leading-none [&_svg]:size-4" disabled={!approval?.diff || busy} type="button" onClick={onApply}>
            {applying ? <Spinner /> : <Check />}
            {t(deleteOnly ? "transcript.approvalFilePatchDelete" : "transcript.approvalFilePatch")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
