import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { AppSelectItem as SelectItem } from "@/components/AppSelectContent";
import { SectionDialogContent as DialogContent, SectionAlertDialogContent as AlertDialogContent } from "@/components/SectionDialog";
import { SectionEmptyState, SectionLoadingState } from "@/components/SectionState";
import { StatusBadge } from "@/components/StatusBadge";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useAppSearch } from "@/hooks/useAppSearch";
import {
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Download,
  Ellipsis,
  Eye,
  EyeOff,
  FileJson2,
  GitBranch,
  Pencil,
  Plus,
  RefreshCw,
  Settings2,
  Trash,
} from "@/components/icons";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "@/lib/notifications";

import {
  pluginIconURL,
  APIError,
  deletePlugin,
  deletePluginConnection,
  deletePluginMCPOverride,
  getPluginConnection,
  getPluginMCPOverride,
  getPluginMCPStatus,
  getMCPPluginConfig,
  getPluginSkill,
  getSettings,
  installPluginPackage,
  importMCPPlugins,
  listPluginConnections,
  listPlugins,
  putPluginConnection,
  loginPluginConnection,
  putPluginMCPOverride,
  putMCPPluginConfig,
  setPluginEnabled,
  startPluginOAuth,
  type PluginConnection,
  type PluginConnectionPayload,
  type PluginDefinition,
  type PluginMCPEndpointStatus,
  type PluginMCPOverride,
  type PluginMCPOverrideResponse,
  type PluginMCPStatusResponse,
  type PluginSkillDetail,
  type Session,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AppIcon, type PluginIconSpec } from "@/components/AppIcon";
import { AppTooltip, TruncatedTooltip } from "@/components/AppTooltip";
import { PluginIdentityIcon, BuiltinPluginIcon, pluginDisplayDescription, pluginDisplayName, pluginSkillDisplayName, pluginSkillDisplayDescription, comparePluginSidebarEntries } from "@/components/PluginIdentity";
import { Spinner } from "@/components/Spinner";
import { PluginConnectionBindings, type ActiveConnectionSelection } from "@/components/PluginConnectionBindings";
import { DialogSelectContent } from "@/components/DialogSelectContent";
import { SectionPage, SectionPageHeader, sectionCardClassName, sectionCardHoverClassName } from "@/components/SectionPage";
import { PageHeader } from "@/components/PageHeader";
import { PageActionButton } from "@/components/PageActionButton";
import { ShellActionButton } from "@/components/ShellActionButton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import {
  AppDropdownMenuContent,
  AppDropdownMenuItem,
  AppDropdownMenuSeparator,
} from "@/components/AppMenu";
import { railFilterMatches } from "@/components/session-rail/RailPanelLayout";
import { Avatar, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DialogCancelButton,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/AppDialog";
import { SectionInput as Input, SectionTextarea as Textarea, SectionSelectTrigger as SelectTrigger } from "@/components/SectionForm";
import { SectionSearchInput } from "@/components/SectionSearchInput";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from "@/components/ui/item";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Select, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useI18n } from "@/i18n";
import { PluginSources } from "@/components/PluginSources";
import { usePluginCatalog } from "@/hooks/usePluginCatalog";
import { UpdateDot } from "./UpdateDot";
import {
  PLUGIN_CATALOG_CACHE_TTL_MS, OFFICIAL_PLUGIN_REGISTRY,
  pluginRegistryLocalID, pluginRegistryDefaultRelease,
  pluginAPICompatible, pluginCatalogByInstalledID, pluginSourceMatches, pluginCatalogKey, fetchPluginPackage, localizedText,
  normalizedPluginRegistryReleases, pluginRegistryTitle, pluginRegistryDescription, pluginRegistryIconURL,
  availablePluginUpdate,
  type PluginRegistryRelease, type PluginRegistryItem,
} from "@/lib/pluginCatalog";
import { boolSetting, SETTINGS_KEYS } from "@/lib/appSettings";
import { isPreviewRelease, needsPluginUpgrade } from "@/lib/pluginVersions";
import { openExternalURL } from "@/lib/desktopBridge";
import { shouldKeepDialogOpenForSelectDismiss } from "@/lib/layerGuards";
import { openSettings } from "@/state/settingsDialogStore";
import { pluginMatchesID } from "@/lib/pluginIDs";
import { cn } from "@/lib/utils";
import { pluginToolPresentation, type PluginToolDisplayInput } from "@/lib/toolPresentation";

type AuthType = PluginConnectionPayload["authType"];
type PluginAuthMethod = NonNullable<NonNullable<PluginDefinition["auth"]>["methods"]>[number];
type PluginConnectionField = NonNullable<NonNullable<PluginDefinition["connection"]>["fields"]>[number];
type PluginEndpoints = NonNullable<PluginDefinition["endpoints"]>;
type PluginSkills = NonNullable<PluginDefinition["skills"]>;
type PluginSkillItem = PluginSkills[number] & { content?: string };
type PluginSkillItems = PluginSkillItem[];
type PluginToolItem = PluginToolDisplayInput & {
  key: string;
  inputSchema?: unknown;
};
type CatalogPluginContent = {
  endpoints: PluginEndpoints;
  skills: PluginSkillItems;
};
type SelectedSkill = {
  pluginID?: string;
  pluginSource?: PluginDefinition["source"];
  pluginName: string;
  icon?: PluginIconSpec;
  iconSrc?: string;
  skill: PluginSkillItem;
};
type PluginPackageFile = {
  path?: string;
  content?: string;
  content_base64?: string;
};
type PluginPackage = {
  kind?: string;
  files?: PluginPackageFile[];
};
type CatalogInstallTarget = {
  plugin: PluginRegistryItem;
  release: PluginRegistryRelease;
};

type ConnectionForm = {
  id: string;
  name: string;
  authMethodID: string;
  authType: AuthType;
  fields: Record<string, string>;
  endpointURLs: Record<string, string>;
  endpointInsecureTLS: Record<string, boolean>;
  token: string;
  prefix: string;
  header: string;
  username: string;
  password: string;
};
type MCPConfigForm = {
  transport: "stdio" | "streamable_http";
  command: string;
  args: string;
  url: string;
  env: string;
  headers: string;
};
type MCPPluginConfigEditor = { plugin?: PluginDefinition };

const authTypes: AuthType[] = ["none", "bearer", "token", "basic", "header", "oauth2", "token_exchange", "session"];
const GITHUB_APP_ACCESS_SETTINGS_URL = "https://teatak.com/oauth/providers/github/install";

// 已安装/内置插件卡片：整卡打开插件详情，右侧保留启用/停用与卸载菜单。
function InstalledPluginCard({
  catalogPlugin,
  enablePending,
  hasUpdate,
  name,
  plugin,
  token,
  onEnabledChange,
  onSelect,
  onUninstall,
}: {
  catalogPlugin?: PluginRegistryItem;
  enablePending: boolean;
  hasUpdate: boolean;
  name: string;
  plugin: PluginDefinition;
  token: string;
  onEnabledChange: (enabled: boolean) => void;
  onSelect: () => void;
  onUninstall: () => void;
}) {
  const { locale, t } = useI18n();
  const capabilities = useClientCapabilities();
  const titleRef = useRef<HTMLSpanElement>(null);
  const description = pluginDisplayDescription(plugin, t, locale, catalogPlugin);
  const incompatible = !pluginAPICompatible(plugin.apiVersion);

  return (
    <section
      className={cn(
        sectionCardClassName,
        sectionCardHoverClassName,
        "relative flex min-w-0 items-center gap-3 p-3",
      )}
    >
      <TruncatedTooltip content={name} textRef={titleRef} side="bottom">
        <button
          className="flex min-w-0 flex-1 items-center gap-3 text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
          data-plugins-item={plugin.id}
          type="button"
          onClick={onSelect}
        >
          <span className="relative flex shrink-0 items-center justify-center">
            <PluginIdentityIcon
              plugin={plugin}
              icon={plugin.icon}
              iconSrc={plugin.source === "installed" ? pluginIconURL(token, plugin) : undefined}
              size="md"
            />
            {hasUpdate ? <UpdateDot label={t("plugins.upgrade")} className="absolute -right-0.5 -top-0.5" /> : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span ref={titleRef} className="min-w-0 truncate text-sm font-medium">{name}</span>
              {plugin.version ? <span className="shrink-0 text-xs text-muted-foreground">v{plugin.version}</span> : null}
              {incompatible ? (
                <StatusBadge tone="warning">{t("plugins.incompatible")}</StatusBadge>
              ) : !plugin.enabled ? (
                <StatusBadge>{t("plugins.disabled")}</StatusBadge>
              ) : null}
            </span>
            {description ? (
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                {description}
              </span>
            ) : null}
          </span>
        </button>
      </TruncatedTooltip>
      {capabilities.configuration ? (
        <div className="relative z-10 flex shrink-0 items-center">
          <PluginActionsMenu
            plugin={plugin}
            enablePending={enablePending}
            onEnabledChange={onEnabledChange}
            onUninstall={onUninstall}
          />
        </div>
      ) : null}
    </section>
  );
}

// 插件卡片操作菜单：启用/停用；可卸载的应用再加卸载，确认后执行。
function PluginActionsMenu({
  plugin,
  enablePending,
  onEnabledChange,
  onUninstall,
}: {
  plugin: PluginDefinition;
  enablePending: boolean;
  onEnabledChange: (enabled: boolean) => void;
  onUninstall: () => void;
}) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ShellActionButton
          aria-label={t("plugins.actions")}
          size="icon-sm"
          onClick={(event) => event.stopPropagation()}
        >
          <Ellipsis className="size-4" />
        </ShellActionButton>
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="end">
        <AppDropdownMenuItem disabled={enablePending || !pluginAPICompatible(plugin.apiVersion)} onSelect={() => onEnabledChange(!plugin.enabled)}>
          {t(plugin.enabled ? "plugins.disableAction" : "plugins.enableAction")}
        </AppDropdownMenuItem>
        {plugin.canUninstall ? (
          <>
            <AppDropdownMenuSeparator />
            <AppDropdownMenuItem variant="destructive" onSelect={onUninstall}>
              <Trash />
              {t("plugins.uninstall")}
            </AppDropdownMenuItem>
          </>
        ) : null}
      </AppDropdownMenuContent>
    </DropdownMenu>
  );
}

// 应用启用状态乐观更新，失败时回滚；应用详情的开关与侧栏菜单共用。
function usePluginEnabledMutation(token: string) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => setPluginEnabled(token, id, enabled),
    onMutate: async ({ id, enabled }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.plugins() });
      const previous = queryClient.getQueryData<{ plugins: PluginDefinition[] }>(queryKeys.plugins());
      queryClient.setQueryData<{ plugins: PluginDefinition[] }>(queryKeys.plugins(), (current) => ({
        plugins: (current?.plugins || []).map((plugin) => (plugin.id === id ? { ...plugin, enabled } : plugin)),
      }));
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKeys.plugins(), context.previous);
      }
      toast.error(t("plugins.enableFailed"));
    },
    onSuccess: (updated) => {
      queryClient.setQueryData<{ plugins: PluginDefinition[] }>(queryKeys.plugins(), (current) => ({
        plugins: (current?.plugins || []).map((plugin) => (plugin.id === updated.id ? updated : plugin)),
      }));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.plugins() }),
  });
}

// 卸载确认与卸载后的缓存清理；应用详情与侧栏菜单共用。卸载的是当前详情时，应用页发现它从列表消失后回到可安装目录。
function PluginUninstallDialog({
  plugin,
  token,
  onClose,
}: {
  plugin: PluginDefinition | null;
  token: string;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const uninstallMutation = useMutation({
    mutationFn: (id: string) => deletePlugin(token, id),
    onSuccess: async (_data, id) => {
      onClose();
      queryClient.setQueryData<{ plugins: PluginDefinition[] }>(queryKeys.plugins(), (current) => ({
        plugins: (current?.plugins || []).filter((item) => item.id !== id),
      }));
      queryClient.setQueryData<{ sessions: Session[] }>(queryKeys.sessions(), (current) =>
        current
          ? {
              sessions: current.sessions.map((session) => ({
                ...session,
                loadedPluginIDs: session.loadedPluginIDs?.filter((pluginID) => pluginID !== id),
              })),
            }
          : current,
      );
      queryClient.setQueriesData<Session>(
        {
          predicate: (query) => query.queryKey[0] === "session" && query.queryKey.length === 2,
        },
        (current) =>
          current
            ? { ...current, loadedPluginIDs: current.loadedPluginIDs?.filter((pluginID) => pluginID !== id) }
            : current,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.plugins() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginCatalog() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.sessions() }),
      ]);
    },
    onError: () => toast.error(t("plugins.uninstallFailed")),
  });
  return (
    <AlertDialog open={Boolean(plugin)} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("plugins.uninstallTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("plugins.uninstallDesc").replace("{name}", plugin?.name || "")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              if (plugin) {
                uninstallMutation.mutate(plugin.id);
              }
            }}
          >
            {uninstallMutation.isPending ? <Spinner /> : <Trash />}
            {t("plugins.uninstall")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function PluginsPane({ token, toolbarActions }: { token: string; toolbarActions?: ReactNode }) {
  const { locale, t } = useI18n();
  const capabilities = useClientCapabilities();
  const queryClient = useQueryClient();
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [tab, setTab] = useState<"installed" | "catalog">("installed");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<{ plugin: PluginDefinition; connection?: PluginConnection } | null>(null);
  const [deleting, setDeleting] = useState<PluginConnection | null>(null);
  const [uninstalling, setUninstalling] = useState<PluginDefinition | null>(null);
  const [mcpConfigEditor, setMCPConfigEditor] = useState<MCPPluginConfigEditor | null>(null);
  // 选中项放在路由里，与侧栏共享：app 为内置/已安装应用，catalogApp 为可安装目录里的应用。
  const navigate = useNavigate();
  const { plugin: detailPluginID, catalogPlugin: detailCatalogID } = useAppSearch();
  const openPlugin = (id?: string) => void navigate({ to: "/", search: id ? { view: "plugins", plugin: id } : { view: "plugins" } });
  const openCatalogPlugin = (id?: string) => void navigate({ to: "/", search: id ? { view: "plugins", catalogPlugin: id } : { view: "plugins" } });
  const [bulkUpgradePluginID, setBulkUpgradePluginID] = useState<string | null>(null);
  const settingsQuery = useQuery({
    queryKey: queryKeys.settings(),
    queryFn: () => getSettings(token),
    enabled: capabilities.configuration && Boolean(token),
    staleTime: 30_000,
  });
  const showPreviewVersions = boolSetting(
    settingsQuery.data?.settings,
    SETTINGS_KEYS.showPluginPreviewVersions,
    false,
  );
  const [selectedSkill, setSelectedSkill] = useState<SelectedSkill | null>(null);
  const pluginsQuery = useQuery({
    queryKey: queryKeys.plugins(),
    queryFn: () => listPlugins(token),
  });
  const catalogQuery = usePluginCatalog(token, capabilities.configuration);
  const connectionsQuery = useQuery({
    queryKey: queryKeys.pluginConnections(),
    queryFn: () => listPluginConnections(token),
  });
  const plugins = useMemo(
    () =>
      [...(pluginsQuery.data?.plugins || [])].sort((a, b) => {
        if (a.source !== b.source) {
          return a.source === "builtin" ? -1 : 1;
        }
        return a.name.localeCompare(b.name, "en");
      }),
    [pluginsQuery.data?.plugins],
  );
  const allInstalledPlugins = useMemo(() => plugins.filter((plugin) => plugin.source === "installed"), [plugins]);
  const installedByID = useMemo(() => new Map(allInstalledPlugins.map((plugin) => [plugin.id, plugin])), [allInstalledPlugins]);
  const catalogPlugins = useMemo(
    () =>
      [...(catalogQuery.data?.items || [])].sort((a, b) =>
        pluginRegistryTitle(a, "en").localeCompare(pluginRegistryTitle(b, "en"), "en"),
      ),
    [catalogQuery.data?.items, pluginsQuery.data?.plugins],
  );
  const catalogByLocalID = useMemo(
    () => pluginCatalogByInstalledID(catalogPlugins, allInstalledPlugins),
    [catalogPlugins, allInstalledPlugins],
  );
  const installedGroups = useMemo(
    () =>
      ([
        ["installed", "plugins.installedTitle"],
        ["builtin", "plugins.builtinTitle"],
      ] as const)
        .map(([source, titleKey]) => ({
          source,
          titleKey,
          plugins: plugins
            .filter((plugin) => plugin.source === source)
            .map((plugin) => ({
              plugin,
              catalogPlugin: catalogByLocalID.get(plugin.id),
              name: pluginDisplayName(plugin, t, locale, catalogByLocalID.get(plugin.id)),
            }))
            .filter(({ plugin, name }) => railFilterMatches(filter, locale, name, plugin.name))
            .sort((a, b) => comparePluginSidebarEntries(a, b, locale)),
        }))
        .filter((group) => group.plugins.length > 0),
    [plugins, catalogByLocalID, t, locale, filter],
  );
  const visibleCatalogPlugins = catalogPlugins.filter(plugin => railFilterMatches(filter, locale,
    plugin.name, pluginRegistryTitle(plugin, locale), pluginRegistryDescription(plugin, locale)));
  const upgradeTargets = useMemo<CatalogInstallTarget[]>(
    () =>
      catalogPlugins.flatMap((plugin) => {
        const installed = installedByID.get(pluginRegistryLocalID(plugin));
        if (!installed || !pluginSourceMatches(installed, plugin)) {
          return [];
        }
        const release = availablePluginUpdate(plugin, installed, showPreviewVersions);
        return release ? [{ plugin, release }] : [];
      }),
    [catalogPlugins, installedByID, showPreviewVersions],
  );
  const updateIDs = useMemo(
    () =>
      new Set(
        plugins
          .filter(
            (plugin) =>
              plugin.source === "installed" &&
              availablePluginUpdate(catalogByLocalID.get(plugin.id), plugin, showPreviewVersions),
          )
          .map((plugin) => plugin.id),
      ),
    [plugins, catalogByLocalID, showPreviewVersions],
  );
  const connections = useMemo(() => connectionsQuery.data?.connections || [], [connectionsQuery.data?.connections]);
  const detailPlugin = plugins.find((plugin) => plugin.id === detailPluginID)
    || plugins.find((plugin) => pluginMatchesID(plugin, detailPluginID)) || null;
  const detailCatalogForInstalled = detailPlugin ? catalogByLocalID.get(detailPlugin.id) : undefined;
  const detailCatalogPlugin = catalogPlugins.find((plugin) => pluginCatalogKey(plugin) === detailCatalogID) || null;
  const detailCatalogInstalled = detailCatalogPlugin
    ? installedByID.get(pluginRegistryLocalID(detailCatalogPlugin))
    : undefined;
  const detailCatalogRelease = detailCatalogPlugin
    ? pluginRegistryDefaultRelease(detailCatalogPlugin, showPreviewVersions, detailCatalogInstalled)
    : undefined;
  const catalogDetailQuery = useQuery({
    queryKey: queryKeys.pluginCatalogDetail(
      detailCatalogPlugin ? pluginCatalogKey(detailCatalogPlugin) : "",
      detailCatalogRelease?.package_sha256 || detailCatalogRelease?.version || detailCatalogRelease?.package || "",
    ),
    queryFn: () => fetchCatalogPluginContent(detailCatalogPlugin!, detailCatalogPlugin!.sourceURL!, detailCatalogRelease!),
    enabled: Boolean(detailCatalogPlugin && detailCatalogRelease),
    retry: false,
    staleTime: PLUGIN_CATALOG_CACHE_TTL_MS,
  });
  const selectedSkillQuery = useQuery({
    queryKey: queryKeys.pluginSkill(selectedSkill?.pluginID || "", selectedSkill?.skill.path || ""),
    queryFn: () => getPluginSkill(token, selectedSkill!.pluginID!, selectedSkill!.skill.path),
    enabled: capabilities.configuration && Boolean(selectedSkill?.pluginID && !selectedSkill.skill.content),
  });
  const selectedSkillDetail = useMemo<PluginSkillDetail | PluginSkillItem | null>(() => {
    if (!selectedSkill) {
      return null;
    }
    return selectedSkillQuery.data || selectedSkill.skill;
  }, [selectedSkill, selectedSkillQuery.data]);
  const detailConnections = detailPlugin ? connections.filter((conn) => conn.pluginID === detailPlugin.id) : [];
  const loadFailed = pluginsQuery.isError || connectionsQuery.isError;

  // 选中的应用已卸载或下架时回到可安装目录；数据加载完成前不判断，避免刷新时丢掉路由里的选中项。
  useEffect(() => {
    if (pluginsQuery.isSuccess && detailPluginID && !detailPlugin) {
      openPlugin();
    }
  }, [pluginsQuery.isSuccess, detailPlugin, detailPluginID]);

  useEffect(() => {
    if (catalogQuery.isSuccess && detailCatalogID && !catalogPlugins.some((plugin) => pluginCatalogKey(plugin) === detailCatalogID)) {
      openPlugin();
    }
  }, [catalogQuery.isSuccess, catalogPlugins, detailCatalogID]);

  const installMutation = useMutation({
    mutationFn: async (target: CatalogInstallTarget) => {
      const installed = installedByID.get(pluginRegistryLocalID(target.plugin));
      if (installed && !pluginSourceMatches(installed, target.plugin)) throw new Error("plugin_source_conflict");
      const packageJSON = await fetchPluginPackage(target.plugin, target.plugin.sourceURL!, target.release);
      return installPluginPackage(token, {
        packageJSON,
        packageSHA256: target.release.package_sha256,
        sourceURL: target.plugin.sourceURL,
        pluginID: pluginRegistryLocalID(target.plugin),
        pluginVersion: target.release.version,
      });
    },
    onSuccess: async (plugin) => {
      toast.success(t("plugins.installDone"));
      const selectedCatalogPlugin = detailCatalogPlugin;
      queryClient.setQueryData<{ plugins: PluginDefinition[] }>(queryKeys.plugins(), (current) => {
        const existing = current?.plugins || [];
        return {
          plugins: [...existing.filter((item) => item.id !== plugin.id), plugin].sort((a, b) => a.name.localeCompare(b.name)),
        };
      });
      if (selectedCatalogPlugin && pluginRegistryLocalID(selectedCatalogPlugin) === plugin.id) {
        openPlugin(plugin.id);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.plugins() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginCatalog() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnections() }),
      ]);
    },
    onError: () => toast.error(t("plugins.installFailed")),
  });
  const upgradeAllMutation = useMutation({
    mutationFn: async (targets: CatalogInstallTarget[]) => {
      const upgraded: PluginDefinition[] = [];
      let failed = 0;
      for (const target of targets) {
        setBulkUpgradePluginID(pluginCatalogKey(target.plugin));
        try {
          const packageJSON = await fetchPluginPackage(target.plugin, target.plugin.sourceURL!, target.release);
          upgraded.push(
            await installPluginPackage(token, {
              packageJSON,
              packageSHA256: target.release.package_sha256,
              sourceURL: target.plugin.sourceURL,
              pluginID: pluginRegistryLocalID(target.plugin),
              pluginVersion: target.release.version,
            }),
          );
        } catch {
          failed += 1;
        }
      }
      return { failed, upgraded };
    },
    onSuccess: async ({ failed, upgraded }) => {
      if (upgraded.length > 0) {
        queryClient.setQueryData<{ plugins: PluginDefinition[] }>(queryKeys.plugins(), (current) => {
          const upgradedByID = new Map(upgraded.map((plugin) => [plugin.id, plugin]));
          const existing = current?.plugins || [];
          return {
            plugins: [
              ...existing.map((plugin) => upgradedByID.get(plugin.id) || plugin),
              ...upgraded.filter((plugin) => !existing.some((item) => item.id === plugin.id)),
            ].sort((a, b) => a.name.localeCompare(b.name)),
          };
        });
      }
      if (failed > 0) {
        toast.error(t("plugins.upgradeAllPartial"));
      } else {
        toast.success(t("plugins.upgradeAllDone"));
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.plugins() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginCatalog() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnections() }),
      ]);
    },
    onSettled: () => setBulkUpgradePluginID(null),
  });
  const deleteMutation = useMutation({
    mutationFn: (connection: PluginConnection) => deletePluginConnection(token, connection.id),
    onSuccess: async (_data, connection) => {
      setDeleting(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnections() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginMCPStatus(connection.pluginID) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnectionBindings(connection.pluginID) }),
      ]);
    },
    onError: (error) => toast.error(t(credentialErrorKey(error, "plugins.connectionDeleteFailed"))),
  });
  const enableMutation = usePluginEnabledMutation(token);
  return (
    <main className="flex h-full w-full min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <PageHeader actions={toolbarActions} />
      <div className="min-h-0 flex-1 overflow-auto">
        <SectionPage className="grid gap-8">
          {pluginsQuery.isLoading || connectionsQuery.isLoading ? (
            <SectionLoadingState />
          ) : detailPlugin ? (
            <PluginDetail
              plugin={detailPlugin}
              catalogPlugin={detailCatalogForInstalled}
              connections={detailConnections}
              token={token}
              onBack={() => openPlugin()}
              onAdd={() => setEditing({ plugin: detailPlugin })}
              onDelete={setDeleting}
              onEdit={(connection) => setEditing({ plugin: detailPlugin, connection })}
              onSkillSelect={(skill, icon, iconSrc) =>
                setSelectedSkill({
                  pluginID: detailPlugin.id,
                  pluginSource: detailPlugin.source,
                  pluginName: pluginDetailName(
                    pluginDisplayName(detailPlugin, t, locale, detailCatalogForInstalled),
                  ),
                  icon,
                  iconSrc,
                  skill,
                })
              }
              onUninstall={() => setUninstalling(detailPlugin)}
              onEditMCPConfig={() => setMCPConfigEditor({ plugin: detailPlugin })}
              enablePending={enableMutation.isPending && enableMutation.variables?.id === detailPlugin.id}
              onEnabledChange={(enabled) => enableMutation.mutate({ id: detailPlugin.id, enabled })}
            />
          ) : detailCatalogPlugin ? (
            <CatalogPluginDetail
              plugin={detailCatalogPlugin}
              detail={catalogDetailQuery.data}
              detailError={catalogDetailQuery.error}
              detailFailed={catalogDetailQuery.isError}
              detailLoading={catalogDetailQuery.isLoading}
              installed={detailCatalogInstalled}
              installing={
                installMutation.isPending &&
                installMutation.variables?.plugin && pluginCatalogKey(installMutation.variables.plugin) === pluginCatalogKey(detailCatalogPlugin) &&
                installMutation.variables.release.version === detailCatalogRelease?.version
              }
              installDisabled={installMutation.isPending || upgradeAllMutation.isPending}
              selectedRelease={detailCatalogRelease}
              onBack={() => openPlugin()}
              onInstall={() => {
                if (detailCatalogRelease) {
                  installMutation.mutate({ plugin: detailCatalogPlugin, release: detailCatalogRelease });
                }
              }}
              onSkillSelect={(skill) =>
                setSelectedSkill({
                  pluginName: pluginDetailName(pluginRegistryTitle(detailCatalogPlugin, locale)),
                  icon: detailCatalogPlugin.icon,
                  iconSrc: pluginRegistryIconURL(detailCatalogPlugin, detailCatalogPlugin.sourceURL!),
                  skill,
                })
              }
            />
          ) : !capabilities.configuration && !loadFailed ? (
            <section className="grid gap-4" data-plugins-landing>
              <SectionPageHeader title={t("plugins.title")} description={t("remote.pluginManagementOnDesktop")} />
              <div className="grid gap-3 sm:grid-cols-2">{plugins.map(plugin => <button key={plugin.id} data-plugin-summary={plugin.id} data-plugins-item={plugin.id} type="button" className={cn(sectionCardClassName, "flex items-center gap-3 p-4 text-left hover:bg-accent")} onClick={() => openPlugin(plugin.id)}>
                <PluginIdentityIcon plugin={plugin} icon={plugin.icon} iconSrc={pluginIconURL(token, plugin)} size="hero" />
                <span className="grid min-w-0 gap-1"><span className="truncate text-sm font-medium">{pluginDisplayName(plugin, t, locale)}</span><StatusBadge tone={plugin.enabled ? "success" : "neutral"}>{t(!pluginAPICompatible(plugin.apiVersion) ? "plugins.incompatible" : plugin.enabled ? "plugins.enabled" : "plugins.disabled")}</StatusBadge></span>
              </button>)}</div>
            </section>
          ) : loadFailed ? (
            <SectionEmptyState error description={t(credentialErrorKey(connectionsQuery.error, "plugins.loadFailed"))} />
          ) : (
            <>
              <section className="@container/plugin-catalog grid gap-5" data-plugins-landing>
                <SectionPageHeader
                  className="items-center"
                  title={t("plugins.title")}
                  badges={
                    <Tabs value={tab} onValueChange={(value) => setTab(value as "installed" | "catalog")}>
                      <TabsList className="group-data-horizontal/tabs:h-9">
                        <TabsTrigger className="px-3" value="installed" data-plugins-tab="installed">
                          <span>{t("plugins.installedTitle")}</span>
                          {plugins.length > 0 ? (
                            <span className="text-xs tabular-nums text-muted-foreground">{plugins.length}</span>
                          ) : null}
                          {upgradeTargets.length > 0 ? (
                            <UpdateDot label={t("plugins.upgrade")} className="size-1.5 border-0" />
                          ) : null}
                        </TabsTrigger>
                        <TabsTrigger className="px-3" value="catalog" data-plugins-tab="catalog" data-plugins-catalog>
                          <span>{t("plugins.availableTitle")}</span>
                          {upgradeTargets.length > 0 ? (
                            <UpdateDot label={t("plugins.upgrade")} className="size-1.5 border-0" />
                          ) : null}
                        </TabsTrigger>
                      </TabsList>
                    </Tabs>
                  }
                  actions={<>
                    <SectionSearchInput
                      data-plugin-catalog-search
                      aria-label={t(tab === "installed" ? "plugins.search" : "plugins.catalogSearch")}
                      placeholder={t(tab === "installed" ? "plugins.search" : "plugins.catalogSearch")}
                      value={filter}
                      onValueChange={setFilter}
                    />
                    <AppTooltip content={t("plugins.sources.refresh")}>
                      <Button type="button" size="icon" variant="ghost" className="text-muted-foreground" onClick={() => void catalogQuery.refetch()} disabled={catalogQuery.isFetching} aria-busy={catalogQuery.isFetching} aria-label={t("plugins.sources.refresh")}>
                        {catalogQuery.isFetching ? <Spinner /> : <RefreshCw />}
                      </Button>
                    </AppTooltip>
                    <PageActionButton type="button" variant="outline" onClick={() => setSourcesOpen(true)} data-plugins-sources>
                      <Settings2 />{t("plugins.sources.manage")}
                    </PageActionButton>
                    {upgradeTargets.length > 0 ? (
                      <PageActionButton
                        data-plugins-update-all
                        disabled={upgradeAllMutation.isPending || installMutation.isPending}
                        type="button"
                        variant="outline"
                        onClick={() => upgradeAllMutation.mutate(upgradeTargets)}
                      >
                        {upgradeAllMutation.isPending ? <Spinner className="size-4" /> : <Download className="size-4" />}
                        {t("plugins.upgradeAll")}
                        <span className="text-muted-foreground">{upgradeTargets.length}</span>
                      </PageActionButton>
                    ) : null}
                    {/* 目录之外的应用：手动填写 MCP 配置添加。 */}
                    <PageActionButton
                      data-plugins-add-mcp
                      type="button"
                      variant="outline"
                      onClick={() => setMCPConfigEditor({})}
                    >
                      <Plus className="size-4" />
                      {t("plugins.mcpPluginAdd")}
                    </PageActionButton>
                  </>}
                />
                {tab === "installed" ? (
                  <div className="grid gap-6" data-plugins-installed-panel>
                    {installedGroups.length === 0 ? (
                      <SectionEmptyState
                        compact
                        description={t(plugins.length === 0 && !filter.trim() ? "plugins.empty" : "plugins.noMatch")}
                      />
                    ) : (
                      installedGroups.map((group) => (
                        <section key={group.source} className="grid gap-3" data-plugins-group={group.source}>
                          <h3 className="text-sm font-medium text-muted-foreground">{t(group.titleKey)}</h3>
                          <div className="grid w-full grid-cols-1 gap-3 @[880px]/plugin-catalog:grid-cols-2">
                            {group.plugins.map(({ plugin, catalogPlugin, name }) => (
                              <InstalledPluginCard
                                key={plugin.id}
                                catalogPlugin={catalogPlugin}
                                enablePending={enableMutation.isPending && enableMutation.variables?.id === plugin.id}
                                hasUpdate={updateIDs.has(plugin.id)}
                                name={name}
                                plugin={plugin}
                                token={token}
                                onEnabledChange={(enabled) => enableMutation.mutate({ id: plugin.id, enabled })}
                                onSelect={() => openPlugin(plugin.id)}
                                onUninstall={() => setUninstalling(plugin)}
                              />
                            ))}
                          </div>
                        </section>
                      ))
                    )}
                  </div>
                ) : (
                  <>
                    {catalogQuery.sourcesQuery.isError ? <p role="alert" className="text-sm text-destructive">{t("plugins.sources.loadFailed")}</p> : null}
                    {filter.trim() && !catalogQuery.isFetching && visibleCatalogPlugins.length === 0 && catalogQuery.sourceResults.every(({ catalog }) => catalog.isSuccess)
                      ? <SectionEmptyState compact description={t("plugins.noMatch")} /> : null}
                    {catalogQuery.sourceResults.filter(({ source, catalog }) => !filter.trim() || !catalog.isSuccess || visibleCatalogPlugins.some(plugin => plugin.sourceURL === source.url)).map(({ source, catalog }) => <section key={source.id} className="grid gap-3" data-plugin-catalog-source={source.id}>
                        {catalogQuery.sourceResults.length > 1 ? (
                          <h3 className="text-sm font-medium text-muted-foreground">{source.official ? t("studio.hub.official") : localizedText(catalog.data?.title, locale) || new URL(source.url).hostname}</h3>
                        ) : null}
                        {catalog.isError ? <SectionEmptyState compact error description={t("plugins.sources.failed")} /> : null}
                        {catalog.isLoading ? <SectionLoadingState compact /> : null}
                        <div className="grid w-full grid-cols-1 gap-x-6 gap-y-2 @[880px]/plugin-catalog:grid-cols-2">
                          {visibleCatalogPlugins.filter((plugin) => plugin.sourceURL === source.url).map((plugin) => {
                            const installed = installedByID.get(pluginRegistryLocalID(plugin));
                            const release = pluginRegistryDefaultRelease(plugin, showPreviewVersions, installed) || pluginRegistryDefaultRelease(plugin, false, installed);
                            if (!release) return null;
                            const key = pluginCatalogKey(plugin);
                            return <CatalogPluginItem key={key} plugin={plugin} installed={installed}
                              installing={(installMutation.isPending && Boolean(installMutation.variables?.plugin && pluginCatalogKey(installMutation.variables.plugin) === key)) || (upgradeAllMutation.isPending && bulkUpgradePluginID === key)}
                              installDisabled={upgradeAllMutation.isPending || installMutation.isPending}
                              release={release} showPreviewVersions={showPreviewVersions} token={token}
                              onInstall={() => installMutation.mutate({ plugin, release })}
                              onSelect={() => {
                                if (installed && pluginSourceMatches(installed, plugin) && !needsPluginUpgrade(installed, release)) openPlugin(installed.id);
                                else openCatalogPlugin(key);
                              }} />;
                          })}
                        </div>
                        {catalog.isSuccess && catalog.data.items.length === 0 ? <SectionEmptyState compact description={t("plugins.empty")} /> : null}
                      </section>)}
                  </>
                )}
              </section>
            </>
          )}
        </SectionPage>
      </div>
      <Dialog open={sourcesOpen} onOpenChange={setSourcesOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("plugins.sources.manage")}</DialogTitle>
            <DialogDescription>{t("plugins.sources.hint")}</DialogDescription>
          </DialogHeader>
          {catalogQuery.sourcesQuery.isError ? <p role="alert" className="text-sm text-destructive">{t("plugins.sources.loadFailed")}</p> : null}
          <PluginSources token={token} catalog={catalogQuery} onAdded={() => setSourcesOpen(false)} />
        </DialogContent>
      </Dialog>
      <ConnectionDialog
        connections={connections}
        editing={editing}
        token={token}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
          }
        }}
      />
      <MCPPluginConfigDialog
        editor={mcpConfigEditor}
        token={token}
        onSaved={(savedPlugins) => {
          if (savedPlugins.length === 1) {
            openPlugin(savedPlugins[0].id);
          }
        }}
        onOpenChange={(open) => {
          if (!open) {
            setMCPConfigEditor(null);
          }
        }}
      />
      <SkillDetailDialog
        pluginID={selectedSkill?.pluginID}
        pluginSource={selectedSkill?.pluginSource}
        failed={selectedSkillQuery.isError}
        icon={selectedSkill?.icon}
        iconSrc={selectedSkill?.iconSrc}
        loading={selectedSkillQuery.isLoading}
        open={Boolean(selectedSkill)}
        skill={selectedSkillDetail}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedSkill(null);
          }
        }}
      />
      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("plugins.connectionDeleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("plugins.connectionDeleteDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting) {
                  deleteMutation.mutate(deleting);
                }
              }}
            >
              {deleteMutation.isPending ? <Spinner /> : <Trash />}
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <PluginUninstallDialog plugin={uninstalling} token={token} onClose={() => setUninstalling(null)} />
    </main>
  );
}

const MCP_PLUGIN_CONFIG_SAMPLE = `{
  "mcpServers": {
    "Local MCP": {
      "command": "path-to-server",
      "args": []
    }
  }
}`;

function MCPPluginConfigDialog({
  editor,
  token,
  onOpenChange,
  onSaved,
}: {
  editor: MCPPluginConfigEditor | null;
  token: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (plugins: PluginDefinition[]) => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const plugin = editor?.plugin;
  const open = Boolean(editor);
  const [name, setName] = useState("");
  const [configJSON, setConfigJSON] = useState(MCP_PLUGIN_CONFIG_SAMPLE);
  const [error, setError] = useState("");
  const configQuery = useQuery({
    queryKey: queryKeys.pluginMCPConfig(plugin?.id || ""),
    queryFn: () => getMCPPluginConfig(token, plugin!.id),
    enabled: open && Boolean(plugin),
    retry: false,
  });

  useEffect(() => {
    if (!open) {
      return;
    }
    setError("");
    if (!plugin) {
      setName("");
      setConfigJSON(MCP_PLUGIN_CONFIG_SAMPLE);
      return;
    }
    setName(plugin.name || "");
    if (configQuery.data?.configJSON) {
      setConfigJSON(configQuery.data.configJSON);
    }
  }, [plugin, configQuery.data?.configJSON, open]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      JSON.parse(configJSON);
      if (plugin) {
        return { plugins: [await putMCPPluginConfig(token, plugin.id, configJSON, name.trim() || undefined)] };
      }
      return importMCPPlugins(token, configJSON, name.trim() || undefined);
    },
    onSuccess: async ({ plugins }) => {
      queryClient.setQueryData<{ plugins: PluginDefinition[] }>(queryKeys.plugins(), (current) => {
        const savedByID = new Map(plugins.map((item) => [item.id, item]));
        const existing = (current?.plugins || []).filter((item) => !savedByID.has(item.id));
        return { plugins: [...existing, ...plugins].sort((a, b) => a.name.localeCompare(b.name)) };
      });
      for (const saved of plugins) {
        queryClient.removeQueries({ queryKey: queryKeys.pluginMCPStatus(saved.id) });
        queryClient.removeQueries({ queryKey: queryKeys.pluginMCPConfig(saved.id) });
      }
      onSaved(plugins);
      onOpenChange(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.plugins() });
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : t("plugins.mcpPluginSaveFailed"));
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(plugin ? "plugins.mcpPluginEditTitle" : "plugins.mcpPluginAddTitle")}</DialogTitle>
          <DialogDescription>{plugin?.name || t("plugins.mcpPluginJSONFormat")}</DialogDescription>
        </DialogHeader>
        {configQuery.isLoading && plugin ? (
          <SectionLoadingState />
        ) : configQuery.isError && plugin ? (
          <div className="rounded-md bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {t("plugins.mcpPluginLoadFailed")}
          </div>
        ) : (
          <div className="grid gap-4">
            <div className="grid gap-2">
              <Label htmlFor="mcp-plugin-name">{t("plugins.mcpPluginName")}</Label>
              <Input
                id="mcp-plugin-name"
                maxLength={128}
                value={name}
                placeholder={t("plugins.mcpPluginNamePlaceholder")}
                onChange={(event) => {
                  setName(event.target.value);
                  setError("");
                }}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="mcp-plugin-config-json">JSON</Label>
              <Textarea
                id="mcp-plugin-config-json"
                className="min-h-72 max-h-[55vh] resize-y overflow-auto font-mono text-xs leading-5"
                spellCheck={false}
                value={configJSON}
                onChange={(event) => {
                  setConfigJSON(event.target.value);
                  setError("");
                }}
              />
            </div>
            {error ? <div className="text-sm text-destructive">{error}</div> : null}
          </div>
        )}
        <DialogFooter>
          <DialogCancelButton disabled={saveMutation.isPending} type="button" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </DialogCancelButton>
          <Button
            disabled={saveMutation.isPending || Boolean(plugin && (configQuery.isLoading || configQuery.isError))}
            type="button"
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending ? <Spinner /> : plugin ? <FileJson2 /> : <Plus />}
            {t(plugin ? "common.save" : "plugins.mcpPluginImport")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

async function fetchCatalogPluginContent(item: PluginRegistryItem, registryURL: string, release?: PluginRegistryRelease): Promise<CatalogPluginContent> {
  return parseCatalogPluginContent(await fetchPluginPackage(item, registryURL, release));
}

function parseCatalogPluginContent(packageJSON: string): CatalogPluginContent {
  const pkg = JSON.parse(packageJSON) as PluginPackage;
  const files = new Map<string, string>();
  for (const file of pkg.files || []) {
    const path = file.path?.trim();
    if (path) {
      files.set(path, packageFileText(file));
    }
  }
  const pluginYaml = files.get("plugin.yaml") || "";
  const skillPaths = parseYamlList(pluginYaml, "skills");
  return {
    endpoints: parseYamlEndpoints(pluginYaml),
    skills: skillPaths.map((path) => {
      const content = files.get(path) || "";
      const metadata = parseSkillFrontmatter(content);
      return {
        path,
        name: metadata.name || path.split("/").at(-2) || path,
        description: metadata.description || path,
        content,
      };
    }),
  };
}

function packageFileText(file: PluginPackageFile) {
  if (typeof file.content === "string") {
    return file.content;
  }
  if (!file.content_base64) {
    return "";
  }
  const binary = atob(file.content_base64);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

function parseYamlEndpoints(yaml: string): PluginEndpoints {
  const endpoints: PluginEndpoints = {};
  let current = "";
  let inURLConfig = false;
  for (const line of yamlSectionLines(yaml, "endpoints")) {
    const endpointMatch = line.match(/^ {2}([\w-]+):\s*$/);
    if (endpointMatch) {
      current = endpointMatch[1];
      inURLConfig = false;
      endpoints[current] = { kind: "rest" };
      continue;
    }
    const urlConfigMatch = line.match(/^ {6}([\w-]+):\s*(.*)$/);
    if (current && inURLConfig && urlConfigMatch) {
      const key = urlConfigMatch[1];
      const value = yamlScalar(urlConfigMatch[2]);
      const config = endpoints[current].urlConfig || { label: "" };
      if (key === "label") {
        config.label = value;
      } else if (key === "description") {
        config.description = value;
      } else if (key === "placeholder") {
        config.placeholder = value;
      } else if (key === "required") {
        config.required = value === "true";
      }
      endpoints[current].urlConfig = config;
      continue;
    }
    const propMatch = line.match(/^ {4}([\w-]+):\s*(.*)$/);
    if (!current || !propMatch) {
      continue;
    }
    const key = propMatch[1];
    const value = yamlScalar(propMatch[2]);
    inURLConfig = key === "url_config";
    if (inURLConfig) {
      endpoints[current].urlConfig = { label: "" };
    } else if (key === "kind" && (value === "rest" || value === "graphql" || value === "mcp")) {
      endpoints[current].kind = value;
    } else if (key === "transport" && (value === "stdio" || value === "streamable_http")) {
      endpoints[current].transport = value;
    } else if (key === "url") {
      endpoints[current].url = value;
    } else if (key === "command") {
      endpoints[current].command = value;
    } else if (key === "description") {
      endpoints[current].description = value;
    }
  }
  for (const [name, endpoint] of Object.entries(endpoints)) {
    if (endpoint.kind === "mcp" && !endpoint.url && !endpoint.command) {
      delete endpoints[name];
    } else if (endpoint.kind !== "mcp" && !endpoint.url) {
      delete endpoints[name];
    }
  }
  return endpoints;
}

function parseYamlList(yaml: string, section: string) {
  return yamlSectionLines(yaml, section)
    .map((line) => line.match(/^ {2}-\s*(.*)$/)?.[1])
    .filter((value): value is string => Boolean(value))
    .map(yamlScalar);
}

function yamlSectionLines(yaml: string, section: string) {
  const lines = yaml.split(/\r?\n/);
  const out: string[] = [];
  let inSection = false;
  for (const line of lines) {
    if (!inSection) {
      if (line.trim() === `${section}:`) {
        inSection = true;
      }
      continue;
    }
    if (line.trim() && !line.startsWith(" ")) {
      break;
    }
    out.push(line);
  }
  return out;
}

function yamlScalar(value: string) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseSkillFrontmatter(markdown: string) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const metadata: { name?: string; description?: string } = {};
  if (!match) {
    return metadata;
  }
  for (const line of match[1].split(/\r?\n/)) {
    const prop = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!prop) {
      continue;
    }
    if (prop[1] === "name") {
      metadata.name = yamlScalar(prop[2]);
    } else if (prop[1] === "description") {
      metadata.description = yamlScalar(prop[2]);
    }
  }
  return metadata;
}

function pluginDetailName(value: string, replaceHyphens = false) {
  const separators = replaceHyphens ? /[_-]+(.)?/g : /_+(.)?/g;
  const normalized = value.trim().replace(separators, (_, next: string | undefined) => ` ${next?.toUpperCase() || ""}`);
  if (!normalized) {
    return "";
  }
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function skillDetailName(value: string) {
  return pluginDetailName(value, true);
}

function PluginDetail({
  plugin,
  catalogPlugin,
  connections,
  enablePending,
  onAdd,
  onDelete,
  onEdit,
  onEditMCPConfig,
  onEnabledChange,
  onSkillSelect,
  onUninstall,
  token,
  onBack,
}: {
  plugin: PluginDefinition;
  catalogPlugin?: PluginRegistryItem;
  connections: PluginConnection[];
  enablePending: boolean;
  onAdd: () => void;
  onDelete: (connection: PluginConnection) => void;
  onEdit: (connection: PluginConnection) => void;
  onEditMCPConfig: () => void;
  onEnabledChange: (enabled: boolean) => void;
  onSkillSelect: (skill: PluginSkillItem, icon?: PluginIconSpec, iconSrc?: string) => void;
  onUninstall: () => void;
  token: string;
  onBack?: () => void;
}) {
  const { locale, t } = useI18n();
  const capabilities = useClientCapabilities();
  const endpoints = Object.entries(plugin.endpoints || {}).sort(([a], [b]) => a.localeCompare(b));
  const skills = (plugin.skills || []) as PluginSkillItems;
  const icon = plugin.icon;
  const iconSrc = pluginIconURL(token, plugin);
  const title = pluginDetailName(pluginDisplayName(plugin, t, locale, catalogPlugin));
  const description = pluginDisplayDescription(plugin, t, locale, catalogPlugin);
  const authMethods = pluginAuthMethods(plugin);
  const canManageConnections = capabilities.configuration && pluginCanManageConnections(plugin);
  const hasGitHubAppConnection = capabilities.configuration && plugin.id === "github" && connections.some(
    (connection) => connection.authMethodID === "github-app" && !connection.reauthorizationRequired,
  );
  const installedIsPreview = Boolean(
    plugin.version &&
      catalogPlugin &&
      normalizedPluginRegistryReleases(catalogPlugin).some((release) => release.version === plugin.version && isPreviewRelease(release)),
  );
  const hasMCPEndpoints = endpoints.some(([, endpoint]) => endpoint.kind === "mcp");
  const mcpStatusQuery = useQuery({
    queryKey: queryKeys.pluginMCPStatus(plugin.id),
    queryFn: () => getPluginMCPStatus(token, plugin.id),
    enabled: capabilities.configuration && hasMCPEndpoints && plugin.enabled,
    retry: false,
    staleTime: 30_000,
  });
  const mcpStatusByEndpoint = useMemo(
    () => groupMCPStatusByEndpoint(mcpStatusQuery.data?.endpoints || []),
    [mcpStatusQuery.data?.endpoints],
  );
  const tools = useMemo(
    () => collectPluginTools(plugin, mcpStatusQuery.data?.endpoints || []),
    [plugin, mcpStatusQuery.data?.endpoints],
  );
  const renderConnections = (selection?: ActiveConnectionSelection) => connections.length > 0 ? (
    <div className={cn(sectionCardClassName, "grid overflow-hidden")}>
      {connections.map((connection, index) => (
        <ConnectionRow
          key={connection.id}
          authMethods={authMethods}
          selection={selection ? { active: selection.activeID === connection.id, pending: selection.pendingID === connection.id } : undefined}
          connection={connection}
          divided={index > 0}
          onDelete={onDelete}
          onEdit={onEdit}
        />
      ))}
    </div>
  ) : <SectionEmptyState compact className="px-3 py-2.5" description={t("plugins.noConnections")} />;

  return (
    <section className="grid gap-6">
      <SectionPageHeader
        back={onBack ? { label: t("plugins.backToList"), onBack } : undefined}
        title={title}
        icon={<PluginIdentityIcon plugin={plugin} icon={icon} iconSrc={iconSrc} size="lg" />}
        description={description || t("plugins.noDescription")}
        badges={<>
          {installedIsPreview ? <StatusBadge tone="warning">{t("plugins.previewVersion")}</StatusBadge> : null}
          {plugin.source === "builtin" ? <StatusBadge>{t("plugins.builtinBadge")}</StatusBadge> : null}
          {plugin.kind === "mcp" ? <StatusBadge>MCP</StatusBadge> : null}
          {plugin.version ? <StatusBadge>v{plugin.version}</StatusBadge> : null}
          <StatusBadge>
            {t("plugins.requiresMode").replace("{mode}", plugin.requiredMode.charAt(0).toUpperCase() + plugin.requiredMode.slice(1))}
          </StatusBadge>
          {catalogPlugin?.tags?.map((tag) => (
            <StatusBadge key={tag}>
              {tag}
            </StatusBadge>
          ))}
        </>}
        actions={<>
          {capabilities.configuration && plugin.id === "computer-use" ? (
            <PageActionButton type="button" variant="outline" onClick={() => openSettings("permissions")}>
              <Settings2 className="size-3.5" />
              {t("plugins.computerUse.permissions")}
            </PageActionButton>
          ) : null}
          <div className="pudding-settings-control-surface flex items-center gap-2">
            <StatusBadge busy={enablePending} tone={plugin.enabled ? "success" : "neutral"}>{plugin.enabled ? t("plugins.enabled") : t("plugins.disabled")}</StatusBadge>
            <Switch
              aria-label={t("plugins.enableToggle").replace("{name}", title)}
              checked={plugin.enabled}
              disabled={!capabilities.configuration || enablePending || !pluginAPICompatible(plugin.apiVersion)}
              onCheckedChange={onEnabledChange}
            />
          </div>
          {capabilities.configuration && plugin.canUninstall ? (
            <PageActionButton className="text-destructive hover:text-destructive" type="button" variant="ghost" onClick={onUninstall}>
              <Trash className="size-3.5" />
              {t("plugins.uninstall")}
            </PageActionButton>
          ) : null}
        </>}
      />

      {!pluginAPICompatible(plugin.apiVersion) ? <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{t("plugins.apiIncompatible")}</div> : null}

      <div className="grid gap-5">
        {canManageConnections || connections.length > 0 ? (
          <DetailSection
            title={t("plugins.connections")}
            count={connections.length}
            action={
              canManageConnections || hasGitHubAppConnection ? (
                <div className="flex items-center gap-2">
                  {hasGitHubAppConnection ? (
                    <Button
                      size="sm"
                      type="button"
                      variant="outline"
                      onClick={() => void openExternalURL(GITHUB_APP_ACCESS_SETTINGS_URL)}
                    >
                      <GitBranch className="size-3.5" />
                      {t("plugins.githubAccessTitle")}
                    </Button>
                  ) : null}
                  {canManageConnections ? (
                    <Button size="sm" type="button" variant="outline" onClick={onAdd}>
                      <Plus className="size-3.5" />
                      {t("plugins.addConnection")}
                    </Button>
                  ) : null}
                </div>
              ) : null
            }
          >
            {capabilities.configuration && plugin.connection?.selection === "single_active" ? (
              <PluginConnectionBindings key={plugin.id} plugin={plugin} token={token}>
                {renderConnections}
              </PluginConnectionBindings>
            ) : renderConnections()}
          </DetailSection>
        ) : null}

        {endpoints.length > 0 ? (
          <PluginEndpointsSection
            pluginID={plugin.id}
            endpoints={endpoints}
            mcpConfigurable={capabilities.configuration && plugin.kind !== "mcp"}
            mcpStatusByEndpoint={mcpStatusByEndpoint}
            mcpStatusFailed={mcpStatusQuery.isError}
            mcpStatusLoading={mcpStatusQuery.isLoading}
            mcpStatusVisible={plugin.enabled}
            onEditMCPConfig={plugin.kind === "mcp" ? onEditMCPConfig : undefined}
            token={token}
          />
        ) : null}
        <PluginToolsSection key={`tools:${plugin.id}`} tools={tools} compact />
        {skills.length > 0 ? (
          <PluginSkillsSection
            key={`skills:${plugin.id}`}
            compact
            plugin={plugin}
            icon={icon}
            iconSrc={iconSrc}
            skills={skills}
            onSkillSelect={(skill) => onSkillSelect(skill, icon, iconSrc)}
          />
        ) : null}
      </div>
    </section>
  );
}

function CatalogPluginItem({
  plugin,
  installed,
  installing,
  installDisabled,
  onInstall,
  onSelect,
  release,
  showPreviewVersions,
  token,
}: {
  plugin: PluginRegistryItem;
  installed?: PluginDefinition;
  installing: boolean;
  installDisabled: boolean;
  onInstall: () => void;
  onSelect: () => void;
  release: PluginRegistryRelease;
  showPreviewVersions: boolean;
  token: string;
}) {
  const { locale, t } = useI18n();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const title = pluginDetailName(pluginRegistryTitle(plugin, locale));
  const description = pluginRegistryDescription(plugin, locale);
  const sourceConflict = Boolean(installed && !pluginSourceMatches(installed, plugin));
  const upgradeAvailable = installed && !sourceConflict ? needsPluginUpgrade(installed, release) : false;
  const installedCurrentOrNewer = Boolean(installed) && !upgradeAvailable;
  const previewAvailable = showPreviewVersions && isPreviewRelease(release);
  const icon = installed && !sourceConflict ? installed.icon : plugin.icon;
  const iconSrc = installed && !sourceConflict ? pluginIconURL(token, installed) : pluginRegistryIconURL(plugin, plugin.sourceURL || OFFICIAL_PLUGIN_REGISTRY);

  return (
    <div className="@container/plugin-item min-w-0 border-b border-border/60 pb-2" data-plugin-catalog-item={pluginCatalogKey(plugin)}>
      <section className="relative flex min-h-24 min-w-0 flex-wrap items-center gap-3 rounded-xl px-3 py-2 transition-colors hover:bg-item-hover focus-within:bg-item-hover">
        <TruncatedTooltip content={title} textRef={titleRef} side="bottom">
          <button className="flex min-w-0 flex-1 items-center gap-3 self-stretch overflow-hidden text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring" type="button" onClick={onSelect}>
            <div className="relative flex shrink-0 items-center justify-center">
              <AppIcon icon={icon} size="xl" src={iconSrc} />
              {upgradeAvailable ? (
                <UpdateDot label={t("plugins.upgrade")} className="absolute -right-0.5 -top-0.5" />
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h3 ref={titleRef} className="min-w-0 max-w-full truncate text-sm font-semibold">{title}</h3>
                <span className="flex max-w-full min-w-0 shrink-0 items-center gap-2">
                {release.version ? <span className="truncate text-xs text-muted-foreground">v{release.version}</span> : null}
                {previewAvailable ? <StatusBadge tone="warning">{t("plugins.previewAvailable")}</StatusBadge> : null}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">{description || t("plugins.noDescription")}</p>
            </div>
          </button>
        </TruncatedTooltip>
        {installedCurrentOrNewer && !sourceConflict ? <StatusBadge>{t("plugins.installedAction")}</StatusBadge> : <div className="relative z-10"><PageActionButton
          disabled={sourceConflict || installDisabled || installing || installedCurrentOrNewer}
          type="button"
          variant="outline"
          onClick={onInstall}
        >
          {installing ? <Spinner className="size-3.5" /> : !installedCurrentOrNewer ? <Download className="size-3.5" /> : null}
          {sourceConflict ? t("plugins.sources.conflict") : installedCurrentOrNewer ? t("plugins.installedAction") : upgradeAvailable ? t("plugins.upgrade") : t("plugins.install")}
        </PageActionButton></div>}
      </section>
    </div>
  );
}

function CatalogPluginDetail({
  plugin,
  detail,
  detailError,
  detailFailed,
  detailLoading,
  installDisabled,
  installed,
  installing,
  onInstall,
  selectedRelease,
  onSkillSelect,
  onBack,
}: {
  plugin: PluginRegistryItem;
  detail?: CatalogPluginContent;
  detailError?: unknown;
  detailFailed: boolean;
  detailLoading: boolean;
  installDisabled: boolean;
  installed?: PluginDefinition;
  installing: boolean;
  onInstall: () => void;
  selectedRelease?: PluginRegistryRelease;
  onSkillSelect: (skill: PluginSkillItem) => void;
  onBack?: () => void;
}) {
  const { locale, t } = useI18n();
  const title = pluginDetailName(pluginRegistryTitle(plugin, locale));
  const description = pluginRegistryDescription(plugin, locale);
  const sourceConflict = Boolean(installed && !pluginSourceMatches(installed, plugin));
  const upgradeAvailable = installed && selectedRelease && !sourceConflict ? needsPluginUpgrade(installed, selectedRelease) : false;
  const installedCurrentOrNewer = Boolean(installed && selectedRelease && !upgradeAvailable);
  const endpoints = Object.entries(detail?.endpoints || {}).sort(([a], [b]) => a.localeCompare(b));
  const skills = detail?.skills || [];
  const showEndpoints = detailLoading || detailFailed || endpoints.length > 0;
  const showSkills = detailLoading || detailFailed || skills.length > 0;
  return (
    <section className="grid gap-8">
      <SectionPageHeader
        back={onBack ? { label: t("plugins.backToList"), onBack } : undefined}
        title={title}
        icon={<AppIcon icon={plugin.icon} size="lg" src={pluginRegistryIconURL(plugin, plugin.sourceURL || OFFICIAL_PLUGIN_REGISTRY)} />}
        description={description || t("plugins.noDescription")}
        badges={<>
          {selectedRelease && isPreviewRelease(selectedRelease) ? <StatusBadge tone="warning">{t("plugins.previewVersion")}</StatusBadge> : null}
          {plugin.sourceURL ? <StatusBadge>{new URL(plugin.sourceURL, window.location.href).hostname}</StatusBadge> : null}
          {selectedRelease?.version ? <StatusBadge>v{selectedRelease.version}</StatusBadge> : null}
          {plugin.tags?.map((tag) => (
            <StatusBadge key={tag}>
              {tag}
            </StatusBadge>
          ))}
        </>}
        actions={<>
          <PageActionButton
            className="shrink-0"
            disabled={sourceConflict || installDisabled || installing || installedCurrentOrNewer || !selectedRelease}
            type="button"
            onClick={onInstall}
          >
            {installing ? <Spinner className="size-4" /> : !installedCurrentOrNewer ? <Download className="size-4" /> : null}
            {sourceConflict ? t("plugins.sources.conflict") : installedCurrentOrNewer ? t("plugins.installedAction") : upgradeAvailable ? t("plugins.upgrade") : t("plugins.install")}
          </PageActionButton>
        </>}
      />
      {showEndpoints ? (
        <PluginEndpointsSection count={detail ? endpoints.length : undefined} endpoints={endpoints}>
          {detailLoading ? (
            <SectionLoadingState compact />
          ) : detailFailed ? (
            <ContentLoadFailed error={detailError} />
          ) : (
            <EndpointRows endpoints={endpoints} mcpStatusVisible={false} />
          )}
        </PluginEndpointsSection>
      ) : null}
      {showSkills ? (
        <PluginSkillsSection
          count={detail ? skills.length : undefined}
          icon={plugin.icon}
          iconSrc={pluginRegistryIconURL(plugin, plugin.sourceURL || OFFICIAL_PLUGIN_REGISTRY)}
          skills={skills}
          onSkillSelect={onSkillSelect}
        >
          {detailLoading ? (
            <SectionLoadingState compact />
          ) : detailFailed ? (
            <ContentLoadFailed error={detailError} />
          ) : (
            <SkillRows
              icon={plugin.icon}
              iconSrc={pluginRegistryIconURL(plugin, plugin.sourceURL || OFFICIAL_PLUGIN_REGISTRY)}
              skills={skills}
              onSkillSelect={onSkillSelect}
            />
          )}
        </PluginSkillsSection>
      ) : null}
    </section>
  );
}

function PluginEndpointsSection({
  pluginID,
  children,
  count,
  endpoints,
  mcpConfigurable = true,
  mcpStatusByEndpoint,
  mcpStatusFailed,
  mcpStatusLoading,
  mcpStatusVisible = true,
  onEditMCPConfig,
  token,
}: {
  pluginID?: string;
  children?: ReactNode;
  count?: number;
  endpoints: Array<[string, PluginEndpoints[string]]>;
  mcpConfigurable?: boolean;
  mcpStatusByEndpoint?: Map<string, PluginMCPEndpointStatus[]>;
  mcpStatusFailed?: boolean;
  mcpStatusLoading?: boolean;
  mcpStatusVisible?: boolean;
  onEditMCPConfig?: () => void;
  token?: string;
}) {
  const { t } = useI18n();
  return (
    <DetailSection title={t("plugins.endpoints")} count={count ?? endpoints.length}>
      {children ?? (
        <EndpointRows
          pluginID={pluginID}
          endpoints={endpoints}
          mcpConfigurable={mcpConfigurable}
          mcpStatusByEndpoint={mcpStatusByEndpoint}
          mcpStatusFailed={mcpStatusFailed}
          mcpStatusLoading={mcpStatusLoading}
          mcpStatusVisible={mcpStatusVisible}
          onEditMCPConfig={onEditMCPConfig}
          token={token}
        />
      )}
    </DetailSection>
  );
}

function EndpointRows({
  pluginID,
  endpoints,
  mcpConfigurable = true,
  mcpStatusByEndpoint,
  mcpStatusFailed,
  mcpStatusLoading,
  mcpStatusVisible = true,
  onEditMCPConfig,
  token,
}: {
  pluginID?: string;
  endpoints: Array<[string, PluginEndpoints[string]]>;
  mcpConfigurable?: boolean;
  mcpStatusByEndpoint?: Map<string, PluginMCPEndpointStatus[]>;
  mcpStatusFailed?: boolean;
  mcpStatusLoading?: boolean;
  mcpStatusVisible?: boolean;
  onEditMCPConfig?: () => void;
  token?: string;
}) {
  const { t } = useI18n();
  const [editingMCP, setEditingMCP] = useState<{ name: string; endpoint: PluginEndpoints[string] } | null>(null);
  const [mcpConfiguredByEndpoint, setMCPConfiguredByEndpoint] = useState<Record<string, boolean | undefined>>({});
  if (endpoints.length === 0) {
    return <SectionEmptyState compact description={t("plugins.none")} />;
  }
  return (
    <>
      <div className={cn(sectionCardClassName, "grid overflow-hidden")}>
        {endpoints.map(([name, endpoint], index) => {
          const statuses = mcpStatusByEndpoint?.get(name) || [];
          const statusConfigured = statuses.some((status) => status.configured);
          const isMCPConfigured = endpoint.kind === "mcp" && (mcpConfiguredByEndpoint[name] ?? statusConfigured);
          return (
            <DetailRow key={name} className="relative rounded-none bg-transparent px-3 py-2.5">
              {index > 0 ? <span aria-hidden="true" className="absolute inset-x-3 top-0 border-t border-border/70" /> : null}
              <div className="flex min-w-0 items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-sm font-medium">{pluginDetailName(name)}</span>
                  <StatusBadge>
                    {endpoint.kind.toUpperCase()}
                  </StatusBadge>
                  {endpoint.kind === "mcp" && endpoint.transport ? <StatusBadge>{endpoint.transport}</StatusBadge> : null}
                </div>
                {endpoint.kind === "mcp" && onEditMCPConfig ? (
                  <Button size="sm" type="button" variant="secondary" onClick={onEditMCPConfig}>
                    <FileJson2 className="size-3.5" />
                    {t("plugins.mcpPluginEdit")}
                  </Button>
                ) : mcpConfigurable && pluginID && token && endpoint.kind === "mcp" ? (
                  <Button
                    size="sm"
                    type="button"
                    variant={isMCPConfigured ? "default" : "outline"}
                    onClick={() => setEditingMCP({ name, endpoint })}
                  >
                    <Settings2 className="size-3.5" />
                    {t(isMCPConfigured ? "plugins.mcpConfigEdit" : "plugins.mcpConfigAdd")}
                  </Button>
                ) : null}
              </div>
              {endpoint.description ? <div className="text-xs text-muted-foreground">{endpoint.description}</div> : null}
              {endpoint.kind === "mcp" && mcpStatusVisible ? (
                <MCPStatusDetails
                  endpointName={name}
                  failed={mcpStatusFailed}
                  loading={mcpStatusLoading}
                  statuses={statuses}
                />
              ) : null}
            </DetailRow>
          );
        })}
      </div>
      {pluginID && token && editingMCP ? (
        <MCPConfigDialog
          pluginID={pluginID}
          endpoint={editingMCP.endpoint}
          endpointName={editingMCP.name}
          open={Boolean(editingMCP)}
          token={token}
          onConfiguredChange={(configured) =>
            setMCPConfiguredByEndpoint((current) => ({ ...current, [editingMCP.name]: configured }))
          }
          onOpenChange={(open) => {
            if (!open) {
              setEditingMCP(null);
            }
          }}
        />
      ) : null}
    </>
  );
}

function MCPConfigDialog({
  pluginID,
  endpoint,
  endpointName,
  open,
  token,
  onConfiguredChange,
  onOpenChange,
}: {
  pluginID: string;
  endpoint: PluginEndpoints[string];
  endpointName: string;
  open: boolean;
  token: string;
  onConfiguredChange?: (configured: boolean) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<MCPConfigForm>(() => mcpConfigFormFromEndpoint(endpoint));
  const [error, setError] = useState("");
  const overrideQuery = useQuery({
    queryKey: queryKeys.pluginMCPOverride(pluginID, endpointName),
    queryFn: () => getPluginMCPOverride(token, pluginID, endpointName),
    enabled: open,
    retry: false,
  });
  useEffect(() => {
    if (!open) {
      return;
    }
    const effective = overrideQuery.data?.configured ? applyMCPOverrideToEndpoint(endpoint, overrideQuery.data.override) : endpoint;
    setForm(mcpConfigFormFromEndpoint(effective));
    setError("");
  }, [endpoint, open, overrideQuery.data, endpointName]);
  const saveMutation = useMutation({
    mutationFn: (override: PluginMCPOverride) => putPluginMCPOverride(token, pluginID, endpointName, override),
    onSuccess: async (data) => {
      onConfiguredChange?.(true);
      updateMCPOverrideCaches(queryClient, pluginID, endpointName, data, true);
      onOpenChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.plugins() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginMCPStatus(pluginID) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginMCPOverride(pluginID, endpointName) }),
      ]);
    },
    onError: () => toast.error(t("plugins.mcpConfigSaveFailed")),
  });
  const resetMutation = useMutation({
    mutationFn: () => deletePluginMCPOverride(token, pluginID, endpointName),
    onSuccess: async () => {
      onConfiguredChange?.(false);
      updateMCPOverrideCaches(queryClient, pluginID, endpointName, undefined, false);
      onOpenChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.plugins() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginMCPStatus(pluginID) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginMCPOverride(pluginID, endpointName) }),
      ]);
    },
    onError: () => toast.error(t("plugins.mcpConfigResetFailed")),
  });
  const saving = saveMutation.isPending || resetMutation.isPending;
  const save = () => {
    try {
      setError("");
      saveMutation.mutate(mcpConfigFormToOverride(form, t));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("plugins.mcpConfigTitle")}</DialogTitle>
          <DialogDescription className="grid gap-1">
            <span>{endpointName}</span>
            <span>{t("plugins.mcpConfigDesc")}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <label className="grid gap-2">
            <span className="text-sm font-medium">{t("plugins.mcpTransport")}</span>
            <Select
              value={form.transport}
              onValueChange={(value) => setForm((current) => ({ ...current, transport: value as MCPConfigForm["transport"] }))}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <DialogSelectContent>
                <SelectItem value="stdio">stdio</SelectItem>
                <SelectItem value="streamable_http">streamable_http</SelectItem>
              </DialogSelectContent>
            </Select>
          </label>
          {form.transport === "stdio" ? (
            <>
              <label className="grid gap-2">
                <span className="text-sm font-medium">{t("plugins.mcpCommand")}</span>
                <Input value={form.command} onChange={(event) => setForm((current) => ({ ...current, command: event.target.value }))} />
              </label>
              <label className="grid gap-2">
                <span className="text-sm font-medium">{t("plugins.mcpArgs")}</span>
                <Textarea
                  className="min-h-24 font-mono text-xs"
                  placeholder={t("plugins.mcpArgsPlaceholder")}
                  value={form.args}
                  onChange={(event) => setForm((current) => ({ ...current, args: event.target.value }))}
                />
              </label>
              <label className="grid gap-2">
                <span className="text-sm font-medium">{t("plugins.mcpEnv")}</span>
                <Textarea
                  className="min-h-24 font-mono text-xs"
                  placeholder={t("plugins.mcpEnvPlaceholder")}
                  value={form.env}
                  onChange={(event) => setForm((current) => ({ ...current, env: event.target.value }))}
                />
              </label>
            </>
          ) : (
            <>
              <label className="grid gap-2">
                <span className="text-sm font-medium">{t("plugins.mcpURL")}</span>
                <Input value={form.url} onChange={(event) => setForm((current) => ({ ...current, url: event.target.value }))} />
              </label>
              <label className="grid gap-2">
                <span className="text-sm font-medium">{t("plugins.mcpHeaders")}</span>
                <Textarea
                  className="min-h-24 font-mono text-xs"
                  placeholder={t("plugins.mcpHeadersPlaceholder")}
                  value={form.headers}
                  onChange={(event) => setForm((current) => ({ ...current, headers: event.target.value }))}
                />
              </label>
            </>
          )}
          {error ? <div className="text-sm text-destructive">{error}</div> : null}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            disabled={saving || !overrideQuery.data?.configured}
            type="button"
            variant="ghost"
            onClick={() => resetMutation.mutate()}
          >
            {t("plugins.mcpConfigReset")}
          </Button>
          <div className="flex gap-2">
            <DialogCancelButton disabled={saving} type="button" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </DialogCancelButton>
            <Button disabled={saving} type="button" onClick={save}>
              {t("common.save")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MCPStatusDetails({
  endpointName,
  failed,
  loading,
  statuses,
}: {
  endpointName: string;
  failed?: boolean;
  loading?: boolean;
  statuses: PluginMCPEndpointStatus[];
}) {
  const { t } = useI18n();
  if (loading) {
    return <MCPStatusLine icon={<Spinner className="size-3.5" />} label={t("plugins.mcpStatus.checking")} tone="muted" />;
  }
  if (failed) {
    return <MCPStatusLine icon={<CircleAlert className="size-3.5" />} label={t("plugins.mcpStatus.unavailable")} tone="bad" />;
  }
  const connectionStatuses = statuses.filter(status => status.status !== "needs_connection");
  if (connectionStatuses.length === 0) return null;
  return (
    <div className="mt-1 grid gap-2 border-t border-border/60 pt-2">
      {connectionStatuses.map((status) => {
        const icon = mcpStatusIcon(status.status);
        const label = mcpStatusLabel(status.status, t);
        const tools = status.tools || [];
        const toolCount = tools.length > 0 ? t("plugins.mcpToolsCount").replace("{count}", String(tools.length)) : "";
        const meta = [status.connectionID, toolCount].filter(Boolean).join(" · ") || undefined;
        const tone = mcpStatusTone(status.status);
        return (
          <div key={`${endpointName}:${status.connectionID || "default"}`} className="grid gap-2">
            <MCPStatusLine icon={icon} label={label} meta={meta} tone={tone} />
            {status.error ? <div className="break-words text-xs text-destructive/90">{status.error}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

function MCPStatusLine({
  icon,
  label,
  meta,
  tone,
}: {
  icon: ReactNode;
  label: string;
  meta?: string;
  tone: "good" | "bad" | "muted";
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
      <StatusBadge tone={tone === "good" ? "success" : tone === "bad" ? "danger" : "neutral"} icon={icon}>{label}</StatusBadge>
      {meta ? <span className="min-w-0 truncate text-muted-foreground">{meta}</span> : null}
    </div>
  );
}

function mcpStatusIcon(status: string) {
  if (status === "available") {
    return <CircleCheck className="size-3.5" />;
  }
  if (status === "unavailable" || status === "unsupported") {
    return <CircleAlert className="size-3.5" />;
  }
  return <CircleDashed className="size-3.5" />;
}

function mcpStatusTone(status: string): "good" | "bad" | "muted" {
  if (status === "available") {
    return "good";
  }
  if (status === "unavailable" || status === "unsupported") {
    return "bad";
  }
  return "muted";
}

function mcpStatusLabel(status: string, t: (key: string) => string) {
  switch (status) {
    case "available":
      return t("plugins.mcpStatus.available");
    case "unavailable":
      return t("plugins.mcpStatus.unavailable");
    case "unsupported":
      return t("plugins.mcpStatus.unsupported");
    default:
      return status;
  }
}

function mcpConfigFormFromEndpoint(endpoint: PluginEndpoints[string]): MCPConfigForm {
  return {
    transport: endpoint.transport === "streamable_http" ? "streamable_http" : "stdio",
    command: endpoint.command || "",
    args: (endpoint.args || []).join("\n"),
    url: endpoint.url || "",
    env: mapToLines(endpoint.env),
    headers: mapToLines(endpoint.headers),
  };
}

function applyMCPOverrideToEndpoint(endpoint: PluginEndpoints[string], override?: PluginMCPOverride): PluginEndpoints[string] {
  if (!override) {
    return endpoint;
  }
  return {
    ...endpoint,
    transport: override.transport || endpoint.transport,
    url: override.url || endpoint.url,
    command: override.command || endpoint.command,
    args: override.args ?? endpoint.args,
    env: override.env ? { ...(endpoint.env || {}), ...override.env } : endpoint.env,
    headers: override.headers ? { ...(endpoint.headers || {}), ...override.headers } : endpoint.headers,
  };
}

function mcpConfigFormToOverride(form: MCPConfigForm, t: (key: string) => string): PluginMCPOverride {
  const transport = form.transport;
  if (transport === "stdio") {
    const command = form.command.trim();
    if (!command) {
      throw new Error(t("plugins.mcpConfigCommandRequired"));
    }
    return {
      transport,
      command,
      args: linesToList(form.args),
      env: linesToMap(form.env, t),
    };
  }
  const url = form.url.trim();
  if (!url) {
    throw new Error(t("plugins.mcpConfigURLRequired"));
  }
  return {
    transport,
    url,
    headers: linesToMap(form.headers, t),
  };
}

function updateMCPOverrideCaches(
  queryClient: QueryClient,
  pluginID: string,
  endpointName: string,
  override: PluginMCPOverrideResponse | undefined,
  configured: boolean,
) {
  queryClient.setQueryData<PluginMCPOverrideResponse>(
    queryKeys.pluginMCPOverride(pluginID, endpointName),
    override || { configured: false, override: {} },
  );
  queryClient.setQueryData<PluginMCPStatusResponse | undefined>(queryKeys.pluginMCPStatus(pluginID), (current) => {
    if (!current) {
      return current;
    }
    return {
      ...current,
      endpoints: current.endpoints.map((status) =>
        status.endpointName === endpointName ? { ...status, configured } : status,
      ),
    };
  });
}

function mapToLines(values?: Record<string, string>) {
  return Object.entries(values || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

function linesToList(text: string) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function linesToMap(text: string, t: (key: string) => string) {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const index = line.indexOf("=");
    if (index <= 0) {
      throw new Error(t("plugins.mcpConfigInvalidLine"));
    }
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (!key) {
      throw new Error(t("plugins.mcpConfigInvalidLine"));
    }
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function formatMCPInputSchema(schema: unknown) {
  try {
    return JSON.stringify(schema, null, 2);
  } catch {
    return String(schema);
  }
}

function collectPluginTools(plugin: PluginDefinition, statuses: PluginMCPEndpointStatus[]): PluginToolItem[] {
  const tools: PluginToolItem[] = (plugin.tools || []).map((tool) => ({
    key: `static:${tool.name}`,
    name: tool.name,
    description: tool.description,
    kind: plugin.source === "builtin" ? "builtin" : "api",
  }));
  const seen = new Set(tools.map((tool) => tool.key));
  for (const status of statuses) {
    for (const tool of status.tools || []) {
      const key = `mcp:${tool.providerName || `${status.endpointName}:${status.connectionID || "default"}:${tool.name}`}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      tools.push({
        key,
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        kind: "mcp",
      });
    }
  }
  return tools;
}

function PluginToolsSection({ tools, compact = false }: { tools: PluginToolItem[]; compact?: boolean }) {
  const { t } = useI18n();
  if (tools.length === 0) {
    return null;
  }
  return (
    <DetailSection title={t("plugins.tools")} count={tools.length} compact={compact}>
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        {tools.map((tool) => <PluginToolCard key={tool.key} tool={tool} compact={compact} />)}
      </div>
    </DetailSection>
  );
}

function PluginToolCard({ tool, compact = false }: { tool: PluginToolItem; compact?: boolean }) {
  const { t } = useI18n();
  const { icon: Icon, name, description } = pluginToolPresentation(tool, t);

  return (
    <div className={cn(sectionCardClassName, "flex min-w-0 items-start gap-3", compact ? "px-3 py-2.5" : "px-4 py-3")}>
      <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {tool.kind === "builtin" ? null : (
            <StatusBadge className="shrink-0">
              {tool.kind.toUpperCase()}
            </StatusBadge>
          )}
        </div>
        {description ? (
          <div className="line-clamp-2 min-w-0 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
            {description}
          </div>
        ) : null}
        {tool.inputSchema ? (
          <details className="group min-w-0">
            <summary className="text-xs text-muted-foreground hover:text-foreground">
              {t("plugins.mcpInputSchema")}
            </summary>
            <pre className="mt-1 max-h-44 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/35 p-2 text-[11px] leading-4 text-muted-foreground">
              {formatMCPInputSchema(tool.inputSchema)}
            </pre>
          </details>
        ) : null}
      </div>
    </div>
  );
}

function PluginSkillsSection({
  plugin,
  children,
  count,
  icon,
  iconSrc,
  onSkillSelect,
  skills,
  compact = false,
}: {
  plugin?: PluginDefinition;
  children?: ReactNode;
  count?: number;
  icon?: PluginIconSpec;
  iconSrc?: string;
  onSkillSelect?: (skill: PluginSkillItem) => void;
  skills: PluginSkillItems;
  compact?: boolean;
}) {
  const { t } = useI18n();
  return (
    <DetailSection title={t("plugins.skills")} count={count ?? skills.length} compact={compact}>
      {children ?? <SkillRows plugin={plugin} icon={icon} iconSrc={iconSrc} skills={skills} onSkillSelect={onSkillSelect} />}
    </DetailSection>
  );
}

function SkillRows({
  plugin,
  icon,
  iconSrc,
  onSkillSelect,
  skills,
}: {
  plugin?: PluginDefinition;
  icon?: PluginIconSpec;
  iconSrc?: string;
  onSkillSelect?: (skill: PluginSkillItem) => void;
  skills: PluginSkillItems;
}) {
  const { t } = useI18n();
  if (skills.length === 0) {
    return <SectionEmptyState compact description={t("plugins.none")} />;
  }
  return (
    <ItemGroup className={cn(sectionCardClassName, "gap-0 overflow-hidden")}>
      {skills.map((skill, index) => (
        <Item
          key={skill.path}
          asChild
          className="relative items-start gap-3 rounded-none border-0 px-3 py-2.5 hover:bg-interactive-hover active:bg-interactive-pressed"
        >
          <button type="button" onClick={() => onSkillSelect?.(skill)}>
            {index > 0 ? <span aria-hidden="true" className="absolute inset-x-3 top-0 border-t border-border/70" /> : null}
            <ItemMedia>
              {plugin ? <PluginIdentityIcon plugin={plugin} icon={icon} iconSrc={iconSrc} size="md" /> : <AppIcon icon={icon} size="md" src={iconSrc} />}
            </ItemMedia>
            <ItemContent className="min-w-0 gap-1">
              <ItemTitle className="flex max-w-full flex-wrap items-center gap-2">
                <span className="min-w-0 truncate text-sm font-medium">
                  {plugin?.source === "builtin"
                    ? pluginSkillDisplayName(plugin.id, skill, t)
                    : skillDetailName(skill.name || skill.id || skill.path)}
                </span>
              </ItemTitle>
              <ItemDescription className="line-clamp-2 text-xs leading-5">
                {plugin?.source === "builtin"
                  ? pluginSkillDisplayDescription(plugin.id, skill, t)
                  : (skill.description || skill.path)}
              </ItemDescription>
            </ItemContent>
          </button>
        </Item>
      ))}
    </ItemGroup>
  );
}

function SkillDetailDialog({
  pluginID,
  pluginSource,
  failed,
  icon,
  iconSrc,
  loading,
  open,
  skill,
  onOpenChange,
}: {
  pluginID?: string;
  pluginSource?: PluginDefinition["source"];
  failed: boolean;
  icon?: PluginIconSpec;
  iconSrc?: string;
  loading: boolean;
  open: boolean;
  skill: PluginSkillDetail | PluginSkillItem | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const content = stripSkillFrontmatter(skill?.content || "");
  const title = pluginSource === "builtin" && skill
    ? pluginSkillDisplayName(pluginID, skill, t)
    : skillDetailName(skill?.name || skill?.id || skill?.path || "");
  const description = pluginSource === "builtin" && skill
    ? pluginSkillDisplayDescription(pluginID, skill, t)
    : skill?.description;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[82vh] max-h-[760px] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader className="shrink-0">
          <div className="mb-3">
            {pluginSource === "builtin" && pluginID ? (
              <BuiltinPluginIcon pluginID={pluginID} size="xl" />
            ) : (
              <AppIcon className="size-10" icon={icon} size="lg" src={iconSrc} />
            )}
          </div>
          <DialogTitle className="flex min-w-0 flex-wrap items-baseline gap-2">
            <span className="truncate">{title}</span>
            <span className="text-sm font-medium text-muted-foreground">Skill</span>
          </DialogTitle>
          {description ? <DialogDescription className="text-sm">{description}</DialogDescription> : null}
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-black/[0.04] px-4 py-3 text-sm leading-6 dark:bg-black/25">
          {loading ? (
            <SectionLoadingState />
          ) : failed ? (
            <SectionEmptyState compact error description={t("plugins.skillLoadFailed")} />
          ) : content ? (
            <div className="pudding-markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
            </div>
          ) : (
            <SectionEmptyState compact description={t("plugins.none")} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function stripSkillFrontmatter(content: string) {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

function DetailSection({ action, title, count, children, compact = false }: { action?: ReactNode; title: string; count?: number; children: ReactNode; compact?: boolean }) {
  return (
    <section className="grid min-w-0 gap-3">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <h3 className={cn("tracking-normal", compact ? "text-sm font-medium" : "text-base font-semibold")}>{title}</h3>
          {typeof count === "number" ? <span className="text-xs text-muted-foreground">{count}</span> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="grid min-w-0 gap-2">{children}</div>
    </section>
  );
}

function DetailRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid min-w-0 gap-1 rounded-md bg-muted/35 px-3 py-2.5", className)}>{children}</div>;
}

function ContentLoadFailed({ error }: { error?: unknown }) {
  const { t } = useI18n();
  const detail = pluginContentErrorDetail(error, t);
  return (
    <SectionEmptyState compact error title={t("plugins.contentLoadFailed")} description={detail || undefined} />
  );
}

function pluginContentErrorDetail(error: unknown, t: (key: string) => string) {
  if (!error) {
    return "";
  }
  const message = error instanceof Error ? error.message : String(error);
  const packageStatus = message.match(/plugin package request failed: (\d+)/);
  if (packageStatus) {
    return `${t("plugins.contentLoadPackageFailed")} (${packageStatus[1]})`;
  }
  if (message.includes("plugin package hash mismatch")) {
    return t("plugins.contentLoadHashMismatch");
  }
  if (message.includes("JSON") || message.includes("parse")) {
    return t("plugins.contentLoadParseFailed");
  }
  return message;
}

function ConnectionRow({
  selection,
  authMethods,
  connection,
  divided,
  onDelete,
  onEdit,
}: {
  selection?: { active: boolean; pending: boolean };
  authMethods: PluginAuthMethod[];
  connection: PluginConnection;
  divided: boolean;
  onDelete: (connection: PluginConnection) => void;
  onEdit: (connection: PluginConnection) => void;
}) {
  const { t } = useI18n();
  const radioID = useId();
  const capabilities = useClientCapabilities();
  const name = connection.name || connection.id || t("plugins.connection");
  const method = findConnectionAuthMethod(authMethods, connection.authMethodID, connection.authType);
  const providerLabel = method?.label?.trim();
  const missingCredentials = connection.authType !== "none" && !connection.tokenSet;
  const avatarURL = connection.account?.avatarURL?.trim();
  const login = connection.account?.login?.trim();
  const loginDisplay = login ? (login.includes("@") ? login : `@${login}`) : null;
  const detail = [providerLabel?.toLowerCase() !== name.toLowerCase() ? providerLabel : null, loginDisplay].filter(Boolean).join(" · ");
  return (
    <div role="group" aria-label={name} className={cn("relative flex min-w-0 items-center gap-3 px-3 py-3", selection?.active && "bg-muted/30")}>
      {divided ? <span aria-hidden="true" className="absolute inset-x-3 top-0 border-t border-border/70" /> : null}
      {selection ? <RadioGroupItem
        id={radioID}
        value={connection.id}
        aria-label={name}
        disabled={connection.reauthorizationRequired || missingCredentials}
        className="data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground"
      /> : null}
      {avatarURL ? (
        <Avatar aria-hidden="true" className="not-has-[[data-slot=avatar-image]]:hidden">
          <AvatarImage src={avatarURL} alt="" referrerPolicy="no-referrer" />
        </Avatar>
      ) : null}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {selection ? <Label htmlFor={radioID} className="block min-w-0 truncate text-sm font-medium leading-5">{name}</Label> : <span className="min-w-0 truncate text-sm font-medium">{name}</span>}
          {selection?.pending ? <Spinner /> : null}
          {connection.reauthorizationRequired ? <StatusBadge tone="warning">{t("plugins.reauthorizationRequired")}</StatusBadge> : missingCredentials ? <StatusBadge>{t("plugins.connectionNotConfigured")}</StatusBadge> : null}
        </div>
        {detail ? <div className="truncate text-xs leading-5 text-muted-foreground">{detail}</div> : null}
      </div>
      {selection?.active ? <span className="shrink-0 text-xs text-muted-foreground">{t("plugins.bindings.active")}</span> : null}
      {capabilities.configuration ? <div className="ml-auto flex shrink-0 items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ShellActionButton aria-label={`${t("plugins.connectionActions")} · ${name}`} size="icon"><Ellipsis className="size-4" /></ShellActionButton>
          </DropdownMenuTrigger>
          <AppDropdownMenuContent align="end">
            <AppDropdownMenuItem onSelect={() => onEdit(connection)}><Pencil className="size-4" />{t("plugins.editConnection")}</AppDropdownMenuItem>
            <AppDropdownMenuSeparator />
            <AppDropdownMenuItem variant="destructive" onSelect={() => onDelete(connection)}><Trash className="size-4" />{t("common.delete")}</AppDropdownMenuItem>
          </AppDropdownMenuContent>
        </DropdownMenu>
      </div> : null}
    </div>
  );
}

export function ConnectionDialog({
  connections,
  editing,
  token,
  onOpenChange,
}: {
  connections: PluginConnection[];
  editing: { plugin: PluginDefinition; connection?: PluginConnection } | null;
  token: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { locale, t } = useI18n();
  const queryClient = useQueryClient();
  const plugin = editing?.plugin;
  const connection = editing?.connection;
  const editingPluginID = editing?.plugin.id || "";
  const editingPluginAuth = editing?.plugin.auth;
  const editingConnectionID = editing?.connection?.id || "";
  const editingConnectionName = editing?.connection?.name || "";
  const editingConnectionAuthMethodID = editing?.connection?.authMethodID || "";
  const editingConnectionAuthType = editing?.connection?.authType || "";
  const editingConnectionHeader = editing?.connection?.header || "";
  const editingPluginName = editing?.plugin.name || "";
  const editingPluginConnection = editing?.plugin.connection;
  const editingPluginEndpoints = editing?.plugin.endpoints;
  const connectionFields = useMemo(() => pluginConnectionFields(plugin), [plugin]);
  const isEmail = Object.values(plugin?.endpoints || {}).some(endpoint => endpoint.adapter === "email");
  const isSynology = plugin?.id === "synology";
  const configurableEndpoints = useMemo(() => pluginConfigurableEndpoints(plugin), [plugin]);
  const [form, setForm] = useState<ConnectionForm>(emptyConnectionForm());
  const [loginInputs, setLoginInputs] = useState<Record<string, string>>({});
  const [challengeInputs, setChallengeInputs] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [relogin, setRelogin] = useState(false);
  const [originalEndpointInsecureTLS, setOriginalEndpointInsecureTLS] = useState<Record<string, boolean>>({});
  const [originalEndpointURLs, setOriginalEndpointURLs] = useState<Record<string, string>>({});
  const [secretFieldsSet, setSecretFieldsSet] = useState<Record<string, boolean>>({});
  const [clearSecretFields, setClearSecretFields] = useState<string[]>([]);
  const [secretVisible, setSecretVisible] = useState(false);
  const [secretLoading, setSecretLoading] = useState(false);
  const authMethods = useMemo(() => pluginAuthMethods(plugin), [plugin]);
  const selectedAuthMethod = findPluginAuthMethod(authMethods, form.authMethodID, form.authType) || pluginConnectionOnlyAuthMethod(plugin, authMethods, connectionFields);
  const displayName = isEmail ? t("plugins.emailName") : plugin ? pluginDisplayName(plugin, t, locale) : "";
  const resolvedName = () => {
    if (connection) return form.name.trim();
    const accountField = selectedAuthMethod?.session?.inputs.find(field => field.required && !field.secret);
    const account = form.username.trim() || (accountField ? loginInputs[accountField.id]?.trim() : "");
    const address = configurableEndpoints.map(({name, endpoint}) => form.endpointURLs[name] || endpoint.url).find(Boolean);
    const host = address && URL.canParse(address) ? new URL(address).hostname : "";
    const service = isEmail ? selectedAuthMethod?.label || displayName : displayName;
    return nextConnectionName([service, account || host].filter(Boolean).join(" · "), editingPluginID, connections);
  };
  const saveMutation = useMutation({
    onMutate: () => setFormError(null),
    mutationFn: () => {
      if (!plugin) {
        throw new Error("plugin required");
      }
      if (!selectedAuthMethod) {
        throw new Error("auth method required");
      }
      return putPluginConnection(token, form.id.trim(), {
        pluginID: plugin.id,
        name: resolvedName(),
        authMethodID: selectedAuthMethod.id,
        authType: normalizeAuthType(selectedAuthMethod.type),
        token: form.token,
        prefix: form.prefix,
        header: form.header,
        username: form.username,
        password: form.password,
        fields: selectedAuthMethod.type === "session" ? undefined : form.fields,
        clearSecretFields: selectedAuthMethod.type === "session" ? undefined : clearSecretFields,
        endpointURLs: form.endpointURLs,
        endpointInsecureTLS: form.endpointInsecureTLS,
      });
    },
    onSuccess: async (saved) => {
      onOpenChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnections() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginMCPStatus(saved.pluginID) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnectionBindings(saved.pluginID) }),
      ]);
    },
    onError: (error) => setFormError(connectionFormErrorKey(error, isEmail ? "plugins.emailConnectionFailed" : "plugins.connectionSaveFailed")),
  });
  const loginMutation = useMutation({
    onMutate: () => setFormError(null),
    mutationFn: () => loginPluginConnection(token, form.id.trim(), {
      pluginID: plugin!.id, name: resolvedName(), authMethodID: selectedAuthMethod!.id!,
      endpointURLs: form.endpointURLs,
      endpointInsecureTLS: form.endpointInsecureTLS,
      inputs: loginInputs,
    }),
    onSuccess: async (result) => {
      if (result.status === "challenge") {
        setChallengeInputs(result.inputs);
        setLoginInputs(current => Object.fromEntries(Object.entries(current).filter(([id]) => !result.inputs.includes(id))));
        setFormError(null);
        return;
      }
      if (result.status === "error") { setFormError(connectionFormErrorKey(result.code, "plugins.sessionLoginFailed")); return; }
      setLoginInputs({}); setChallengeInputs([]); setFormError(null);
      onOpenChange(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnections() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.pluginConnectionBindings(result.connection.pluginID) }),
      ]);
    },
    onError: (error) => {
      setFormError(connectionFormErrorKey(error, "plugins.sessionLoginFailed"));
    },
  });
  const startOAuthMutation = useMutation({
    onMutate: () => setFormError(null),
    mutationFn: async () => {
      if (!plugin) {
        throw new Error("plugin required");
      }
      if (!selectedAuthMethod) {
        throw new Error("auth method required");
      }
      const result = await startPluginOAuth(token, {
        pluginID: plugin.id,
        authMethodID: selectedAuthMethod.id,
        connectionID: form.id.trim(),
        connectionName: resolvedName(),
        fields: form.fields,
        endpointURLs: form.endpointURLs,
        endpointInsecureTLS: form.endpointInsecureTLS,
      });
      await openExternalURL(result.authorizationURL);
      return result;
    },
    onSuccess: () => {
      onOpenChange(false);
    },
    onError: (error) => setFormError(connectionFormErrorKey(error, "plugins.oauthStartFailed")),
  });

  useEffect(() => {
    let cancelled = false;
    setLoginInputs({}); setChallengeInputs([]); setFormError(null); setRelogin(false);
    setOriginalEndpointURLs({}); setOriginalEndpointInsecureTLS({});
    setLoadFailed(false); setAdvancedOpen(false);
    setSecretFieldsSet({}); setClearSecretFields([]);
    if (!editingPluginID) {
      return;
    }
    setSecretVisible(false);
    const methods = pluginAuthMethods({ auth: editingPluginAuth });
    const initialMethod =
      findPluginAuthMethod(methods, editingConnectionAuthMethodID, editingConnectionAuthType) ||
      defaultPluginAuthMethod(methods) ||
      pluginConnectionOnlyAuthMethod(
        { auth: editingPluginAuth, connection: editingPluginConnection, endpoints: editingPluginEndpoints },
        methods,
        pluginConnectionFields({ connection: editingPluginConnection }),
      );
    setForm({
      id: editingConnectionID || nextConnectionID(editingPluginID, connections),
      name: editingConnectionName,
      authMethodID: initialMethod?.id || "",
      authType: normalizeAuthType(initialMethod?.type || editingConnectionAuthType),
      fields: emptyConnectionFields(editingPluginConnection),
      endpointURLs: emptyConnectionEndpointURLs(editingPluginEndpoints),
      endpointInsecureTLS: {},
      token: "",
      prefix: initialMethod?.prefix || "",
      header: editingConnectionHeader || initialMethod?.header || "",
      username: "",
      password: "",
    });
    if (!editingConnectionID) {
      setSecretLoading(false);
      return;
    }
    setSecretLoading(true);
    getPluginConnection(token, editingConnectionID)
      .then((detail) => {
        if (cancelled) {
          return;
        }
        setSecretFieldsSet(detail.secretFieldsSet || {});
        setOriginalEndpointURLs(emptyConnectionEndpointURLs(editingPluginEndpoints, detail.endpointURLs));
        setOriginalEndpointInsecureTLS(detail.endpointInsecureTLS || {});
        const detailMethod = findPluginAuthMethod(methods, detail.authMethodID, detail.authType) || initialMethod;
        setForm((current) => ({
          ...current,
          name: detail.name || current.name,
          authMethodID: detailMethod?.id || detail.authMethodID || current.authMethodID,
          authType: normalizeAuthType(detailMethod?.type || detail.authType),
          token: "",
          prefix: detail.prefix || detailMethod?.prefix || current.prefix,
          header: detail.header || detailMethod?.header || current.header,
          username: detail.username || "",
          password: "",
          fields: emptyConnectionFields(editingPluginConnection, detail.fields),
          endpointURLs: emptyConnectionEndpointURLs(editingPluginEndpoints, detail.endpointURLs),
          endpointInsecureTLS: detail.endpointInsecureTLS || {},
        }));
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadFailed(true);
          setFormError(connectionFormErrorKey(error, "plugins.connectionLoadFailed"));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSecretLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    connections,
    editingPluginAuth,
    editingPluginID,
    editingPluginName,
    editingConnectionAuthMethodID,
    editingConnectionAuthType,
    editingConnectionHeader,
    editingConnectionID,
    editingConnectionName,
    editingPluginConnection,
    editingPluginEndpoints,
    loadAttempt,
    token,
  ]);

  if (!editing || !plugin) {
    return null;
  }

  const isSession = selectedAuthMethod?.type === "session";
  const endpointChanged = configurableEndpoints.some(({ name }) => (form.endpointURLs[name] || "") !== (originalEndpointURLs[name] || ""));
  const tlsChanged = configurableEndpoints.some(({ name }) => Boolean(form.endpointInsecureTLS[name]) !== Boolean(originalEndpointInsecureTLS[name]));
  const needsLogin = isSession && (!connection?.tokenSet || !sameConnectionAuthMethod(connection, selectedAuthMethod) || relogin || endpointChanged || tlsChanged);
  const loginFields = selectedAuthMethod?.session?.inputs || [];
  const visibleLoginFields = loginFields.filter(field => field.required || challengeInputs.includes(field.id) || !Object.values(selectedAuthMethod?.session?.challenges || {}).flat().includes(field.id));
  const loginReady = loginFields.every(field => (!field.required && !challengeInputs.includes(field.id)) || Boolean(loginInputs[field.id]));
  const isOAuth = selectedAuthMethod?.type === "oauth2";
  const canReuseExistingSecret = Boolean(connection?.tokenSet && sameConnectionAuthMethod(connection, selectedAuthMethod));
  const tokenReady = !["bearer", "token", "header"].includes(form.authType) || form.token.trim() !== "" || canReuseExistingSecret;
  const basicReady = form.authType !== "basic" || ((form.username.trim() !== "" || canReuseExistingSecret) && (form.password !== "" || canReuseExistingSecret));
  const headerReady = form.authType !== "header" || form.header.trim() !== "";
  const emailServerFields = ["imapHost", "imapPort", "imapSecurity", "smtpHost", "smtpPort", "smtpSecurity"];
  const visibleConnectionFields = isEmail && form.authMethodID !== "custom" ? [] : connectionFields;
  const emailReady = !isEmail || (Boolean(form.username.trim()) && (Boolean(form.password) || canReuseExistingSecret) && (form.authMethodID !== "custom" || emailServerFields.every(id => Boolean(form.fields[id]?.trim()))));
  const fieldsReady = isSession || visibleConnectionFields.every((field) => !field.required || form.fields[field.id]?.trim() || (field.secret && secretFieldsSet[field.id] && !clearSecretFields.includes(field.id)));
  const endpointURLsReady = configurableEndpoints.every(({ name, endpoint }) =>
    isValidEndpointURL(form.endpointURLs[name], endpoint.urlConfig?.required === true),
  );
  const canSave =
    Boolean(selectedAuthMethod) &&
    !isOAuth &&
    form.id.trim() !== "" &&
    (!connection || form.name.trim() !== "") &&
    tokenReady &&
    basicReady &&
    emailReady &&
    headerReady &&
    fieldsReady &&
    endpointURLsReady &&
    !saveMutation.isPending &&
    !loginMutation.isPending &&
    (!needsLogin || loginReady) &&
    !secretLoading && !loadFailed;
  const canStartOAuth =
    Boolean(selectedAuthMethod) &&
    isOAuth &&
    form.id.trim() !== "" &&
    (!connection || form.name.trim() !== "") &&
    fieldsReady &&
    endpointURLsReady &&
    !startOAuthMutation.isPending &&
    !secretLoading && !loadFailed;
  const pending = saveMutation.isPending || startOAuthMutation.isPending || loginMutation.isPending;
  const emailHelp = isEmail ? emailConnectionHelp[form.authMethodID] : undefined;
  const primaryFields = visibleConnectionFields.filter(field => field.required || (isEmail && emailServerFields.includes(field.id)));
  const optionalFields = visibleConnectionFields.filter(field => !primaryFields.includes(field));
  const requiredLoginFields = visibleLoginFields.filter(field => field.required || challengeInputs.includes(field.id));
  const optionalLoginFields = needsLogin ? visibleLoginFields.filter(field => !requiredLoginFields.includes(field)) : [];
  const tlsEndpoints = configurableEndpoints.filter(({name, endpoint}) => {
    const address = form.endpointURLs[name] || endpoint.url || "";
    return isValidEndpointURL(address, false) && address.trim().toLowerCase().startsWith("https://");
  });
  const editableHeader = form.authType === "header" && !selectedAuthMethod?.header;
  const hasAdvanced = (isSession ? 0 : optionalFields.length) + optionalLoginFields.length > 0 || form.authType === "token" || (form.authType === "header" && !editableHeader);
  const renderEndpoint = ({name, endpoint}: typeof configurableEndpoints[number]) => <div key={name} className="grid gap-3">
    <LabeledInput description={isSynology ? t("plugins.connectionSynologyAddressHint") : endpointURLFieldDescription(endpoint,t)} label={isSynology ? t("plugins.connectionServerAddress") : endpoint.urlConfig?.label || name}
      placeholder={endpoint.urlConfig?.placeholder || endpoint.url} value={form.endpointURLs[name] || ""}
      onChange={value => setForm(current => ({...current,endpointURLs:{...current.endpointURLs,[name]:value},endpointInsecureTLS:{...current.endpointInsecureTLS,[name]:false}}))} />
    {tlsEndpoints.some(item=>item.name===name) ? <div className="grid gap-1">
      <label className="flex items-center justify-between gap-3 text-sm"><span>{t("plugins.ignoreCertificateErrors")}</span><Switch checked={form.endpointInsecureTLS[name]===true}
        aria-label={`${t("plugins.ignoreCertificateErrors")} · ${isSynology ? t("plugins.connectionServerAddress") : endpoint.urlConfig?.label || name}`} onCheckedChange={checked => setForm(current=>({...current,endpointInsecureTLS:{...current.endpointInsecureTLS,[name]:checked}}))} /></label>
      <p className="text-xs leading-5 text-muted-foreground">{t("plugins.ignoreCertificateErrorsHint")}</p>
    </div> : null}
  </div>;
  const loginFieldLabel = (field: typeof loginFields[number]) => {
    if (isSynology) {
      if (field.id === "account") return t("plugins.username");
      if (field.id === "password") return t("plugins.password");
      if (field.id === "otp_code") return t("plugins.connectionVerificationCode");
    }
    return field.label || field.id;
  };
  const renderLoginField = (field: typeof loginFields[number]) => field.secret ? <LabeledSecretInput key={field.id}
    autoFocus={challengeInputs[0] === field.id} label={loginFieldLabel(field)} value={loginInputs[field.id] || ""}
    visible={secretVisible} onVisibleChange={setSecretVisible}
    onChange={value => setLoginInputs(current => ({...current,[field.id]:value}))} /> : <LabeledInput key={field.id}
    autoFocus={challengeInputs[0] === field.id} label={loginFieldLabel(field)} value={loginInputs[field.id] || ""}
    onChange={value => setLoginInputs(current => ({...current,[field.id]:value}))} />;
  const renderField = (field: PluginConnectionField) => {
    const label = isEmail && emailConnectionFieldLabelKeys[field.id] ? t(emailConnectionFieldLabelKeys[field.id]) : field.label || field.id;
    const description = connectionFieldDescription(field,t,isEmail);
    const value = form.fields[field.id] || "";
    const change = (next:string) => setForm(current => ({...current,fields:{...current.fields,[field.id]:next}}));
    if (isEmail && (field.id === "imapSecurity" || field.id === "smtpSecurity")) return <div key={field.id} className="grid gap-2">
      <Label>{label}</Label><Select value={value} onValueChange={change}><SelectTrigger aria-label={label}><SelectValue placeholder="TLS / STARTTLS" /></SelectTrigger>
        <DialogSelectContent><SelectItem value="tls">TLS</SelectItem><SelectItem value="starttls">STARTTLS</SelectItem></DialogSelectContent>
      </Select></div>;
    return field.secret ? <div key={field.id} className="grid gap-1">
      <LabeledSecretInput label={label} description={description} value={value} visible={secretVisible} onVisibleChange={setSecretVisible}
        placeholder={secretFieldsSet[field.id] && !clearSecretFields.includes(field.id) ? t("plugins.secretKeepPlaceholder") : field.placeholder}
        onChange={next => {setClearSecretFields(current => current.filter(id => id !== field.id));change(next)}} />
      {secretFieldsSet[field.id] && !field.required ? <Button type="button" size="sm" variant="ghost" className="h-auto justify-self-start px-0 py-1 text-xs" onClick={() => {
        change("");setClearSecretFields(current => current.includes(field.id) ? current.filter(id => id !== field.id) : [...current,field.id]);
      }}>{t(clearSecretFields.includes(field.id) ? "plugins.keepStoredSecret" : "plugins.clearStoredSecret")}</Button> : null}
    </div> : <LabeledInput key={field.id} label={label} description={description} placeholder={field.placeholder} value={value} onChange={change} />;
  };
  return (
    <Dialog open={Boolean(editing)} onOpenChange={pending ? undefined : onOpenChange}>
      <DialogContent className="sm:max-w-lg" onPointerDownOutside={event => {if(shouldKeepDialogOpenForSelectDismiss(event.target))event.preventDefault()}}
        onInteractOutside={event => {if(shouldKeepDialogOpenForSelectDismiss(event.target))event.preventDefault()}}>
        <DialogHeader>
          <DialogTitle>{t(connection ? "plugins.connectionEditTitle" : "plugins.connectionAddTitle", {name:displayName})}</DialogTitle>
          <DialogDescription className="sr-only">{t("plugins.connectionFormHint")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-5" onSubmit={event => {
          event.preventDefault();
          if(isOAuth) {if(canStartOAuth)startOAuthMutation.mutate()}
          else if(canSave) {if(needsLogin)loginMutation.mutate();else saveMutation.mutate()}
        }}>
          <fieldset disabled={secretLoading || loadFailed || pending} onChange={() => setFormError(null)} className="grid max-h-[60vh] min-w-0 gap-4 overflow-y-auto">
            {authMethods.length > 1 ? <div className="grid gap-2">
              <Label>{t(isEmail ? "plugins.emailProvider" : "plugins.connectionMethod")}</Label>
              <Select value={selectedAuthMethod?.id || form.authMethodID} onValueChange={value => {
                const method=authMethods.find(item => item.id===value);if(!method)return;
                setLoginInputs({});setChallengeInputs([]);setFormError(null);setRelogin(false);setSecretVisible(false);
                if(isEmail) {setClearSecretFields([]);setAdvancedOpen(false)}
                setForm(current => ({...current,authMethodID:method.id || "",authType:normalizeAuthType(method.type),header:method.header || "",password:"",prefix:method.prefix || "",token:"",username:"",fields:isEmail?emptyConnectionFields(plugin.connection):current.fields}));
              }}>
                <SelectTrigger aria-label={t(isEmail ? "plugins.emailProvider" : "plugins.connectionMethod")}><SelectValue /></SelectTrigger>
                <DialogSelectContent>{authMethods.map(method => <SelectItem key={method.id} value={method.id || method.type}>{isEmail && method.id==="custom" ? t("plugins.emailCustomProvider") : pluginAuthMethodLabel(method,t)}</SelectItem>)}</DialogSelectContent>
              </Select>
            </div> : null}
            {authMethods.length===0 && plugin.auth?.required ? <p className="text-sm text-destructive">{t("plugins.authUnavailable")}</p> : null}
            {configurableEndpoints.map(renderEndpoint)}
            {form.authType==="basic" ? <>
              <LabeledInput label={t(isEmail ? "plugins.emailAddress" : "plugins.username")} type={isEmail ? "email" : "text"} value={form.username}
                onChange={value => setForm(current => ({...current,username:value}))} />
              <LabeledSecretInput label={t(emailHelp ? emailHelp.passwordLabel : "plugins.password")}
                labelAction={emailHelp ? <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => void openExternalURL(emailHelp.url)}>{t("plugins.emailCredentialHelp")}</Button> : undefined}
                description={emailHelp ? t(emailHelp.hint) : undefined} placeholder={canReuseExistingSecret ? t("plugins.secretKeepPlaceholder") : undefined}
                visible={secretVisible} value={form.password} onVisibleChange={setSecretVisible} onChange={value => setForm(current => ({...current,password:value}))} />
            </> : null}
            {["bearer","token","header"].includes(form.authType) ? <LabeledSecretInput label={t("plugins.token")}
              placeholder={canReuseExistingSecret ? t("plugins.secretKeepPlaceholder") : undefined} visible={secretVisible} value={form.token}
              onVisibleChange={setSecretVisible} onChange={value => setForm(current => ({...current,token:value}))} /> : null}
            {editableHeader ? <LabeledInput label={t("plugins.header")} placeholder="X-API-Key" value={form.header} onChange={value => setForm(current => ({...current,header:value}))} /> : null}
            {isSession && !needsLogin ? <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2"><span className="truncate text-sm">{connection?.account?.login || t("plugins.sessionConnected")}</span><StatusBadge tone="success">{t("plugins.sessionConnected")}</StatusBadge></div>
              <Button variant="outline" size="sm" type="button" onClick={() => setRelogin(true)}>{t("plugins.sessionRelogin")}</Button>
            </div> : null}
            {needsLogin ? <>
              {challengeInputs.length>0 ? <p role="status" className="text-sm text-muted-foreground">{t("plugins.sessionChallenge")}</p> : null}
              {requiredLoginFields.map(renderLoginField)}
            </> : null}
            {isEmail && form.authMethodID==="custom" ? <>
              {(["imap","smtp"] as const).map(protocol => <section key={protocol} className="grid gap-3 border-t border-border/60 pt-4">
                <h3 className="text-sm font-medium">{t(protocol==="imap" ? "plugins.emailIncoming" : "plugins.emailOutgoing")}</h3>
                <div className="grid grid-cols-2 gap-3">{primaryFields.filter(field=>field.id.startsWith(protocol)).map(field=><div key={field.id} className={field.id.endsWith("Host")?"col-span-2":undefined}>{renderField(field)}</div>)}</div>
              </section>)}
            </> : !isSession ? primaryFields.map(renderField) : null}
            {isEmail ? <p className="text-xs leading-5 text-muted-foreground">{t(form.authMethodID==="custom"?"plugins.emailCustomHint":"plugins.emailAutomaticHint")}{connection ? ` ${t("plugins.emailServerChange")}` : ""}</p> : null}
            {isOAuth ? <p className="text-xs leading-5 text-muted-foreground">{t("plugins.oauthConnectionHint")}</p> : null}
            {hasAdvanced ? <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} className="border-t border-border/60 pt-3">
              <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 text-sm text-muted-foreground hover:text-foreground"><span>{t("plugins.connectionAdvanced")}</span><ChevronDown className={cn("size-4 transition-transform",advancedOpen && "rotate-180")} /></CollapsibleTrigger>
              <CollapsibleContent className="grid gap-4 pt-4">
                {form.authType==="token" ? <LabeledInput label={t("plugins.prefix")} placeholder="Token" value={form.prefix} onChange={value => setForm(current => ({...current,prefix:value}))} /> : null}
                {form.authType==="header" && !editableHeader ? <LabeledInput label={t("plugins.header")} value={form.header} onChange={value => setForm(current=>({...current,header:value}))} /> : null}
                {optionalLoginFields.map(renderLoginField)}
                {!isSession ? optionalFields.map(renderField) : null}

              </CollapsibleContent>
            </Collapsible> : null}
            {connection ? <LabeledInput label={t("plugins.connectionName")} value={form.name} onChange={value => setForm(current=>({...current,name:value}))} /> : null}
          </fieldset>
          {formError ? <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"><p>{t(formError)}</p>
            {loadFailed ? <Button variant="link" className="h-auto px-0 pb-0 pt-2 text-current" type="button" onClick={()=>setLoadAttempt(current=>current+1)}>{t("common.retry")}</Button> : null}
          </div> : null}
          <DialogFooter>
            <DialogCancelButton disabled={pending} type="button" onClick={()=>onOpenChange(false)}>{t("common.cancel")}</DialogCancelButton>
            <Button type="submit" disabled={isOAuth ? !canStartOAuth : !canSave}>
              {pending ? <Spinner /> : null}
              {pending ? t(startOAuthMutation.isPending ? "plugins.connectionAuthorizing" : isEmail || needsLogin ? "plugins.connectionVerifying" : "plugins.connectionSaving")
                : t(isOAuth ? connection ? "plugins.reauthorizeConnection" : "plugins.authorizeConnection" : connection && !needsLogin ? "common.save" : "plugins.connectionConnect")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LabeledInput({
  autoFocus,
  description,
  disabled,
  label,
  labelAction,
  onChange,
  placeholder,
  type = "text",
  value,
}: {
  autoFocus?: boolean;
  description?: string;
  disabled?: boolean;
  label: string;
  labelAction?: ReactNode;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
  value: string;
}) {
  const inputID = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus && !disabled) {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [autoFocus, disabled]);

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3"><Label htmlFor={inputID}>{label}</Label>{labelAction}</div>
      <Input id={inputID} aria-describedby={description ? `${inputID}-help` : undefined} ref={inputRef} disabled={disabled} placeholder={placeholder} type={type} value={value} onChange={(event) => onChange(event.target.value)} />
      {description ? <div id={`${inputID}-help`} className="whitespace-pre-line text-xs leading-5 text-muted-foreground">{description}</div> : null}
    </div>
  );
}

function LabeledSecretInput({
  autoFocus,
  description,
  label,
  labelAction,
  disabled,
  onChange,
  onVisibleChange,
  placeholder,
  value,
  visible,
}: {
  autoFocus?: boolean;
  description?: string;
  disabled?: boolean;
  label: string;
  labelAction?: ReactNode;
  onChange: (value: string) => void;
  onVisibleChange: (visible: boolean) => void;
  placeholder?: string;
  value: string;
  visible: boolean;
}) {
  const { t } = useI18n();

  const inputID = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus && !disabled) {
      inputRef.current?.focus();
      inputRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [autoFocus, disabled]);

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-3"><Label htmlFor={inputID}>{label}</Label>{labelAction}</div>
      <div className="relative">
        <Input
          id={inputID}
          aria-describedby={description ? `${inputID}-help` : undefined}
          ref={inputRef}
          className={value.length > 0 ? "pr-9" : undefined}
          disabled={disabled}
          placeholder={placeholder}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        {value.length > 0 ? <button
          aria-label={visible ? t("plugins.hideSecret") : t("plugins.showSecret")}
          className="absolute inset-y-0 right-1 my-auto flex size-6 items-center justify-center pudding-round-action text-muted-foreground hover:bg-interactive-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50"
          disabled={disabled}
          type="button"
          onClick={() => onVisibleChange(!visible)}
        >
          {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </button> : null}
      </div>
      {description ? <div id={`${inputID}-help`} className="whitespace-pre-line text-xs leading-5 text-muted-foreground">{description}</div> : null}
    </div>
  );
}

function emptyConnectionForm(): ConnectionForm {
  return {
    authMethodID: "",
    authType: "none",
    endpointURLs: {},
    endpointInsecureTLS: {},
    fields: {},
    header: "",
    id: "",
    name: "",
    password: "",
    prefix: "",
    token: "",
    username: "",
  };
}

function pluginConnectionFields(plugin?: Pick<PluginDefinition, "connection"> | null): PluginConnectionField[] {
  return plugin?.connection?.fields || [];
}

function pluginConfigurableEndpoints(plugin?: Pick<PluginDefinition, "endpoints"> | null) {
  return Object.entries(plugin?.endpoints || {})
    .filter(
      ([, endpoint]) =>
        (endpoint.kind === "rest" || endpoint.kind === "graphql") &&
        Boolean(endpoint.url?.trim()) &&
        Boolean(endpoint.urlConfig),
    )
    .map(([name, endpoint]) => ({ name, endpoint }));
}

function emptyConnectionEndpointURLs(
  endpoints?: PluginDefinition["endpoints"],
  values?: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { name } of pluginConfigurableEndpoints({ endpoints })) {
    out[name] = values?.[name] || "";
  }
  return out;
}

function isValidEndpointURL(value: string | undefined, required: boolean) {
  const raw = value?.trim();
  if (!raw) {
    return !required;
  }
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.host) && !parsed.username && !parsed.password && !parsed.search && !parsed.hash;
  } catch {
    return false;
  }
}

function endpointURLFieldDescription(
  endpoint: PluginEndpoints[string],
  t: (key: string) => string,
) {
  const lines = [endpoint.urlConfig?.description?.trim()];
  if (!endpoint.urlConfig?.required && endpoint.url) {
    lines.push(`${t("plugins.defaultEndpointURL")}: ${endpoint.url}`);
  }
  return lines.filter(Boolean).join("\n");
}

const emailConnectionFieldLabelKeys: Record<string, string> = {
  imapHost: "plugins.emailIMAPHost",
  imapPort: "plugins.emailIMAPPort",
  imapSecurity: "plugins.emailIMAPSecurity",
  smtpHost: "plugins.emailSMTPHost",
  smtpPort: "plugins.emailSMTPPort",
  smtpSecurity: "plugins.emailSMTPSecurity",
  imapUsername: "plugins.emailIMAPUsername",
  smtpUsername: "plugins.emailSMTPUsername",
  smtpPassword: "plugins.emailSMTPPassword",
};

function connectionFieldDescription(field: PluginConnectionField, t: (key: string) => string, isEmail = false) {
  let description = field.description?.trim();
  if (isEmail && (field.id === "imapUsername" || field.id === "smtpUsername")) description = t("plugins.emailLoginHint");
  if (isEmail && field.id === "smtpPassword") description = t("plugins.emailSMTPPasswordHint");
  const lines = [description, connectionFieldInjectionDescription(field, t)].filter(Boolean);
  return lines.join("\n");
}

function connectionFieldInjectionDescription(field: PluginConnectionField, t: (key: string) => string) {
  if (!field.inject?.length) {
    return "";
  }
  const targets = field.inject.map((rule) => {
    const target = connectionFieldInjectTargetLabel(rule.target, t);
    const name = rule.name || field.id;
    const methods = rule.methods?.length ? ` (${rule.methods.join(", ")})` : "";
    return `${target}.${name}${methods}`;
  });
  return `${t("plugins.fieldInjectsInto")}: ${targets.join(", ")}`;
}

function connectionFieldInjectTargetLabel(target: string, t: (key: string) => string) {
  switch (target) {
    case "body":
      return t("plugins.fieldInjectTarget.body");
    case "env":
      return t("plugins.fieldInjectTarget.env");
    case "header":
      return t("plugins.fieldInjectTarget.header");
    case "query":
      return t("plugins.fieldInjectTarget.query");
    default:
      return target;
  }
}

function emptyConnectionFields(config?: PluginDefinition["connection"], values?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of config?.fields || []) {
    out[field.id] = values?.[field.id] || "";
  }
  return out;
}

function nextConnectionName(pluginName: string, pluginID: string, connections: PluginConnection[]) {
  const existing = new Set(
    connections
      .filter((connection) => connection.pluginID === pluginID)
      .map((connection) => (connection.name || "").trim().toLowerCase())
      .filter(Boolean),
  );
  const base = pluginName.trim() || "Connection";
  if (!existing.has(base.toLowerCase())) {
    return base;
  }
  for (let index = 2; ; index += 1) {
    const name = `${base} ${index}`;
    if (!existing.has(name.toLowerCase())) {
      return name;
    }
  }
}

function nextConnectionID(pluginID: string, connections: PluginConnection[]) {
  const used = new Set(connections.map((connection) => connection.id));
  for (let index = 1; ; index += 1) {
    const id = `${pluginID}-${index}`;
    if (!used.has(id)) {
      return id;
    }
  }
}

function normalizeAuthType(value: unknown): AuthType {
  return authTypes.includes(value as AuthType) ? (value as AuthType) : "none";
}

function pluginAuthMethods(plugin?: Pick<PluginDefinition, "auth"> | null): PluginAuthMethod[] {
  const methods = plugin?.auth?.methods || [];
  return methods
    .map((method) => {
      const type = normalizeAuthType(method.type);
      const id = (method.id || method.type || type).trim();
      return {
        ...method,
        id,
        type,
        header: method.header?.trim(),
        label: method.label?.trim(),
        prefix: method.prefix?.trim(),
        provider: method.provider?.trim(),
      };
    })
    .filter((method) => method.id && method.type);
}

function pluginConnectionOnlyAuthMethod(
  plugin: Pick<PluginDefinition, "auth" | "connection" | "endpoints"> | null | undefined,
  methods: PluginAuthMethod[],
  fields: PluginConnectionField[],
): PluginAuthMethod | undefined {
  if (plugin?.auth?.required || methods.length > 0 || (fields.length === 0 && pluginConfigurableEndpoints(plugin).length === 0)) {
    return undefined;
  }
  return { id: "", type: "none" } as PluginAuthMethod;
}

function pluginCanManageConnections(plugin?: Pick<PluginDefinition, "auth" | "connection" | "endpoints"> | null) {
  const authMethods = pluginAuthMethods(plugin).filter((method) => normalizeAuthType(method.type) !== "none");
  return authMethods.length > 0 || pluginConnectionFields(plugin).length > 0 || pluginConfigurableEndpoints(plugin).length > 0 || plugin?.auth?.required === true;
}

function groupMCPStatusByEndpoint(statuses: PluginMCPEndpointStatus[]) {
  const out = new Map<string, PluginMCPEndpointStatus[]>();
  for (const status of statuses) {
    const endpointName = status.endpointName?.trim();
    if (!endpointName) {
      continue;
    }
    out.set(endpointName, [...(out.get(endpointName) || []), status]);
  }
  return out;
}

function defaultPluginAuthMethod(methods: PluginAuthMethod[]) {
  return methods.find((method) => method.default) || methods[0];
}

function findPluginAuthMethod(methods: PluginAuthMethod[], methodID?: string, authType?: string) {
  const id = (methodID || "").trim();
  if (id) {
    return methods.find((method) => method.id === id);
  }
  const type = normalizeAuthType(authType);
  const matched = methods.filter((method) => method.type === type);
  if (matched.length === 1) {
    return matched[0];
  }
  return defaultPluginAuthMethod(methods);
}

function pluginAuthMethodLabel(method: PluginAuthMethod, t: (key: string) => string) {
  return method.label || authTypeLabel(normalizeAuthType(method.type), t);
}

function findConnectionAuthMethod(methods: PluginAuthMethod[], methodID?: string, authType?: string) {
  const id = (methodID || "").trim();
  if (id) {
    return methods.find((method) => method.id === id);
  }
  const rawType = (authType || "").trim();
  if (!rawType) {
    return undefined;
  }
  const type = normalizeAuthType(rawType);
  if (type === "none") {
    return undefined;
  }
  const matched = methods.filter((method) => method.type === type);
  return matched.length === 1 ? matched[0] : undefined;
}

function sameConnectionAuthMethod(connection: PluginConnection, method?: PluginAuthMethod) {
  if (!method) {
    return false;
  }
  const connectionMethodID = (connection.authMethodID || "").trim();
  const methodID = (method.id || "").trim();
  if (connectionMethodID && methodID) {
    return connectionMethodID === methodID;
  }
  return normalizeAuthType(connection.authType) === normalizeAuthType(method.type);
}

function authTypeLabel(type: AuthType, t: (key: string) => string) {
  return t(`plugins.auth.${type}`);
}

function isCredentialStorageError(error: unknown) {
  return error instanceof APIError && error.code === "credential_storage_unavailable";
}

function credentialErrorKey<T extends string>(error: unknown, fallback: T): T | "plugins.credentialStorageUnavailable" {
  return isCredentialStorageError(error) ? "plugins.credentialStorageUnavailable" : fallback;
}

const emailConnectionHelp: Record<string, {url:string; passwordLabel:string; hint:string}> = {
  icloud:{url:"https://support.apple.com/102654",passwordLabel:"plugins.emailAppPassword",hint:"plugins.emailICloudGuide"},
  gmail:{url:"https://support.google.com/mail/answer/185833",passwordLabel:"plugins.emailAppPassword",hint:"plugins.emailGmailGuide"},
  qq:{url:"https://help.mail.qq.com/detail/106/985",passwordLabel:"plugins.emailAuthorizationCode",hint:"plugins.emailAuthorizationHint"},
  "163":{url:"https://help.mail.163.com/",passwordLabel:"plugins.emailAuthorizationCode",hint:"plugins.emailAuthorizationHint"},
  "126":{url:"https://help.mail.126.com/",passwordLabel:"plugins.emailAuthorizationCode",hint:"plugins.emailAuthorizationHint"},
  yahoo:{url:"https://help.yahoo.com/kb/SLN15241.html",passwordLabel:"plugins.emailAppPassword",hint:"plugins.emailAppPasswordHint"},
  fastmail:{url:"https://www.fastmail.help/hc/en-us/articles/360058752854-App-passwords",passwordLabel:"plugins.emailAppPassword",hint:"plugins.emailFastmailHint"},
};

function connectionFormErrorKey(error: unknown, fallback:string):string {
  const code = error instanceof APIError ? error.detail || error.code : typeof error === "string" ? error : "";
  const keys:Record<string,string> = {
    credential_storage_unavailable:"plugins.credentialStorageUnavailable",
    email_imap_auth_failed:"plugins.connectionAuthFailed",
    email_smtp_auth_failed:"plugins.connectionSMTPAuthFailed",
    email_tls_failed:"plugins.connectionTLSFailed",
    invalid_tls_config:"plugins.connectionTLSFailed",
    email_connection_failed:"plugins.connectionServerUnavailable",
    email_imap_failed:"plugins.connectionServerUnavailable",
    email_smtp_failed:"plugins.connectionServerUnavailable",
    login_unavailable:"plugins.connectionServerUnavailable",
    login_http_error:"plugins.connectionServerUnavailable",
    invalid_response:"plugins.connectionInvalidResponse",
    email_mailbox_change_requires_new_connection:"plugins.emailServerChange",
    email_new_server_requires_password:"plugins.connectionFreshPassword",
  };
  return (error instanceof APIError ? keys[error.code] : undefined) || keys[code] || fallback;
}
