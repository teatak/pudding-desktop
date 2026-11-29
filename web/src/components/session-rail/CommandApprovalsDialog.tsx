import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCommandApprovals, revokeCommandApprovals } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { commandApprovalReasonKey, commandReuseMissReasonKey } from "@/lib/commandApprovalReasons";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useI18n } from "@/i18n";
import { useApprovalDiagnostics } from "@/hooks/useApprovalDiagnostics";

export function CommandApprovalsDialog({ token, sessionID, onClose }: { token: string; sessionID: string; onClose: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const capabilities = useClientCapabilities();
  const diagnosticsEnabled = useApprovalDiagnostics(token);
  const available = capabilities.configuration && capabilities.sessionManagement;
  const queryKey = queryKeys.commandApprovals(sessionID);
  const status = useQuery({ queryKey, queryFn: () => getCommandApprovals(token, sessionID), staleTime: 0, enabled: available && hasAPIAuthentication(token) });
  const revoke = useMutation({
    mutationFn: () => revokeCommandApprovals(token, sessionID),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
      void queryClient.invalidateQueries({ queryKey: ["session", sessionID, "project"] });
    },
  });
  if (!available) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent data-command-approvals className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("commandApproval.title")}</DialogTitle>
          <DialogDescription>{t("commandApproval.description")}</DialogDescription>
        </DialogHeader>
        {status.isPending ? <Spinner /> : status.isError ? (
          <Button variant="outline" onClick={() => void status.refetch()}>{t("common.refresh")}</Button>
        ) : (
          <div className="space-y-3 text-sm">
            <p>{t(diagnosticsEnabled && status.data.diagnosticsEnabled ? "commandApproval.count" : "commandApproval.grantCount").replace("{count}", String(status.data.grantCount)).replace("{reused}", String(status.data.reusedCount))}</p>
            {status.data.projectDirs.length > 0 ? <div data-temporary-directory-grants>
              <p>{t("commandApproval.directories")}</p>
              {status.data.projectDirs.map((dir) => <code key={dir} className="block break-all text-xs">{dir}</code>)}
            </div> : null}
            {diagnosticsEnabled && status.data.diagnosticsEnabled ? <>
              <div className="space-y-1 text-muted-foreground">
                {Object.entries(status.data.approvalReasons).map(([reason, count]) => {
                  const key = commandApprovalReasonKey(reason);
                  return key ? <p key={reason} className="flex justify-between gap-3"><span>{t(key)}</span><span>{count}</span></p> : null;
                })}
              </div>
              {Object.keys(status.data.reuseMissReasons).length > 0 ? <div data-command-reuse-misses className="space-y-1 text-muted-foreground">
                <p>{t("commandApproval.reuse.title")}</p>
                {Object.entries(status.data.reuseMissReasons).map(([reason, count]) => {
                  const key = commandReuseMissReasonKey(reason);
                  return key ? <p key={reason} className="flex justify-between gap-3"><span>{t(key)}</span><span>{count}</span></p> : null;
                })}
              </div> : null}
            </> : null}
          </div>
        )}
        {revoke.isError ? <p role="alert" className="text-sm text-destructive">{t("commandApproval.revokeFailed")}</p> : null}
        <p className="text-xs text-muted-foreground">{t("commandApproval.revokeDescription")}</p>
        <Button variant="outline" disabled={revoke.isPending || status.isPending || status.isError} onClick={() => revoke.mutate()}>
          {revoke.isPending ? <Spinner /> : null}{t("commandApproval.revoke")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
