import { BoundAgentIcons } from "@/components/session-rail/BoundAgentIcons";
import { ExternalAgentsDialog } from "@/components/session-rail/ExternalAgentsDialog";
import { AssistantTaskSourceBadge } from "@/components/assistant/AssistantTaskSourceBadge";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { listProjects, type Session } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { Ellipsis, FolderClosed } from "@/components/icons";
import { AppDropdownMenuContent as DropdownMenuContent } from "@/components/AppMenu";
import { SessionMenuActions, useSessionMenuGroups, type SessionMenuActionID } from "@/components/SessionMenuActions";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SessionModeIcon } from "@/components/SessionModeIcon";
import { ComputerAppGrantsDialog } from "@/components/session-rail/ComputerAppGrantsDialog";
import { CommandApprovalsDialog } from "@/components/session-rail/CommandApprovalsDialog";
import { SessionDirectoriesDialog } from "@/components/session-rail/SessionDirectoriesDialog";
import { SessionProjectPickerDialog } from "@/components/session-rail/SessionProjectPickerDialog";
import { isSessionTurnRunning } from "@/components/session-rail/activity";
import { ShellActionButton } from "@/components/ShellActionButton";
import { nextSessionPinnedOrder, useSessionMetadata } from "@/hooks/useSessionMetadata";
import { useSessionPlacement, useIsSessionPlacementPending } from "@/hooks/useSessionPlacement";
import { useArchiveSession, useIsSessionArchiving } from "@/hooks/useArchiveSession";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { hasAPIAuthentication } from "@/state/apiTransport";
import { useOverlayStore } from "@/state/overlayStore";
import type { AppSearch } from "@/lib/route";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";

export function useHeaderProject(token: string, projectID?: string) {
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects(),
    queryFn: () => listProjects(token),
    enabled: hasAPIAuthentication(token) && Boolean(projectID),
  });
  const headerProjectName = projectsQuery.data?.projects.find(
    (project) => project.id === projectID,
  )?.name;
  return headerProjectName;
}

export function useOpenHeaderProject() {
  const navigate = useNavigate({ from: "/" });
  const openProjects = useCallback(() => {
    void navigate({
      to: "/",
      search: (previous) => {
        const next = { ...(previous as AppSearch), view: "projects" as const };
        delete next.session;
        delete next.split;
        delete next.draft;
        delete next.project;
        return next;
      },
    });
  }, [navigate]);

  return openProjects;
}

export function SessionHeaderTitle({ session, token, onSearch, sessionPicker }: {
  session: Session; token: string; onSearch: () => void; sessionPicker?: ReactNode;
}) {
  const projectName = useHeaderProject(token, session.projectID);
  const openProject = useOpenHeaderProject();
  const archivePending = useIsSessionArchiving(session.id);
  const archiveMutation = useArchiveSession(token);

  return <HeaderSessionTitle key={session.id} session={session} token={token} projectName={projectName}
    archivePending={archivePending}
    onArchive={() => archiveMutation.mutate(session.id)} onOpenProject={openProject}
    onSearch={onSearch} sessionPicker={sessionPicker} />;
}

function HeaderSessionTitle({
  session,
  token,
  projectName,
  archivePending,
  onArchive,
  onOpenProject,
  onSearch,
  sessionPicker,
}: {
  session: Session;
  token: string;
  projectName?: string;
  archivePending: boolean;
  onArchive: () => void;
  onOpenProject: () => void;
  onSearch: () => void;
  sessionPicker?: ReactNode;
}) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState<"move-project" | "directories" | "command-approvals" | "app-grants" | "external-agents" | null>(null);
  const [draft, setDraft] = useState(session.title);
  const [localTitle, setLocalTitle] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuActionRef = useRef<SessionMenuActionID | null>(null);
  const savingRef = useRef(false);
  const queryClient = useQueryClient();
  const projects = useQuery({
    queryKey: queryKeys.projects(),
    queryFn: () => listProjects(token),
    enabled: capabilities.sessionManagement && hasAPIAuthentication(token),
  }).data?.projects ?? [];
  const metadata = useSessionMetadata(token);
  const renamePending = metadata.isPending && "title" in metadata.variables;
  const placement = useSessionPlacement(token);
  const projectChangePending = useIsSessionPlacementPending(session.id);
  const running = useOverlayStore(state => isSessionTurnRunning(session, state.runningTurns, state.turnPhases));
  const groups = useSessionMenuGroups({
    session, surface: "toolbar", hasProjects: projects.length > 0, running, projectChangePending, archivePending,
  });
  const rawTitle = localTitle ?? session.title;
  const displayTitle = rawTitle || t("session.untitled");
  const titleControlClassName = "h-8 min-w-0 rounded-md border px-1 py-0 text-sm font-medium leading-6";

  useEffect(() => {
    if (!editing) {
      setDraft(rawTitle);
    }
  }, [editing, rawTitle]);

  useEffect(() => {
    if (localTitle !== null && session.title === localTitle) {
      setLocalTitle(null);
    }
  }, [localTitle, session.title]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!editing || renamePending || !input) {
      return;
    }
    input.focus();
    input.select();
    // 全选长标题时保持显示开头，避免浏览器把输入框滚到末尾。
    input.scrollLeft = 0;
  }, [editing, renamePending]);

  function startEditing() {
    setDraft(rawTitle);
    setEditing(true);
  }

  function changeProject(projectID: string) {
    return placement.mutateAsync({ id: session.id, projectID }).then(() => undefined);
  }

  function runMenuAction(id: SessionMenuActionID) {
    switch (id) {
      case "search": onSearch(); break;
      case "rename": startEditing(); break;
      case "toggle-pin": {
        const sessions = queryClient.getQueryData<{ sessions: Session[] }>(queryKeys.sessions())?.sessions ?? [];
        const pinned = !session.pinned;
        metadata.mutate({ id: session.id, pinned, pinnedOrder: pinned ? nextSessionPinnedOrder(sessions, session.id) : 0 });
        break;
      }
      case "remove-project": void changeProject("").catch(() => undefined); break;
      case "archive": onArchive(); break;
      case "move-project":
      case "directories":
      case "command-approvals":
      case "external-agents":
      case "app-grants": setDialog(id); break;
    }
  }

  const closeDialog = () => setDialog(null);

  async function save() {
    if (savingRef.current) return;
    const nextTitle = draft.trim();
    if (!nextTitle) { cancel(); return; }
    if (nextTitle !== rawTitle) {
      savingRef.current = true;
      try {
        await metadata.mutateAsync({ id: session.id, title: nextTitle });
        setLocalTitle(nextTitle);
      } catch {
        // useSessionMetadata reports the failure; preserve the text for retry.
        return;
      } finally { savingRef.current = false; }
    }
    setEditing(false);
  }

  function cancel() {
    if (savingRef.current) return;
    setDraft(rawTitle);
    setEditing(false);
  }

  return (
    <div className="no-drag-region relative z-30 inline-flex h-8 min-w-0 max-w-full items-center gap-1 overflow-visible">
      {projectName ? (
        <HeaderProjectLink name={projectName} onClick={onOpenProject} />
      ) : (
        <HeaderLeadingIcon label={t(`mode.${session.activeMode}`)}>
          <SessionModeIcon mode={session.activeMode} />
        </HeaderLeadingIcon>
      )}
      <div className="relative grid -ml-[calc(0.25rem+1px)] min-w-0 max-w-full shrink">
        {/* 同一份文本尺寸决定两种状态的边界，避免切换时重新测量、偏移或改变字重。 */}
        <span aria-hidden="true" className={cn(titleControlClassName, "invisible overflow-hidden whitespace-pre border-transparent")}>
          {editing ? draft || t("session.untitled") : displayTitle}
        </span>
        {editing ? (
          <Input
            ref={inputRef}
            aria-label={t("session.rename")}
            className={cn(titleControlClassName, "pudding-title-edit-input absolute inset-0 w-full appearance-none border-input shadow-xs ring-0 caret-foreground focus-visible:ring-0")}
            readOnly={renamePending}
            placeholder={t("session.untitled")}
            value={draft}
            onBlur={save}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.blur();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                cancel();
              }
            }}
          />
        ) : !capabilities.sessionManagement ? (
          <span className={cn(titleControlClassName, "absolute inset-0 flex items-center border-transparent")} title={displayTitle}>
            <span data-session-title className="min-w-0 truncate">{displayTitle}</span>
          </span>
        ) : (
          <ShellActionButton
            aria-label={t("session.rename")}
            className={cn(titleControlClassName, "absolute inset-0 w-full cursor-default justify-start border-transparent text-left active:not-aria-[haspopup]:translate-y-0")}
            size="sm"
            onDoubleClick={startEditing}
          >
            <span data-session-title className="min-w-0 truncate">{displayTitle}</span>
          </ShellActionButton>
        )}
      </div>
      {!editing && <BoundAgentIcons sessionID={session.id} token={token} onOpen={() => setDialog("external-agents")} />}
      {session.assistantSessionID && <AssistantTaskSourceBadge />}
      {sessionPicker}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <ShellActionButton
            data-toolbar-session-menu={session.id}
            aria-label={t("session.actions")}
            className={cn("pudding-toolbar-icon-button", editing && "invisible")}
            size="icon-sm"
            tabIndex={-1}
          >
            <Ellipsis />
          </ShellActionButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-max min-w-48 max-w-[var(--radix-dropdown-menu-content-available-width)]"
          onCloseAutoFocus={(event) => {
            const id = menuActionRef.current;
            menuActionRef.current = null;
            if (!id) return;
            if (id !== "toggle-pin" && id !== "remove-project") event.preventDefault();
            runMenuAction(id);
          }}
        >
          <SessionMenuActions sessionID={session.id} groups={groups} onSelect={id => { menuActionRef.current = id; }} />
        </DropdownMenuContent>
      </DropdownMenu>
      {capabilities.sessionManagement && dialog === "move-project" && <SessionProjectPickerDialog
        open pending={projectChangePending || running} projects={projects} session={session}
        onOpenChange={open => { if (!open) closeDialog(); }}
        onSelect={changeProject}
      />}
      {capabilities.configuration && capabilities.sessionManagement && <>
        {dialog === "directories" && <SessionDirectoriesDialog token={token} sessionID={session.id} onClose={closeDialog} />}
        {dialog === "command-approvals" && <CommandApprovalsDialog token={token} sessionID={session.id} onClose={closeDialog} />}
        {dialog === "external-agents" && <ExternalAgentsDialog token={token} sessionID={session.id} onClose={closeDialog} />}
        {dialog === "app-grants" && <ComputerAppGrantsDialog token={token} sessionID={session.id} onClose={closeDialog} />}
      </>}
    </div>
  );
}

export function HeaderProjectLink({ name, onClick }: { name: string; onClick: () => void }) {
  const capabilities = useClientCapabilities();
  return (
    <span className="flex min-w-0 max-w-64 shrink items-center gap-1 font-medium">
      <HeaderLeadingIcon label={name}>
        <FolderClosed aria-hidden="true" />
      </HeaderLeadingIcon>
      {capabilities.configuration ? <ShellActionButton
        className="pudding-chat-project-detail no-drag-region pointer-events-auto -ml-[calc(0.25rem+1px)] h-(--toolbar-icon-button-size) min-w-0 max-w-full shrink truncate rounded-md px-1 text-sm"
        size="sm"
        onClick={onClick}
      >
        {name}
      </ShellActionButton> : <span className="pudding-chat-project-detail min-w-0 truncate">{name}</span>}
      <span className="pudding-chat-project-detail mr-[calc(0.25rem+1px)] shrink-0 text-muted-foreground">/</span>
    </span>
  );
}

function HeaderLeadingIcon({ children, label }: { children: React.ReactNode; label?: string }) {
  return (
    <span
      aria-label={label}
      className="pudding-chrome-icon no-drag-region pointer-events-auto flex h-(--toolbar-icon-button-size) w-(--toolbar-icon-button-size) shrink-0 items-center justify-center"
      role={label ? "img" : undefined}
    >
      {children}
    </span>
  );
}
