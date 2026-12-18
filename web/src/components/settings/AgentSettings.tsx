import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { APIError, deleteAgent, fetchACPCatalog, fetchLocalAgentCatalog, saveAgent, testAgent, type ACPCatalog, type AgentInput, type AgentProfile } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AgentCapabilities } from "@/components/AgentCapabilities";
import { AgentConfigBlock } from "@/components/AgentConfigBlock";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { BrandIcon } from "@/components/BrandIcons";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { ArrowLeft, Check, ChevronDown, ExternalLink, Plus, Trash } from "@/components/icons";
import { ProviderCustomCard } from "@/components/ProviderPresetCreateDialog";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAgentProfiles } from "@/hooks/useAgentProfiles";
import { useI18n } from "@/i18n";
import { writeACPCatalogCache } from "@/lib/acpCatalogCache";
import { agentPreset, agentPresets, type AgentPreset } from "@/lib/agentPresets";
import { openExternalURL } from "@/lib/desktopBridge";
import { antigravityProfileID, isStandardACP } from "@/lib/modelCatalog";
import { toast } from "@/lib/notifications";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { usesCookieAuthentication } from "@/state/apiTransport";
import { AgentEnvironment, type EnvRow } from "./AgentEnvironment";
import { CodexAccountSettings } from "./CodexAccountSettings";
import { SETTINGS_CARD_CLASS, SETTINGS_CONTENT_CLASS, SettingsSection } from "./shared";

const blank: AgentInput = { displayName: "", command: "", args: [], enabled: true };

type AgentDraft = Omit<AgentInput, "env"> & { envRows: EnvRow[] };

function agentDraft({ env, ...fields }: AgentInput): AgentDraft {
  return { ...fields, envRows: Object.entries(env ?? {}).map(([key, value]) => ({ key, value })) };
}

function agentInput({ envRows, ...fields }: AgentDraft, invalid: string): AgentInput {
  const env: Record<string, string> = Object.create(null);
  for (const row of envRows) {
    const key = row.key.trim();
    if (!key && !row.value) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || Object.hasOwn(env, key)) throw new Error(invalid);
    env[key] = row.value;
  }
  return Object.keys(env).length ? { ...fields, env } : fields;
}

function AgentPresets({ agents, onSelect }: { agents: AgentProfile[]; onSelect: (input: AgentInput) => void }) {
  const { t } = useI18n();
  const configured = new Set(agents.map(agent => agentPreset(agent.command)?.command));
  return (
    <div className="pudding-provider-preset-grid">
      {agentPresets.map(({ command, displayName, args, brand, env }) => {
        const added = configured.has(command);
        return (
          <button key={command} data-agent-preset={command} type="button" disabled={added}
            className="pudding-provider-preset-card disabled:pointer-events-none disabled:opacity-60"
            onClick={() => onSelect({ command, displayName, args, env, enabled: true })}>
            <BrandIcon name={brand} className="pudding-provider-preset-icon" />
            <span className="grid min-w-0 gap-0.5">
              <span className="truncate text-sm">{displayName}</span>
              {added ? (
                <span className="flex items-center gap-1 text-xs"><Check className="size-3" />{t("agents.added")}</span>
              ) : (
                <span className="truncate font-mono text-[11px] text-muted-foreground">{[command, ...args].join(" ")}</span>
              )}
            </span>
          </button>
        );
      })}
      <ProviderCustomCard onSelect={() => onSelect(blank)} />
    </div>
  );
}

async function refreshAgents(client: QueryClient, id: string, verified?: ACPCatalog) {
  const queryKey = id === antigravityProfileID ? queryKeys.localAgentCatalog() : queryKeys.acpCatalog(id);
  const standard = isStandardACP(id);
  if (standard) {
    // A reset would restore the previous configuration's initialData from disk.
    client.removeQueries({ queryKey, exact: true });
    writeACPCatalogCache(id, verified);
  }
  // Reuse an unchanged draft's probe so saving it doesn't launch the CLI again.
  if (verified?.status === "ready") client.setQueryData(queryKey, verified);
  await client.invalidateQueries({ queryKey: queryKeys.agents(), exact: true });
  if (!standard && verified?.status !== "ready") await client.resetQueries({ queryKey, exact: true });
  await client.resetQueries({ queryKey: queryKeys.localAgentQuota(id), exact: true });
}

export function AgentDialog({ token, agents, existing, initial, onClose, onCreated }: {
  agents: AgentProfile[];
  token: string;
  existing?: AgentProfile;
  initial?: AgentInput;
  onClose: () => void;
  onCreated?: (id: string, model: string) => void;
}) {
  const { t } = useI18n();
  const [input, setInput] = useState<AgentDraft | undefined>(() => {
    const profile = existing ?? initial;
    return profile && agentDraft(profile);
  });
  const client = useQueryClient();
  const request = useRef<AbortController | null>(null);
  const fields = useRef<HTMLDivElement>(null);
  const [guideOpen, setGuideOpen] = useState(!existing);
  useEffect(() => () => request.current?.abort(), []);
  const check = useMutation({
    mutationFn: (draft: AgentDraft) => {
      const profile = agentInput(draft, t("agents.invalidEnv"));
      request.current = new AbortController();
      return testAgent(token, profile, request.current.signal);
    },
    onError: (error, draft) => {
      if (error instanceof APIError && error.code === "local_agent_auth_required" && agentPreset(draft.command)) {
        setGuideOpen(true);
        if (fields.current) fields.current.scrollTop = 0;
      }
    },
  });
  const save = useMutation({
    mutationFn: (draft: AgentDraft) => saveAgent(token, agentInput(draft, t("agents.invalidEnv")), existing?.id),
    onSuccess: async (saved) => {
      const verified = isStandardACP(saved.id) && !saved.enabled ? undefined : check.data;
      await refreshAgents(client, saved.id, verified);
      if (onCreated && saved.enabled) {
        const agy = saved.id === antigravityProfileID;
        try {
          const catalog = await client.fetchQuery<ACPCatalog>({
            queryKey: agy ? queryKeys.localAgentCatalog() : queryKeys.acpCatalog(saved.id),
            queryFn: ({ signal }) => agy ? fetchLocalAgentCatalog(token, signal) : fetchACPCatalog(token, saved.id, signal),
            retry: false, staleTime: 5 * 60_000,
          });
          if (!agy && verified?.status !== "ready") writeACPCatalogCache(saved.id, catalog);
          const model = catalog.models.find(item => item.id === catalog.currentModelId) ?? catalog.models[0];
          if (catalog.status === "ready" && model) onCreated(saved.id, model.id);
          else toast.error(t("agents.savedOffline"));
        } catch {
          toast.error(t("agents.savedOffline"));
        }
      }
      onClose();
    },
  });
  function update(next: AgentDraft | undefined) {
    if (!next) setGuideOpen(true);
    setInput(next);
    check.reset();
    save.reset();
  }
  const busy = check.isPending || save.isPending;
  const disabled = busy || !input?.displayName.trim() || !input.command.trim();
  const preset = input && agentPreset(input.command);
  const error = check.error ?? save.error;
  const code = error instanceof APIError ? error.code : "";
  const errorText = code === "agent_conflict" ? t("agents.conflict")
    : code === "agent_invalid_env" ? t("agents.invalidEnv")
    : code === "agent_invalid_threshold" ? t("agents.agyAutoThresholdInvalid")
    : code === "local_agent_auth_required" ? t("agents.login")
    : save.error instanceof APIError && save.error.status === 400 ? t("agents.invalid")
    : error?.message;
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="flex max-h-[calc(100dvh-3rem)] flex-col gap-3 overflow-hidden sm:max-w-xl" data-agent-dialog="">
        <DialogHeader className="shrink-0">
          <DialogTitle>{t(existing ? "agents.edit" : "agents.add")}</DialogTitle>
          <DialogDescription>{t(input ? "agents.trust" : "agents.hint")}</DialogDescription>
        </DialogHeader>
        {input ? (
          <>
            <div ref={fields} className="-mx-1 grid min-h-0 auto-rows-max gap-3 overflow-y-auto p-1">
              {preset && <AgentHelp key={preset.command} preset={preset} open={guideOpen} onOpenChange={setGuideOpen} />}
              <label className="grid gap-1.5 text-sm">
                {t("provider.name")}
                <Input data-agent-field="name" value={input.displayName} disabled={busy}
                  onChange={event => update({ ...input, displayName: event.target.value })} />
              </label>
              <label className="grid gap-1.5 text-sm">
                {t("agents.command")}
                <Input className="font-mono" data-agent-field="command" value={input.command} disabled={busy}
                  onChange={event => update({ ...input, command: event.target.value })} />
              </label>
              <label className="grid gap-1.5 text-sm">
                {t("agents.args")}
                <Textarea className="max-h-36 min-h-10 font-mono text-sm" data-agent-field="args" value={input.args.join("\n")} disabled={busy}
                  onChange={event => update({ ...input, args: event.target.value ? event.target.value.split("\n") : [] })} />
              </label>
              <AgentEnvironment preset={preset} rows={input.envRows} disabled={busy}
                onChange={envRows => update({ ...input, envRows })} />
            </div>
            {errorText ? <p role="alert" className="max-h-20 shrink-0 overflow-y-auto break-words text-sm text-destructive">{errorText}</p>
              : check.data && (check.data.status === "ready"
                ? <div role="status" className="grid max-h-20 shrink-0 gap-1 overflow-y-auto text-muted-foreground">
                    <p className="text-sm text-success">
                      {check.data.models.length === 1 && check.data.models[0].id === "default" && !check.data.models[0].displayName
                        ? t("agents.defaultModel") : t("provider.connectionVerified", { count: check.data.models.length })}
                    </p>
                    <AgentCapabilities catalog={check.data} />
                  </div>
                : <p role="alert" className="text-sm text-destructive">{t("picker.acpNotInstalled", { agent: input.displayName })}</p>)}
            <DialogFooter className="shrink-0 flex-row flex-wrap justify-end pt-0">
              {!existing && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => update(undefined)}>
                <ArrowLeft />{t("agents.presets")}
              </Button>}
              <Button className="sm:ml-auto" data-agent-action="test" type="button" variant="outline" disabled={disabled}
                onClick={() => check.mutate(input)}>{check.isPending && <Spinner />}{t("provider.testConnection")}</Button>
              <Button type="button" data-agent-action="save" disabled={disabled} onClick={() => save.mutate(input)}>
                {save.isPending && <Spinner />}{t("common.save")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <div className="-mx-1 min-h-0 overflow-y-auto p-1">
            <AgentPresets agents={agents} onSelect={profile => update(agentDraft(profile))} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AgentHelp({ preset, open, onOpenChange }: {
  preset: AgentPreset;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const { login } = preset;
  const commands = typeof login === "string" ? [login] : login ? [login.command, login.prompt] : [];
  return (
    <Collapsible className={SETTINGS_CARD_CLASS} open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger data-agent-action="guide" className="group flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-medium hover:bg-interactive-hover">
        {t("agents.guide")}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground group-data-[state=open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="list-decimal space-y-1.5 pr-3 pb-3 pl-8 text-[13px] leading-5 text-muted-foreground">
          <li>
            <button type="button" data-agent-action="install" className="inline-flex items-center gap-1 text-left text-foreground hover:underline"
              onClick={() => void openExternalURL(preset.installURL)}>
              {t("agents.install", { agent: preset.displayName })} <ExternalLink className="size-3 shrink-0" />
            </button>
          </li>
          <li>
            {typeof login === "object" ? t("agents.interactiveLogin", login) : login ? t("agents.runLogin") : t("agents.login")}
            {commands.length > 0 && <div className="mt-1.5 flex gap-2 text-foreground">
              {commands.map(command => <AgentConfigBlock key={command} value={command} label={t("agents.copyCommand", { command })} />)}
            </div>}
          </li>
          <li>{t("agents.verifyLogin", { action: t("provider.testConnection") })}</li>
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function AgentSettings({ token }: { token: string }) {
  const capabilities = useClientCapabilities();
  if (!capabilities.nativeActions || usesCookieAuthentication()) return null;
  return (
    <div className={SETTINGS_CONTENT_CLASS}>
      <ACPSettings token={token} />
      <CodexAccountSettings token={token} />
    </div>
  );
}

function ACPSettings({ token }: { token: string }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const profiles = useAgentProfiles(token);
  const [editor, setEditor] = useState<{ existing?: AgentProfile; initial?: AgentInput }>();
  const [deleting, setDeleting] = useState<AgentProfile>();
  const change = useMutation({
    mutationFn: async ({ profile, remove }: { profile: AgentProfile; remove?: boolean }) => {
      if (remove) await deleteAgent(token, profile.id);
      else await saveAgent(token, { ...profile, enabled: !profile.enabled }, profile.id);
      await refreshAgents(client, profile.id);
    },
    onSuccess: () => setDeleting(undefined),
    onError: error => toast.error(error.message),
  });
  const agents = profiles.data?.agents ?? [];
  return (
    <>
      <SettingsSection title="ACP" action={agents.length ? (
        <Button variant="outline" size="sm" type="button" data-agent-action="add" onClick={() => setEditor({})}>
          <Plus />{t("agents.add")}
        </Button>
      ) : null}>
        <p className="text-sm text-muted-foreground">{t("agents.hint")}</p>
        {profiles.isLoading ? <Spinner /> : profiles.isError ? (
          <div role="alert" className="text-sm text-destructive">
            {profiles.error.message} <Button size="sm" variant="outline" onClick={() => void profiles.refetch()}>{t("common.retry")}</Button>
          </div>
        ) : agents.length === 0 ? <AgentPresets agents={agents} onSelect={initial => setEditor({ initial })} /> : (
          <ul className="grid gap-2">
            {agents.map(profile => (
              <li key={profile.id} data-agent-id={profile.id} className="flex min-w-0 items-center gap-3 rounded-xl border bg-card px-4 py-3">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" data-agent-action="edit"
                  onClick={() => setEditor({ existing: profile })}>
                  <BrandIcon name={agentPreset(profile.command)?.brand ?? profile.displayName} />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="truncate text-sm font-medium">{profile.displayName}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{profile.command}</span>
                  </span>
                </button>
                <Switch aria-label={profile.displayName} checked={profile.enabled} disabled={change.isPending}
                  onCheckedChange={() => change.mutate({ profile })} />
                <Button size="icon-sm" variant="ghost" type="button" disabled={change.isPending} aria-label={t("common.delete")}
                  data-agent-action="delete" onClick={() => setDeleting(profile)}><Trash /></Button>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
      {editor && <AgentDialog token={token} agents={agents} {...editor} onClose={() => setEditor(undefined)} />}
      <AlertDialog open={Boolean(deleting)} onOpenChange={open => { if (!open && !change.isPending) setDeleting(undefined); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("agents.delete", { name: deleting?.displayName ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("agents.deleteHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={change.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={change.isPending} data-agent-action="confirm-delete"
              onClick={event => {
                event.preventDefault();
                if (deleting) change.mutate({ profile: deleting, remove: true });
              }}>{t("common.delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
