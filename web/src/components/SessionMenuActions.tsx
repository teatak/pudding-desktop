import { Fragment, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { listExternalAgents, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { useToken } from "@/state/tokenStore";
import {
  AppContextMenuItem,
  AppContextMenuSeparator,
  AppDropdownMenuItem,
  AppDropdownMenuSeparator,
} from "@/components/AppMenu";
import { Archive, Cable, FolderCog, FolderInput, FolderMinus, KeyRound, Pin, Rows2, Search, ShieldCheck, SquarePen, Trash2 } from "@/components/icons";
import { desktopBridge } from "@/lib/desktopBridge";
import { useI18n } from "@/i18n";
import { useClientCapabilities } from "@/lib/clientCapabilities";

export type SessionMenuActionID =
  | "search" | "open-split" | "rename" | "toggle-pin" | "move-project" | "remove-project"
  | "external-agents" | "directories" | "command-approvals" | "app-grants" | "archive" | "delete-assistant";

type SessionMenuAction = {
  id: SessionMenuActionID;
  label: string;
  icon: ComponentType<{ className?: string }>;
  disabled?: boolean;
  title?: string;
};

export function useSessionMenuGroups({ session, surface, running, hasProjects, projectChangePending, archivePending }: {
  session: Session;
  surface: "sidebar" | "toolbar";
  running: boolean;
  hasProjects: boolean;
  projectChangePending: boolean;
  archivePending: boolean;
}): SessionMenuAction[][] {
  const { t } = useI18n();
  const { configuration, sessionManagement } = useClientCapabilities();
  const projectDisabled = running || projectChangePending;
  const projectDisabledHint = running ? t("session.projectChangeRunning") : undefined;

  return [
    surface === "toolbar"
      ? [{ id: "search", label: t("conversationSearch.open"), icon: Search }]
      : sessionManagement ? [{ id: "open-split", label: t("session.openSplit"), icon: Rows2 }] : [],
    sessionManagement ? [
      { id: "rename", label: t("session.rename"), icon: SquarePen },
      { id: "toggle-pin", label: t(session.pinned ? "session.unpin" : "session.pin"), icon: Pin },
    ] : [],
    sessionManagement ? [
      {
        id: "move-project",
        label: t(session.projectID ? "session.moveToProject" : "session.addToProject"),
        icon: FolderInput,
        disabled: projectDisabled || !hasProjects,
        title: projectDisabledHint,
      },
      ...(session.projectID ? [{
        id: "remove-project" as const, label: t("session.removeFromProject"), icon: FolderMinus,
        disabled: projectDisabled, title: projectDisabledHint,
      }] : []),
      ...(configuration ? [{ id: "directories" as const, label: t("project.manageDirectories"), icon: FolderCog }] : []),
    ] : [],
    sessionManagement && configuration ? permissionActions(t) : [],
    sessionManagement ? [{ id: "archive", label: t("session.archive"), icon: Archive, disabled: archivePending }] : [],
  ];
}

export function useAssistantMenuGroups({ hasSession, canDelete, canSearch }: {
  hasSession: boolean;
  canDelete: boolean;
  canSearch: boolean;
}): SessionMenuAction[][] {
  const { t } = useI18n();
  const { configuration, sessionManagement } = useClientCapabilities();
  const available = configuration && sessionManagement;
  return [
    canSearch ? [{ id: "search", label: t("conversationSearch.open"), icon: Search, disabled: !hasSession }] : [],
    available ? [{ id: "directories", label: t("project.manageDirectories"), icon: FolderCog, disabled: !hasSession }] : [],
    available ? permissionActions(t, !hasSession) : [],
    sessionManagement && canDelete ? [{ id: "delete-assistant", label: t("assistant.delete"), icon: Trash2 }] : [],
  ];
}

function permissionActions(t: ReturnType<typeof useI18n>["t"], disabled?: boolean): SessionMenuAction[] {
  return [
    ...(desktopBridge()?.widgetMCP?.config ? [{ id: "external-agents" as const, label: t("agent.connect"), icon: Cable, disabled }] : []),
    { id: "command-approvals", label: t("commandApproval.title"), icon: KeyRound, disabled },
    { id: "app-grants", label: t("appGrant.title"), icon: ShieldCheck, disabled },
  ];
}

function AgentMenuLabel({ sessionID }: { sessionID: string }) {
  const { t } = useI18n();
  const token = useToken();
  const { data } = useQuery({ queryKey: queryKeys.externalAgents(sessionID), queryFn: () => listExternalAgents(token, sessionID), networkMode: "always" });
  return t(data?.bindings.length ? "agent.manage" : "agent.connect");
}

export function SessionMenuActions({ groups, sessionID, context = false, onSelect }: {
  sessionID?: string;
  groups: SessionMenuAction[][];
  context?: boolean;
  onSelect: (id: SessionMenuActionID) => void;
}) {
  const Item = context ? AppContextMenuItem : AppDropdownMenuItem;
  const Separator = context ? AppContextMenuSeparator : AppDropdownMenuSeparator;
  return groups.filter(group => group.length > 0).map((group, index) => (
    <Fragment key={group[0].id}>
      {index > 0 && <Separator />}
      {group.map(({ id, label, icon: Icon, disabled, title }) => (
        <Item
          key={id}
          data-session-menu-action={id}
          disabled={disabled}
          title={title}
          variant={id === "delete-assistant" ? "destructive" : "default"}
          onSelect={() => onSelect(id)}
        >
          <Icon />
          {id === "external-agents" && sessionID ? <AgentMenuLabel sessionID={sessionID} /> : label}
        </Item>
      ))}
    </Fragment>
  ));
}
