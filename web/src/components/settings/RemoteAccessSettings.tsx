import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import QRCode from "qrcode";
import { toast } from "@/lib/notifications";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { Check, ChevronDown, Copy, ExternalLink, MonitorSmartphone, QrCode, Server, ShieldCheck, Wifi } from "@/components/icons";
import { useActionFeedback } from "@/components/ActionFeedback";
import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SETTINGS_CARD_CLASS, SETTINGS_CONTENT_CLASS, SettingsSection, SettingsToggleRow } from "@/components/settings/shared";
import { useI18n } from "@/i18n";
import { copyText } from "@/lib/clipboard";
import { remoteAccessBridge, type RemoteAccessMode, type RemoteAccessBridge, type RemoteAccessStatus } from "@/lib/desktopBridge";
import { cn } from "@/lib/utils";

type SettingsInput = Parameters<RemoteAccessBridge["saveSettings"]>[0];
type PairingLink = Awaited<ReturnType<RemoteAccessBridge["createPairing"]>>;
const statusKey = ["desktop-remote-access"] as const;
const modes = ["lan", "relay"] as const;

function editableSettings(status: RemoteAccessStatus): SettingsInput {
  return { enabled: status.settings.enabled, lan: { ...status.settings.lan }, relay: { enabled: status.settings.relay.enabled, url: status.settings.relay.url, credential: "" } };
}

function PairingQR({ url }: { url: string }) {
  const { t } = useI18n();
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void QRCode.toDataURL(url, { width: 224, margin: 4, errorCorrectionLevel: "M" })
      .then(data => { if (active) setImage(data); })
      .catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [url]);
  return error ? <p role="alert">{error}</p> : image ? <img className="rounded-lg" src={image} alt={t("remote.qr")} width={224} height={224} /> : <Spinner />;
}

export function RemoteAccessSettings({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t, locale } = useI18n();
  const bridge = remoteAccessBridge();
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: statusKey, queryFn: () => bridge!.getStatus(), enabled: Boolean(bridge), refetchInterval: 2000 });
  const form = useForm({ defaultValues: { relay: { url: "", credential: "" } } });
  const dirty = form.formState.isDirty;
  const [links, setLinks] = useState<Partial<Record<RemoteAccessMode, PairingLink>>>({});
  const [pairingMode, setPairingMode] = useState<RemoteAccessMode | null>(null);
  const [enableAfterSetup, setEnableAfterSetup] = useState(false);
  const [relayGuideOpen, setRelayGuideOpen] = useState(false);
  const [now, setNow] = useState(Date.now());
  const copied = useActionFeedback();
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const savedRelayURL = status.data?.settings.relay.url;
  const relayURL = form.watch("relay.url").trim();
  const canKeepCredential = status.data?.settings.relay.credentialConfigured && (
    !savedRelayURL || savedRelayURL === relayURL || (
      URL.canParse(savedRelayURL) && URL.canParse(relayURL) && new URL(savedRelayURL).origin === new URL(relayURL).origin
    )
  );
  useEffect(() => {
    if (!dirty && savedRelayURL !== undefined) form.reset({ relay: { url: savedRelayURL, credential: "" } });
  }, [savedRelayURL, dirty, form]);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
  const save = useMutation({
    mutationFn: ({ input }: { input: SettingsInput; relayForm?: boolean }) => bridge!.saveSettings(input),
    onSuccess: (updated, { relayForm }) => {
      if (relayForm) {
        form.reset({ relay: { url: updated.settings.relay.url, credential: "" } });
        setEnableAfterSetup(false);
      }
      queryClient.setQueryData(statusKey, updated);
    },
  });
  const action = useMutation({
    mutationFn: async ({ kind, id, mode, useIP }: { kind: "create" | "cancel" | "revoke"; id?: string; mode?: RemoteAccessMode; useIP?: boolean }) => {
      if (kind === "create") {
        if (id) {
          await bridge!.cancelPairing(id);
          setLinks(current => Object.fromEntries(Object.entries(current).filter(([, value]) => value.id !== id)));
        }
        return { mode: mode!, link: await bridge!.createPairing(mode!, useIP) };
      }
      if (kind === "cancel") await bridge!.cancelPairing(id!);
      if (kind === "revoke") await bridge!.revokeDevice(id!);
      if (id) setLinks(current => Object.fromEntries(Object.entries(current).filter(([, value]) => value.id !== id)));
      if (kind === "cancel") setPairingMode(null);
      return null;
    },
    onSuccess: async result => {
      await queryClient.invalidateQueries({ queryKey: statusKey });
      if (result) {
        setLinks(current => ({ ...current, [result.mode]: result.link }));
      }
    },
  });
  const copy = async (value: string) => {
    try { await copyText(value); copied.show(value); }
    catch { toast.error(t("remote.copyFailed")); }
  };
  if (!bridge) return <p>{t("remote.desktopRequired")}</p>;
  if (!status.data) return status.error ? <p role="alert">{status.error.message}</p> : <Spinner />;
  const current = status.data;
  const switches = save.isPending ? save.variables.input : current.settings;
  const toggle = (key: RemoteAccessMode | "enabled", enabled: boolean) => {
    const input = editableSettings(current);
    if (key === "relay" && enabled && (!input.relay.url || !current.settings.relay.credentialConfigured)) {
      setEnableAfterSetup(true);
      return;
    }
    if (key === "enabled") {
      input.enabled = enabled;
      if (!enabled) setEnableAfterSetup(false);
    } else input[key].enabled = enabled;
    save.mutate({ input });
  };
  const saveRelay = form.handleSubmit(({ relay }) => {
    const input = editableSettings(current);
    input.relay = { ...input.relay, ...relay, enabled: enableAfterSetup || input.relay.enabled };
    save.mutate({ input, relayForm: true });
  });
  const ready = (mode: RemoteAccessMode) => current[mode].state === "connected";
  const validLink = (mode: RemoteAccessMode) => {
    const link = links[mode];
    const pairing = link && current.pairings.find(item => item.id === link.id);
    const addresses = mode === "lan" ? [current.lan.url, current.lan.ipURL] : [current.relay.url];
    return link && pairing && ready(mode) && now < Date.parse(pairing.expiresAt) &&
      addresses.some(url => url && new URL(url).origin === pairing.origin) ? link : undefined;
  };
  const activeLink = pairingMode ? validLink(pairingMode) : undefined;
  const creatingLink = action.variables?.kind === "create" && action.variables.mode === pairingMode;
  const lanName = current.lanHostname || current.detectedLANAddress;
  const hasPairingAlternative = pairingMode === "lan" && activeLink && current.lan.ipURL && current.lan.url !== current.lan.ipURL;
  const pairingUsesIP = hasPairingAlternative && new URL(activeLink.url).origin === new URL(current.lan.ipURL!).origin;
  const showRelayConfig = relayGuideOpen || enableAfterSetup || dirty || switches.relay.enabled || Boolean(savedRelayURL);
  const guideURL = `https://github.com/teatak/pudding-relay/blob/main/README${locale.startsWith("zh") ? ".zh-CN" : ""}.md`;

  return <div className={SETTINGS_CONTENT_CLASS} data-remote-access-settings>
    <div className="grid gap-5">
      <div className={SETTINGS_CARD_CLASS}>
        <SettingsToggleRow
          checked={switches.enabled} onChange={enabled => toggle("enabled", enabled)} disabled={save.isPending}
          id="remote-enabled" label={t("remote.enable")} description={t("remote.settingsHint")}
        />
      </div>
      <SettingsSection title={t("remote.connections")}>
        <p className="text-xs leading-5 text-muted-foreground">{t("remote.scope")}</p>
        {modes.map(mode => {
          const connection = current[mode];
          const address = connection.url;
          const Icon = mode === "lan" ? Wifi : Server;
          return <section key={mode} className={SETTINGS_CARD_CLASS} data-remote-mode={mode}>
            <div className="flex items-center gap-3 p-4">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground"><Icon className="size-5" /></span>
              <div className="grid min-w-0 flex-1 gap-1">
                <h3 id={`remote-${mode}-title`} className="text-sm font-semibold">{t(`remote.${mode}`)}</h3>
                <p id={`remote-${mode}-hint`} className="text-xs leading-5 text-muted-foreground">{t(`remote.${mode}Hint`)}</p>
              </div>
              <Switch id={`remote-${mode}-enabled`} aria-labelledby={`remote-${mode}-title`} aria-describedby={`remote-${mode}-hint`}
                checked={switches[mode].enabled} onCheckedChange={enabled => toggle(mode, enabled)} disabled={save.isPending || !switches.enabled} />
            </div>
            {mode === "lan" ? <div className="grid gap-1 border-t border-border/50 px-4 py-3">
              <span className="text-xs text-muted-foreground">{t("remote.lanAddress")}</span>
              <div className="flex min-w-0 items-center gap-1.5 text-sm font-medium" data-lan-address>
                {address && ready(mode) ? <>
                  <a href={address} target="_blank" rel="noreferrer" className="break-all hover:underline">{new URL(address).host}</a>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={t("remote.copyAddress")} onClick={() => void copy(address)}>
                    {copied.message === address ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                  </Button>
                </> : <span className="break-all">{lanName ? `${lanName}:${current.settings.lan.port}` : "—"}</span>}
              </div>
              {current.lanHostname && current.detectedLANAddress ? <p className="text-xs text-muted-foreground">{t("remote.listenHost")} · {current.detectedLANAddress}</p> : null}
            </div> : <>
              {showRelayConfig ? <form onSubmit={saveRelay} className="grid gap-3 border-t border-border/50 px-4 py-3.5">
                <div className="flex min-w-0 items-center justify-between gap-2 rounded-md bg-muted/40 px-2.5 py-1">
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    <span className="shrink-0 text-muted-foreground">{t("remote.desktopID")}</span>
                    <code className="truncate font-mono text-[11px] text-foreground/90">{current.desktopID}</code>
                  </div>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={t("remote.copyDesktopID")} title={t("remote.copyDesktopID")} onClick={() => void copy(current.desktopID)}>
                    {copied.message === current.desktopID ? <Check className="size-3.5" aria-label={t("common.copied")} /> : <Copy className="size-3.5" />}
                  </Button>
                </div>
                <div className="grid gap-3 @min-[34rem]:grid-cols-2">
                  <label className="grid gap-1.5 text-xs font-medium">{t("remote.relayURL")}
                    <Input type="url" disabled={save.isPending && save.variables.relayForm} {...form.register("relay.url")} required={enableAfterSetup || switches.relay.enabled} placeholder="https://relay.example.com" autoComplete="off" spellCheck={false} />
                  </label>
                  <label className="grid gap-1.5 text-xs font-medium">{t("remote.credential")}
                    <Input type="password" required={(enableAfterSetup || switches.relay.enabled) && !canKeepCredential} autoComplete="new-password" disabled={save.isPending && save.variables.relayForm} {...form.register("relay.credential")} placeholder={canKeepCredential ? t("remote.credentialSaved") : t("remote.credentialPlaceholder")} />
                  </label>
                </div>
                <div className="grid gap-0.5 text-[11px] leading-4 text-muted-foreground">
                  <p>{t("remote.credentialHint")}</p>
                  <p>{t("remote.relayTrust")}</p>
                </div>
                {dirty || enableAfterSetup ? <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" disabled={save.isPending} onClick={() => {
                    form.reset({ relay: { url: current.settings.relay.url, credential: "" } });
                    setEnableAfterSetup(false);
                  }}>{t("remote.discard")}</Button>
                  <Button type="submit" size="sm" disabled={save.isPending}>{t(enableAfterSetup ? "remote.saveEnableRelay" : "remote.save")}</Button>
                </div> : null}
              </form> : null}
              <div className="border-t border-border/50 px-4 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
                    <span>{t("remote.relaySetupHint")}</span>
                    <a href={guideURL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-foreground/80 underline underline-offset-4 hover:text-foreground">
                      {t("remote.deployGuide")}<ExternalLink className="size-3" />
                    </a>
                  </div>
                  <Button type="button" size="sm" variant="ghost" aria-expanded={relayGuideOpen} aria-controls="remote-relay-setup"
                    onClick={() => setRelayGuideOpen(open => !open)}>
                    {t("remote.configureRelay")}<ChevronDown className={cn("size-4 transition-transform", relayGuideOpen && "rotate-180")} />
                  </Button>
                </div>
                {relayGuideOpen ? <ol id="remote-relay-setup" className="mt-2.5 mb-1 grid gap-3 rounded-lg bg-muted/30 p-3 text-xs leading-5">
                  <li className="flex gap-2.5"><span className="flex size-5 shrink-0 items-center justify-center rounded-full border bg-background text-[11px]">1</span><div className="grid gap-0.5">
                    <span className="font-medium">{t("remote.relayStep1")}</span><span className="text-muted-foreground">{t("remote.relayDeployHint")}</span>
                  </div></li>
                  <li className="flex gap-2.5"><span className="flex size-5 shrink-0 items-center justify-center rounded-full border bg-background text-[11px]">2</span><div className="grid gap-0.5">
                    <span className="font-medium">{t("remote.relayStep2")}</span><span className="text-muted-foreground">{t("remote.registrationHint")}</span>
                  </div></li>
                  <li className="flex gap-2.5"><span className="flex size-5 shrink-0 items-center justify-center rounded-full border bg-background text-[11px]">3</span><div className="grid gap-0.5">
                    <span className="font-medium">{t("remote.relayStep3")}</span><span className="text-muted-foreground">{t("remote.relayConnectHint")}</span>
                  </div></li>
                </ol> : null}
              </div>
            </>}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 bg-muted/20 px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
                <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs", connection.state === "connected" ? "text-success" : connection.state === "error" ? "text-destructive" : "text-muted-foreground")}>
                  {connection.state === "connecting" ? <Spinner className="size-3" /> : <span className="size-1.5 rounded-full bg-current" />}{t(`remote.state.${connection.state}`)}
                </span>
                {mode === "relay" && address && ready(mode) ? <div className="flex min-w-0 items-center gap-1">
                  <a href={address} title={address} target="_blank" rel="noreferrer" className="truncate text-xs text-muted-foreground underline underline-offset-4">{new URL(address).host}</a>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={t("remote.copyAddress")} title={t("remote.copyAddress")} onClick={() => void copy(address)}>{copied.message === address ? <Check className="size-3.5" aria-label={t("common.copied")} /> : <Copy className="size-3.5" />}</Button>
                </div> : null}
              </div>
              <Button id={`remote-${mode}-pair`} type="button" size="sm" variant="outline" disabled={!ready(mode) || save.isPending || (mode === "relay" && dirty) || action.isPending} onClick={() => {
                setPairingMode(mode);
                if (!validLink(mode)) action.mutate({ kind: "create", mode });
                else action.reset();
              }}>
                <QrCode className="size-4" />{t(validLink(mode) ? "remote.showPairing" : "remote.createPairing")}
              </Button>
            </div>
            {connection.error ? <p role="alert" className="break-words border-t border-border/50 px-4 py-3 text-xs text-destructive">
              {mode === "lan" && connection.error === "remote_select_local_ipv4_address" && !current.detectedLANAddress ? t("remote.waitingForNetwork") : connection.error}
            </p> : null}
          </section>;
        })}
      </SettingsSection>
      {save.error ? <p role="alert" className="text-sm text-destructive">{save.error.message}</p> : null}
    </div>
    <SettingsSection title={t("remote.devices")} action={<span className="text-xs tabular-nums text-muted-foreground">{current.devices.length}</span>}>
      <div className={cn(SETTINGS_CARD_CLASS, "divide-y divide-border/50")}>
        {current.devices.length === 0 ? <div className="flex items-center gap-3 p-4 text-muted-foreground">
          <MonitorSmartphone className="size-5 shrink-0" /><div className="grid gap-1"><p className="text-sm">{t("remote.noDevices")}</p><p className="text-xs leading-5">{t("remote.devicesHint")}</p></div>
        </div> : current.devices.map(device => <div key={device.id} className="flex items-start gap-3 p-4">
          <MonitorSmartphone className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
          <div className="grid min-w-0 flex-1 gap-1"><p className="text-sm font-medium">{device.name}</p>
            <p className="break-all text-xs leading-5 text-muted-foreground">{t(`remote.${device.mode}`)} · {device.origin}</p>
            <p className="text-xs leading-5 text-muted-foreground">{t("remote.connectedAt")} {new Date(device.createdAt).toLocaleString(locale)} · {t("remote.expires")} {new Date(device.expiresAt).toLocaleDateString(locale)}</p>
          </div>
          <Button type="button" variant="ghost" size="sm" disabled={action.isPending} onClick={() => action.mutate({ kind: "revoke", id: device.id })}>{t("remote.revoke")}</Button>
        </div>)}
      </div>
    </SettingsSection>
    {status.error || (action.error && !pairingMode) ? <p role="alert" className="text-sm text-destructive">{status.error?.message || action.error?.message}</p> : null}
    <Dialog open={pairingMode !== null} onOpenChange={open => { if (!open) setPairingMode(null); }}>
      <DialogContent data-remote-pair-dialog className="pudding-settings-control-surface sm:max-w-sm">
        <DialogHeader><DialogTitle>{t("remote.pairDevice")}</DialogTitle><DialogDescription>{pairingMode ? t(`remote.${pairingMode}`) : ""} · {t("remote.scanHint")}</DialogDescription></DialogHeader>
        {action.error && <p role="alert" className="text-sm text-destructive">{action.error.message}</p>}
        {creatingLink && action.isPending ? <div className="grid place-items-center py-8"><Spinner /></div> : activeLink ? <div className="grid justify-items-center gap-4">
          {hasPairingAlternative ? <Tabs
            id="remote-pair-by-address"
            activationMode="manual"
            value={pairingUsesIP ? "ip" : "name"}
            onValueChange={value => {
              const nextUseIP = value === "ip";
              if (nextUseIP !== pairingUsesIP && !action.isPending) {
                action.mutate({ kind: "create", id: activeLink.id, mode: "lan", useIP: nextUseIP });
              }
            }}
          >
            <TabsList>
              <TabsTrigger value="name" disabled={action.isPending}>{t("remote.pairByName")}</TabsTrigger>
              <TabsTrigger value="ip" disabled={action.isPending}>{t("remote.pairByIP")}</TabsTrigger>
            </TabsList>
          </Tabs> : null}
          <PairingQR key={activeLink.id} url={activeLink.url} />
          <p className="text-xs tabular-nums text-muted-foreground">{t("remote.expires")} {new Date(activeLink.expiresAt).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</p>
          <Button type="button" className="w-full" variant="outline" onClick={() => void copy(activeLink.url)}>{copied.message === activeLink.url ? <Check className="size-4" /> : <Copy className="size-4" />}{t(copied.message === activeLink.url ? "common.copied" : "remote.copyPairing")}</Button>
          <a href={activeLink.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-4">{t("remote.openPairing")}<ExternalLink className="size-3" /></a>
          <div className="flex items-start gap-2 rounded-md bg-muted/40 p-3 text-xs leading-5 text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0" />{t("remote.pairingHint")}</div>
          <Button type="button" variant="ghost" size="sm" disabled={action.isPending} onClick={() => action.mutate({ kind: "cancel", id: activeLink.id })}>{t("remote.cancelPairing")}</Button>
        </div> : creatingLink && action.isError && pairingMode && ready(pairingMode)
          ? <Button variant="outline" onClick={() => action.mutate({ kind: "create", mode: pairingMode, useIP: action.variables.useIP })}>{t("common.retry")}</Button>
          : <p className="py-8 text-center text-sm text-muted-foreground">{t("remote.pairingEnded")}</p>}
      </DialogContent>
    </Dialog>
  </div>;
}
