import { useEffect, useState } from "react";

import { ProjectFormDialog } from "@/components/ProjectFormDialog";
import { useProjectCreateForm } from "@/hooks/useCreateProject";
import { useI18n } from "@/i18n";
import { getDesktopHomeDirectory } from "@/lib/desktopBridge";

export function ProjectCreateDialog({
  initialRootDirs,
  open,
  token,
  onCreated,
  onOpenChange,
}: {
  initialRootDirs?: string[];
  open: boolean;
  token: string;
  onCreated: (projectID: string) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const [homeDirectory, setHomeDirectory] = useState("");
  const form = useProjectCreateForm(token, (created, canNavigate) => {
    onOpenChange(false);
    if (canNavigate) onCreated(created.id);
  }, initialRootDirs);

  useEffect(() => {
    let current = true;
    void getDesktopHomeDirectory().then((next) => {
      if (current) {
        setHomeDirectory(next);
      }
    });
    return () => {
      current = false;
    };
  }, []);

  return (
    <ProjectFormDialog
      description={t("project.emptyDescription")}
      directoryPaths={form.rootDirs}
      homeDirectory={homeDirectory}
      isPending={form.isPending}
      name={form.name}
      open={open}
      submitDisabled={!form.name.trim()}
      submitLabel={t("project.add")}
      title={t("project.emptyTitle")}
      onChooseDirectories={() => void form.chooseDirectories()}
      onDirectoryPathsChange={form.setRootDirs}
      onNameChange={form.setName}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          onOpenChange(true);
          return;
        }
        if (!form.isPending) {
          form.reset();
          onOpenChange(false);
        }
      }}
      onSubmit={form.submit}
    />
  );
}
