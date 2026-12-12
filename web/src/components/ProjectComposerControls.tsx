import type { ApprovalMode } from "@/contracts/api";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FolderOpen, Hand, ShieldAlert, ShieldCheck } from "@/components/icons";
import { useState } from "react";
import { toast } from "@/lib/notifications";

import { getProject, updateSession, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import {
  AppPopoverContent as PopoverContent,
  appPopoverItemStateClassName,
  appPopoverSelectedItemStateClassName,
} from "@/components/AppPopover";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { pathBasename } from "@/lib/displayPath";
import { antigravityProfileID, codexProfileID } from "@/lib/modelCatalog";
import { cn } from "@/lib/utils";

const approvalModes: ApprovalMode[] = ["ask", "auto", "full"];
const approvalModeIcons = {
  ask: Hand,
  auto: ShieldCheck,
  full: ShieldAlert,
};

export function DraftProjectName({ projectID, token }: { projectID: string; token: string }) {
  const { t } = useI18n();
  const projectQuery = useQuery({
    queryKey: queryKeys.project(projectID),
    queryFn: () => getProject(token, projectID),
    enabled: hasAPIAuthentication(token) && Boolean(projectID),
  });
  const projectName = projectQuery.data?.name || pathBasename(projectQuery.data?.rootDirs[0] || "") || t("composer.projectLoading");
  return (
    <span
      className="pudding-composer-project-name flex h-8 min-w-0 max-w-36 shrink items-center gap-1.5 rounded-full bg-muted/60 px-2 text-xs font-normal text-foreground"
    >
      {projectQuery.isLoading ? (
        <Spinner className="size-3" />
      ) : (
        <FolderOpen className="size-3 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 truncate">{projectName}</span>
    </span>
  );
}

export function SessionApprovalPicker({ session, token, onSaved }: { session: Session; token: string; onSaved?: (updated: Session) => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: (approvalMode: ApprovalMode) => updateSession(token, session.id, { approvalMode }),
    onSuccess: updated => {
      onSaved?.(updated);
      client.setQueryData(queryKeys.session(updated.id), updated);
      client.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), previous => previous && ({
        sessions: previous.sessions.map(item => item.id === updated.id ? updated : item),
      }));
      void client.invalidateQueries({ queryKey: queryKeys.children(updated.id) });
      void client.invalidateQueries({ queryKey: queryKeys.commandApprovals(updated.id) });
    },
    onError: () => toast.error(t("composer.projectApprovalSaveFailed")),
  });
  return <ApprovalModePicker value={session.approvalMode} provider={session.provider}
    busy={save.isPending} onChange={value => save.mutate(value)} />;
}

export function ApprovalModePicker({
  value,
  provider,
  busy = false,
  onChange,
}: {
  value: ApprovalMode;
  provider?: string;
  busy?: boolean;
  onChange: (approvalMode: ApprovalMode) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const agent = provider === antigravityProfileID ? "Antigravity" : provider === codexProfileID ? "Codex" : undefined;
  const CurrentApprovalIcon = value ? approvalModeIcons[value] : null;
  const currentLabel = value ? t(`composer.projectApproval.${value}`) : t("composer.projectApproval");
  function describeMode(mode: ApprovalMode) {
    if (!agent) return t(`composer.projectApproval.${mode}.desc`);
    if (mode === "full") return t("composer.localAgentApproval.full", { agent });
    const native = t(`composer.${agent === "Codex" ? "codexApproval" : "agyApproval"}.${mode}`);
    return mode === "auto" ? `${native} ${t("composer.projectApproval.auto.desc")}` : native;
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          aria-label={`${t("composer.projectApproval")}: ${currentLabel}`}
          className={cn(
            "pudding-composer-approval-control h-8 max-w-32 gap-1.5 rounded-full px-2 text-xs font-normal text-muted-foreground",
            value === "full" && "text-warning hover:text-warning",
          )}
          disabled={busy}
          size="sm"
          type="button"
          variant="ghost"
        >
          {busy ? <Spinner className="size-4" /> : CurrentApprovalIcon ? (
            <CurrentApprovalIcon className="size-4 shrink-0" />
          ) : null}
          <span className="pudding-composer-approval-label min-w-0 truncate">{currentLabel}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t("composer.projectApproval")}
        className="w-80 gap-0.5 p-1.5"
        collisionPadding={12}
        role="radiogroup"
        side="top"
        sideOffset={8}
      >
        <p data-session-approval-scope className="px-2 py-1.5 text-xs text-muted-foreground">
          {agent ? t("composer.localAgentApproval.scope", { agent }) : t("composer.projectApproval.scope")}
        </p>
        {approvalModes.map((mode) => {
          const ApprovalIcon = approvalModeIcons[mode];
          const selected = value === mode;
          return (
            <button
              key={mode}
              aria-checked={selected}
              aria-label={t(`composer.projectApproval.${mode}`)}
              className={cn(
                "relative flex min-h-11 w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden",
                appPopoverItemStateClassName,
                selected && appPopoverSelectedItemStateClassName,
              )}
              role="radio"
              type="button"
              onClick={() => {
                if (mode !== value) {
                  onChange(mode);
                }
                setOpen(false);
              }}
            >
              <ApprovalIcon
                className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground", mode === "full" && "text-warning")}
              />
              <span className="grid min-w-0 flex-1">
                <span className={cn("text-[13px] leading-4 font-medium", selected && "pr-5", mode === "full" && "text-warning")}>
                  {t(`composer.projectApproval.${mode}`)}
                </span>
                <span className="text-[11px] leading-4 text-muted-foreground">
                  {describeMode(mode)}
                </span>
              </span>
              {selected ? <Check className="absolute top-2 right-2 size-3.5" /> : null}
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
