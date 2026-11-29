import { lazy, Suspense, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { setPluginEnabled, type PluginConnection, type PluginDefinition } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { SectionEmptyState } from "@/components/SectionState";
import { SectionSelectTrigger } from "@/components/SectionForm";
import { Select, SelectValue } from "@/components/ui/select";
import { AppSelectContent, AppSelectItem } from "@/components/AppSelectContent";
import { AppIcon } from "@/components/AppIcon";
import { Blocks, Cable, PowerOff, SlidersVertical, Users } from "@/components/icons";
import { PluginIdentityIcon, pluginDisplayName } from "@/components/PluginIdentity";
import { Spinner } from "@/components/Spinner";
import { usePluginCatalog } from "@/hooks/usePluginCatalog";
import { useI18n } from "@/i18n";
import { OFFICIAL_PLUGIN_REGISTRY, localizedText, pluginCatalogKey, pluginRegistryIconURL, pluginRegistryLocalID } from "@/lib/pluginCatalog";
import type { WidgetRequestIssue, WidgetSourceReadiness } from "./widgetReadiness";

const ConnectionDialog = lazy(() => import("@/components/PluginsPane").then(module => ({ default: module.ConnectionDialog })));

export function WidgetConnectionPrompt({ token, source, kind, banner = false, connections, canConfigure,
  onSelect, onRetry, busy = false }: {
  token: string; source?: WidgetSourceReadiness;
  kind: Exclude<WidgetSourceReadiness["kind"], "ready"> | WidgetRequestIssue | "snapshot";
  banner?: boolean; connections: PluginConnection[]; canConfigure: boolean;
  onSelect: (slot: string, connectionID: string) => Promise<unknown>;
  onRetry: () => void; busy?: boolean;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate();
  const catalog = usePluginCatalog(token, kind === "install" && canConfigure);
  const candidates = catalog.data.items.filter(item => pluginRegistryLocalID(item) === source?.pluginID);
  const entry = candidates.length === 1 ? candidates[0] : undefined;
  const plugin = source?.plugin;
  const name = plugin ? pluginDisplayName(plugin, t, locale) : localizedText(entry?.title, locale) || source?.pluginID || "";
  const [editing, setEditing] = useState<{ plugin: PluginDefinition; connection?: PluginConnection } | null>(null);
  const manage = () => void navigate({ to: "/", search: plugin ? { view: "plugins", plugin: plugin.id } : { view: "plugins" } });
  const mutation = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => action(),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.plugins(), exact: true }),
        client.invalidateQueries({ queryKey: queryKeys.pluginConnections() }),
        ...(source ? [client.invalidateQueries({ queryKey: queryKeys.pluginConnectionBindings(source.pluginID) })] : []),
      ]);
      onRetry();
    },
  });
  const openInstallation = () => void navigate({ to: "/", search: entry
    ? { view: "plugins", catalogPlugin: pluginCatalogKey(entry) } : { view: "plugins" } });
  const pending = busy || mutation.isPending;
  const buttonSize = banner ? "sm" : "lg";
  const buttonClass = banner ? undefined : "px-4";
  const action = (label: string, onClick: () => void, disabled = false) => (
    <Button size={buttonSize} className={buttonClass} disabled={pending || disabled} onClick={onClick}>
      {pending ? <Spinner /> : null}
      {label}
    </Button>
  );
  const setup = ["install", "enable", "connect", "select", "reauthorize", "endpoint"].includes(kind);
  const controls = <>
    {kind === "install" ? action(t("studio.connection.installPlugin"), openInstallation) : null}
    {canConfigure && kind === "enable" && plugin ? action(t("studio.connection.enable"), () => mutation.mutate(() => setPluginEnabled(token, plugin.id, true))) : null}
    {canConfigure && (kind === "connect" || kind === "reauthorize") && plugin ? action(t(kind === "reauthorize" ? "studio.connection.reauthorize" : "plugins.connectionConnect"), () => setEditing({ plugin, connection: kind === "reauthorize" ? source?.connection : undefined })) : null}
    {kind === "select" && source && source.connections.length > 0 ? (
      <Select disabled={pending} onValueChange={id => mutation.mutate(() => onSelect(source.slot, id))}>
        <SectionSelectTrigger className="w-56" size={banner ? "sm" : "default"} aria-label={t("studio.selectAccount")}><SelectValue placeholder={t("studio.selectAccount")} /></SectionSelectTrigger>
        <AppSelectContent>{source.connections.map(connection => <AppSelectItem key={connection.id} value={connection.id}>{connection.name || connection.account?.login || connection.id}</AppSelectItem>)}</AppSelectContent>
      </Select>
    ) : null}
    {setup && kind !== "install" && (kind === "endpoint" || kind === "select" || !canConfigure) ? <Button size={buttonSize} className={buttonClass} variant="outline" onClick={manage}>{t("studio.connection.manage")}</Button> : null}
    {kind === "permissions" ? <Button size={buttonSize} className={buttonClass} variant="outline" onClick={manage}>{t("studio.connection.manage")}</Button> : null}
    {!setup ? action(t("common.retry"), onRetry) : null}
  </>;
  const details = <>
    {mutation.error ? <p role="alert" className="text-xs text-destructive">{t("studio.connection.actionFailed")}</p> : null}
  </>;
  const title = t(`studio.connection.${kind}Title` as Parameters<typeof t>[0], { name });
  const description = t(`studio.connection.${kind}Hint` as Parameters<typeof t>[0], { name });
  const iconSrc = entry ? pluginRegistryIconURL(entry, entry.sourceURL || OFFICIAL_PLUGIN_REGISTRY) : undefined;
  const pluginIcon = plugin ? (
    <PluginIdentityIcon plugin={plugin} />
  ) : entry ? (
    <AppIcon icon={entry.icon} src={iconSrc} />
  ) : (
    <Blocks />
  );
  const promptIcon = (() => {
    switch (kind) {
      case "install":
        return pluginIcon;
      case "connect":
      case "reauthorize":
        return <Cable />;
      case "enable":
        return <PowerOff />;
      case "select":
        return <Users />;
      case "endpoint":
        return <SlidersVertical />;
      default:
        return undefined;
    }
  })();
  const isError = kind === "permissions" || kind === "network" || kind === "credentials" || kind === "snapshot";

  return <>
    {banner ? <div role="status" data-widget-connection-state={kind} data-widget-connection-banner className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-muted/40 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1"><p className="font-medium">{title}</p><p className="text-xs text-muted-foreground">{description}</p>{details}</div>
      <div className="flex items-center gap-2">{controls}</div>
    </div> : <div data-widget-connection-state={kind} className="flex h-full items-center justify-center p-6">
      <SectionEmptyState className="w-full max-w-lg border-0" title={title} description={description}
        icon={promptIcon}
        error={isError}
        action={<><div className="flex flex-wrap items-center justify-center gap-2">{controls}</div>{details}</>} />
    </div>}
    {editing ? <Suspense fallback={null}><ConnectionDialog token={token} editing={editing} connections={connections} onOpenChange={open => { if (!open) setEditing(null); }} /></Suspense> : null}
  </>;
}
