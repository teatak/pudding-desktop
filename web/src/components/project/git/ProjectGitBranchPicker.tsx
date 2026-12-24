import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, ChevronLeft, GitMerge, Plus, SquarePen, Trash2 } from "@/components/icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/lib/notifications";

import {
  deleteProjectGitBranch,
  getProjectGitBranches,
  mergeProjectGit,
  renameProjectGitBranch,
  switchProjectGitBranch,
  type ProjectGitBranch,
  type ProjectGitStatus,
} from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import {
  AppPopoverContent,
  appPopoverControlItemStateClassName,
  appPopoverItemStateClassName,
} from "@/components/AppPopover";
import { TruncatedTooltip } from "@/components/AppTooltip";
import { Spinner } from "@/components/Spinner";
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
import { Button } from "@/components/ui/button";
import { ShellActionButton } from "@/components/ShellActionButton";
import {
  DialogCancelButton,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/AppDialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";

import { createGitBranchOnce, forgetGitAttempt } from "@/lib/projectGitRequests";
import { projectGitOperationError, projectGitReadError } from "../projectErrors";

type BranchDialog = { mode: "create" | "rename"; name: string };

export function ProjectGitBranchPicker({
  branch,
  head,
  dirty = false,
  statusSuffix,
  disabled,
  hasUnsavedChanges,
  open: openProp,
  onOpenChange: onOpenChangeProp,
  revealChevronOnHover = false,
  rootID,
  sessionID,
  token,
  onStatus,
}: {
  branch?: string;
  head?: string;
  dirty?: boolean;
  statusSuffix?: string;
  disabled: boolean;
  hasUnsavedChanges: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  revealChevronOnHover?: boolean;
  rootID: string;
  sessionID: string;
  token: string;
  onStatus: (status: ProjectGitStatus, worktreeChanged?: boolean) => void;
}) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = openProp !== undefined;
  const open = isControlled ? openProp : internalOpen;
  const setOpen = useCallback((next: boolean) => {
    if (!isControlled) setInternalOpen(next);
    onOpenChangeProp?.(next);
  }, [isControlled, onOpenChangeProp]);
  const [search, setSearch] = useState("");
  const [pickingMerge, setPickingMerge] = useState(false);
  useEffect(() => {
    if (!open) {
      setSearch("");
      setPickingMerge(false);
    }
  }, [open]);
  const [dialog, setDialog] = useState<BranchDialog>();
  const [deleteBranch, setDeleteBranch] = useState<string>();
  const [mergeBranch, setMergeBranch] = useState<string>();
  const [switchBranch, setSwitchBranch] = useState<string>();
  const branchesQuery = useQuery({
    enabled: open,
    queryKey: queryKeys.projectGitBranches(sessionID, rootID),
    queryFn: () => getProjectGitBranches(token, sessionID, rootID),
    staleTime: 5_000,
  });
  const mutation = useMutation({
    mutationKey: queryKeys.projectGitOperation(sessionID),
    mutationFn: async ({ mode, name }: { mode: "create" | "delete" | "merge" | "rename" | "switch"; name: string; rootID: string }) => {
      if (mode === "create") {
        const status = queryClient.getQueryData<ProjectGitStatus>(queryKeys.projectGitStatus(sessionID, rootID));
        if (!status?.revision) throw new Error("Git status is unavailable");
        return createGitBranchOnce(queryClient, token, sessionID, rootID, { name, expectedRevision: status.revision });
      }
      if (mode === "delete") return deleteProjectGitBranch(token, sessionID, rootID, name);
      if (mode === "merge") return mergeProjectGit(token, sessionID, rootID, name);
      if (mode === "rename") return renameProjectGitBranch(token, sessionID, rootID, name);
      return switchProjectGitBranch(token, sessionID, rootID, name);
    },
    onSuccess: (status, variables) => {
      onStatus(status, variables.mode !== "delete" && variables.mode !== "rename");
      void queryClient.invalidateQueries({ queryKey: queryKeys.projectGitBranches(sessionID, rootID) });
      if (variables.mode === "merge" && !status.merging) {
        toast.success(t("project.gitMerged", { name: variables.name }));
      }
      setDialog(undefined);
      setDeleteBranch(undefined);
      setMergeBranch(undefined);
      setSwitchBranch(undefined);
      setOpen(false);
    },
    onError: (error) => toast.error(projectGitOperationError(error, t)),
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: queryKeys.projectGitStatus(sessionID, rootID) }); },
  });
  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return (branchesQuery.data?.branches || []).filter((candidate) => !query || candidate.name.toLocaleLowerCase().includes(query));
  }, [branchesQuery.data?.branches, search]);
  const visibleBranches = useMemo(
    () => (pickingMerge ? filtered.filter((candidate) => !candidate.current) : filtered),
    [filtered, pickingMerge],
  );
  const local = visibleBranches.filter((candidate) => !candidate.remote);
  const remote = visibleBranches.filter((candidate) => candidate.remote);
  const canMerge = Boolean(branch && !dirty && !hasUnsavedChanges);
  const requestSwitch = (name: string) => {
    if (hasUnsavedChanges) {
      setSwitchBranch(name);
      setOpen(false);
      return;
    }
    mutation.mutate({ mode: "switch", name, rootID });
  };

  return (
    <>
      <Popover open={open} onOpenChange={(next) => {
        if (!next || (!disabled && !mutation.isPending)) setOpen(next);
        if (!next) {
          setSearch("");
          setPickingMerge(false);
        }
      }}>
        <PopoverTrigger asChild>
          <ShellActionButton
            className="pudding-round-action h-5 max-w-36 cursor-default gap-1 border-0 px-1.5 text-[11px] leading-none font-normal text-muted-foreground hover:bg-foreground/8 hover:text-foreground aria-expanded:bg-foreground/10 aria-expanded:text-foreground dark:hover:bg-foreground/12 dark:aria-expanded:bg-foreground/15"
            disabled={disabled || mutation.isPending}
            size="xs"
          >
            <span className="truncate leading-none">{branch || `${t("project.gitDetached")}${head ? ` · ${head.slice(0, 7)}` : ""}`}{statusSuffix !== undefined ? statusSuffix : (dirty ? "*" : "")}</span>
            {mutation.isPending ? (
              <Spinner className="size-3 shrink-0" />
            ) : (
              <ChevronDown
                className={cn(
                  "size-3 shrink-0 transition-opacity",
                  revealChevronOnHover && !open
                    ? "opacity-0 group-hover/repo:opacity-60 group-focus-within/repo:opacity-60"
                    : "opacity-60",
                )}
              />
            )}
          </ShellActionButton>
        </PopoverTrigger>
        <AppPopoverContent align="end" className="pudding-menu-list w-64 gap-1 p-1.5" onCloseAutoFocus={(event) => event.preventDefault()}>
          {pickingMerge ? (
            <div className="mb-1 flex items-center gap-1 px-0.5">
              <ShellActionButton
                aria-label={t("common.back")}
                className="size-6 shrink-0 text-muted-foreground"
                size="icon-xs"
                onClick={() => {
                  setPickingMerge(false);
                  setSearch("");
                }}
              >
                <ChevronLeft className="size-3.5" />
              </ShellActionButton>
              <span className="min-w-0 flex-1 truncate text-xs font-medium">
                {t("project.gitMergeInto", { branch: branch || "" })}
              </span>
            </div>
          ) : null}
          <Input
            autoFocus
            className="mb-1 h-7 text-xs"
            placeholder={t("project.gitBranchSearch")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <div className="max-h-64 overflow-auto">
            {branchesQuery.isLoading ? (
              <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"><Spinner />{t("common.loading")}</div>
            ) : branchesQuery.isError ? (
              <div className="px-2 py-3 text-xs text-muted-foreground">{projectGitReadError(branchesQuery.error, t)}</div>
            ) : pickingMerge && local.length === 0 && remote.length === 0 ? (
              <div className="px-2 py-3 text-xs text-muted-foreground">{t("project.gitNoBranchesToMerge")}</div>
            ) : (
              <>
                <BranchGroup
                  label={t("project.gitLocalBranches")}
                  branches={local}
                  pending={disabled || mutation.isPending}
                  onDelete={pickingMerge ? undefined : setDeleteBranch}
                  onSelect={pickingMerge ? (name) => { setMergeBranch(name); setOpen(false); } : requestSwitch}
                />
                <BranchGroup
                  label={t("project.gitRemoteBranches")}
                  branches={remote}
                  pending={disabled || mutation.isPending}
                  onDelete={pickingMerge ? undefined : setDeleteBranch}
                  onSelect={pickingMerge ? (name) => { setMergeBranch(name); setOpen(false); } : requestSwitch}
                />
              </>
            )}
          </div>
          {!pickingMerge ? (
            <div className="mt-1 border-t pt-1">
              <button className={cn("flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs", appPopoverItemStateClassName)} disabled={disabled || mutation.isPending} type="button" onClick={() => setDialog({ mode: "create", name: "" })}>
                <Plus className="size-3.5 shrink-0" />{t("project.gitCreateBranch")}
              </button>
              <button className={cn("flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs", appPopoverItemStateClassName)} disabled={!branch || disabled || mutation.isPending} type="button" onClick={() => branch && setDialog({ mode: "rename", name: branch })}>
                <SquarePen className="size-3.5 shrink-0" />{t("project.gitRenameBranch")}
              </button>
              <button
                className={cn("flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs", appPopoverItemStateClassName)}
                disabled={!canMerge || disabled || mutation.isPending}
                type="button"
                onClick={() => {
                  setSearch("");
                  setPickingMerge(true);
                }}
              >
                <GitMerge className="size-3.5 shrink-0" />{t("project.gitMergeBranch")}
              </button>
            </div>
          ) : null}
        </AppPopoverContent>
      </Popover>
      <BranchNameDialog dialog={dialog} pending={mutation.isPending} onCancel={() => { forgetGitAttempt(queryClient, token, sessionID, rootID, "branch"); setDialog(undefined); }} onSubmit={(name) => dialog && mutation.mutate({ mode: dialog.mode, name, rootID })} />
      <AlertDialog open={Boolean(deleteBranch)} onOpenChange={(next) => !next && !mutation.isPending && setDeleteBranch(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("project.gitDeleteBranchTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("project.gitDeleteBranchDescription").replace("{name}", deleteBranch || "")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={mutation.isPending} variant="destructive" onClick={() => deleteBranch && mutation.mutate({ mode: "delete", name: deleteBranch, rootID })}>
              {mutation.isPending ? <Spinner /> : null}{t("project.gitDeleteBranch")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={Boolean(mergeBranch)} onOpenChange={(next) => !next && !mutation.isPending && setMergeBranch(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("project.gitMergeBranchTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("project.gitMergeBranchDescription", { source: mergeBranch || "", target: branch || "" })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={mutation.isPending} onClick={() => mergeBranch && mutation.mutate({ mode: "merge", name: mergeBranch, rootID })}>
              {mutation.isPending ? <Spinner /> : null}{t("project.gitMergeBranchConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={Boolean(switchBranch)} onOpenChange={(next) => !next && !mutation.isPending && setSwitchBranch(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("project.gitSwitchBranchUnsavedTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("project.gitSwitchBranchUnsavedDescription").replace("{name}", switchBranch || "")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction disabled={mutation.isPending} onClick={() => switchBranch && mutation.mutate({ mode: "switch", name: switchBranch, rootID })}>
              {mutation.isPending ? <Spinner /> : null}{t("project.gitSwitchBranchUnsavedConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function BranchGroup({ label, branches, pending, onDelete, onSelect }: {
  label: string;
  branches: ProjectGitBranch[];
  pending: boolean;
  onDelete?: (name: string) => void;
  onSelect: (name: string) => void;
}) {
  if (branches.length === 0) return null;
  return (
    <div className="pb-1">
      <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      {branches.map((branch) => (
        <BranchRow
          key={`${branch.remote}:${branch.name}`}
          branch={branch}
          pending={pending}
          onDelete={onDelete}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

function BranchRow({ branch, pending, onDelete, onSelect }: {
  branch: ProjectGitBranch;
  pending: boolean;
  onDelete?: (name: string) => void;
  onSelect: (name: string) => void;
}) {
  const nameRef = useRef<HTMLSpanElement>(null);
  return (
    <div className={cn("group/branch flex h-7 items-center rounded-md", appPopoverControlItemStateClassName)}>
      <TruncatedTooltip content={branch.name} textRef={nameRef}>
        <button
          aria-disabled={pending || branch.current || undefined}
          className="flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-left text-xs"
          disabled={pending}
          type="button"
          onClick={() => {
            if (!branch.current && !pending) onSelect(branch.name);
          }}
        >
          {branch.current ? <Check className="size-3.5 shrink-0" /> : null}
          <span ref={nameRef} className="min-w-0 flex-1 truncate">{branch.name}</span>
        </button>
      </TruncatedTooltip>
      {onDelete && !branch.remote && !branch.current ? (
        <ShellActionButton className="mr-0.5 size-6 text-muted-foreground opacity-0 group-hover/branch:opacity-100 focus-visible:opacity-100" disabled={pending} size="icon-xs" onClick={() => onDelete(branch.name)}>
          <Trash2 />
        </ShellActionButton>
      ) : null}
    </div>
  );
}

function BranchNameDialog({ dialog, pending, onCancel, onSubmit }: {
  dialog?: BranchDialog;
  pending: boolean;
  onCancel: () => void;
  onSubmit: (name: string) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const open = Boolean(dialog);
  useEffect(() => {
    setName(dialog?.name || "");
  }, [dialog]);
  return (
    <Dialog open={open} onOpenChange={(next) => {
      if (!next && !pending) {
        setName("");
        onCancel();
      }
    }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(dialog?.mode === "rename" ? "project.gitRenameBranch" : "project.gitCreateBranch")}</DialogTitle>
          <DialogDescription>{t("project.gitBranchNameHint")}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() && !pending) onSubmit(name.trim());
        }}>
          <Input autoFocus disabled={pending} value={name} onChange={(event) => setName(event.target.value)} />
          <DialogFooter>
            <DialogCancelButton disabled={pending} type="button" onClick={onCancel}>{t("common.cancel")}</DialogCancelButton>
            <Button disabled={!name.trim() || pending} type="submit">{pending ? <Spinner /> : null}{t("common.confirm")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
