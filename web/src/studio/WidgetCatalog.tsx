import { HubSourcePicker } from "@/components/HubSourcePicker";
import { UpdateDot } from "@/components/UpdateDot";
import { useWidgetCatalog } from "./useWidgetCatalog";
import { catalogSourceIdentity } from "@/contracts/hub.mjs";
import { studioItemDisplayName } from "./itemDisplayName";
import { SectionEmptyState, SectionLoadingState } from "@/components/SectionState";
import { StatusBadge } from "@/components/StatusBadge";
import { useState, useRef } from "react";
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useAppSearch } from "@/hooks/useAppSearch";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Archive,
  ExternalLink,
  Download,
  Blocks,
  Link2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import { toast } from "@/lib/notifications";
import { cn } from "@/lib/utils";
import { SectionPage, SectionPageHeader, sectionCardClassName, sectionCardHoverClassName, sectionListClassName } from "@/components/SectionPage";
import { PageActionButton } from "@/components/PageActionButton";
import { SectionSearchInput } from "@/components/SectionSearchInput";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SectionInput as Input } from "@/components/SectionForm";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AppTooltip } from "@/components/AppTooltip";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@/components/AppDialog";
import { SectionDialogContent } from "@/components/SectionDialog";
import { WidgetOriginBadge } from "./WidgetOriginBadge";
import { StudioItemIcon } from "@/components/studio/StudioItemIcon";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { localizedText } from "@/lib/pluginCatalog";
import { comparePluginVersions, isAllowedPluginDowngrade } from "@/lib/pluginVersions";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AppDropdownMenuContent, AppDropdownMenuItem } from "@/components/AppMenu";
import type { StudioItem } from "@/contracts/studio";
import type {
  WidgetRegistryItem,
  WidgetRegistryRelease,
  WidgetLibrarySource,
} from "@/contracts/widget";
import {
  compatibleWidgetRelease,
  installableWidgetEntries,
  availableWidgetUpdate,
  hasWidgetUpdate,
  widgetRegistryReleases,
  fetchWidgetRegistry,
  addWidgetSource,
  removeWidgetSource,
  widgetSourcesKey,
} from "./widgetCatalogClient";
import {
  invalidateStudioItems,
  listArchivedStudioItems,
  restoreStudioItem,
  studioKeys,
} from "./client";
import { isInstalledWidget, useRemoveStudioItem } from "./useRemoveStudioItem";

import { useWidgetCatalogInstall, type WidgetInstallTarget } from "./useWidgetCatalogInstall";

const restoreKey = ["studio", "widget-catalog", "restore"];

const sourceForm = z.object({
  url: z
    .string()
    .trim()
    .url()
    .max(2048)
    .refine((value) => {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return (
        url.protocol === "https:" && !url.username && !url.password && !url.hash
      );
    }),
});

function WidgetDescription({ description }: { description: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [isOverflow, setIsOverflow] = useState(false);

  const checkOverflow = () => {
    if (ref.current) {
      setIsOverflow(ref.current.scrollWidth > ref.current.clientWidth + 1);
    }
  };

  if (!description) return null;

  return (
    <AppTooltip content={description} open={isOverflow ? undefined : false}>
      <p
        ref={ref}
        onMouseEnter={checkOverflow}
        className="mt-1 truncate text-xs leading-5 text-muted-foreground"
      >
        {description}
      </p>
    </AppTooltip>
  );
}

export function WidgetCatalog({
  token,
  items,
  onOpen,
}: {
  token: string;
  items: StudioItem[];
  onOpen: (id: string) => void;
}) {
  const { t, locale } = useI18n(),
    client = useQueryClient(),
    navigate = useNavigate();
  const { widgetLibrary = "browse" } = useAppSearch();
  const section = widgetLibrary === "installed" ? "installed" : "browse";
  const go = (value: string) =>
    void navigate({
      to: "/",
      search: { view: "studio", widgetLibrary: value },
    });
  const [query, setQuery] = useState("");
  const { sources, sourceList, catalogs, showPreviewVersions } = useWidgetCatalog(token);
  const releaseFor = (entry: WidgetRegistryItem, _registryURL: string, item?: StudioItem) =>
    compatibleWidgetRelease(entry, showPreviewVersions, item?.origin);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const closeSources = () => {
    setSourcesOpen(false);
    if (widgetLibrary === "sources") go("browse");
  };
  const archives = useQuery({
    queryKey: studioKeys.archived,
    queryFn: () => listArchivedStudioItems(token),
  });
  const archived =
    archives.data?.items.filter(
      (item) => item.kind === "widget" && item.origin,
    ) ?? [];
  const installed = items.filter(
    (item) => item.kind === "widget" && item.origin,
  );
  const matches = (...values: string[]) =>
    values
      .join(" ")
      .toLocaleLowerCase(locale)
      .includes(query.trim().toLocaleLowerCase(locale));
  const visibleCatalogs = sourceList
    .map((source, index) => {
      const catalog = catalogs[index];
      const entries =
        installableWidgetEntries(catalog.data?.items ?? [], showPreviewVersions).filter((entry) =>
          matches(
            localizedText(entry.title, locale),
            localizedText(entry.description, locale),
          ),
        );
      return { source, index, catalog, entries };
    })
    .filter(
      ({ catalog, entries }) =>
        !query.trim() || !catalog.isSuccess || entries.length > 0,
    );
  const visibleInstalled = installed.filter((item) => matches(studioItemDisplayName(item, locale)));
  const visibleArchived = archived.filter((item) => matches(studioItemDisplayName(item, locale)));
  const label = (source: WidgetLibrarySource, index: number) =>
    source.official
      ? t("studio.hub.official")
      : catalogs[index]?.data
        ? localizedText(catalogs[index].data!.title, locale)
        : new URL(source.url).hostname;
  const form = useForm({
    resolver: zodResolver(sourceForm),
    defaultValues: { url: "" },
  });
  const addSource = useMutation({
    mutationFn: async ({ url }: { url: string }) => {
      // Validate before saving; a source failure never changes installed items.
      const registry = await fetchWidgetRegistry(url);
      const saved = await addWidgetSource(token, url);
      client.setQueryData(["widget-catalog", saved.url], registry);
      return saved;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: widgetSourcesKey });
      form.reset();
      setSourcesOpen(false);
      go("browse");
    },
    onError: (error) =>
      toast.error(t("studio.hub.sourceFailed"), { description: error.message }),
  });
  const removeSource = useMutation({
    mutationFn: (source: WidgetLibrarySource) =>
      removeWidgetSource(token, source.id),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: widgetSourcesKey });
    },
    onError: (error) => toast.error(error.message),
  });
  const removal = useRemoveStudioItem(token);
  const restore = useMutation({
    mutationKey: restoreKey,
    mutationFn: (item: StudioItem) =>
      restoreStudioItem(token, item.id, item.revision),
    onSuccess: async (item) => {
      client.setQueryData(studioKeys.detail(item.id), item);
      await invalidateStudioItems(client);
      onOpen(item.id);
    },
    onError: (error) => toast.error(error.message),
  });
  const installs = useWidgetCatalogInstall(token, onOpen);
  const restoring = useMutationState({
    filters: { mutationKey: restoreKey, status: "pending" },
    select: (mutation) => (mutation.state.variables as StudioItem).id,
  });
  const itemPending = (item: StudioItem) =>
    removal.isPendingFor(item.id) || restoring.includes(item.id) ||
    (!item.origin?.copy && !!item.origin && !!installs.pending(item.origin.packageID, item.origin.registryURL));
  const download = (
    entry: WidgetRegistryItem, release: WidgetRegistryRelease, registryURL: string,
    mode: "install" | "upgrade", item?: StudioItem,
  ) => installs.download({ entry, release, registryURL, mode, item });
  const updates: WidgetInstallTarget[] = installed.flatMap((item) => {
    if (!item.origin || itemPending(item)) return [];
    const sourceIndex = sourceList.findIndex((source) =>
      catalogSourceIdentity("widget", source.url) === catalogSourceIdentity("widget", item.origin!.registryURL));
    const entry = catalogs[sourceIndex]?.data?.items.find((entry) => entry.id === item.origin!.packageID);
    const update = entry && availableWidgetUpdate(entry, item, showPreviewVersions);
    return entry && update && !update.modified
      ? [{ entry, release: update.release, registryURL: item.origin.registryURL, mode: "upgrade", item }]
      : [];
  });
  const refreshing =
    catalogs.some((catalog) => catalog.isFetching) || sources.isFetching;
  const refresh = () => {
    void sources.refetch();
    void invalidateStudioItems(client);
    catalogs.forEach((c) => void c.refetch());
  };
  const openButton = (item: StudioItem) => (
    <Button
      data-hub-open
      variant="secondary"
      size="sm"
      className="h-8 pudding-round-action px-3 text-xs font-medium"
      disabled={removal.isPendingFor(item.id)}
      onClick={() => onOpen(item.id)}
    >
      {t("studio.hub.open")}
    </Button>
  );
  const updateButton = (item: StudioItem, entry?: WidgetRegistryItem) => {
    const update = entry && availableWidgetUpdate(entry, item, showPreviewVersions);
    if (!update) return null;
    const { release, modified } = update;
    const pending = installs.pending(entry!.id, item.origin!.registryURL);
    return (
      <>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 pudding-round-action px-3 text-xs"
          disabled={itemPending(item) || modified}
          data-hub-update
          aria-busy={!!pending}
          onClick={() =>
            download(entry!, release, item.origin!.registryURL, "upgrade", item)
          }
        >
          {pending ? <Spinner className="size-3.5" /> : <Download className="size-3.5" />}
          {t(pending?.queued ? "studio.hub.queued" : pending ? "studio.hub.updating" : "studio.hub.update")}
        </Button>
        {modified ? (
          <p className="w-full text-xs text-muted-foreground">
            {t("studio.hub.modified")}
          </p>
        ) : null}
      </>
    );
  };
  const moreVersionsButton = (item: StudioItem, entry?: WidgetRegistryItem, registryURL?: string) => {
    const targetURL = registryURL || item.origin?.registryURL;
    if (!entry || !item.origin || !targetURL) return null;
    const release = releaseFor(entry, targetURL, item);
    const releases = widgetRegistryReleases(entry, showPreviewVersions);
    const otherReleases = releases.filter((candidate) => {
      const comparison = comparePluginVersions(candidate.version, item.origin!.version);
      if (comparison === 0) return false;
      if (comparison > 0) return true;
      return isAllowedPluginDowngrade(item.origin!, candidate);
    });
    if (release && comparePluginVersions(release.version, item.origin.version) > 0 ? otherReleases.length <= 1 : otherReleases.length === 0) {
      return null;
    }
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className="size-8 text-muted-foreground hover:text-foreground"
            aria-label={t("common.more")}
            data-widget-more-versions
          >
            <MoreHorizontal className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <AppDropdownMenuContent align="end">
          {otherReleases.map((candidate) => {
            const isUpgrade = comparePluginVersions(candidate.version, item.origin!.version) > 0;
            const versionText = `v${candidate.version}${candidate.preview ? ` · ${t("studio.hub.previewVersion")}` : ""}`;
            return (
              <AppDropdownMenuItem
                key={candidate.version}
                disabled={itemPending(item)}
                onSelect={() =>
                  download(
                    entry,
                    candidate,
                    targetURL,
                    "upgrade",
                    item,
                  )
                }
              >
                {t(isUpgrade ? "studio.hub.updateTo" : "studio.hub.downgradeTo", { version: versionText })}
              </AppDropdownMenuItem>
            );
          })}
        </AppDropdownMenuContent>
      </DropdownMenu>
    );
  };
  const cardInstalledActions = (item: StudioItem, entry?: WidgetRegistryItem, registryURL?: string) => {
    const targetURL = registryURL || item.origin?.registryURL;
    const update = entry && availableWidgetUpdate(entry, item, showPreviewVersions);
    const release = update?.release;
    const modified = update?.modified;
    const pending = installs.pending(item.origin!.packageID, targetURL!);

    const releases = entry ? widgetRegistryReleases(entry, showPreviewVersions) : [];
    const otherReleases = releases.filter((candidate) => {
      if (!item.origin) return false;
      const comparison = comparePluginVersions(candidate.version, item.origin.version);
      if (comparison === 0) return false;
      if (comparison > 0) return true;
      return isAllowedPluginDowngrade(item.origin, candidate);
    });

    if (update && entry && release && item.origin && targetURL) {
      const updateBtn = (
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 pudding-round-action px-3 text-xs"
          disabled={itemPending(item) || modified}
          data-hub-update
          aria-busy={!!pending}
          onClick={() => download(entry, release, targetURL, "upgrade", item)}
        >
          {pending ? <Spinner className="size-3.5" /> : <Download className="size-3.5" />}
          {t(pending?.queued ? "studio.hub.queued" : pending ? "studio.hub.updating" : "studio.hub.update")}
        </Button>
      );

      return (
        <div className="flex shrink-0 items-center gap-1.5">
          {modified ? (
            <AppTooltip content={t("studio.hub.modified")}>
              <span>{updateBtn}</span>
            </AppTooltip>
          ) : (
            updateBtn
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="size-8 text-muted-foreground hover:text-foreground"
                aria-label={t("common.more")}
                data-widget-more-versions
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent align="end">
              <AppDropdownMenuItem onSelect={() => onOpen(item.id)}>
                <ExternalLink className="mr-1.5 size-3.5" />
                {t("studio.hub.open")}
              </AppDropdownMenuItem>
              {otherReleases.map((candidate) => {
                const isUpgrade = comparePluginVersions(candidate.version, item.origin!.version) > 0;
                const versionText = `v${candidate.version}${candidate.preview ? ` · ${t("studio.hub.previewVersion")}` : ""}`;
                return (
                  <AppDropdownMenuItem
                    key={candidate.version}
                    disabled={itemPending(item)}
                    onSelect={() => download(entry, candidate, targetURL, "upgrade", item)}
                  >
                    {t(isUpgrade ? "studio.hub.updateTo" : "studio.hub.downgradeTo", { version: versionText })}
                  </AppDropdownMenuItem>
                );
              })}
            </AppDropdownMenuContent>
          </DropdownMenu>
        </div>
      );
    }

    const showMoreMenu = Boolean(entry && targetURL && otherReleases.length > 0);
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        {openButton(item)}
        {showMoreMenu ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="size-8 text-muted-foreground hover:text-foreground"
                aria-label={t("common.more")}
                data-widget-more-versions
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <AppDropdownMenuContent align="end">
              {otherReleases.map((candidate) => {
                const isUpgrade = comparePluginVersions(candidate.version, item.origin!.version) > 0;
                const versionText = `v${candidate.version}${candidate.preview ? ` · ${t("studio.hub.previewVersion")}` : ""}`;
                return (
                  <AppDropdownMenuItem
                    key={candidate.version}
                    disabled={itemPending(item)}
                    onSelect={() => download(entry!, candidate, targetURL!, "upgrade", item)}
                  >
                    {t(isUpgrade ? "studio.hub.updateTo" : "studio.hub.downgradeTo", { version: versionText })}
                  </AppDropdownMenuItem>
                );
              })}
            </AppDropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    );
  };
  return (
    <div
      data-widget-library
      className="@container/library min-h-0 flex-1 overflow-y-auto"
    >
      <SectionPage className="space-y-6">
        <SectionPageHeader
          className="items-center"
          title={t("studio.hub.title")}
          badges={
            <Tabs value={section} onValueChange={go}>
              <TabsList className="group-data-horizontal/tabs:h-9">
                <TabsTrigger className="px-3" value="browse">
                  {t("studio.hub.all")}
                </TabsTrigger>
                <TabsTrigger className="px-3" value="installed" data-widget-installed>
                  {t("studio.hub.added")}
                  {installed.length ? (
                    <span className="text-xs tabular-nums text-muted-foreground">
                      {installed.length}
                    </span>
                  ) : null}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          }
          actions={
            <>
              <SectionSearchInput
                data-widget-catalog-search
                aria-label={t("studio.hub.search")}
                placeholder={t("studio.hub.search")}
                value={query}
                onValueChange={setQuery}
              />
              <AppTooltip content={t("studio.hub.refresh")}>
                <Button
                  size="icon"
                  variant="ghost"
                  className="text-muted-foreground"
                  aria-label={t("studio.hub.refresh")}
                  disabled={refreshing}
                  onClick={refresh}
                >
                  {refreshing ? <Spinner /> : <RefreshCw />}
                </Button>
              </AppTooltip>
              {updates.length > 0 || installs.isUpdatingAll ? (
                <PageActionButton variant="outline" data-widget-update-all
                  disabled={installs.isUpdatingAll} aria-busy={installs.isUpdatingAll}
                  onClick={() => installs.updateAll(updates)}>
                  {installs.isUpdatingAll ? <Spinner /> : <Download />}
                  {t("studio.hub.updateAll")}
                  {updates.length > 0 && !installs.isUpdatingAll ? <span className="tabular-nums text-muted-foreground">{updates.length}</span> : null}
                </PageActionButton>
              ) : null}
              <PageActionButton variant="outline" data-widget-sources onClick={() => setSourcesOpen(true)}>
                <Settings2 />{t("studio.hub.manageSources")}
              </PageActionButton>
            </>
          }
        />

        {sources.isPending ? (
          <SectionLoadingState />
        ) : sources.error ? (
          <SectionEmptyState error title={t("studio.hub.loadFailed")} description={sources.error.message} />
        ) : null}
        {section === "browse" ? (
          <div className="space-y-8">
            {sources.isSuccess &&
            sourceList.length > 0 &&
            !visibleCatalogs.length ? (
              <SectionEmptyState icon={<Search />} description={t("studio.noMatch")} />
            ) : null}
            {visibleCatalogs.map(({ source, index, catalog, entries }) => (
              <section
                key={source.id}
                data-hub-source={source.id}
                className="space-y-4"
              >
                {sourceList.length > 1 ? (
                  <h3
                    data-widget-source-heading
                    className="text-sm font-semibold"
                  >
                    {label(source, index)}
                  </h3>
                ) : null}
                {catalog?.isPending ? (
                  <SectionLoadingState />
                ) : catalog?.error ? (
                  <SectionEmptyState error icon={<Blocks />} title={t("studio.hub.loadFailed")} description={catalog.error.message}
                    action={<PageActionButton variant="outline" onClick={() => void catalog.refetch()}>{t("common.retry")}</PageActionButton>} />
                ) : null}
                {catalog?.isSuccess && !entries.length ? (
                  <SectionEmptyState icon={<Search />} description={t("studio.noMatch")} />
                ) : null}
                <div className="grid gap-4 @3xl/library:grid-cols-2">
                  {entries.map((entry) => {
                    const isFrom = (item: StudioItem) =>
                      !!item.origin && catalogSourceIdentity("widget", item.origin.registryURL) === catalogSourceIdentity("widget", source.url) &&
                      item.origin.packageID === entry.id &&
                      !item.origin.copy;
                    const item = installed.find(isFrom),
                      previous = archived.find(isFrom);
                    const release = releaseFor(entry, source.url, item);
                    const title = localizedText(entry.title, locale);
                    const description = localizedText(entry.description, locale);
                    const pending = installs.pending(entry.id, source.url);
                    return (
                      <article
                        key={entry.id}
                        data-hub-widget={entry.id}
                        className={cn(
                          sectionCardClassName,
                          sectionCardHoverClassName,
                          "flex min-w-0 items-center justify-between gap-3 p-3.5 sm:p-4",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <div className="relative flex shrink-0 items-center justify-center">
                            <StudioItemIcon
                              icon={entry.icon ?? "component"}
                              iconColor="violet"
                              className="size-11 shrink-0 rounded-xl [&>svg]:size-5.5 sm:size-12 sm:[&>svg]:size-6"
                            />
                            {hasWidgetUpdate(entry, item, showPreviewVersions) ? (
                              <UpdateDot
                                label={t("studio.hub.update")}
                                className="absolute -right-0.5 -top-0.5"
                              />
                            ) : null}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                              <h3 className="min-w-0 truncate text-sm font-semibold leading-snug sm:text-base" title={title}>
                                {title}
                              </h3>
                              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                                {release
                                  ? `v${release.version}`
                                  : item?.origin
                                    ? `v${item.origin.version}`
                                    : null}
                              </span>
                              {(release?.preview || (!release && item?.origin?.preview)) ? (
                                <StatusBadge tone="warning" className="shrink-0">{t("studio.hub.previewVersion")}</StatusBadge>
                              ) : null}
                              {!item && previous ? <StatusBadge className="shrink-0">{t("studio.hub.archived")}</StatusBadge> : null}
                            </div>
                            <WidgetDescription description={description} />
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {item ? cardInstalledActions(item, entry, source.url) : null}
                          {!item && previous ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              className="h-8 pudding-round-action px-3 text-xs"
                              disabled={itemPending(previous)}
                              onClick={() => restore.mutate(previous)}
                            >
                              {t("studio.restore")}
                            </Button>
                          ) : null}
                          {!item && !previous ? (
                            release ? (
                              <Button
                                size="sm"
                                className="h-8 gap-1.5 pudding-round-action px-3 text-xs font-medium"
                                data-hub-install
                                disabled={!!pending || !archives.isSuccess}
                                onClick={() =>
                                  download(
                                    entry,
                                    release,
                                    source.url,
                                    "install",
                                  )
                                }
                              >
                                {pending ? (
                                  <Spinner className="size-3.5" />
                                ) : (
                                  <Download className="size-3.5" />
                                )}
                                {t(pending?.queued ? "studio.hub.queued" : pending ? "studio.hub.installing" : "studio.hub.install")}
                              </Button>
                            ) : (
                              <p className="text-xs text-muted-foreground">
                                {t("studio.hub.incompatible")}
                              </p>
                            )
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : null}

        {section === "installed" ? (
          <div className="space-y-5">
            {archives.isLoading ? <SectionLoadingState /> : archives.isError ? (
              <SectionEmptyState error title={t("studio.hub.loadFailed")} description={archives.error.message} />
            ) : !visibleInstalled.length && !visibleArchived.length ? (
              <SectionEmptyState icon={<Blocks />} description={query ? t("studio.noMatch") : t("studio.hub.empty")} action={
                <PageActionButton variant="outline" onClick={() => (query ? setQuery("") : go("browse"))}>
                  {t(query ? "workspace.clearSearch" : "studio.hub.browse")}
                </PageActionButton>
              } />
            ) : null}
            {visibleInstalled.length ? (
              <div className={sectionListClassName}>
                {visibleInstalled.map((item) => {
                  const sourceIdx = sourceList.findIndex(
                    (s) => catalogSourceIdentity("widget", s.url) === catalogSourceIdentity("widget", item.origin!.registryURL),
                  );
                  const entry = catalogs[sourceIdx]?.data?.items.find(
                    (entry) => entry.id === item.origin!.packageID,
                  );
                  return (
                    <article
                      key={item.id}
                      data-hub-installed={item.id}
                      className="flex flex-wrap items-center gap-3 px-5 py-4 transition-colors hover:bg-interactive-hover"
                    >
                      <div className="relative flex shrink-0 items-center justify-center"><StudioItemIcon
                        icon={item.icon}
                        iconColor={item.iconColor}
                        size="md"
                        className="size-11 rounded-xl [&>svg]:size-5"
                      />
                      {hasWidgetUpdate(entry, item, showPreviewVersions) ? <UpdateDot label={t("studio.hub.update")}
                        className="absolute -right-0.5 -top-0.5" /> : null}</div>
                      <div className="min-w-0 flex-1 basis-32">
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="min-w-0 max-w-full truncate text-sm font-medium">
                            {studioItemDisplayName(item, locale)}
                          </h3>
                          <WidgetOriginBadge item={item} />
                          {item.origin?.preview ? <StatusBadge tone="warning">{t("studio.hub.previewVersion")}</StatusBadge> : null}
                          <span
                            className="min-w-0 max-w-full truncate text-xs text-muted-foreground"
                            title={item.origin!.registryURL}
                          >
                            v{item.origin!.version} ·{" "}
                            {sourceIdx >= 0
                              ? label(sourceList[sourceIdx], sourceIdx)
                              : new URL(item.origin!.registryURL).hostname}
                          </span>
                        </div>
                      </div>
                      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                        {openButton(item)}
                        {updateButton(item, entry)}
                        {moreVersionsButton(item, entry, item.origin?.registryURL)}
                        <AppTooltip content={t(isInstalledWidget(item) ? "studio.uninstall" : "studio.archive")}>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="text-muted-foreground"
                            aria-label={t(isInstalledWidget(item) ? "studio.uninstall" : "studio.archive")}
                            data-hub-uninstall={isInstalledWidget(item) || undefined}
                            data-hub-archive={!isInstalledWidget(item) || undefined}
                            disabled={itemPending(item)}
                            onClick={() => removal.remove(item)}
                          >
                            {isInstalledWidget(item) ? <Trash2 /> : <Archive />}
                          </Button>
                        </AppTooltip>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : null}
            {visibleArchived.length ? (
              <section className="space-y-3 pt-3">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Archive className="size-4 text-muted-foreground" />
                  <h3>{t("studio.hub.archived")}</h3>
                  <span className="text-xs text-muted-foreground">
                    {visibleArchived.length}
                  </span>
                </div>
                <p className="text-xs leading-5 text-muted-foreground">
                  {t("studio.archivesHint")}
                </p>
                <div className={sectionListClassName}>
                  {visibleArchived.map((item) => (
                    <article
                      key={item.id}
                      data-hub-archived={item.id}
                      className="flex items-center gap-3 px-5 py-4"
                    >
                      <StudioItemIcon
                        icon={item.icon}
                        iconColor={item.iconColor}
                        size="md"
                        className="size-10 rounded-xl opacity-60 [&>svg]:size-5"
                      />
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="truncate text-sm text-muted-foreground">
                          {studioItemDisplayName(item, locale)}
                        </span>
                        <WidgetOriginBadge item={item} />
                      </div>
                      <PageActionButton
                        variant="outline"
                        disabled={itemPending(item)}
                        data-hub-restore
                        onClick={() => restore.mutate(item)}
                      >
                        {restoring.includes(item.id) ? (
                          <Spinner />
                        ) : null}
                        {t("studio.restore")}
                      </PageActionButton>
                    </article>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
        {archives.error ? (
          <p role="alert" className="text-sm text-destructive">
            {archives.error.message}
          </p>
        ) : null}
      </SectionPage>
      <Dialog open={sourcesOpen || widgetLibrary === "sources"} onOpenChange={(open) => open ? setSourcesOpen(true) : closeSources()}>
        <SectionDialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("studio.hub.manageSources")}</DialogTitle>
            <DialogDescription>{t("studio.hub.sourcesHint")}</DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 flex-col gap-4">
            <HubSourcePicker type="widget" existingURLs={sourceList.map(source=>source.url)} pending={addSource.isPending} onAdd={url=>addSource.mutate({url})} enabled={sourcesOpen||widgetLibrary==="sources"} />
            <form
              className="flex flex-col gap-2"
              onSubmit={form.handleSubmit((values) => addSource.mutate(values))}
            >
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    type="url"
                    placeholder="https://example.com/widgets/registry.json"
                    aria-label={t("studio.hub.sourceURL")}
                    aria-invalid={Boolean(form.formState.errors.url)}
                    {...form.register("url")}
                    disabled={addSource.isPending || !sources.isSuccess}
                    className="h-9.5 rounded-lg border-border/80 bg-background/80 pl-9 pr-3 text-sm shadow-none focus-visible:bg-background"
                    data-widget-source-url
                  />
                </div>
                <Button
                  disabled={addSource.isPending || !sources.isSuccess}
                  type="submit"
                  size="sm"
                  className="h-9.5 shrink-0 gap-1.5 px-4 font-medium"
                  data-widget-source-add
                >
                  {addSource.isPending ? <Spinner className="size-3.5" /> : <Plus className="size-3.5" />}
                  {t("studio.hub.addSource")}
                </Button>
              </div>
              {form.formState.errors.url ? (
                <p role="alert" className="px-1 text-xs text-destructive">
                  {t("studio.hub.invalidURL")}
                </p>
              ) : null}
            </form>
            <div className="rounded-xl border border-border/70 bg-card/40 divide-y divide-border/50 overflow-hidden shadow-xs min-w-0">
              {sourceList.map((entry, i) => (
                <div
                  key={entry.id}
                  data-widget-source={entry.id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5 min-w-0 transition-colors hover:bg-interactive-hover"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <h3 className="truncate text-sm font-medium text-foreground">
                        {label(entry, i)}
                      </h3>
                      {entry.official ? (
                        <Badge variant="secondary" className="shrink-0 h-5 px-1.5 text-[10px] font-normal text-muted-foreground bg-muted/60">
                          {t("provider.reasoningEffort.auto")}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground" title={entry.url}>
                      {entry.url}
                    </p>
                    {catalogs[i]?.error ? (
                      <p className="mt-1 break-words text-xs text-destructive">
                        {t("studio.hub.loadFailed")}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs font-medium"
                      onClick={() => { setSourcesOpen(false); go("browse"); }}
                    >
                      {t("studio.hub.browse")}
                    </Button>
                    {!entry.official ? (
                      <AppTooltip content={t("studio.hub.removeSource")}>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8 shrink-0 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                          aria-label={t("studio.hub.removeSource")}
                          data-widget-source-remove
                          disabled={removeSource.isPending}
                          onClick={() => removeSource.mutate(entry)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </AppTooltip>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </SectionDialogContent>
      </Dialog>
      {removal.dialog}
    </div>
  );
}
