import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { createProjectOnce, forgetProjectCreationAttempt, hasProjectCreationAttempt } from "@/lib/projectRequests";
import { toast } from "@/lib/notifications";

import { type Project } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useI18n } from "@/i18n";
import { pickDirectories } from "@/lib/desktopBridge";
import { pathBasename } from "@/lib/displayPath";
import { normalizedDirectorySet } from "@/lib/localFolders";

// Every way of creating a project: the new project joins the cached list and is
// announced before the caller opens it.
export function useCreateProject(token: string, onCreated: (project: Project, canNavigate: boolean) => void) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const router = useRouter();
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return useMutation({
    mutationFn: (input: { name?: string; rootDirs: string[] }) => createProjectOnce(queryClient, token, input),
    onMutate: () => ({ location: router.state.location.href }),
    onSuccess: (created, _input, context) => {
      queryClient.setQueryData<{ projects: Project[] }>(queryKeys.projects(), (previous) => ({
        projects: [...(previous?.projects.filter((project) => project.id !== created.id) || []), created],
      }));
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
      if (mounted.current) onCreated(created, context?.location === router.state.location.href);
    },
    onError: () => toast.error(t("project.createFailed")),
  });
}

export function pickProjectDirectories(t: (key: string) => string) {
  return pickDirectories({
    buttonLabel: t("project.createPickButton"),
    message: t("project.createPickMessage"),
    title: t("project.add"),
  });
}

// Both creation entries use this dialog form. An initial folder supplies the
// default name; projects with exactly the same folders are refused.
export function useProjectCreateForm(token: string, onCreated: (project: Project, canNavigate: boolean) => void, initialRootDirs: string[] = []) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [name, setName] = useState(() => initialRootDirs[0] ? pathBasename(initialRootDirs[0]) : "");
  const [rootDirs, setRootDirs] = useState(initialRootDirs);
  const reset = () => {
    forgetProjectCreationAttempt(queryClient, token, { name: name.trim(), rootDirs });
    setName("");
    setRootDirs([]);
  };
  const mutation = useCreateProject(token, (created, canNavigate) => {
    reset();
    onCreated(created, canNavigate);
  });

  async function chooseDirectories() {
    const picked = await pickProjectDirectories(t);
    const nextPaths = Array.from(new Set([...rootDirs, ...picked].map((path) => path.trim()).filter(Boolean)));
    if (!name.trim() && nextPaths[0]) {
      setName(pathBasename(nextPaths[0]));
    }
    setRootDirs(nextPaths);
  }

  function submit() {
    const projectName = name.trim();
    if (!projectName) {
      return;
    }
    const projects = queryClient.getQueryData<{ projects: Project[] }>(queryKeys.projects())?.projects || [];
    const directories = normalizedDirectorySet(rootDirs);
    if (!hasProjectCreationAttempt(queryClient, token, { name: projectName, rootDirs }) && rootDirs.length > 0 && projects.some((project) => normalizedDirectorySet(project.rootDirs) === directories)) {
      toast.error(t("project.alreadyExists"));
      return;
    }
    mutation.mutate({ name: projectName, rootDirs });
  }

  return { name, setName, rootDirs, setRootDirs, isPending: mutation.isPending, chooseDirectories, submit, reset };
}
