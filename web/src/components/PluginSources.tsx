import { HubSourcePicker } from "@/components/HubSourcePicker";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import { Link2, Plus, Trash2 } from "lucide-react";

import { queryKeys } from "@/api/queryKeys";
import { AppTooltip } from "@/components/AppTooltip";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { SectionAlertDialogContent } from "@/components/SectionDialog";
import { Spinner } from "@/components/Spinner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usePluginCatalog } from "@/hooks/usePluginCatalog";
import { useI18n } from "@/i18n";
import { fetchPluginRegistry, localizedText } from "@/lib/pluginCatalog";
import {
  addPluginSource,
  normalizePluginSourceURL,
  pluginSourcesKey,
  removePluginSource,
  type PluginLibrarySource,
} from "@/lib/pluginSources";

export function PluginSources({
  token,
  catalog,
  onAdded,
}: {
  token: string;
  catalog: ReturnType<typeof usePluginCatalog>;
  onAdded: () => void;
}) {
  const { t, locale } = useI18n();
  const client = useQueryClient();
  const [url, setURL] = useState("");
  const [invalidURL, setInvalidURL] = useState(false);
  const [removing, setRemoving] = useState<PluginLibrarySource | null>(null);

  const add = useMutation({
    mutationFn: async (targetURL: string) => {
      const registry = await fetchPluginRegistry(targetURL);
      const source = await addPluginSource(token, targetURL);
      client.setQueryData(queryKeys.pluginCatalogSource(source.url), registry);
      return source;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: pluginSourcesKey });
      setURL("");
      onAdded();
    },
    onError: (error) => toast.error(t("plugins.sources.failed"), { description: error.message }),
  });

  const remove = useMutation({
    mutationFn: (source: PluginLibrarySource) => removePluginSource(token, source.id),
    onSuccess: async () => {
      setRemoving(null);
      await client.invalidateQueries({ queryKey: pluginSourcesKey });
    },
    onError: (error) => toast.error(t("plugins.sources.removeFailed"), { description: error.message }),
  });

  return (
    <div className="flex min-w-0 flex-col gap-4" data-plugin-sources>
      <HubSourcePicker type="plugin" existingURLs={catalog.sources.map(source=>source.url)} pending={add.isPending} onAdd={url=>add.mutate(url)} />
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          let normalized: string;
          try {
            normalized = normalizePluginSourceURL(url);
          } catch {
            setInvalidURL(true);
            return;
          }
          setInvalidURL(false);
          add.mutate(normalized);
        }}
      >
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="url"
              required
              aria-label={t("plugins.sources.url")}
              aria-invalid={invalidURL}
              placeholder="https://example.com/plugins/registry.json"
              value={url}
              onChange={(event) => setURL(event.target.value)}
              disabled={add.isPending}
              className="h-9.5 rounded-lg border-border/80 bg-background/80 pl-9 pr-3 text-sm shadow-none focus-visible:bg-background"
              data-plugin-source-url
            />
          </div>
          <Button
            type="submit"
            size="sm"
            className="h-9.5 shrink-0 gap-1.5 px-4 font-medium"
            disabled={add.isPending || catalog.sourcesQuery.isError || catalog.sourcesQuery.isLoading}
            data-plugin-source-add
          >
            {add.isPending ? <Spinner className="size-3.5" /> : <Plus className="size-3.5" />}
            {t("plugins.sources.add")}
          </Button>
        </div>
        {invalidURL ? (
          <p role="alert" className="px-1 text-xs text-destructive">
            {t("studio.hub.invalidURL")}
          </p>
        ) : null}
      </form>

      <div className="rounded-xl border border-border/70 bg-card/40 divide-y divide-border/50 overflow-hidden shadow-xs min-w-0">
        {catalog.sourceResults.map(({ source, catalog: result }) => {
          const title = source.official
            ? t("studio.hub.official")
            : localizedText(result.data?.title, locale) || new URL(source.url).hostname;
          return (
            <div
              key={source.id}
              className="flex items-center justify-between gap-3 px-4 py-3.5 min-w-0 transition-colors hover:bg-interactive-hover"
              data-plugin-source={source.id}
            >
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium text-foreground">{title}</span>
                  {source.official ? (
                    <Badge variant="secondary" className="shrink-0 h-5 px-1.5 text-[10px] font-normal text-muted-foreground bg-muted/60">
                      {t("provider.reasoningEffort.auto")}
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate text-xs text-muted-foreground" title={source.url}>
                  {source.url}
                </p>
                {result.isError ? (
                  <p role="alert" className="mt-1 break-words text-xs text-destructive">
                    {t("plugins.sources.failed")}
                  </p>
                ) : null}
              </div>
              {!source.official ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <AppTooltip content={t("plugins.sources.remove")}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 shrink-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      disabled={remove.isPending}
                      onClick={() => setRemoving(source)}
                      data-plugin-source-remove={source.id}
                      aria-label={t("plugins.sources.remove")}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </AppTooltip>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <AlertDialog open={Boolean(removing)} onOpenChange={(open) => !open && !remove.isPending && setRemoving(null)}>
        <SectionAlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("plugins.sources.remove")}</AlertDialogTitle>
            <AlertDialogDescription>{t("plugins.sources.removeConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <p className="break-all text-sm text-muted-foreground">{removing?.url}</p>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (removing) remove.mutate(removing);
              }}
              data-plugin-source-remove-confirm
            >
              {remove.isPending ? <Spinner className="size-3.5" /> : <Trash2 className="size-3.5" />}
              {t("plugins.sources.remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </SectionAlertDialogContent>
      </AlertDialog>
    </div>
  );
}
