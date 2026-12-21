import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Plus, Trash } from "@/components/icons";
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/lib/notifications";

import { APIError, deleteProvider, listProviders, type ProviderProfile } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { BrandIcon } from "@/components/BrandIcons";
import { Spinner } from "@/components/Spinner";
import {
  cloneProviderProfileForm,
  ProviderProfileEditorDialog,
  type ProviderProfileEditorValue,
} from "@/components/ProviderProfileEditorDialog";
import { ProviderCustomCard, ProviderPresetCreateDialog, ProviderPresetGrid } from "@/components/ProviderPresetCreateDialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/AppDialog";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { useI18n } from "@/i18n";
import {
  getOrderedProviderPresets,
  providerProtocolDisplayName,
  type ProviderPreset,
} from "@/provider/presets";
import { useModelDisplayNameStore } from "@/state/modelDisplayNameStore";

import { SETTINGS_CONTENT_CLASS, SettingsSection } from "./shared";

export function ProviderSettings({
  token,
  onDirtyChange,
  onHeaderChange,
}: {
  token: string;
  onDirtyChange?: (dirty: boolean) => void;
  onHeaderChange?: (header: { title: string; onBack: () => void } | null) => void;
}) {
  const queryClient = useQueryClient();
  const { locale, t } = useI18n();
  const [editingProfile, setEditingProfile] = useState<ProviderProfile | null>(null);
  const [editorInitialValue, setEditorInitialValue] = useState<ProviderProfileEditorValue | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [quickPreset, setQuickPreset] = useState<ProviderPreset | null>(null);
  const [presetPickerOpen, setPresetPickerOpen] = useState(false);
  const [deletingProfile, setDeletingProfile] = useState<ProviderProfile | null>(null);
  const providerPresets = getOrderedProviderPresets(locale);
  const providersQuery = useQuery({
    queryKey: queryKeys.providers(),
    queryFn: () => listProviders(token),
    enabled: Boolean(token),
  });
  useEffect(() => {
    if (providersQuery.data) useModelDisplayNameStore.getState().rememberProfiles(providersQuery.data.providers);
  }, [providersQuery.data]);
  const deleteMutation = useMutation({
    retry: false,
    mutationFn: (id: string) => deleteProvider(token, id),
    onSettled: async (_, error, id) => {
      let refreshed = false;
      try {
        await queryClient.invalidateQueries({ queryKey: queryKeys.providers(), exact: true, refetchType: "all" }, { throwOnError: true });
        refreshed = true;
      } catch {
        toast.error(t("provider.refreshFailed"), { position: "top-center" });
      }
      const profiles = queryClient.getQueryData<{ providers: ProviderProfile[] }>(queryKeys.providers())?.providers;
      // The DELETE may have committed even when its acknowledgement was lost.
      if (error && !(refreshed && profiles && !profiles.some((profile) => profile.id === id))) return;
      if (editingProfile?.id === id) {
        setEditingProfile(null);
        setEditorInitialValue(null);
        setEditorOpen(false);
      }
      setDeletingProfile((current) => current?.id === id ? null : current);
    },
  });

  const profiles = providersQuery.data?.providers || [];
  const showInlinePresets = !providersQuery.isLoading && !providersQuery.isError && profiles.length === 0;

  function startCreate() {
    setEditingProfile(null);
    setEditorInitialValue(null);
    setEditorOpen(true);
  }

  function editProfile(profile: ProviderProfile) {
    setEditingProfile(profile);
    setEditorInitialValue(null);
    setEditorOpen(true);
  }

  function cloneProfile(profile: ProviderProfile) {
    setEditingProfile(null);
    setEditorInitialValue(cloneProviderProfileForm(profile, profiles, t("provider.copySuffix")));
    setEditorOpen(true);
  }

  function selectPreset(preset: ProviderPreset) {
    setPresetPickerOpen(false);
    setQuickPreset(preset);
  }

  const handleEditorOpenChange = useCallback((open: boolean) => {
    if (open) return;
    setEditorOpen(false);
    setEditingProfile(null);
    setEditorInitialValue(null);
  }, []);

  if (editorOpen) {
    return (
      <div className={SETTINGS_CONTENT_CLASS}>
        <ProviderProfileEditorDialog
          inline
          open
          initialValue={editorInitialValue}
          profile={editingProfile}
          profiles={profiles}
          token={token}
          onOpenChange={handleEditorOpenChange}
          onDirtyChange={onDirtyChange}
          onHeaderChange={onHeaderChange}
        />
      </div>
    );
  }

  return (
    <div className={SETTINGS_CONTENT_CLASS}>
      {showInlinePresets ? (
        <SettingsSection title={t("provider.addConfiguration")}>
          <ProviderPresetGrid presets={providerPresets} onSelect={selectPreset}>
            <ProviderCustomCard onSelect={startCreate} />
          </ProviderPresetGrid>
        </SettingsSection>
      ) : null}

      <SettingsSection
        action={
          showInlinePresets ? null : (
            <Button size="sm" type="button" variant="outline" onClick={() => setPresetPickerOpen(true)}>
              <Plus />
              {t("provider.addConfiguration")}
            </Button>
          )
        }
        title={t("provider.list")}
      >
        {providersQuery.isLoading ? <ProviderSkeleton /> : null}
        {providersQuery.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="grid gap-2">
              <span>{t(providersQuery.error instanceof APIError && providersQuery.error.code === "credential_storage_unavailable" ? "plugins.credentialStorageUnavailable" : "provider.loadFailed")}</span>
              <Button size="sm" type="button" variant="outline" disabled={providersQuery.isFetching} aria-busy={providersQuery.isFetching} onClick={() => void providersQuery.refetch()}>
                {providersQuery.isFetching ? <Spinner /> : null}
                {t("common.refresh")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}
        {showInlinePresets ? (
          <div className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
            {t("provider.empty")}
          </div>
        ) : null}
        {profiles.length > 0 ? (
          <ItemGroup className="gap-2">
            {profiles.map((profile) => {
              return (
                <Item
                  key={profile.id}
                  className="group min-h-16 flex-nowrap rounded-xl bg-card px-4 py-3 hover:bg-item-hover has-[:focus-visible]:bg-item-hover"
                  role="listitem"
                  variant="outline"
                >
                  <button className="flex min-w-0 flex-1 items-center gap-3 text-left" type="button" onClick={() => editProfile(profile)}>
                    <ItemMedia>
                      <BrandIcon className="shrink-0" name={profile.brand || profile.displayName || profile.id} size="lg" />
                    </ItemMedia>
                    <ItemContent className="min-w-0 gap-0.5">
                      <ItemTitle className="w-full min-w-0 font-normal">
                        <span className="truncate text-base font-normal">{profile.displayName}</span>
                        {profile.models.length > 0 ? (
                          <span className="shrink-0 text-xs font-normal text-muted-foreground">
                            {profileModelCountLabel(profile, t)}
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-normal text-warning">
                            <span className="size-1.5 rounded-full bg-warning" />
                            {t("provider.statusNoModels")}
                          </span>
                        )}
                      </ItemTitle>
                      <ItemDescription className="grid min-w-0 gap-0 text-xs">
                        <span>{providerProtocolDisplayName(profile.protocol)}</span>
                        <span className="truncate text-muted-foreground" title={profile.baseURL}>{profile.baseURL}</span>
                      </ItemDescription>
                    </ItemContent>
                  </button>
                  <ItemActions className="ml-auto shrink-0 gap-1">
                    <Button aria-label={t("common.copy")} size="icon" type="button" variant="ghost" onClick={() => cloneProfile(profile)}>
                      <Copy />
                    </Button>
                    <Button
                      aria-label={t("common.delete")}
                      disabled={deleteMutation.isPending}
                      size="icon"
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        deleteMutation.reset();
                        setDeletingProfile(profile);
                      }}
                    >
                      <Trash className="text-destructive" />
                    </Button>
                  </ItemActions>
                </Item>
              );
            })}
          </ItemGroup>
        ) : null}
      </SettingsSection>

      <AlertDialog open={Boolean(deletingProfile)} onOpenChange={(open) => {
        if (!open && !deleteMutation.isPending) {
          setDeletingProfile(null);
        }
      }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("provider.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("provider.deleteDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          {deleteMutation.isError ? (
            <Alert variant="destructive">
              <AlertDescription>{t(deleteMutation.error instanceof APIError && deleteMutation.error.code === "credential_storage_unavailable" ? "plugins.credentialStorageUnavailable" : "provider.deleteFailed")}</AlertDescription>
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMutation.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={!deletingProfile || deleteMutation.isPending}
              variant="destructive"
              onClick={(event) => {
                event.preventDefault();
                if (deletingProfile && !deleteMutation.isPending) {
                  deleteMutation.mutate(deletingProfile.id);
                }
              }}
            >
              {deleteMutation.isPending ? <Spinner /> : null}
              {t(deleteMutation.isError ? "common.retry" : "common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={presetPickerOpen} onOpenChange={setPresetPickerOpen}>
        <DialogContent className="@container w-[min(1120px,calc(100vw-2rem))] max-w-none sm:max-w-none">
          <DialogHeader>
            <DialogTitle>{t("provider.addFromPreset")}</DialogTitle>
            <DialogDescription>{t("provider.addFromPresetHint")}</DialogDescription>
          </DialogHeader>
          <ProviderPresetGrid
            className="pudding-provider-preset-surface-dark"
            presets={providerPresets}
            onSelect={selectPreset}
          >
            <ProviderCustomCard onSelect={() => {
              setPresetPickerOpen(false);
              startCreate();
            }} />
          </ProviderPresetGrid>
        </DialogContent>
      </Dialog>

      <ProviderPresetCreateDialog
        open={Boolean(quickPreset)}
        preset={quickPreset}
        profiles={profiles}
        token={token}
        onOpenChange={(open) => {
          if (!open) {
            setQuickPreset(null);
          }
        }}
      />

    </div>
  );
}

function modelCountLabel(count: number, t: (key: string) => string) {
  return `${Math.max(0, count)}${t("provider.modelCountSuffix")}`;
}

function profileModelCountLabel(profile: ProviderProfile, t: (key: string) => string) {
  return modelCountLabel(profile.models.length, t);
}

function ProviderSkeleton() {
  return (
    <div className="grid gap-2">
      <Skeleton className="h-16" />
      <Skeleton className="h-16" />
    </div>
  );
}
