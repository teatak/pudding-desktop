import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { deleteAssistant } from "@/api/assistant";
import { queryKeys } from "@/api/queryKeys";
import { Spinner } from "@/components/Spinner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ConfirmationDialog";
import { useI18n } from "@/i18n";
import { useAssistantSeasonalStore } from "@/state/assistantSeasonalStore";
import { useOverlayStore } from "@/state/overlayStore";
import { useSessionDraftStore } from "@/state/sessionDraftStore";
import { discardWorkspaceSession } from "@/state/workspaceStore";

export function DeleteAssistantDialog({ token, sessionID, open, onOpenChange }: {
  token: string; sessionID?: string; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const navigate = useNavigate({ from: "/" });
  const deletion = useMutation({
    mutationKey: [...queryKeys.assistant(), "delete"],
    mutationFn: async () => {
      await client.cancelQueries({ queryKey: queryKeys.assistant() });
      await deleteAssistant(token);
    },
    onSuccess: async () => {
      // Leave before clearing initialization; reopening is the only action that
      // should create a new assistant, never the deletion's cache refresh.
      await navigate({ to: "/", search: { draft: "1" }, replace: true });
      await client.cancelQueries({ queryKey: queryKeys.assistant() });
      client.removeQueries({ queryKey: [...queryKeys.assistant(), "chat"], exact: true });
      client.setQueryData(queryKeys.assistant(), { assistant: null, memories: [] });
      if (sessionID) {
        await client.cancelQueries({ queryKey: queryKeys.session(sessionID) });
        client.removeQueries({ queryKey: queryKeys.session(sessionID) });
        useSessionDraftStore.getState().discardSession(sessionID);
        useOverlayStore.getState().clearSession(sessionID);
        discardWorkspaceSession(sessionID);
      }
      useAssistantSeasonalStore.getState().reset();
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.sessions() }),
        client.invalidateQueries({ queryKey: queryKeys.archivedSessions() }),
      ]);
    },
  });
  return <AlertDialog open={open} onOpenChange={value => {
    if (!deletion.isPending) { deletion.reset(); onOpenChange(value); }
  }}>
    <AlertDialogContent data-assistant-delete-dialog>
      <AlertDialogHeader>
        <AlertDialogTitle>{t("assistant.deleteTitle")}</AlertDialogTitle>
        <AlertDialogDescription>{t("assistant.deleteDescription")}</AlertDialogDescription>
      </AlertDialogHeader>
      {deletion.isError && <p role="alert" className="text-sm text-destructive">{t("assistant.deleteFailed")}</p>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={deletion.isPending}>{t("common.cancel")}</AlertDialogCancel>
        <AlertDialogAction data-assistant-delete-confirm variant="destructive" disabled={deletion.isPending}
          onClick={event => { event.preventDefault(); deletion.mutate(); }}>
          {deletion.isPending && <Spinner />}{t("assistant.deletePermanently")}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
