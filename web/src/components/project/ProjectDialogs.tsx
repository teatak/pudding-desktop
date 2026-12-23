import { zodResolver } from "@hookform/resolvers/zod";
import type { ProjectBrowserRoot } from "@/api/client";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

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
import { useI18n } from "@/i18n";

import type { ProjectEntryTarget } from "./types";

export const nameSchema = z.object({
  name: z.string().trim().min(1).refine((name) => name !== "." && name !== ".." && !/[\\/\0]/.test(name)),
});

export function ProjectNameDialog({
  initialName = "",
  mode,
  open,
  pending,
  onOpenChange,
  onSubmit,
}: {
  initialName?: string;
  mode: "newFolder" | "rename";
  open: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (name: string) => void;
}) {
  const { t } = useI18n();
  const form = useForm<z.infer<typeof nameSchema>>({
    defaultValues: { name: initialName },
    resolver: zodResolver(nameSchema),
  });
  useEffect(() => {
    if (open) {
      form.reset({ name: initialName });
    }
  }, [form, initialName, open]);
  const title = mode === "newFolder" ? t("project.browserNewFolder") : t("project.browserRename");
  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("project.browserNameHint")}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={form.handleSubmit((values) => onSubmit(values.name.trim()))}>
          <Input
            autoFocus
            aria-label={t("project.browserEntryName")}
            disabled={pending}
            {...form.register("name")}
          />
          {form.formState.errors.name ? <p className="text-xs text-destructive">{t("project.browserInvalidName")}</p> : null}
          <DialogFooter>
            <DialogCancelButton disabled={pending} type="button" onClick={() => onOpenChange(false)}>{t("common.cancel")}</DialogCancelButton>
            <Button disabled={pending} type="submit">{pending ? <Spinner /> : null}{t("common.confirm")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectDeleteDialog({
  target,
  pending,
  onCancel,
  onConfirm,
}: {
  target?: ProjectEntryTarget;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  return (
    <AlertDialog open={Boolean(target)} onOpenChange={(open) => !open && !pending && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("project.browserDeleteTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("project.browserDeleteDescription").replace("{name}", target?.name || "")}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction disabled={pending} variant="destructive" onClick={onConfirm}>
            {pending ? <Spinner /> : null}{t("common.delete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ProjectMoveDialog({
  destination,
  source,
  pending,
  onCancel,
  onConfirm,
}: {
  destination?: ProjectEntryTarget;
  source?: ProjectEntryTarget;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  return (
    <AlertDialog open={Boolean(source && destination)} onOpenChange={(open) => !open && !pending && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("project.browserMoveTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("project.browserMoveDescription")
              .replace("{name}", source?.name || "")
              .replace("{destination}", destination?.name || destination?.path || "")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={onConfirm}>
            {pending ? <Spinner /> : null}{t("project.browserMoveConfirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ProjectUnsavedCloseDialog({
  count,
  open,
  onCancel,
  onDiscard,
  onSave,
}: {
  count: number;
  open: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSave?: () => void;
}) {
  const { t } = useI18n();
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("project.browserUnsavedCloseTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{t("project.browserUnsavedCloseDescription").replace("{count}", String(count))}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onDiscard}>{t("project.browserDiscardAndClose")}</AlertDialogAction>
          {onSave && <AlertDialogAction onClick={onSave}>{t("project.browserSave")}</AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export type SaveDestination = { rootID: string; parentPath: string; name: string };

export function ProjectSaveAsDialog({ roots, initialName, pending, onCancel, onSave }: {
  roots: ProjectBrowserRoot[];
  initialName: string;
  pending: boolean;
  onCancel: () => void;
  onSave: (destination: SaveDestination) => void;
}) {
  const { t } = useI18n();
  const [chosenRoot, setRootID] = useState<string>();
  const rootID = chosenRoot ?? (roots.find(root => !root.temporary) ?? roots[0])?.id ?? "";
  const [path, setPath] = useState(initialName + ".md");
  const parts = path.split(/[\\/]/).map(part => part.trim());
  const name = parts.pop()!;
  const valid = [...parts, name].every(part => nameSchema.safeParse({ name: part }).success);
  return (
    <Dialog open onOpenChange={open => { if (!open && !pending) onCancel(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("project.saveAs")}</DialogTitle>
          <DialogDescription>{t("project.relativeFilePath")} · <code>docs/note.md</code></DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={event => {
          event.preventDefault();
          if (valid && !pending) onSave({ rootID, name, parentPath: parts.join("/") || "." });
        }}>
          <label className="block text-sm">{t("project.location")}
            <select className="mt-2 block h-9 w-full rounded-xl border bg-background px-3" value={rootID}
              disabled={pending || roots.length < 2} onChange={event => setRootID(event.target.value)}>
              {!roots.length && <option value="">{t("workspace.sessionFiles")}</option>}
              {roots.map(root => <option key={root.id} value={root.id}>{root.temporary ? root.name : root.path}</option>)}
            </select>
          </label>
          <Input autoFocus aria-label={t("project.browserEntryName")} value={path} disabled={pending}
            onFocus={event => event.target.setSelectionRange(0, initialName.length)}
            onChange={event => setPath(event.target.value)} />
          {!valid && <p className="text-xs text-destructive">{t("project.browserInvalidName")}</p>}
          <DialogFooter>
            <DialogCancelButton type="button" disabled={pending} onClick={onCancel}>{t("common.cancel")}</DialogCancelButton>
            <Button type="submit" disabled={!valid || pending}>{pending && <Spinner />}{t("project.browserSave")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
