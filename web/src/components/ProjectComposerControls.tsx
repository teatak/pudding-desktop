import type { ApprovalMode, ApprovalModel } from "@/contracts/api";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, FolderOpen, Hand, ShieldAlert, ShieldCheck } from "@/components/icons";
import { useEffect, useRef, useState, type PointerEvent, type ReactElement } from "react";
import { toast } from "@/lib/notifications";

import { getProject, updateSession, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import {
  AppPopoverContent as PopoverContent,
  appPopoverItemStateClassName,
  appPopoverSelectedItemStateClassName,
} from "@/components/AppPopover";
import { ModelCatalogMenu } from "@/components/ModelCatalogMenu";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { pathBasename } from "@/lib/displayPath";
import { formatModelLabel } from "@/lib/model";
import { useModelDisplayName } from "@/state/modelDisplayNameStore";
import { useAgentProfiles } from "@/hooks/useAgentProfiles";
import { antigravityProfileID, codexProfileID, isStandardACP } from "@/lib/modelCatalog";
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
    mutationFn: (patch: Pick<Parameters<typeof updateSession>[2], "approvalMode" | "approvalModel">) =>
      updateSession(token, session.id, patch),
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
  return <ApprovalModePicker token={token} value={session.approvalMode} provider={session.provider} model={session.model}
    busy={save.isPending} savingModel={save.isPending && !!save.variables.approvalModel}
    onChange={approvalMode => save.mutate({ approvalMode })}
    approvalModel={session.approvalModel}
    onApprovalModelChange={approvalModel => save.mutate({ approvalModel })} />;
}

function AutoApprovalSettings({ token, value, provider, conversationModel, onChange, onClose, busy, children }: {
  token: string;
  value?: ApprovalModel;
  provider?: string;
  conversationModel?: string;
  onChange: (model: ApprovalModel) => void;
  onClose: () => void;
  busy: boolean;
  children: ReactElement;
}) {
  const { t } = useI18n();
  const [openedBy, setOpenedBy] = useState<"hover" | "action" | null>(null);
  const returnFocus = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const timer = useRef<number>(undefined);
  const cancelClose = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const scheduleClose = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    cancelClose();
    // Keep the panel open while crossing the gap from the mode to its settings.
    timer.current = window.setTimeout(() => setOpenedBy(null), 220);
  };
  const follow = t("composer.followConversationModel");
  const displayName = useModelDisplayName(provider, conversationModel);
  const selectModel = (next: ApprovalModel) => {
    onClose();
    if (next.provider !== value?.provider || next.model !== value?.model || next.codexAccountID !== value?.codexAccountID) onChange(next);
  };
  return (
    <Popover open={openedBy !== null} onOpenChange={open => setOpenedBy(open ? "action" : null)}>
      <div className="group/auto relative" data-submenu-open={openedBy ? "" : undefined}
        onPointerEnter={event => {
          cancelClose();
          if (!busy && event.pointerType !== "touch") setOpenedBy(current => current ?? "hover");
        }}
        onPointerLeave={scheduleClose}
        onKeyDown={event => {
          if (busy || event.key !== "ArrowRight") return;
          event.preventDefault();
          cancelClose();
          returnFocus.current = event.target as HTMLElement;
          setOpenedBy("action");
          requestAnimationFrame(() => toggle.current?.focus());
        }}>
        {children}
        <PopoverTrigger asChild onClick={event => {
          // A click after hovering the row should keep its settings open.
          if (openedBy === "hover") {
            event.preventDefault();
            setOpenedBy("action");
          }
        }}>
          <button type="button" disabled={busy} aria-label={t("composer.aiApproval")}
            className="absolute inset-y-0 right-0 flex w-8 justify-center rounded-md pt-2 text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden">
            <ChevronRight className="size-3.5" />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent side="right" align="end" sideOffset={12} collisionPadding={8}
        aria-label={t("composer.projectApproval.auto")}
        className="max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[90vw] gap-0 overflow-y-auto p-0"
        onPointerEnter={cancelClose} onPointerLeave={scheduleClose}
        onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onKeyDown={event => {
          if (event.key !== "ArrowLeft" || event.target instanceof HTMLInputElement) return;
          event.preventDefault();
          setOpenedBy(null);
          returnFocus.current?.focus();
        }}>
        <div className={cn("space-y-1 p-3", value?.enabled && "border-b border-border/60 pb-2.5")}>
          <label className="flex items-center justify-between gap-2 text-[13px] font-medium">
            {t("composer.aiApproval")}
            <Switch ref={toggle} size="sm" aria-label={t("composer.aiApproval")} disabled={busy} checked={value?.enabled ?? false}
              onCheckedChange={enabled => onChange({ ...value, enabled })} />
          </label>
          <details className="group text-[11px] leading-4 text-muted-foreground">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden [&::-webkit-details-marker]:hidden">
              <span className="flex-1 text-balance">{t("composer.approvalModelDesc")}</span>
              <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 group-open:rotate-90" />
            </summary>
            <p className="mt-1">{t("composer.approvalModelDetails")}</p>
          </details>
        </div>
        {value?.enabled && <ModelCatalogMenu token={token} disabled={busy}
          selected={value.provider && value.model ? { provider: value.provider, model: value.model, codexAccountID: value.codexAccountID } : undefined}
          defaultLabel={follow}
          defaultDetail={conversationModel ? formatModelLabel(conversationModel, displayName) : undefined}
          clearLabel={follow}
          onClear={() => selectModel({ enabled: true })}
          onSelect={({ provider, model, codexAccountID }) => selectModel({ enabled: true, provider, model, codexAccountID })} />}
      </PopoverContent>
    </Popover>
  );
}

function ACPApprovalScope({ provider, token }: { provider: string; token: string }) {
  const { t } = useI18n();
  const profile = useAgentProfiles(token).data?.agents.find(item => item.id === provider);
  return <p className="px-2 py-1.5 text-xs text-muted-foreground">{t("composer.acpApproval.scope", { agent: profile?.displayName ?? "ACP" })}</p>;
}

export function ApprovalModePicker({
  token,
  value,
  provider,
  model,
  busy = false,
  savingModel = false,
  onChange,
  approvalModel,
  onApprovalModelChange,
}: {
  token: string;
  value: ApprovalMode;
  provider?: string;
  model?: string;
  busy?: boolean;
  savingModel?: boolean;
  onChange: (approvalMode: ApprovalMode) => void;
  approvalModel?: ApprovalModel;
  onApprovalModelChange: (model: ApprovalModel) => void;
}) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const [open, setOpen] = useState(false);
  // Keep the trigger focusable for Radix and its icon stable while the model saves.
  const disableTrigger = busy && !savingModel;
  const agent = provider === antigravityProfileID ? "Antigravity" : provider === codexProfileID ? "Codex" : undefined;
  const standardACP = Boolean(isStandardACP(provider));
  const CurrentApprovalIcon = value ? approvalModeIcons[value] : null;
  const currentLabel = value ? t(`composer.projectApproval.${value}`) : t("composer.projectApproval");
  function describeMode(mode: ApprovalMode) {
    if (standardACP) return t(`composer.acpApproval.${mode}`);
    if (!agent || mode === "full") return t(`composer.projectApproval.${mode}.desc`);
    return t(`composer.${agent === "Codex" ? "codexApproval" : "agyApproval"}.${mode}`);
  }
  return (
    <Popover open={open} onOpenChange={next => { if (!next || !busy) setOpen(next); }}>
      <PopoverTrigger asChild>
        <Button
          aria-label={`${t("composer.projectApproval")}: ${currentLabel}`}
          className={cn(
            "pudding-composer-approval-control h-8 max-w-32 gap-1.5 rounded-full px-2 text-xs font-normal text-muted-foreground",
            value === "full" && "text-warning hover:text-warning",
          )}
          disabled={disableTrigger}
          aria-disabled={savingModel || undefined}
          size="sm"
          type="button"
          variant="ghost"
        >
          {disableTrigger ? <Spinner className="size-4" /> : CurrentApprovalIcon ? (
            <CurrentApprovalIcon className="size-4 shrink-0" />
          ) : null}
          <span className="pudding-composer-approval-label min-w-0 truncate">{currentLabel}</span>
        </Button>
      </PopoverTrigger>
      {/* Unmount both panels together before the saving state can dim the model list. */}
      {open && <PopoverContent
        align="start"
        aria-label={t("composer.projectApproval")}
        className="max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-24px)] gap-0.5 overflow-y-auto p-1.5"
        collisionPadding={12}
        side="top"
        sideOffset={8}
      >
        {provider && standardACP && <ACPApprovalScope token={token} provider={provider} />}
        <div role="radiogroup" aria-label={t("composer.projectApproval")} className="pudding-menu-list grid gap-0.5"
          aria-description={agent ? t("composer.localAgentApproval.scope", { agent }) : t("composer.projectApproval.scope")}>
          {approvalModes.map((mode) => {
            const ApprovalIcon = approvalModeIcons[mode];
            const selected = value === mode;
            const hasSettings = mode === "auto" && capabilities.configuration;
            const button = (
              <button
                key={mode}
                disabled={busy}
                aria-checked={selected}
                aria-label={t(`composer.projectApproval.${mode}`)}
                className={cn(
                  "relative flex min-h-11 w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden",
                  appPopoverItemStateClassName,
                  hasSettings && "pr-8",
                  hasSettings && !selected && "group-data-[submenu-open]/auto:bg-interactive-hover",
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
                {selected && <Check className={cn("absolute top-2 size-3.5", hasSettings ? "right-8" : "right-2")} />}
              </button>
            );
            return hasSettings ? (
              <AutoApprovalSettings key={mode} token={token} value={approvalModel} provider={provider} conversationModel={model}
                busy={busy} onChange={onApprovalModelChange} onClose={() => setOpen(false)}>
                {button}
              </AutoApprovalSettings>
            ) : button;
          })}
        </div>
      </PopoverContent>}
    </Popover>
  );
}
