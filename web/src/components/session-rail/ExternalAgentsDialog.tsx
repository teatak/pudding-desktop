import { useEffect, useRef, useState } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createAgentInvite, getSession, listExternalAgents, revokeExternalAgent } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Copy, RefreshCw } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { useI18n } from "@/i18n";
import { copyText } from "@/lib/clipboard";
import { desktopBridge } from "@/lib/desktopBridge";
import { cn } from "@/lib/utils";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import antigravityIcon from "@/assets/mcp-clients/antigravity.png";
import codexIcon from "@/assets/mcp-clients/codex.png";
import geminiIcon from "@/assets/mcp-clients/gemini.png";
import { ExternalAgentIcon } from "@/components/ExternalAgentIcon";
import { formatExternalAgentDisplayName } from "@/mcp/externalAgent";
import { isSessionTurnRunning } from "./activity";
import { useOverlayStore } from "@/state/overlayStore";
import { isWindowsShell } from "@/state/shell";

function commandArgument(value: string) {
  if (/^[\w./:@%+=,-]+$/.test(value)) return value;
  // Windows command lines keep interior backslashes and double trailing ones before the closing quote.
  const escaped = isWindowsShell()
    ? value.replace(/(\\*)"/g, '$1$1\\"').replace(/\\+$/, "$&$&")
    : value.replace(/["\\$`]/g, "\\$&");
  return '"' + escaped + '"';
}

function useClipboardCopy() {
  const copy = useMutation({ mutationFn: copyText, networkMode: "always", gcTime: 0 });
  const { isSuccess, reset } = copy;
  useEffect(() => {
    if (!isSuccess) return;
    const timer = window.setTimeout(reset, 2000);
    return () => window.clearTimeout(timer);
  }, [isSuccess, reset]);
  return copy;
}

function ConfigBlock({ value, label }: { value: string; label: string }) {
  const { t } = useI18n();
  const copy = useClipboardCopy();
  return <div className="flex min-h-0 flex-1 flex-col gap-1.5">
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col rounded-lg border border-border/70 bg-muted/40">
      <pre className="selectable-text max-h-44 flex-1 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere] py-2.5 pl-3 pr-10 font-mono text-xs leading-relaxed"><code>{value}</code></pre>
      <Button type="button" variant="ghost" size="icon-xs" className="absolute top-1.5 right-1.5 text-muted-foreground"
        title={label} aria-label={copy.isSuccess ? t("common.copied") : label} onClick={() => copy.mutate(value)}>
        {copy.isSuccess ? <Check className="text-success" /> : <Copy />}
      </Button>
    </div>
    {copy.error && <p role="alert" className="text-xs text-destructive">{t("agent.manualCopy")}</p>}
  </div>;
}

// All panels share a grid cell so changing clients keeps the dialog in place.
const setupPanelClass = "col-start-1 row-start-1 flex min-w-0 flex-col gap-2 data-[state=inactive]:invisible";

const setupClients = [
  { name: "Gemini App", icon: geminiIcon },
  { name: "Codex", icon: codexIcon },
  { name: "Antigravity", icon: antigravityIcon },
];
export const agentSetupClientNames = setupClients.map(({ name }) => name);

function AgentSetupTabs({ enabled }: { enabled: boolean }) {
  const { t } = useI18n();
  const readConfig = desktopBridge()?.widgetMCP?.config;
  const config = useQuery({
    queryKey: queryKeys.desktopMCPConfig(), queryFn: readConfig ?? skipToken,
    enabled: enabled && !!readConfig, networkMode: "always", staleTime: Infinity,
  });
  if (!readConfig) return null;
  const data = config.data;
  const commandLine = data ? [data.command, ...data.args].map(commandArgument).join(" ") : "";
  return <>
    <Tabs defaultValue={isWindowsShell() ? "Antigravity" : "Gemini App"}>
      <TabsList aria-label={t("agent.setup")} className="grid w-full grid-cols-3 border border-border/60 bg-muted/60 p-1 group-data-horizontal/tabs:h-auto">
        {setupClients.map(({ name, icon }) => <TabsTrigger key={name} value={name} className="h-auto w-full gap-2 px-2.5 py-1.5 text-xs">
          <img src={icon} alt="" className="size-6 shrink-0 rounded-sm object-contain" />
          {name}
        </TabsTrigger>)}
      </TabsList>
      {data && <div className="grid min-w-0 pt-2">
        <TabsContent value="Gemini App" forceMount className={setupPanelClass}>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("agent.geminiSetup")}</p>
          <ConfigBlock label={t("agent.copyCommand")} value={commandLine} />
        </TabsContent>
        <TabsContent value="Codex" forceMount className={setupPanelClass}>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("agent.codexSetup")}</p>
          <ConfigBlock label={t("agent.config")} value={`[mcp_servers.pudding]\ncommand = ${JSON.stringify(data.command)}\nargs = ${JSON.stringify(data.args)}`} />
        </TabsContent>
        <TabsContent value="Antigravity" forceMount className={setupPanelClass}>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("agent.antigravitySetup")}</p>
          <ConfigBlock label={t("agent.config")} value={JSON.stringify({ mcpServers: { pudding: data } }, null, 2)} />
        </TabsContent>
      </div>}
    </Tabs>
    {config.isLoading && <p role="status" className="text-xs text-muted-foreground">{t("common.loading")}</p>}
    {config.error && <p role="alert" className="text-sm text-destructive">{config.error.message}</p>}
  </>;
}

function AgentSetup() {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  if (!desktopBridge()?.widgetMCP?.config) return null;
  return <Collapsible open={expanded} onOpenChange={setExpanded} className="min-w-0 border-t border-border/70 pt-2.5">
    <CollapsibleTrigger asChild>
      <Button variant="ghost" size="sm" className="group/setup -ml-2">
        <ChevronRight className="transition-transform group-data-[state=open]/setup:rotate-90" />{t("agent.setup")}
      </Button>
    </CollapsibleTrigger>
    <CollapsibleContent className="min-w-0 pt-2">
      <AgentSetupTabs enabled={expanded} />
    </CollapsibleContent>
  </Collapsible>;
}

function SetupStepper({ step, mcpConnected }: { step: 1 | 2; mcpConnected: boolean }) {
  const { t } = useI18n();
  return <ol aria-label={t("agent.setupSteps")} className="flex items-center gap-2 text-xs">
    <li aria-current={step === 1 ? "step" : undefined} className="flex shrink-0 items-center gap-1.5">
      <span className={cn(
        "inline-flex size-5 items-center justify-center rounded-full text-[11px] font-medium",
        step === 1
          ? "bg-primary text-primary-foreground"
          : mcpConnected ? "bg-success/15 text-success" : "bg-muted text-foreground",
      )}>
        {step === 2 ? <Check className="size-3" /> : "1"}
      </span>
      <span className={step === 1 ? "font-medium text-foreground" : "text-muted-foreground"}>{t("agent.stepSetup")}</span>
    </li>
    <li aria-hidden="true" className="h-px flex-1 bg-border/70" />
    <li aria-current={step === 2 ? "step" : undefined} className="flex shrink-0 items-center gap-1.5">
      <span className={cn(
        "inline-flex size-5 items-center justify-center rounded-full text-[11px] font-medium",
        step === 2 ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
      )}>
        2
      </span>
      <span className={step === 2 ? "font-medium text-foreground" : "text-muted-foreground"}>{t("agent.stepInvite")}</span>
    </li>
  </ol>;
}

function AgentInvitation({ getSessionID, token, replacing, busy }: {
  getSessionID: () => Promise<string>; token: string; replacing: boolean; busy: boolean;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const { data: offer, mutate: issue, error, isPending } = useMutation({
    mutationFn: async () => {
      const sessionID = await getSessionID();
      return { ...await createAgentInvite(token, sessionID), sessionID };
    },
    networkMode: "always", retry: false, gcTime: 0,
  });
  const copy = useClipboardCopy();
  const [unavailable, setUnavailable] = useState<"agent.expired" | "agent.redeemed" | null>(null);
  useEffect(() => {
    if (!offer || unavailable) return;
    const timer = window.setTimeout(() => setUnavailable("agent.expired"), Math.max(0, Date.parse(offer.expiresAt) - Date.now()));
    const unsubscribe = desktopBridge()?.widgetMCP?.onInviteRedeemed(offer.invite, () => {
      window.clearTimeout(timer);
      setUnavailable("agent.redeemed");
      void client.invalidateQueries({ queryKey: queryKeys.externalAgents(offer.sessionID) });
      void client.invalidateQueries({ queryKey: queryKeys.desktopMCPStatus() });
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe?.();
    };
  }, [client, offer, unavailable]);
  const { isSuccess: copied, reset: resetCopy } = copy;

  const message = offer && !unavailable ? t("agent.invitation", { code: offer.invite }) : "";
  function copyInvitation() {
    if (message && offer && Date.parse(offer.expiresAt) > Date.now()) {
      copy.mutate(message);
      return;
    }
    resetCopy();
    setUnavailable(null);
    issue(undefined, { onSuccess: next => {
      if (Date.parse(next.expiresAt) > Date.now()) copy.mutate(t("agent.invitation", { code: next.invite }));
    } });
  }
  const action = t(error ? "common.retry" : unavailable ? "agent.newInvite" : copied ? "common.copied" : replacing ? "agent.replace" : "agent.invite");
  return <section className="min-w-0 space-y-2.5 rounded-xl border border-border/70 bg-muted/25 p-3">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0 space-y-0.5">
        <h3 className="text-sm font-medium">{t("agent.inviteTarget")}</h3>
        <p className="text-xs leading-relaxed text-muted-foreground">{t(busy ? "agent.replaceBusy" : replacing ? "agent.replaceHint" : "agent.inviteHint")}</p>
      </div>
      <Button
        type="button"
        size="sm"
        variant={message ? "secondary" : "default"}
        className="shrink-0 gap-1.5"
        disabled={busy || isPending || copy.isPending}
        aria-label={action}
        onClick={copyInvitation}
      >
        {isPending ? <Spinner className="size-3.5" /> : unavailable || error ? <RefreshCw /> : copied ? <Check className="text-success" /> : <Copy />}
        {action}
      </Button>
    </div>
    {message && !busy ? (
      <div className="rounded-lg border border-border/70 bg-background/70 px-3 py-2">
        <p className="selectable-text whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">{message}</p>
      </div>
    ) : (error || unavailable) ? (
      <p role={error ? "alert" : "status"} className={error ? "text-xs text-destructive" : "text-xs leading-relaxed text-muted-foreground"}>
        {error?.message ?? t(unavailable!)}
      </p>
    ) : null}
    {copy.error && message && <p role="alert" className="text-xs text-destructive">{t("agent.manualCopy")}</p>}
  </section>;
}

type ExternalAgentsDialogProps = {
  token: string;
  onClose: (createdSessionID?: string) => void;
} & ({ sessionID: string; createSession?: never } | { sessionID?: never; createSession: () => Promise<string> });

export function ExternalAgentsDialog({ token, sessionID: initialID, createSession, onClose }: ExternalAgentsDialogProps) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [createdID, setCreatedID] = useState<string>();
  const sessionID = initialID ?? createdID;
  async function getSessionID() {
    if (initialID !== undefined) return initialID;
    if (createdID) return createdID;
    // Keep the session even if issuing or copying its invitation fails.
    const id = await createSession();
    setCreatedID(id);
    return id;
  }
  const session = useQuery({
    queryKey: queryKeys.session(sessionID ?? ""), queryFn: sessionID ? () => getSession(token, sessionID) : skipToken, networkMode: "always",
  });
  const key = queryKeys.externalAgents(sessionID ?? "");
  const bindings = useQuery({
    queryKey: key, queryFn: sessionID ? () => listExternalAgents(token, sessionID) : skipToken, networkMode: "always", refetchInterval: 3000,
  });
  const bridge = desktopBridge()?.widgetMCP;
  const readConfig = bridge?.config;
  const readStatus = bridge?.status;
  const onStatusChanged = bridge?.onStatusChanged;
  const mcpStatus = useQuery({
    queryKey: queryKeys.desktopMCPStatus(), queryFn: readStatus ?? skipToken,
    enabled: !!readStatus, networkMode: "always", staleTime: 0,
  });
  useEffect(() => onStatusChanged?.(() => {
    void client.invalidateQueries({ queryKey: queryKeys.desktopMCPStatus() });
  }), [client, onStatusChanged]);
  const revoke = useMutation({
    networkMode: "always",
    mutationFn: (id: string) => revokeExternalAgent(token, sessionID!, id),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const agents = (bindings.data?.bindings ?? []).map(agent => ({ ...agent, label: formatExternalAgentDisplayName(agent.name, agent.title) }));
  const running = useOverlayStore(state => !!session.data && isSessionTurnRunning(session.data, state.runningTurns, state.turnPhases));
  const statusReady = !readStatus || mcpStatus.isFetched;
  const ready = statusReady && (!initialID || !!(bindings.data && session.data));
  const hasBound = agents.length > 0 || (mcpStatus.data?.hasBound ?? false);
  const connectedCount = mcpStatus.data?.connectedCount ?? 0;
  const mcpConnected = connectedCount > 0;
  const firstTimeMode = !!readConfig && !hasBound;

  const [manualStep, setManualStep] = useState<1 | 2 | null>(null);
  const prevStateRef = useRef<{ initialID?: string; connectedCount: number } | null>(null);
  useEffect(() => {
    if (!statusReady) return;
    const previous = prevStateRef.current;
    prevStateRef.current = { initialID, connectedCount };
    if (!previous || previous.initialID !== initialID) {
      setManualStep(null);
      return;
    }
    if (firstTimeMode && connectedCount > previous.connectedCount) setManualStep(2);
  }, [connectedCount, firstTimeMode, initialID, statusReady]);
  const step: 1 | 2 = manualStep ?? (mcpConnected ? 2 : 1);
  const error = session.error || bindings.error || revoke.error || mcpStatus.error;

  return <Dialog open onOpenChange={open => { if (!open) onClose(createdID); }}>
    <DialogContent className="max-h-[85dvh] overflow-x-hidden overflow-y-auto sm:max-w-lg">
      <DialogHeader className="min-w-0 pr-6">
        <DialogTitle>{t(agents.length ? "agent.manage" : initialID ? "agent.connect" : "agent.connectExternal")}</DialogTitle>
        <DialogDescription className="break-words">
          {!sessionID ? t("agent.newSessionAccess") : session.data && t("agent.access", { title: session.data.title || t("session.untitled") })}
        </DialogDescription>
      </DialogHeader>

      {ready && firstTimeMode && <SetupStepper step={step} mcpConnected={mcpConnected} />}

      {ready && firstTimeMode && step === 1 && <section className="min-w-0 space-y-3">
        <div className="space-y-0.5">
          <h3 className="text-sm font-medium">{t("agent.setup")}</h3>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("agent.setupFirstHint")}</p>
        </div>
        <AgentSetupTabs enabled />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
          <span role="status" className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {mcpConnected ? <>
              <Check className="size-3.5 shrink-0 text-success" />
              <span className="text-foreground">{t("agent.mcpConnected")}</span>
            </> : <>
              <Spinner className="size-3.5 shrink-0" />
              <span>{t("agent.waitingMCP")}</span>
            </>}
          </span>
          <Button type="button" size="sm" onClick={() => setManualStep(2)}>
            {t("agent.nextStep")}
            <ArrowRight />
          </Button>
        </div>
      </section>}

      {ready && firstTimeMode && step === 2 && mcpConnected && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-success/20 bg-success/10 px-3 py-2 text-xs leading-relaxed text-foreground">
          <Check className="mt-0.5 size-3.5 shrink-0 text-success" />
          <span>{t("agent.mcpConnectedHint")}</span>
        </div>
      )}

      {ready && (!firstTimeMode || step === 2) && (
        <AgentInvitation key={initialID} getSessionID={getSessionID} token={token} replacing={agents.length > 0} busy={agents.length > 0 && running} />
      )}

      {ready && firstTimeMode && step === 2 && (
        <div className="flex items-center justify-between pt-0.5">
          <Button type="button" variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={() => setManualStep(1)}>
            <ArrowLeft />
            {t("agent.backToSetup")}
          </Button>
        </div>
      )}

      {ready && !firstTimeMode && agents.length > 0 && <section className="min-w-0 space-y-2 border-t border-border/70 pt-3">
        <h3 className="text-xs font-medium text-muted-foreground">{t("agent.bound")}</h3>
        <ul className="divide-y divide-border/60 rounded-lg border border-border/70 bg-muted/20">
          {agents.map(agent => {
            const duplicate = agents.some(other => other.id !== agent.id && other.label === agent.label);
            const label = duplicate ? `${agent.label} · ${agent.id.slice(-6)}` : agent.label;
            return <li key={agent.id} className="flex min-w-0 items-center justify-between gap-3 px-3 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <ExternalAgentIcon pngBase64={agent.iconPNGBase64} />
                <span data-agent-label title={agent.name} className="truncate text-sm font-medium">{label}</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="shrink-0 text-muted-foreground hover:text-destructive"
                aria-label={t("agent.disconnectAgent", { name: label })}
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(agent.id)}
              >
                {t("agent.disconnect")}
              </Button>
            </li>;
          })}
        </ul>
      </section>}

      {ready && !firstTimeMode && <AgentSetup />}

      {error && <p role="alert" className="text-sm text-destructive">{error.message}</p>}
    </DialogContent>
  </Dialog>;
}
