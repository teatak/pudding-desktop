import { arrayMove } from "@dnd-kit/sortable";
import { FolderClosed, ListCollapse, X } from "@/components/icons";
import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useHorizontalScrollMask } from "@/hooks/useHorizontalScrollMask";
import { useActiveTabVisibility } from "./useActiveTabVisibility";
import { useI18n } from "@/i18n";
import { SortableTab, SortableTabList } from "./SortableTabList";
import { mergeWorkspaceTabOrder, openWorkspaceView, openWorkspaceTab, setWorkspaceTabOrder, useWorkspaceActiveTab, useWorkspaceTabOrder, type WorkspaceTopTabKey, type WorkspaceContentTabKey, type WorkspaceTabKey } from "@/state/workspaceStore";
import { AppContextMenuContent, AppContextMenuItem, AppContextMenuSeparator } from "@/components/AppMenu";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";

export type WorkspaceContentTab = { id: WorkspaceTopTabKey; title: string; icon: ReactNode; kind: "project" | "browser" | "studio" | "child" | "task"; closing?: boolean };
export function WorkspaceContentTabs({ sessionID, tabs, trailingAction, actions, className, closing = false, onClose }: { sessionID: string; actions?: ReactNode; className?: string; tabs: WorkspaceContentTab[]; trailingAction?: ReactNode; closing?: boolean; onClose: (ids: WorkspaceTabKey[]) => void }) {
  const { t } = useI18n();
  const activeID = useWorkspaceActiveTab(sessionID);
  const scrollRef = useRef<HTMLDivElement>(null);
  const order = useWorkspaceTabOrder(sessionID);

  const dynamicTabs = tabs.filter((tab): tab is WorkspaceContentTab & { id: WorkspaceContentTabKey } => tab.id !== "project");
  const byID = new Map(dynamicTabs.map((tab) => [tab.id, tab]));
  const ids = mergeWorkspaceTabOrder(order, dynamicTabs.map((tab) => tab.id));
  useActiveTabVisibility(scrollRef, activeID, JSON.stringify(ids));
  const maskStyle = useHorizontalScrollMask(scrollRef, JSON.stringify(ids));

  const ordered = ids.map((id) => byID.get(id)!).filter(Boolean);
  const activate = (id: string) => id === "project" ? openWorkspaceView(sessionID, "project") : openWorkspaceTab(sessionID, id as WorkspaceTabKey);
  const moveTab = (activeID: string, overID: string) => {
    const from = ids.indexOf(activeID as WorkspaceContentTabKey), to = ids.indexOf(overID as WorkspaceContentTabKey);
    if (from >= 0 && to >= 0) setWorkspaceTabOrder(sessionID, arrayMove(ids, from, to));
  };
  // The shell owns the titlebar drag band. A second drag rectangle here would
  // cover the sidebar/history controls when focus expands this strip to the left.
  return <div className={cn("pudding-workspace-tab-strip", className)}>
    <SortableTabList ids={ids} onMove={moveTab}>
        <div ref={scrollRef} style={maskStyle} className="pudding-workspace-tabs-scroll no-drag-region flex h-full min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain">
          <div className="flex h-(--workspace-toolbar-tab-h) shrink-0 items-center gap-1">
            <div data-workspace-overview-tab data-workspace-tab-key="library" data-selected={activeID === "library"} className="pudding-workspace-content-tab no-drag-region min-w-0 px-2">
              <button aria-label={t("workspace.app.library")} aria-pressed={activeID === "library"} className="pudding-workspace-tab-select" type="button" onClick={() => openWorkspaceView(sessionID, "library")}><ListCollapse className="size-4 shrink-0" /><span>{t("workspace.app.library")}</span></button>
            </div>
            <div data-workspace-fixed-tab="project" data-workspace-tab-key="project" data-selected={activeID === "project"} className="pudding-workspace-content-tab no-drag-region min-w-0 px-2">
              <button aria-label={t("workspace.app.project")} aria-pressed={activeID === "project"} className="pudding-workspace-tab-select" type="button" onClick={() => openWorkspaceView(sessionID, "project")}><FolderClosed className="size-4 shrink-0" /><span>{t("workspace.app.project")}</span></button>
            </div>
            {ordered.length > 0 ? <div aria-hidden="true" className="ml-0.5 mr-1 h-(--toolbar-divider-height) w-px shrink-0 bg-border/70" /> : null}
          </div>
          {ordered.map((tab, index) => <ContentTab key={tab.id} tab={tab} selected={activeID === tab.id} disabled={closing} sortable={ids.length > 1} onSelect={() => activate(tab.id)} onClose={() => onClose([tab.id])} menu={<AppContextMenuContent>
              <AppContextMenuItem disabled={closing} onSelect={() => onClose([tab.id])}>{t("workspace.closeTab")}</AppContextMenuItem>
              <AppContextMenuItem disabled={closing || ids.length < 2} onSelect={() => onClose(ids.filter((id) => id !== tab.id))}>{t("project.browserCloseOthers")}</AppContextMenuItem>
              <AppContextMenuItem disabled={closing || index === ids.length - 1} onSelect={() => onClose(ids.slice(index + 1))}>{t("project.browserCloseRight")}</AppContextMenuItem>
              <AppContextMenuSeparator />
              <AppContextMenuItem disabled={closing} onSelect={() => onClose(ids)}>{t("workspace.closeAllTabs")}</AppContextMenuItem>
            </AppContextMenuContent>} />)}
        </div>
    </SortableTabList>
    {trailingAction}
    <div className="ml-auto flex h-full shrink-0 items-center gap-(--rail-controls-gap) pl-1">{actions}</div>
  </div>;
}
function ContentTab({ tab, selected, disabled, sortable, onSelect, onClose, menu }: { tab: WorkspaceContentTab; selected: boolean; disabled: boolean; sortable: boolean; onSelect: () => void; onClose: () => void; menu: ReactNode }) {
  const { t } = useI18n();
  return <ContextMenu><ContextMenuTrigger asChild><SortableTab id={tab.id} data-workspace-tab-key={tab.id} selected={selected} disabled={disabled || !sortable} data-closing={tab.closing || undefined} className="no-drag-region w-28 shrink">{(handleProps) => <>
    <button {...handleProps} aria-label={tab.title} aria-pressed={selected} className="pudding-workspace-tab-select" type="button" onClick={onSelect}><span className="flex size-4 shrink-0 items-center justify-center">{tab.icon}</span><span className="pudding-workspace-tab-title min-w-0 flex-1 overflow-hidden whitespace-nowrap">{tab.title}</span></button>
    <button aria-label={`${t("workspace.closeTab")} ${tab.title}`} className="pudding-workspace-tab-close" disabled={disabled || tab.closing} type="button" onClick={(e) => { e.stopPropagation(); onClose(); }}><X className="size-3" /></button>
  </>}</SortableTab></ContextMenuTrigger>{menu}</ContextMenu>;
}
