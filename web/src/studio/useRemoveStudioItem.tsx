import { studioItemDisplayName } from "./itemDisplayName";
import { useState } from "react";
import { useMutation, useMutationState } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import type { StudioItem } from "@/contracts/studio";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ConfirmationDialog";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import { deleteStudioItem } from "./client";
import { useArchiveStudioItem } from "./useArchiveStudioItem";
import { useStudioItemRemoved } from "./useStudioItemRemoved";

export function isInstalledWidget(item: Pick<StudioItem, "kind" | "origin">) {
  return item.kind === "widget" && !!item.origin && !item.origin.copy;
}

// Origin is canonical; a customized copy remains authored content even when
// it has the same name and package provenance as the downloaded original.
export function useRemoveStudioItem(token: string, onRemoved?: () => void) {
  const { locale, t } = useI18n();
  const [uninstalling, setUninstalling] = useState<StudioItem | null>(null);
  const archive = useArchiveStudioItem(token);
  const removed = useStudioItemRemoved();
  const uninstall = useMutation({
    mutationKey: ["studio", "uninstall"],
    mutationFn: (item: StudioItem) => deleteStudioItem(token, item.id, item.revision),
    onSuccess: async (_result, item) => {
      setUninstalling(null);
      await removed(item.id);
      onRemoved?.();
    },
    onError: (error) => toast.error(t("studio.uninstallFailed"), { description: error.message }),
  });
  const pendingItems = useMutationState({
    filters: { status: "pending", predicate: (mutation) =>
      mutation.options.mutationKey?.[0] === "studio" &&
      ["archive", "uninstall"].includes(String(mutation.options.mutationKey[1])),
    },
    select: (mutation) => typeof mutation.state.variables === "string"
      ? mutation.state.variables : (mutation.state.variables as StudioItem).id,
  });
  return {
    isPending: archive.isPending || uninstall.isPending,
    isPendingFor: (id: string) => pendingItems.includes(id),
    remove: (item: StudioItem) => {
      if (isInstalledWidget(item)) setUninstalling(item);
      else archive.mutate(item.id, { onSuccess: onRemoved });
    },
    dialog: <AlertDialog open={!!uninstalling} onOpenChange={(open) => {
      if (!open && !uninstall.isPending) setUninstalling(null);
    }}>
      <AlertDialogContent data-widget-uninstall-dialog>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("studio.uninstallTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("studio.uninstallConfirm", { name: uninstalling ? studioItemDisplayName(uninstalling, locale) : "" })}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={uninstall.isPending}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={uninstall.isPending} data-widget-uninstall-confirm onClick={(event) => {
            event.preventDefault();
            if (uninstalling) uninstall.mutate(uninstalling);
          }}>{uninstall.isPending ? <Spinner /> : null}{t("studio.uninstall")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
  };
}
