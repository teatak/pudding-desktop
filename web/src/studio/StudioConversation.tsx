import { StudioConversationSource } from "./StudioConversationContext";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { useAIRequestSession } from "@/hooks/useAIRequestSession";
import { useConversationFind } from "@/hooks/useConversationFind";
import { useClientCapabilities } from "@/lib/clientCapabilities";
import { cn } from "@/lib/utils";
import type { StudioItem } from "@/contracts/studio";
import { SessionHeaderTitle } from "@/components/SessionHeaderTitle";
import { SessionPluginsControl } from "@/components/SessionPluginsControl";
import { useChildSessions } from "@/hooks/useChildSessions";
import { useI18n } from "@/i18n";
import { studioReferenceKey, type StudioReference } from "@/lib/studioReferences";
import { useAIRequestTargetStore } from "@/state/aiRequestTargetStore";
import { subscribeWorkspaceOpen } from "@/state/workspaceStore";
import { useSessionDraftStore, queuedDraftKey } from "@/state/sessionDraftStore";
import { useStudioConversationStore } from "@/state/studioConversationStore";
import { AIRequestSessionPicker } from "@/components/AIRequestSessionPicker";
import { ConversationLoadState } from "@/components/ConversationLoadState";
import { Conversation } from "@/components/Conversation";
import { StudioReferenceCard } from "@/components/StudioReferenceCard";
import { ConversationFrame, ConversationIconButton } from "./ConversationFrame";
import { ShellActionButton } from "@/components/ShellActionButton";
import { AppTooltip } from "@/components/AppTooltip";
import { useConversationSummary } from "./useConversationSummary";
import { createConversationReferenceTransfers, prepareConversationSubmission } from "./conversationReferences";
import "./studioConversation.css";

export type StudioConversationProps = {
  token: string;
  item: { id: string; name: string; kind?: StudioItem["kind"]; sourceSessionID?: string };
  visible: boolean;
  // An editor selection requests expansion; layout itself is kept independently.
  open: boolean;
  setOpen: (open: boolean) => void;
  references: StudioReference[];
  contextKey: string;
  prepare: (instruction: string, references: StudioReference[]) => Promise<{ text: string }>;
  onRemove: (id: string) => void;
  onSent: (ids: string[]) => void;
  registerSession?: (sessionID: string) => () => void;
};

export const StudioConversation = StudioConversationSource;

export function StudioConversationPanel({ token, item, visible, presented = visible, open, setOpen, references, prepare, onRemove, onSent, registerSession, inline = false, headerTarget }: StudioConversationProps & { presented?: boolean; inline?: boolean; headerTarget?: HTMLDivElement | null }) {
  const { t } = useI18n();
  const capabilities = useClientCapabilities();
  const panelID = useId();
  const navigate = useNavigate();
  const resourceKey = "studio:workspace";
  const savedLayout = useStudioConversationStore((state) => state.layout);
  const layout = inline ? { ...savedLayout, mode: "full" as const } : savedLayout;
  const update = useStudioConversationStore.getState().update;
  const panelRef = useRef<HTMLDivElement>(null);
  const transferred = useRef(createConversationReferenceTransfers());
  const source = prepare;
  const request = useAIRequestSession({
    token, resourceKey, resourceName: item.name || t("studio.title"),
  });
  const { destination, targetID, creating } = request;
  const assistantConversation = Boolean(targetID) && targetID === request.assistant.data?.assistant?.sessionID;
  const openConversation = () => void navigate({ to: "/", search: assistantConversation ? { view: "assistant" } : { session: targetID } });
  useEffect(() => {
    if (!presented || !targetID) return;
    return subscribeWorkspaceOpen(sessionID => {
      if (sessionID === targetID) void navigate({ to: "/", search: assistantConversation ? { view: "assistant" } : { session: targetID } });
    });
  }, [presented, targetID, assistantConversation, navigate]);
  const find = useConversationFind("workspace:studio", destination?.id, presented);
  useLayoutEffect(() => {
    if (visible && destination) return registerSession?.(destination.id);
  }, [visible, destination?.id, registerSession]);
  const editingID = useSessionDraftStore((state) => targetID ? state.queueEdits[targetID] : undefined);
  const children = useChildSessions(token, targetID, visible, Boolean(destination?.running));
  const childSessions = children.data?.children || [];
  const summary = useConversationSummary(token, destination, childSessions.map((child) => child.session.id));
  const docked = layout.mode === "docked";
  const focus = () => requestAnimationFrame(() => panelRef.current?.querySelector<HTMLTextAreaElement>("[data-composer-text-input]")?.focus({ preventScroll: true }));

  useEffect(() => {
    if (!open || !presented) return;
    update({
      mode: layout.mode === "full" ? "full" : "compact",
      expanded: layout.mode === "full" ? "full" : "compact",
    });
    setOpen(false);
    focus();
  }, [open, presented, layout.mode, setOpen, update]);
  useLayoutEffect(() => {
    // Visibility only controls presentation/read state. Keep the retained
    // conversation in App's deduplicated event subscription while away.
    const store = useStudioConversationStore.getState();
    store.setSession(panelID, targetID);
    return () => store.setSession(panelID);
  }, [panelID, targetID]);
  useEffect(() => {
    if (!destination || !presented) return;
    const drafts = useSessionDraftStore.getState();
    const key = editingID ? queuedDraftKey(destination.id, editingID) : destination.id;
    const incoming = transferred.current.pending(key, references);
    if (!incoming.length) return;
    drafts.setStudioReferences(key, (current) => {
      const merged = [...current];
      for (const reference of incoming) {
        const index = merged.findIndex((entry) => studioReferenceKey(entry) === studioReferenceKey(reference));
        if (index < 0) merged.push(reference);
        else merged[index] = reference;
      }
      return merged;
    });
    transferred.current.mark(key, incoming);
    // The session draft owns transferred quotes. Do not carry them into a
    // different conversation later, or keep a second per-document draft.
    onSent(incoming.map(reference => reference.id));
  }, [destination?.id, editingID, references, presented, source]);

  const removeReference = (id: string) => { transferred.current.forget(id); onRemove(id); };
  const isFull = layout.mode === "full";
  const iconOnlyPicker = inline && !!destination && !assistantConversation;
  const picker = <AIRequestSessionPicker request={request} open={presented && !docked}
    iconOnly={iconOnlyPicker}
    showAssistantAvatar={!inline}
    className={cn(inline ? "no-drag-region relative z-30 h-8 w-auto max-w-64 flex-none justify-start gap-1 px-1.5 text-sm font-medium" : "h-7 w-auto max-w-44 flex-none justify-start gap-1 px-1.5 text-xs font-normal text-muted-foreground hover:bg-interactive-hover hover:text-foreground",
      iconOnlyPicker && "size-8 justify-center p-0",
      inline && assistantConversation && "border-0 pl-(--toolbar-icon-inset)")}
    onAfterClose={focus} />;
  return <ConversationFrame layout={layout} update={update} summary={summary} sessionKey={targetID || ""}
    visible={presented} inline={inline} headerTarget={headerTarget} panelRef={panelRef} onActivate={find.activate}
    title={inline && destination && !assistantConversation ? <SessionHeaderTitle session={destination} token={token} onSearch={find.open} sessionPicker={picker} /> : picker}
    actions={inline && destination && capabilities.configuration ? <SessionPluginsControl key={destination.id} session={destination} token={token} /> : null}
    trailingActions={isFull && destination && (inline
      ? <AppTooltip content={t("studio.openSession")}><ShellActionButton size="icon-sm" className="pudding-round-action" aria-label={t("studio.openSession")}
          data-studio-conversation-action="open" onClick={openConversation}><ArrowUpRight /></ShellActionButton></AppTooltip>
      : <ConversationIconButton label={t("studio.openSession")} icon={<ArrowUpRight className="size-3.5" />}
          onClick={openConversation} action="open" />)}>
    {destination ? <Conversation key={destination.id} token={token} session={destination} active={presented}
      searchSlot="workspace:studio" searchFocusSignal={find.focusSignal} searchOpen={find.isOpen} onSearchOpenChange={find.onOpenChange}
      composerOptions={{ autoFocus: false, assistantConversation,
        assistantAppearance: assistantConversation ? request.assistant.data?.assistant?.appearance : undefined,
        prepareSubmission: submission => prepareConversationSubmission(submission.text.trim(), submission.studioReferences),
        onReferenceRemoved: removeReference,
        onSubmitted: (submission, result) => {
          useAIRequestTargetStore.getState().track(resourceKey, { ...result, clientMessageID: submission.clientMessageID });
          onSent(submission.studioReferences.map(reference => reference.id));
        },
      }} /> : <ConversationLoadState pending={request.pending} error={request.error} onRetry={request.retry}><div className="space-y-2 p-3 text-xs text-muted-foreground">
        {!!references.length && <div className="flex max-h-28 flex-wrap gap-1 overflow-auto">
          {references.map(reference => <StudioReferenceCard key={reference.id} reference={reference} onRemove={() => removeReference(reference.id)} />)}
        </div>}
        <p>{creating ? t("studio.conversation.creating") : t("studio.conversation.chooseSession")}</p>
      </div></ConversationLoadState>}
  </ConversationFrame>;
}
