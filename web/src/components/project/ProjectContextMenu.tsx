import { DROPPED_ROOT } from "./types";
import { fileManagerLabels } from "@/lib/fileManager";
import { UNTITLED_ROOT } from "@/state/projectFileDrafts";
import { MessageSquarePlus, Copy, Scissors, Files, ClipboardPaste, Pencil, FolderOpen, Link, FileText, FilePlus2, FolderPlus, LocateFixed, SquareTerminal, Trash2 } from "@/components/icons";
import { useRef, type ReactNode } from "react";

import {
  AppContextMenuContent as ProjectMenuContent,
  AppContextMenuItem as ProjectMenuItem,
  AppContextMenuSeparator as ContextMenuSeparator,
} from "@/components/AppMenu";

import {
  ContextMenu,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useI18n } from "@/i18n";

import type { ProjectEntryTarget, ProjectTab } from "./types";

export function ProjectEntryContextMenu({
  children,
  isRoot = false,
  target,
  canPaste,
  onCopyAbsolutePath,
  onCopyEntry,
  onCopyPath,
  onCreate,
  onCutEntry,
  onDelete,
  onDuplicate,
  onOpenTerminal,
  onPaste,
  onReference,
  onRename,
  onRevealPath,
}: {
  children: ReactNode;
  isRoot?: boolean;
  target: ProjectEntryTarget;
  canPaste: boolean;
  onCopyAbsolutePath: (target: ProjectEntryTarget) => void;
  onCopyEntry: (target: ProjectEntryTarget) => void;
  onCopyPath: (target: ProjectEntryTarget) => void;
  onCreate: (target: ProjectEntryTarget, type: "dir" | "file") => void;
  onCutEntry: (target: ProjectEntryTarget) => void;
  onDelete: (target: ProjectEntryTarget) => void;
  onDuplicate: (target: ProjectEntryTarget) => void;
  onOpenTerminal?: (target: ProjectEntryTarget) => void;
  onPaste: (target: ProjectEntryTarget) => void;
  onReference: (target: ProjectEntryTarget) => void;
  onRename: (target: ProjectEntryTarget) => void;
  onRevealPath?: (target: ProjectEntryTarget) => void;
}) {
  const { t } = useI18n();
  const fileManager = fileManagerLabels(t);
  const createAfterClose = useRef(false);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ProjectMenuContent onCloseAutoFocus={event => {
        if (!createAfterClose.current) return;
        createAfterClose.current = false;
        event.preventDefault();
        onCreate(target, "file");
      }}>
        <ProjectMenuItem onSelect={() => onReference(target)}><MessageSquarePlus />{t("project.browserReferenceSession")}</ProjectMenuItem>
        <ContextMenuSeparator />
        {target.type === "dir" ? (
          <>
            <ProjectMenuItem onSelect={() => { createAfterClose.current = true; }}><FilePlus2 />{t("project.browserNewFile")}</ProjectMenuItem>
            <ProjectMenuItem onSelect={() => onCreate(target, "dir")}><FolderPlus />{t("project.browserNewFolder")}</ProjectMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        {!isRoot ? (
          <>
            <ProjectMenuItem onSelect={() => onCopyEntry(target)}><Copy />{t("project.browserCopyEntry")}</ProjectMenuItem>
            <ProjectMenuItem onSelect={() => onCutEntry(target)}><Scissors />{t("project.browserCutEntry")}</ProjectMenuItem>
            <ProjectMenuItem onSelect={() => onDuplicate(target)}><Files />{t("project.browserDuplicateEntry")}</ProjectMenuItem>
          </>
        ) : null}
        {target.type === "dir" ? (
          <ProjectMenuItem disabled={!canPaste} onSelect={() => onPaste(target)}><ClipboardPaste />{t("project.browserPasteEntry")}</ProjectMenuItem>
        ) : null}
        {!isRoot ? <ProjectMenuItem onSelect={() => onRename(target)}><Pencil />{t("common.rename")}</ProjectMenuItem> : null}
        <ContextMenuSeparator />
        {onRevealPath ? <ProjectMenuItem onSelect={() => onRevealPath(target)}><FolderOpen />{fileManager.reveal}</ProjectMenuItem> : null}
        {onOpenTerminal ? <ProjectMenuItem onSelect={() => onOpenTerminal(target)}><SquareTerminal />{t("project.browserOpenTerminal")}</ProjectMenuItem> : null}
        <ContextMenuSeparator />
        <ProjectMenuItem onSelect={() => onCopyPath(target)}><Link />{t("project.browserCopyRelativePath")}</ProjectMenuItem>
        <ProjectMenuItem onSelect={() => onCopyAbsolutePath(target)}><FileText />{t("project.browserCopyAbsolutePath")}</ProjectMenuItem>
        {!isRoot ? (
          <>
            <ContextMenuSeparator />
            <ProjectMenuItem variant="destructive" onSelect={() => onDelete(target)}><Trash2 />{t("common.delete")}</ProjectMenuItem>
          </>
        ) : null}
      </ProjectMenuContent>
    </ContextMenu>
  );
}

export function ProjectTabContextMenu({
  children,
  tab,
  onClose,
  onCloseOthers,
  onCloseRight,
  onReveal,
}: {
  children: ReactNode;
  tab: ProjectTab;
  onClose: (tab: ProjectTab) => void;
  onCloseOthers: (tab: ProjectTab) => void;
  onCloseRight: (tab: ProjectTab) => void;
  onReveal: (tab: ProjectTab) => void;
}) {
  const { t } = useI18n();
  const revealAfterClose = useRef(false);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ProjectMenuContent onCloseAutoFocus={(event) => {
        if (!revealAfterClose.current) return;
        revealAfterClose.current = false;
        // Hand focus to the tree after the menu releases its focus scope.
        event.preventDefault();
        onReveal(tab);
      }}>
        <ProjectMenuItem onSelect={() => onClose(tab)}>{t("project.browserCloseTab")}</ProjectMenuItem>
        <ProjectMenuItem onSelect={() => onCloseOthers(tab)}>{t("project.browserCloseOthers")}</ProjectMenuItem>
        <ProjectMenuItem onSelect={() => onCloseRight(tab)}>{t("project.browserCloseRight")}</ProjectMenuItem>
        {tab.rootID !== UNTITLED_ROOT && tab.rootID !== DROPPED_ROOT && <>
          <ContextMenuSeparator />
          <ProjectMenuItem onSelect={() => { revealAfterClose.current = true; }}><LocateFixed />{t("project.browserRevealInTree")}</ProjectMenuItem>
        </>}
      </ProjectMenuContent>
    </ContextMenu>
  );
}

export function ProjectVirtualTabContextMenu({
  children,
  onClose,
  onCloseOthers,
  onCloseRight,
}: {
  children: ReactNode;
  onClose: () => void;
  onCloseOthers: () => void;
  onCloseRight: () => void;
}) {
  const { t } = useI18n();
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ProjectMenuContent>
        <ProjectMenuItem onSelect={onClose}>{t("project.browserCloseTab")}</ProjectMenuItem>
        <ProjectMenuItem onSelect={onCloseOthers}>{t("project.browserCloseOthers")}</ProjectMenuItem>
        <ProjectMenuItem onSelect={onCloseRight}>{t("project.browserCloseRight")}</ProjectMenuItem>
      </ProjectMenuContent>
    </ContextMenu>
  );
}
