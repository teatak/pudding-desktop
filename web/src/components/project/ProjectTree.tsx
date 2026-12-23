import { useQueries } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronRight, File } from "@/components/icons";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type {
  ProjectBrowserRoot,
  ProjectGitStatusFile,
  ProjectTreeEntry,
} from "@/api/client";
import { Spinner } from "@/components/Spinner";
import { useI18n } from "@/i18n";
import {
  dataTransferHasProjectEntry,
  readProjectEntryDrag,
  writeProjectReferenceDrag,
} from "@/lib/projectReferences";
import { cn } from "@/lib/utils";

import { nameSchema } from "./ProjectDialogs";
import { ProjectEntryContextMenu } from "./ProjectContextMenu";
import { ProjectFileTypeIcon } from "./ProjectFileTypeIcon";
import { projectGitFileKey, projectGitStatusLabel, projectGitStatusTone } from "./git/gitStatus";
import { projectBrowserError } from "./projectErrors";
import { projectAbsolutePath, projectParentPath } from "./projectPaths";
import { projectTreeFolderLabelInset, projectTreeGuideInset, projectTreeNodeInset } from "./projectTreeLayout";
import { projectDirectoryQuery, projectTreeDirectories, projectTreeRows, singleChildDirectory } from "./projectTreeRows";
import type { ProjectEntryTarget, ProjectSelection, ProjectTreeReveal } from "./types";

type TreeRevealProps = {
  reveal?: ProjectTreeReveal;
  onRevealed: (request: ProjectTreeReveal) => void;
};

type TreeActions = {
  canPaste: boolean;
  onCopyAbsolutePath: (target: ProjectEntryTarget) => void;
  onCopyEntry: (target: ProjectEntryTarget) => void;
  onCopyPath: (target: ProjectEntryTarget) => void;
  onCreate: (target: ProjectEntryTarget, type: "dir" | "file") => void;
  onCutEntry: (target: ProjectEntryTarget) => void;
  onDelete: (target: ProjectEntryTarget) => void;
  onDuplicate: (target: ProjectEntryTarget) => void;
  onMove: (source: ProjectEntryTarget, destination: ProjectEntryTarget) => void;
  onOpenTerminal?: (target: ProjectEntryTarget) => void;
  onPaste: (target: ProjectEntryTarget) => void;
  onReference: (target: ProjectEntryTarget) => void;
  onRename: (target: ProjectEntryTarget) => void;
  onRevealPath?: (target: ProjectEntryTarget) => void;
};

export function ProjectTree({
  active,
  expandedKeys,
  loading,
  gitStatuses,
  roots,
  reveal,
  selected,
  sessionID,
  token,
  error,
  onOpenPinned,
  onOpenPreview,
  onToggle,
  onRevealed,
  newFile,
  ...actions
}: TreeActions & TreeRevealProps & {
  newFile?: { target: ProjectEntryTarget; pending: boolean; cancel: () => void; submit: (name: string) => void };
  active: boolean;
  error?: unknown;
  expandedKeys: string[];
  gitStatuses?: ReadonlyMap<string, ProjectGitStatusFile>;
  loading: boolean;
  roots: ProjectBrowserRoot[];
  selected?: ProjectSelection;
  sessionID: string;
  token: string;
  onOpenPinned: (selection: ProjectSelection) => void;
  onOpenPreview: (selection: ProjectSelection) => void;
  onToggle: (rootID: string, path: string) => void;
}) {
  const { t } = useI18n();
  const expandedKeySet = useMemo(() => new Set(expandedKeys), [expandedKeys]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const autoExpandingRef = useRef<Set<string>>(new Set());
  const directories = useMemo(() => projectTreeDirectories(roots, expandedKeySet), [roots, expandedKeySet]);
  // Keep expanded-directory queries above the virtual rows: scrolling a row out
  // of view must not stop watching its children or discard their loading state.
  const queries = useQueries({
    queries: directories.map(({ root, path }) => ({
      ...projectDirectoryQuery(token, sessionID, root.id, path),
      enabled: active,
    })),
  });
  const listings = useMemo(
    () =>
      new Map(directories.map(({ root, path }, index) => [
        `${root.id}:${path}`, { data: queries[index].data, error: queries[index].error },
      ])),
    [directories, queries],
  );
  const handleToggle = useCallback(
    (rootID: string, path: string) => {
      const key = `${rootID}:${path}`;
      if (path !== "." && !expandedKeySet.has(key)) {
        autoExpandingRef.current.add(key);
      } else {
        autoExpandingRef.current.delete(key);
      }
      onToggle(rootID, path);
    },
    [expandedKeySet, onToggle],
  );
  useEffect(() => {
    if (autoExpandingRef.current.size === 0) return;
    const toExpand: Array<{ rootID: string; path: string }> = [];
    for (const key of Array.from(autoExpandingRef.current)) {
      if (!expandedKeySet.has(key)) {
        autoExpandingRef.current.delete(key);
        continue;
      }
      const listing = listings.get(key);
      if (!listing || (!listing.data && !listing.error)) continue;
      autoExpandingRef.current.delete(key);
      const onlyChild = singleChildDirectory(listing);
      if (!onlyChild) continue;
      const sep = key.indexOf(":");
      if (sep < 0) continue;
      const rootID = key.slice(0, sep);
      const childKey = `${rootID}:${onlyChild.path}`;
      if (!expandedKeySet.has(childKey)) {
        autoExpandingRef.current.add(childKey);
        toExpand.push({ rootID, path: onlyChild.path });
      }
    }
    for (const item of toExpand) {
      onToggle(item.rootID, item.path);
    }
  }, [expandedKeySet, listings, onToggle]);
  const creatingUnder = newFile && `${newFile.target.rootID}:${newFile.target.path}`;
  const rows = projectTreeRows(roots, expandedKeySet, listings, creatingUnder);
  const parentIndex = creatingUnder ? rows.findIndex(row => row.kind === "entry" && row.key === creatingUnder) : -1;
  const inputIndex = parentIndex < 0 ? -1 : parentIndex + 1;
  if (inputIndex >= 0) {
    const parent = rows[parentIndex];
    rows.splice(inputIndex, 0, { kind: "newFile", key: parent.key, depth: parent.depth + 1, guides: parent.guides });
  }
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 24,
    getItemKey: (index) => `${rows[index].kind}:${rows[index].key}`,
    overscan: 6,
    useAnimationFrameWithResizeObserver: true,
  });
  useEffect(() => {
    if (inputIndex >= 0) virtualizer.scrollToIndex(inputIndex, { align: "auto" });
  }, [inputIndex, virtualizer]);
  const currentReveal = active && reveal?.sessionID === sessionID ? reveal : undefined;
  const revealIndex = currentReveal
    ? rows.findIndex(row =>
        row.kind === "entry" &&
        row.root.id === currentReveal.rootID &&
        (row.entry.path === currentReveal.path || Boolean(row.compactPaths?.includes(currentReveal.path))),
      )
    : -1;
  useEffect(() => {
    if (revealIndex >= 0) virtualizer.scrollToIndex(revealIndex, { align: "auto" });
  }, [revealIndex, currentReveal, virtualizer]);
  return (
    <div ref={scrollRef} data-project-tree className="min-h-0 flex-1 overflow-auto [contain:strict]">
      {loading ? (
        <ProjectTreeStatus><Spinner />{t("common.loading")}</ProjectTreeStatus>
      ) : error ? (
        <ProjectTreeStatus>{projectBrowserError(error, t)}</ProjectTreeStatus>
      ) : roots.length === 0 ? (
        <ProjectTreeStatus>{t("project.browserEmpty")}</ProjectTreeStatus>
      ) : (
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map(item => {
            const row = rows[item.index];
            if (row.kind === "newFile" && newFile) {
              return (
                <div key={item.key} className="absolute left-0 top-0 flex h-6 w-full items-center gap-1 pr-2"
                  style={{ transform: `translateY(${item.start}px)`, paddingLeft: projectTreeNodeInset(row.depth) }}>
                  <File className="size-4 shrink-0" />
                  <input autoFocus aria-label={t("project.browserEntryName")} readOnly={newFile.pending}
                    className="h-6 min-w-0 flex-1 rounded border border-primary bg-background px-1 text-xs outline-none"
                    onBlur={() => { if (!newFile.pending) newFile.cancel(); }}
                    onKeyDown={event => {
                      event.stopPropagation();
                      if (event.nativeEvent.isComposing || newFile.pending) return;
                      if (event.key === "Escape") newFile.cancel();
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      const result = nameSchema.safeParse({ name: event.currentTarget.value });
                      event.currentTarget.setCustomValidity(result.success ? "" : t("project.browserInvalidName"));
                      if (result.success) newFile.submit(result.data.name);
                      else event.currentTarget.reportValidity();
                    }} />
                </div>
              );
            }
            const rowReveal =
              row.kind === "entry" &&
              currentReveal?.rootID === row.root.id &&
              (currentReveal.path === row.entry.path || Boolean(row.compactPaths?.includes(currentReveal.path)))
                ? currentReveal
                : undefined;
            return (
              <div key={item.key} className="absolute left-0 top-0 h-6 w-full" style={{ transform: `translateY(${item.start}px)` }}>
                {row.guides.map(depth => <span key={depth} aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-foreground/10" style={{ left: projectTreeGuideInset(depth) }} />)}
                {row.kind === "entry" ? row.entry.type === "dir" ? (
                  <ProjectDirectoryNode
                    {...actions}
                    compactPaths={row.compactPaths}
                    depth={row.depth}
                    displayName={row.displayName}
                    expanded={expandedKeySet.has(row.key)}
                    isRoot={row.entry.path === "."}
                    label={row.entry.name}
                    path={row.entry.path}
                    root={row.root}
                    reveal={rowReveal}
                    onToggle={handleToggle}
                    onRevealed={onRevealed}
                  />
                ) : (
                  <ProjectFileNode
                    {...actions}
                    depth={row.depth}
                    entry={row.entry}
                    rootID={row.root.id}
                    rootPath={row.root.path}
                    reveal={rowReveal}
                    selected={selected?.rootID === row.root.id && selected.path === row.entry.path}
                    status={gitStatuses?.get(projectGitFileKey(row.root.id, row.entry.path))}
                    onOpenPinned={() => onOpenPinned({ rootID: row.root.id, path: row.entry.path })}
                    onOpenPreview={() => onOpenPreview({ rootID: row.root.id, path: row.entry.path })}
                    onRevealed={onRevealed}
                  />
                ) : (
                  <div className={cn("h-6 truncate pr-3 text-[11px] leading-6", row.kind === "error" ? "text-destructive" : "text-warning")} style={{ paddingLeft: projectTreeFolderLabelInset(row.depth) }}>
                    {row.kind === "error" ? projectBrowserError(row.error, t) : t("project.browserTreeTruncated")}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ProjectDirectoryNode({
  compactPaths,
  depth,
  displayName,
  expanded,
  isRoot,
  label,
  path,
  root,
  reveal,
  onToggle,
  onRevealed,
  ...actions
}: TreeActions & TreeRevealProps & {
  compactPaths?: string[];
  depth: number;
  displayName?: string;
  expanded: boolean;
  isRoot: boolean;
  label: string;
  path: string;
  root: ProjectBrowserRoot;
  onToggle: (rootID: string, path: string) => void;
}) {
  const { t } = useI18n();
  const directoryRef = useRef<HTMLButtonElement>(null);
  const sources = root.sources?.filter(source => !root.temporary || source !== "scratch") ?? [];
  useEffect(() => {
    if (!reveal || reveal.rootID !== root.id) return;
    if (reveal.path !== path && !compactPaths?.includes(reveal.path)) return;
    directoryRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    directoryRef.current?.focus({ preventScroll: true });
    if (!expanded) onToggle(root.id, path);
    onRevealed(reveal);
  }, [reveal, root.id, path, compactPaths, expanded, onToggle, onRevealed]);
  const [dropActive, setDropActive] = useState(false);
  const target: ProjectEntryTarget = { rootID: root.id, path, name: label, type: "dir" };
  const visibleLabel = displayName || label;
  const compactSegments = displayName ? displayName.split("/") : null;
  return (
    <ProjectEntryContextMenu {...actions} isRoot={isRoot} target={target}>
        <button
          ref={directoryRef}
          data-project-directory-path={projectAbsolutePath(root.path, path)}
          className={cn(
            "flex h-6 w-full min-w-0 items-center gap-1 pr-2 text-left text-xs hover:bg-(--interactive-hover) hover:text-accent-foreground",
            label.startsWith(".") && "text-muted-foreground",
            dropActive && "bg-info/10 text-foreground ring-1 ring-inset ring-info/40",
          )}
          style={{ paddingLeft: projectTreeNodeInset(depth) }}

          draggable
          type="button"
          onClick={() => onToggle(root.id, path)}
          onDragStart={(event) => writeProjectReferenceDrag(event.dataTransfer, {
            name: target.name,
            path: target.path,
            sourcePath: projectAbsolutePath(root.path, target.path),
            rootID: target.rootID,
            kind: "dir",
          })}
          onDragEnd={() => setDropActive(false)}
          onDragEnter={(event) => {
            if (dataTransferHasProjectEntry(event.dataTransfer)) setDropActive(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropActive(false);
          }}
          onDragOver={(event) => {
            if (!dataTransferHasProjectEntry(event.dataTransfer)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropActive(true);
          }}
          onDrop={(event) => {
            const source = readProjectEntryDrag(event.dataTransfer);
            setDropActive(false);
            if (!source) return;
            event.preventDefault();
            event.stopPropagation();
            const sourceTarget: ProjectEntryTarget = {
              name: source.name,
              path: source.path,
              rootID: source.rootID,
              type: source.kind,
            };
            if (canMoveProjectEntry(sourceTarget, target)) actions.onMove(sourceTarget, target);
          }}
        >
          <span className="inline-flex size-4 shrink-0 items-center justify-center">
            <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
          </span>
          <span className={cn("min-w-0 flex-1 truncate", isRoot && "font-medium")} title={displayName}>
            {compactSegments
              ? compactSegments.map((segment, index) => (
                  <Fragment key={`${index}:${segment}`}>
                    {index > 0 ? <span className="text-muted-foreground/55">/</span> : null}
                    <span>{segment}</span>
                  </Fragment>
                ))
              : visibleLabel}
          </span>
          {isRoot && sources.length ? <span className="max-w-1/2 truncate text-[10px] font-normal text-muted-foreground">{sources.map(source => t(`project.directorySource.${source}`)).join(" · ")}</span> : null}
        </button>
    </ProjectEntryContextMenu>
  );
}

function ProjectFileNode({
  depth,
  entry,
  rootID,
  rootPath,
  reveal,
  selected,
  status,
  onOpenPinned,
  onOpenPreview,
  onRevealed,
  ...actions
}: TreeActions & TreeRevealProps & {
  depth: number;
  entry: ProjectTreeEntry;
  rootID: string;
  rootPath: string;
  selected: boolean;
  status?: ProjectGitStatusFile;
  onOpenPinned: () => void;
  onOpenPreview: () => void;
}) {
  const [dropActive, setDropActive] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!reveal || !buttonRef.current) return;
    // Nested directory queries mount this row only after its ancestors load.
    buttonRef.current.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!reveal.scrollOnly) buttonRef.current.focus({ preventScroll: true });
    onRevealed(reveal);
  }, [reveal, onRevealed]);
  const disabled = entry.type !== "file";
  const target: ProjectEntryTarget = { rootID, path: entry.path, name: entry.name, type: "file" };
  const destination: ProjectEntryTarget = {
    rootID,
    path: projectParentPath(entry.path),
    name: projectParentPath(entry.path),
    type: "dir",
  };
  const button = (
    <button
      ref={buttonRef}
      aria-current={selected ? "page" : undefined}
      className={cn(
        "flex h-6 w-full min-w-0 select-none items-center gap-1 pr-2 text-left text-xs hover:bg-(--interactive-hover) hover:text-accent-foreground focus:outline-1 focus:-outline-offset-1 focus:outline-ring aria-[current=page]:bg-(--interactive-selected) aria-[current=page]:text-accent-foreground",
        disabled && "cursor-default text-muted-foreground/60 hover:bg-transparent",
        dropActive && "bg-info/10 text-foreground ring-1 ring-inset ring-info/40",
      )}
      disabled={disabled}
      draggable={!disabled}
      style={{ paddingLeft: projectTreeNodeInset(depth) }}

      type="button"
      onClick={onOpenPreview}
      onDoubleClick={onOpenPinned}
      onDragStart={(event) => {
        if (!disabled) {
          writeProjectReferenceDrag(event.dataTransfer, {
            name: target.name,
            path: target.path,
            sourcePath: projectAbsolutePath(rootPath, target.path),
            rootID: target.rootID,
            kind: "file",
          });
        }
      }}
      onDragEnd={() => setDropActive(false)}
      onDragEnter={(event) => {
        if (dataTransferHasProjectEntry(event.dataTransfer)) setDropActive(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropActive(false);
      }}
      onDragOver={(event) => {
        if (!dataTransferHasProjectEntry(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setDropActive(true);
      }}
      onDrop={(event) => {
        const source = readProjectEntryDrag(event.dataTransfer);
        setDropActive(false);
        if (!source) return;
        event.preventDefault();
        event.stopPropagation();
        const sourceTarget: ProjectEntryTarget = {
          name: source.name,
          path: source.path,
          rootID: source.rootID,
          type: source.kind,
        };
        if (canMoveProjectEntry(sourceTarget, destination)) actions.onMove(sourceTarget, destination);
      }}
    >
      {entry.type === "file" ? <ProjectFileTypeIcon path={entry.path} /> : <File className="size-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
      {status ? (
        <span className={cn("w-3 shrink-0 text-center font-mono text-[11px] font-semibold", projectGitStatusTone(status))}>
          {projectGitStatusLabel(status, status.worktreeStatus === ".")}
        </span>
      ) : null}
    </button>
  );
  if (disabled) {
    return button;
  }
  return <ProjectEntryContextMenu {...actions} target={target}>{button}</ProjectEntryContextMenu>;
}

function ProjectTreeStatus({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-2 px-3 py-4 text-xs text-muted-foreground">{children}</div>;
}

function canMoveProjectEntry(source: ProjectEntryTarget, destination: ProjectEntryTarget) {
  if (destination.type !== "dir" || source.path === ".") return false;
  if (source.rootID !== destination.rootID) return true;
  if (source.path === destination.path) return false;
  if (projectParentPath(source.path) === destination.path) return false;
  return source.type !== "dir" || !destination.path.startsWith(`${source.path}/`);
}
