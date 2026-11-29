import { hasProjectCreationAttempt } from "@/lib/projectRequests";
import { useQueryClient } from "@tanstack/react-query";
import { type DragEvent as ReactDragEvent, useEffect, useState } from "react";
import { toast } from "@/lib/notifications";

import { type Project } from "@/api/client";
import { useCreateProject } from "@/hooks/useCreateProject";
import { useI18n } from "@/i18n";
import { dataTransferHasFiles, droppedLocalItemsFromDataTransfer, normalizedDirectorySet } from "@/lib/localFolders";

// 把文件夹拖进来创建项目：已有同样目录的项目就直接打开它，不重复创建。会话侧栏与项目首页（整页）共用。
export function useProjectFolderDrop({
  token,
  projects,
  onOpenProject,
  enabled = true,
}: {
  enabled?: boolean;
  token: string;
  projects: Project[];
  onOpenProject: (projectID: string) => void;
}) {
  const { t } = useI18n();
  const client = useQueryClient();
  const [active, setActive] = useState(false);
  const createMutation = useCreateProject(token, (created, canNavigate) => { if (canNavigate) onOpenProject(created.id); });

  useEffect(() => {
    const clear = () => setActive(false);
    window.addEventListener("dragend", clear);
    window.addEventListener("drop", clear);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("dragend", clear);
      window.removeEventListener("drop", clear);
      window.removeEventListener("blur", clear);
    };
  }, []);

  function onDragEnter(event: ReactDragEvent<HTMLElement>) {
    if (!enabled || createMutation.isPending || !dataTransferHasFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setActive(true);
  }

  function onDragOver(event: ReactDragEvent<HTMLElement>) {
    if (!enabled || createMutation.isPending || !dataTransferHasFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setActive(true);
  }

  function onDragLeave(event: ReactDragEvent<HTMLElement>) {
    if (!enabled || !dataTransferHasFiles(event.dataTransfer)) {
      return;
    }
    const relatedTarget = event.relatedTarget;
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) {
      return;
    }
    setActive(false);
  }

  function onDrop(event: ReactDragEvent<HTMLElement>) {
    if (!enabled || !dataTransferHasFiles(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setActive(false);
    if (createMutation.isPending) {
      return;
    }
    const dropped = droppedLocalItemsFromDataTransfer(event.dataTransfer);
    if (dropped.folderPathUnavailable) {
      toast.error(t("project.folderDropPathUnavailable"));
    }
    if (dropped.folderPaths.length === 0) {
      return;
    }
    const directoryKey = normalizedDirectorySet(dropped.folderPaths);
    const existingProject = projects.find(
      (project) => normalizedDirectorySet(project.rootDirs) === directoryKey,
    );
    if (existingProject && !hasProjectCreationAttempt(client, token, { rootDirs: dropped.folderPaths })) {
      onOpenProject(existingProject.id);
      return;
    }
    createMutation.mutate({ rootDirs: dropped.folderPaths });
  }

  return { active, handlers: { onDragEnter, onDragLeave, onDragOver, onDrop } };
}
