import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/notifications";
import { useI18n } from "@/i18n";
import { archiveStudioItem, getStudioItem, listArchivedStudioItems, restoreStudioItem, invalidateStudioItems, studioKeys } from "./client";
import { showArchiveUndo } from "@/lib/archiveUndo";
import { useStudioItemRemoved } from "./useStudioItemRemoved";
import { saveStudioDrafts } from "./saveStudioDrafts";

// Every archive entry saves the editing buffer before changing the canonical
// resource state. Failed saves leave both the document and its buffer available.
export function useArchiveStudioItem(token: string) {
  const client = useQueryClient();
  const removed = useStudioItemRemoved();
  const { t } = useI18n();
  return useMutation({
    mutationKey: ["studio", "archive"],
    mutationFn: async (id: string) => {
      if (!await saveStudioDrafts(id, token, client)) {
        throw new Error(t("studio.archiveSaveFailed"));
      }
      const item = await getStudioItem(token, id);
      return archiveStudioItem(token, id, item.revision);
    },
    onSuccess: async (item) => {
      await removed(item.id);
      showArchiveUndo({
        id: `studio-archive-${item.id}`, message: t("studio.archiveDone", { name: item.name }),
        pendingMessage: t("common.undoingArchive"),
        label: t("common.undoArchive"), failure: t("studio.restoreFailed"), retry: t("common.retry"),
        restore: async () => {
          const current = (await listArchivedStudioItems(token)).items.find(entry => entry.id === item.id);
          if (current) {
            // Metadata may change while archived; a later archive is a separate
            // operation and must not be undone by an older notification.
            if (current.archivedAt !== item.archivedAt) throw new Error(t("studio.restoreFailed"));
            await restoreStudioItem(token, item.id, current.revision);
          } else await getStudioItem(token, item.id); // Already restored; deletion must still report failure.
          await invalidateStudioItems(client);
          await client.invalidateQueries({ queryKey: studioKeys.detail(item.id) });
        },
      });
    },
    onError: (error) => toast.error(error.message),
  });
}
