import { BoundAgentIcons } from "@/components/session-rail/BoundAgentIcons";
import { ExternalAgentsDialog } from "@/components/session-rail/ExternalAgentsDialog";
import { useRef, useState } from "react";
import { type Session } from "@/api/client";
import { Phone } from "lucide-react";
import { useAssistantLive } from "@/state/assistantLiveStore";
import { useCanCall } from "@/lib/clientCapabilities";
import { AppDropdownMenuContent, AppDropdownMenuItem } from "@/components/AppMenu";
import { Ellipsis } from "@/components/icons";
import { SessionMenuActions, useAssistantMenuGroups, type SessionMenuActionID } from "@/components/SessionMenuActions";
import { SessionDirectoriesDialog } from "@/components/session-rail/SessionDirectoriesDialog";
import { ComputerAppGrantsDialog } from "@/components/session-rail/ComputerAppGrantsDialog";
import { ShellActionButton } from "@/components/ShellActionButton";
import { RailItemAction } from "@/components/session-rail/RailPanelLayout";
import { CommandApprovalsDialog } from "@/components/session-rail/CommandApprovalsDialog";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useI18n } from "@/i18n";
import { DeleteAssistantDialog } from "./DeleteAssistantDialog";

export function AssistantActionsMenu({ token, session, assistantSessionID, canDelete = false, surface = "toolbar", onSearch }: {
  token: string;
  session?: Session;
  surface?: "toolbar" | "sidebar";
  assistantSessionID?: string;
  canDelete?: boolean;
  onSearch?: () => void;
}) {
  const { t } = useI18n();
  const canCall = useCanCall();
  const calling = useAssistantLive(s => !!s.call);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<"directories" | "command-approvals" | "app-grants" | "external-agents" | "delete-assistant" | null>(null);
  const actionRef = useRef<SessionMenuActionID | "live" | null>(null);
  const groups = useAssistantMenuGroups({
    hasSession: Boolean(session),
    canSearch: surface === "toolbar" && Boolean(onSearch),
    canDelete,
  });
  const closeDialog = () => setDialog(null);
  if (groups.every(group => group.length === 0)) return null;
  return <>
    {surface === "toolbar" && session && <BoundAgentIcons sessionID={session.id} token={token} onOpen={() => setDialog("external-agents")} />}
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger asChild>
        {surface === "sidebar"
          ? <RailItemAction data-assistant-actions-menu aria-label={t("session.actions")} disabled={!session && !canDelete}><Ellipsis className="size-3.5" /></RailItemAction>
          : <ShellActionButton data-assistant-menu aria-label={t("session.actions")} className="pudding-toolbar-icon-button" size="icon-sm"><Ellipsis /></ShellActionButton>}
      </DropdownMenuTrigger>
      <AppDropdownMenuContent align="start" side="bottom" className="min-w-48" onCloseAutoFocus={event => {
        const id = actionRef.current;
        actionRef.current = null;
        if (!id) return;
        event.preventDefault();
        if (id === "live") useAssistantLive.setState({ setup: { mode: "settings" } });
        else if (id === "search") onSearch?.();
        else if (id === "directories" || id === "command-approvals" || id === "external-agents" || id === "app-grants" || id === "delete-assistant") setDialog(id);
      }}>
        {surface === "toolbar" && canCall && assistantSessionID && !calling &&
          <AppDropdownMenuItem onSelect={() => { actionRef.current = "live"; }}><Phone />{t("live.settings")}</AppDropdownMenuItem>}
        <SessionMenuActions sessionID={session?.id} groups={groups} onSelect={id => { actionRef.current = id; }} />
      </AppDropdownMenuContent>
    </DropdownMenu>
    {session && <>
      {dialog === "directories" && <SessionDirectoriesDialog token={token} sessionID={session.id} onClose={closeDialog} />}
      {dialog === "command-approvals" && <CommandApprovalsDialog token={token} sessionID={session.id} onClose={closeDialog} />}
      {dialog === "external-agents" && <ExternalAgentsDialog token={token} sessionID={session.id} onClose={closeDialog} />}
      {dialog === "app-grants" && <ComputerAppGrantsDialog token={token} sessionID={session.id} onClose={closeDialog} />}
    </>}
    {dialog === "delete-assistant" && canDelete && <DeleteAssistantDialog
      token={token} sessionID={assistantSessionID} open onOpenChange={open => { if (!open) closeDialog(); }}
    />}
  </>;
}
