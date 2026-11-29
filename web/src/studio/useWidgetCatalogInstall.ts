import { useIsMutating, useMutation, useMutationState, useQueryClient } from "@tanstack/react-query";
import type { StudioItem } from "@/contracts/studio";
import type { WidgetRegistryItem, WidgetRegistryRelease } from "@/contracts/widget";
import { useI18n } from "@/i18n";
import { newClientID } from "@/lib/id";
import { toast } from "@/lib/notifications";
import { activateWidget, buildWidget, installWidgetPackage, invalidateStudioItems, studioKeys } from "./client";
import { catalogSourceIdentity, fetchWidgetPackage } from "./widgetCatalogClient";

export type WidgetInstallTarget = {
  entry: WidgetRegistryItem;
  release: WidgetRegistryRelease;
  registryURL: string;
  mode: "install" | "upgrade";
  item?: StudioItem;
};
type Request = WidgetInstallTarget & { requestID: string; bulk?: boolean };
const installKey = ["studio", "widget-catalog", "install"];
const updateAllKey = ["studio", "widget-catalog", "update-all"];
const identity = (id: string, url: string) => JSON.stringify([catalogSourceIdentity("widget", url), id]);

export function useWidgetCatalogInstall(token: string, onOpen: (id: string) => void) {
  const client = useQueryClient();
  const { t, locale } = useI18n();
  const updatingAll = useIsMutating({ mutationKey: updateAllKey }) > 0;
  const pending = useMutationState({
    filters: { mutationKey: installKey, status: "pending" },
    select: (mutation) => {
      const request = mutation.state.variables as Request;
      return { identity: identity(request.entry.id, request.registryURL), queued: mutation.state.isPaused };
    },
  });
  const isPendingNow = (id: string, url: string) => client.isMutating({
    mutationKey: installKey,
    predicate: (mutation) => {
      const request = mutation.state.variables as Request;
      return identity(request.entry.id, request.registryURL) === identity(id, url);
    },
  }) > 0;
  const install = useMutation({
    mutationKey: installKey,
    // Reserve queued targets immediately and compile one package at a time.
    // Other cards remain usable; a failed package cannot stop the queue.
    scope: { id: "widget-catalog-install" },
    mutationFn: async (target: Request) => {
      const { entry, release, registryURL, mode, item, requestID } = target;
      const packageJSON = await fetchWidgetPackage(release, registryURL);
      let result = await installWidgetPackage(token, {
        packageJSON, packageHash: release.packageHash, registryURL,
        packageID: entry.id, version: release.version, mode, locale,
        clientRequestID: requestID,
        ...(mode === "upgrade" && item ? { itemID: item.id, expectedRevision: item.revision } : {}),
      });
      // Existing pages stay on their current revision and keep playing.
      if (result.activeRevision !== result.headRevision) {
        const built = await buildWidget(token, result.id, result.headRevision);
        if (!built.ok) throw new Error(built.diagnostics.map((d) => d.message).join("\n"));
        result = await activateWidget(token, result.id, result.revision, result.headRevision);
      }
      return result;
    },
    onSuccess: async (item, request) => {
      client.setQueryData(studioKeys.detail(item.id), item);
      await invalidateStudioItems(client);
      if (request.bulk) return;
      if (request.mode === "upgrade") toast.success(t("studio.hub.updated"));
      else onOpen(item.id);
    },
    onError: async (error, request) => {
      await invalidateStudioItems(client);
      if (!request.bulk) toast.error(t("studio.hub.failed"), { description: error.message });
    },
  });
  const updateAll = useMutation({
    mutationKey: updateAllKey,
    mutationFn: (targets: WidgetInstallTarget[]) => Promise.allSettled(targets.map((target) =>
      install.mutateAsync({ ...target, requestID: newClientID(), bulk: true }),
    )),
    onSuccess: (results) => {
      const updated = results.filter((result) => result.status === "fulfilled").length;
      const failed = results.length - updated;
      if (failed) toast.error(t("studio.hub.updateAllPartial", { updated, failed }));
      else toast.success(t("studio.hub.updateAllDone", { count: updated }));
    },
  });
  return {
    pending: (id: string, url: string) => pending.find((operation) => operation.identity === identity(id, url)),
    isUpdatingAll: updatingAll,
    download: (target: WidgetInstallTarget) => {
      if (!isPendingNow(target.entry.id, target.registryURL)) {
        install.mutate({ ...target, requestID: newClientID() });
      }
    },
    updateAll: (targets: WidgetInstallTarget[]) => {
      if (!client.isMutating({ mutationKey: updateAllKey })) {
        const available = targets.filter((target) => !isPendingNow(target.entry.id, target.registryURL));
        if (available.length) updateAll.mutate(available);
      }
    },
  };
}
