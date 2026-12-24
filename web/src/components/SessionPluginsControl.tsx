import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PluginIcon, X } from "@/components/icons";
import { useEffect, useMemo, useState } from "react";
import { toast } from "@/lib/notifications";

import { cn } from "@/lib/utils";

import {
  pluginIconURL,
  listPlugins,
  unloadSessionPlugin,
  type PluginDefinition,
  type Session,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { PluginIdentityIcon, pluginDisplayName } from "@/components/PluginIdentity";
import { AppIcon } from "@/components/AppIcon";
import { AppPopoverContent, appPopoverControlItemStateClassName } from "@/components/AppPopover";
import { AppTooltip } from "@/components/AppTooltip";
import { ShellActionButton } from "@/components/ShellActionButton";
import { Spinner } from "@/components/Spinner";
import { Popover, PopoverAnchor } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { usePluginCatalog } from "@/hooks/usePluginCatalog";
import { pluginCatalogByInstalledID } from "@/lib/pluginCatalog";

export function SessionPluginsControl({ session, token }: { session: Session; token: string }) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [listScope, setListScope] = useState<"overflow" | "all">("all");
  const loadedPluginIDs = session.loadedPluginIDs ?? [];
  const loadedPluginCount = loadedPluginIDs.length;
  const pluginsQuery = useQuery({
    queryKey: queryKeys.plugins(),
    queryFn: () => listPlugins(token),
    enabled: Boolean(token && loadedPluginIDs.length),
    staleTime: 30_000,
  });
  const pluginsByID = useMemo(
    () => new Map((pluginsQuery.data?.plugins ?? []).map((plugin) => [plugin.id, plugin])),
    [pluginsQuery.data?.plugins],
  );
  const catalogQuery = usePluginCatalog(token, Boolean(loadedPluginIDs.length && pluginsQuery.data?.plugins.some((plugin) => plugin.source === "installed")));
  const catalogByID = useMemo(
    () => pluginCatalogByInstalledID(catalogQuery.data?.items ?? [], pluginsQuery.data?.plugins ?? []),
    [catalogQuery.data?.items, pluginsQuery.data?.plugins],
  );
  const unloadMutation = useMutation({
    mutationFn: (pluginID: string) => unloadSessionPlugin(token, session.id, pluginID),
    onSuccess: (updated) => {
      queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (previous) =>
        previous
          ? {
              sessions: previous.sessions.map((item) => (item.id === updated.id ? updated : item)),
            }
          : previous,
      );
      queryClient.setQueryData(queryKeys.session(updated.id), updated);
    },
    onError: () => toast.error(t("plugins.sessionUnloadFailed")),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.sessions() }),
  });

  const maxVisibleSlots = 5;
  const visibleCount = loadedPluginCount > maxVisibleSlots ? maxVisibleSlots - 1 : loadedPluginCount;
  const visiblePluginIDs = loadedPluginIDs.slice(0, visibleCount);
  const hiddenPluginCount = loadedPluginCount - visibleCount;
  const popoverPluginIDs = listScope === "overflow" ? loadedPluginIDs.slice(visibleCount) : loadedPluginIDs;

  useEffect(() => {
    if (!popoverPluginIDs.length) setOpen(false);
  }, [popoverPluginIDs.length]);

  if (!loadedPluginCount) {
    return null;
  }

  const loadedPluginsLabel = t("plugins.sessionLoadedCount").replace("{count}", String(loadedPluginCount));

  function openList(scope: "overflow" | "all") {
    setListScope(scope);
    setOpen(true);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className="flex h-8 shrink-0 items-center">
          <div className="pudding-session-plugins-wide group/plugins flex items-center">
            {visiblePluginIDs.map((pluginID) => {
              const plugin = pluginsByID.get(pluginID);
              const name = plugin ? pluginDisplayName(plugin, t, locale, catalogByID.get(pluginID)) : pluginID;
              const pending = unloadMutation.isPending && unloadMutation.variables === pluginID;
              return (
                <div
                  key={pluginID}
                  className="group/plugin relative -ml-2.5 inline-grid size-8 shrink-0 place-items-center transition-[margin] duration-150 first:ml-0 group-hover/plugins:-ml-1 group-hover/plugins:first:ml-0 group-focus-within/plugins:-ml-1 group-focus-within/plugins:first:ml-0 hover:z-10 focus-within:z-10"
                >
                  <AppTooltip content={name}>
                    <span tabIndex={0} aria-label={name} className="inline-grid size-8 place-items-center rounded-full">
                      <SessionPluginIcon plugin={plugin} token={token} />
                    </span>
                  </AppTooltip>
                  <button
                    aria-label={t("plugins.sessionUnload").replace("{name}", name)}
                    className={cn(
                      "absolute top-0.5 right-0.5 z-20 grid size-3 place-items-center rounded-full border border-border bg-background text-muted-foreground shadow-xs transition-colors duration-100",
                      "hover:border-destructive hover:bg-destructive hover:text-destructive-foreground",
                      "focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none",
                      pending
                        ? "pointer-events-auto opacity-100"
                        : "pointer-events-none opacity-0 group-hover/plugin:pointer-events-auto group-hover/plugin:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100",
                    )}
                    disabled={pending}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      unloadMutation.mutate(pluginID);
                    }}
                  >
                    {pending ? (
                      <Spinner className="size-2" />
                    ) : (
                      <X className="size-2" data-icon-weight="strong" />
                    )}
                  </button>
                </div>
              );
            })}
            {hiddenPluginCount > 0 ? (
              <button
                aria-label={loadedPluginsLabel}
                aria-expanded={open}
                aria-haspopup="dialog"
                className="group/count relative z-10 -ml-2.5 inline-grid size-8 shrink-0 place-items-center rounded-full transition-[margin] duration-150 group-hover/plugins:-ml-1 group-focus-within/plugins:-ml-1 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                type="button"
                onClick={() => openList("overflow")}
              >
                <span className="grid size-6 place-items-center rounded-full border border-border bg-background text-[10px] font-medium tabular-nums text-foreground shadow-2xs ring-1 ring-[var(--agent-console-chrome-background)] transition-colors group-hover/count:bg-accent group-hover/count:text-accent-foreground">
                  +{hiddenPluginCount}
                </span>
              </button>
            ) : null}
          </div>
          <ShellActionButton
            aria-label={loadedPluginsLabel}
            aria-expanded={open}
            aria-haspopup="dialog"
            className="pudding-session-plugins-compact pudding-toolbar-icon-button hidden"
            size="icon-sm"
            onClick={() => openList("all")}
          >
            <PluginIcon />
          </ShellActionButton>
        </div>
      </PopoverAnchor>
      <AppPopoverContent
        aria-label={loadedPluginsLabel}
        align="end"
        side="bottom"
        sideOffset={8}
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-48 max-w-(--radix-popover-content-available-width) overflow-y-auto p-1.5"
      >
        <div className="pudding-menu-list grid grid-cols-1 gap-0.5">
          {popoverPluginIDs.map((pluginID) => {
            const plugin = pluginsByID.get(pluginID);
            const name = plugin ? pluginDisplayName(plugin, t, locale, catalogByID.get(pluginID)) : pluginID;
            const pending = unloadMutation.isPending && unloadMutation.variables === pluginID;
            return (
              <div key={pluginID} className={cn("flex h-9 min-w-0 items-center gap-2 rounded-md px-2 text-sm", appPopoverControlItemStateClassName)}>
                <SessionPluginIcon plugin={plugin} token={token} />
                <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
                <button
                  aria-label={t("plugins.sessionUnload").replace("{name}", name)}
                  className="pudding-round-action grid size-6 shrink-0 place-items-center text-muted-foreground hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  disabled={pending}
                  type="button"
                  onClick={() => unloadMutation.mutate(pluginID)}
                >
                  {pending ? <Spinner className="size-3" /> : <X className="size-3.5" data-icon-weight="subtle" />}
                </button>
              </div>
            );
          })}
        </div>
      </AppPopoverContent>
    </Popover>
  );
}

function SessionPluginIcon({ plugin, token }: { plugin: PluginDefinition | undefined; token: string }) {
  return (
    <span className="relative inline-grid size-6 place-items-center rounded-full ring-1 ring-[var(--agent-console-chrome-background)] [&_[data-slot=identity-icon]]:!size-6 [&_[data-slot=identity-icon]>:is(svg,img,[data-slot=identity-icon-image])]:scale-[0.85]">
      {plugin ? (
        <PluginIdentityIcon plugin={plugin} iconSrc={pluginIconURL(token, plugin)} shape="circle" size="sm" />
      ) : (
        <AppIcon shape="circle" size="sm" />
      )}
    </span>
  );
}
