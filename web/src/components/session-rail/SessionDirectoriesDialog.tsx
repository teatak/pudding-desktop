import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getSessionDirectories, setSessionDirectories } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { ProjectFormDialog } from "@/components/ProjectFormDialog";
import { Dialog, DialogContent, DialogTitle } from "@/components/AppDialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/Spinner";
import { getDesktopHomeDirectory, pickDirectories } from "@/lib/desktopBridge";
import { toast } from "@/lib/notifications";
import { useI18n } from "@/i18n";

export function SessionDirectoriesDialog({ token, sessionID, onClose }: { token: string; sessionID: string; onClose: () => void }) {
  const { t } = useI18n();
  const client = useQueryClient();
  const queryKey = queryKeys.sessionDirectories(sessionID);
  const query = useQuery({ queryKey, queryFn: () => getSessionDirectories(token, sessionID) });
  const [draft, setDraft] = useState<string[] | null>(null);
  const [homeDirectory, setHomeDirectory] = useState("");
  useEffect(() => {
    let current = true;
    void getDesktopHomeDirectory().then(directory => { if (current) setHomeDirectory(directory); });
    return () => { current = false; };
  }, []);
  const dirs = draft ?? query.data?.rootDirs ?? [];
  const save = useMutation({
    mutationFn: () => setSessionDirectories(token, sessionID, dirs),
    onSuccess: data => {
      client.setQueryData(queryKey, data);
      void client.invalidateQueries({ queryKey: ["session", sessionID, "project"] });
      void client.invalidateQueries({ queryKey: queryKeys.commandApprovals(sessionID) });
      onClose();
    },
    onError: () => toast.error(t("project.updateFailed")),
  });
  if (!query.data) return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent><DialogTitle>{t("project.manageDirectories")}</DialogTitle>
      {query.isError ? <Button onClick={() => void query.refetch()}>{t("common.refresh")}</Button> : <Spinner />}
    </DialogContent>
  </Dialog>;
  return <ProjectFormDialog open name="" title={t("project.manageDirectories")} description={t("project.manageDirectoriesDescription")}
    directoryPaths={dirs} homeDirectory={homeDirectory} isPending={save.isPending}
    submitDisabled={JSON.stringify(dirs) === JSON.stringify(query.data.rootDirs)} submitLabel={t("common.save")}
    onChooseDirectories={() => { void pickDirectories({ title: t("project.manageDirectories"), buttonLabel: t("project.createPickButton") }).then(paths => setDraft(current => [...new Set([...(current ?? query.data.rootDirs), ...paths])])); }}
    onDirectoryPathsChange={setDraft} onOpenChange={open => { if (!open && !save.isPending) onClose(); }} onSubmit={() => save.mutate()} />;
}
