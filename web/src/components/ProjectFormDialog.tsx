import { SectionDialogContent as DialogContent } from "@/components/SectionDialog";
import { FolderPlus } from "@/components/icons";
import { ProjectDirectoryRows } from "@/components/project/ProjectDirectoryRows";
import {
  useEffect,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import { toast } from "@/lib/notifications";

import { Spinner } from "@/components/Spinner";
import { Button } from "@/components/ui/button";
import {
  DialogCancelButton,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/AppDialog";
import { SectionInput as Input } from "@/components/SectionForm";
import { useI18n } from "@/i18n";
import { pathBasename } from "@/lib/displayPath";
import { dataTransferHasFiles, droppedLocalItemsFromDataTransfer } from "@/lib/localFolders";
import { cn } from "@/lib/utils";

export function ProjectFormDialog({
  description,
  directoryPaths,
  isPending,
  name,
  open,
  submitDisabled,
  submitLabel,
  title,
  onChooseDirectories,
  onDirectoryPathsChange,
  onNameChange,
  onOpenChange,
  onSubmit,
}: {
  description: string;
  directoryPaths: string[];
  isPending: boolean;
  name: string;
  open: boolean;
  submitDisabled: boolean;
  submitLabel: string;
  title: string;
  onChooseDirectories: () => void;
  onDirectoryPathsChange: (paths: string[]) => void;
  onNameChange?: (name: string) => void;
  onOpenChange: (open: boolean) => void;
  onSubmit: () => void;
}) {
  const { t } = useI18n();
  const [dropActive, setDropActive] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit();
  };

  useEffect(() => {
    const resetDropState = () => setDropActive(false);
    window.addEventListener("dragend", resetDropState);
    window.addEventListener("drop", resetDropState);
    window.addEventListener("blur", resetDropState);
    return () => {
      window.removeEventListener("dragend", resetDropState);
      window.removeEventListener("drop", resetDropState);
      window.removeEventListener("blur", resetDropState);
    };
  }, []);

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (isPending || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (isPending || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDropActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setDropActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (isPending || !dataTransferHasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    const dropped = droppedLocalItemsFromDataTransfer(event.dataTransfer);
    if (dropped.folderPaths.length > 0) {
      const paths = Array.from(
        new Set(
          [...directoryPaths, ...dropped.folderPaths]
            .map((path) => path.trim())
            .filter(Boolean),
        ),
      );
      onDirectoryPathsChange(paths);
      if (!name.trim() && paths[0]) {
        onNameChange?.(pathBasename(paths[0]));
      }
    }
    if (dropped.folderPathUnavailable) {
      toast.error(t("project.folderDropPathUnavailable"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <form className="contents" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              {description}
            </DialogDescription>
          </DialogHeader>
          <div className="-m-1 grid min-h-0 gap-4 overflow-y-auto p-1">
            {onNameChange && <label className="grid gap-2">
              <span className="text-sm font-medium">{t("project.name")}</span>
              <Input
                autoFocus
                disabled={isPending}
                maxLength={120}
                placeholder={t("project.namePlaceholder")}
                value={name}
                onChange={(event) => onNameChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.nativeEvent.isComposing) {
                    event.preventDefault();
                  }
                }}
              />
            </label>}
            <div className="grid gap-2">
              <span className="text-sm font-medium">{t("project.directories")}</span>
              <div
                className={cn(
                  "relative overflow-hidden rounded-lg border",
                  directoryPaths.length === 0 && "border-dashed",
                  dropActive && "border-info bg-accent/40",
                )}
                onDragEnter={handleDragEnter}
                onDragLeave={handleDragLeave}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
              >
                {directoryPaths.length === 0 ? (
                  <button
                    className="flex min-h-20 w-full flex-col items-center justify-center gap-1.5 bg-transparent px-4 py-3 text-center text-sm transition-colors outline-none hover:bg-interactive-hover active:bg-interactive-pressed focus-visible:bg-interactive-hover focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
                    disabled={isPending}
                    type="button"
                    onClick={onChooseDirectories}
                  >
                    <span className="flex items-center gap-2 font-normal">
                      <FolderPlus className="size-4" />
                      {t("project.addFolder")}
                    </span>
                    <span className="max-w-sm text-xs leading-5 font-normal text-muted-foreground">
                      {t("project.addFolderEmptyDescription")}
                    </span>
                  </button>
                ) : (
                  <>
                    <ProjectDirectoryRows paths={directoryPaths} disabled={isPending} onChange={onDirectoryPathsChange} />
                    <button
                      className="flex h-11 w-full items-center justify-start gap-1.5 bg-transparent px-3 text-sm font-normal transition-colors outline-none hover:bg-interactive-hover active:bg-interactive-pressed focus-visible:bg-interactive-hover focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"
                      disabled={isPending}
                      type="button"
                      onClick={onChooseDirectories}
                    >
                      <FolderPlus className="size-4 shrink-0" />
                      {t("project.addFolder")}
                    </button>
                  </>
                )}
                {dropActive ? (
                  <div className="pointer-events-none absolute inset-1 z-10 grid place-items-center rounded-md bg-background/95 px-4 text-center text-sm font-medium">
                    {t("project.folderDropHint")}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          <DialogFooter>
            <DialogCancelButton
              disabled={isPending}
              type="button"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </DialogCancelButton>
            <Button disabled={isPending || submitDisabled} type="submit">
              {isPending ? <Spinner /> : null}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
