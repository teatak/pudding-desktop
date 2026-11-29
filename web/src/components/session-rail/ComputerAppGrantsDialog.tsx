import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { listComputerAppGrants, revokeComputerAppGrant } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import type { ComputerAppGrant } from "@/contracts/api";
import { AppIcon } from "@/components/AppIcon";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { useDesktopApplicationIdentity } from "@/hooks/useDesktopApplicationIdentity";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication } from "@/state/apiTransport";

export function ComputerAppGrantsDialog({ token, sessionID, onClose }: { token: string; sessionID: string; onClose: () => void }) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const queryClient = useQueryClient();
  const available = capabilities.configuration && capabilities.sessionManagement;
  const queryKey = queryKeys.computerAppGrants(sessionID);
  const grants = useQuery({
    queryKey,
    queryFn: () => listComputerAppGrants(token, sessionID),
    enabled: available && hasAPIAuthentication(token),
    staleTime: 0,
  });
  const revoke = useMutation({
    mutationFn: (appID: string) => revokeComputerAppGrant(token, sessionID, appID),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  if (!available) return null;

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent data-computer-app-grants className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("appGrant.title")}</DialogTitle>
          <DialogDescription>{t("appGrant.description")}</DialogDescription>
        </DialogHeader>
        {grants.isPending ? <Spinner /> : grants.isError ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">{t("appGrant.loadFailed")}</p>
            <Button variant="outline" onClick={() => void grants.refetch()}>{t("common.refresh")}</Button>
          </div>
        ) : grants.data.grants.length === 0 ? (
          <p data-app-grants-empty className="text-sm text-muted-foreground">{t("appGrant.empty")}</p>
        ) : (
          <>
            <ul className="max-h-[50dvh] space-y-3 overflow-y-auto">
              {grants.data.grants.map((grant) => (
                <ComputerAppGrantRow key={grant.appID} grant={grant} disabled={revoke.isPending} pending={revoke.isPending && revoke.variables === grant.appID} onRevoke={() => revoke.mutate(grant.appID)} />
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{t("appGrant.revokeDescription")}</p>
          </>
        )}
        {revoke.isError ? <p role="alert" className="text-sm text-destructive">{t("appGrant.revokeFailed")}</p> : null}
      </DialogContent>
    </Dialog>
  );
}

function ComputerAppGrantRow({ grant, disabled, pending, onRevoke }: { grant: ComputerAppGrant; disabled: boolean; pending: boolean; onRevoke: () => void }) {
  const { t, locale } = useI18n();
  const identity = useDesktopApplicationIdentity(grant.appID);
  const name = identity.data?.name || grant.appID;
  return (
    <li data-app-grant={grant.appID} className="flex items-center gap-3">
      <AppIcon size="md" className="shrink-0" src={identity.data?.iconURL} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={name}>{name}</p>
        {name !== grant.appID ? <p className="truncate text-xs text-muted-foreground" title={grant.appID}>{grant.appID}</p> : null}
        <p className="text-xs text-muted-foreground">{t("appGrant.grantedAt").replace("{time}", new Date(grant.createdAt).toLocaleString(locale))}</p>
      </div>
      <Button variant="outline" size="sm" disabled={disabled} aria-label={t("appGrant.revokeApp").replace("{app}", name)} onClick={onRevoke}>
        {pending ? <Spinner /> : null}{t("appGrant.revoke")}
      </Button>
    </li>
  );
}
