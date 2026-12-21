import { ChatPaneHeader } from "@/components/ChatPaneHeader";
import { createPortal } from "react-dom";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, CircleAlert, GripVertical, MessageCircle, Minus, X } from "lucide-react";
import { useI18n } from "@/i18n";
import { Spinner } from "@/components/Spinner";
import { AppTooltip } from "@/components/AppTooltip";
import { Button } from "@/components/ui/button";
import { FloatingLayerScope } from "@/components/ui/floating-layer";
import { useConversationReadStore } from "@/state/conversationReadStore";
import { type ConversationLayout, type ConversationMode, type ResizeEdge } from "./conversationLayout";
import { useConversationPosition } from "./useConversationPosition";
import type { useConversationSummary } from "./useConversationSummary";
import "./studioConversation.css";

const ConversationPresentation = createContext<{ mode: ConversationMode; revealHistory: (sessionID: string) => void } | null>(null);
export const useConversationPresentation = () => useContext(ConversationPresentation);
export function ConversationIconButton({ label, icon, onClick, action }: { label: string; icon: ReactNode; onClick: () => void; action?: string }) {
  return <AppTooltip content={label}><Button type="button" variant="ghost" size="icon-xs" className="pudding-round-action size-7 shrink-0 text-muted-foreground"
    aria-label={label} data-studio-conversation-action={action} onClick={onClick}>{icon}</Button></AppTooltip>;
}

// One shell for Studio and the main conversation. Layout changes never replace
// the children: drafts, uploads, voice and transcript state keep their owner.
export function ConversationFrame({ layout, update, summary, sessionKey, title, actions, trailingActions, children,
  visible = true, inline = false, enabled = true, focusConversation = false, headerTarget, panelRef, onActivate }: {
  layout: ConversationLayout; update: (patch: Partial<ConversationLayout>) => void;
  summary: ReturnType<typeof useConversationSummary>; sessionKey: string;
  title: ReactNode; actions?: ReactNode; trailingActions?: ReactNode; children: ReactNode;
  visible?: boolean; inline?: boolean; enabled?: boolean; focusConversation?: boolean;
  headerTarget?: HTMLDivElement | null; panelRef?: RefObject<HTMLDivElement | null>;
  onActivate?: () => void;
}) {
  const { t } = useI18n();
  const panelID = useId();
  useLayoutEffect(() => {
    const store = useConversationReadStore.getState();
    store.setSession(panelID, enabled && visible && (inline || layout.mode === "full") ? sessionKey || undefined : undefined);
    return () => store.setSession(panelID);
  }, [panelID, enabled, visible, inline, layout.mode, sessionKey]);
  const geometry = useConversationPosition(layout, visible && enabled && !inline, update);
  const revealHistory = useCallback((sessionID: string) => {
    if (sessionID === sessionKey) update({ mode: "full", expanded: "full" });
  }, [sessionKey, update]);
  const docked = layout.mode === "docked";
  const setMode = (mode: ConversationMode) => update({ mode, ...(mode !== "docked" ? { expanded: mode } : {}) });
  const toggleSize = () => setMode(layout.mode === "full" ? "compact" : "full");
  const focus = () => requestAnimationFrame(() => geometry.panel.current?.querySelector<HTMLTextAreaElement>("[data-composer-text-input]")?.focus({ preventScroll: true }));
  const [focused, setFocused] = useState(false);
  const headerVisible = inline || layout.mode === "full" || focused || geometry.dragging || !sessionKey;
  const focusEpoch = useRef(0);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const lastNoticeKeyRef = useRef<string | null>(null);
  const sessionRef = useRef(sessionKey);
  const showNotice = layout.mode === "compact" && noticeOpen && summary.hasActivity;
  useEffect(() => {
    if (sessionRef.current !== sessionKey) {
      sessionRef.current = sessionKey;
      lastNoticeKeyRef.current = null;
      setNoticeOpen(false);
    }
  }, [sessionKey]);

  useEffect(() => {
    if (layout.mode === "full") {
      setNoticeOpen(false);
      if (summary.ready) lastNoticeKeyRef.current = summary.noticeKey;
      return;
    }
    if (!summary.ready) return;
    const currentKey = summary.noticeKey;
    if (!currentKey) return;
    if (lastNoticeKeyRef.current === null) {
      lastNoticeKeyRef.current = currentKey;
      return;
    }
    if (lastNoticeKeyRef.current !== currentKey) {
      lastNoticeKeyRef.current = currentKey;
      if (summary.hasActivity) {
        setNoticeOpen(true);
      }
    }
  }, [layout.mode, summary.ready, summary.noticeKey, summary.hasActivity]);

  const prevHeightRef = useRef(0);
  const lastPresentationRef = useRef({ mode: layout.mode, floating: enabled && !inline });

  useLayoutEffect(() => {
    const previous = lastPresentationRef.current;
    lastPresentationRef.current = { mode: layout.mode, floating: enabled && !inline };

    const panel = geometry.panel.current;
    if (!panel) return;

    // A full-height inline column is not an expanded floating window. Never
    // animate from that column's height when switching presentation.
    if (previous.floating && enabled && !inline && ((previous.mode === "compact" && layout.mode === "full") || (previous.mode === "full" && layout.mode === "compact"))) {
      const startHeight = prevHeightRef.current;
      let endHeight = panel.offsetHeight;
      if (layout.mode === "compact") {
        const composer = panel.querySelector<HTMLElement>(".studio-conversation-composer");
        const notice = panel.querySelector<HTMLElement>("[data-studio-notice]");
        endHeight = (headerVisible ? 40 : 0) + (composer?.offsetHeight ?? 52) + (notice ? notice.offsetHeight + 10 : 0) + 2;
      }
      if (startHeight && endHeight && Math.abs(startHeight - endHeight) > 10) {
        panel.animate(
          [
            { height: `${startHeight}px` },
            { height: `${endHeight}px` },
          ],
          {
            duration: 250,
            easing: "cubic-bezier(0.16, 1, 0.3, 1)",
          }
        );
      }
    }
  }, [layout.mode, enabled, inline, headerVisible]);

  useLayoutEffect(() => {
    if (visible && enabled && !inline && geometry.panel.current) {
      prevHeightRef.current = geometry.panel.current.offsetHeight;
    }
  });
  const header = inline ? <ChatPaneHeader primary reserveTopLeftInset draggable title={title} actions={<>{actions}{trailingActions}</>} /> : (<header data-studio-conversation-drag data-visible={headerVisible ? "true" : "false"} aria-hidden={!headerVisible}
          className="flex h-10 shrink-0 touch-none items-center gap-0.5 border-b px-2 cursor-grab active:cursor-grabbing"
          onPointerDown={inline ? undefined : geometry.onPointerDown} onClickCapture={geometry.onClickCapture}
          onClick={(event) => {
            if (!inline && event.currentTarget.contains(event.target as Node) && !(event.target as HTMLElement).closest("button,a,input,[role=combobox]")) toggleSize();
          }}>
          {!inline && <ConversationIconButton label={t("studio.conversation.dock")} action="dock"
            icon={<Minus className="size-3.5" />} onClick={() => setMode("docked")} />}
          {title}
          <span data-studio-history-toggle data-studio-title-toggle className="flex-1 self-stretch" />
          {!inline && <ConversationIconButton label={t(layout.mode === "full" ? "studio.conversation.collapse" : "studio.conversation.expand")}
            action="toggle-history" icon={layout.mode === "full" ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />} onClick={toggleSize} />}
          {actions}
          {trailingActions}
          {!inline && <button type="button" data-studio-drag-handle aria-label={t("studio.conversation.move")}
            className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center pudding-round-action hover:bg-interactive-hover focus-visible:ring-2 focus-visible:ring-ring"
            onKeyDown={(event) => {
              if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)) return;
              event.preventDefault();
              update({ position: { right: layout.position.right + (event.key === "ArrowLeft" ? 20 : event.key === "ArrowRight" ? -20 : 0),
                bottom: layout.position.bottom + (event.key === "ArrowUp" ? 20 : event.key === "ArrowDown" ? -20 : 0) } });
            }}><GripVertical className="size-3.5 text-muted-foreground" /></button>}
        </header>);

  return <FloatingLayerScope active={visible && (!enabled || !docked)} scopeKey={sessionKey}><ConversationPresentation.Provider value={enabled && !inline ? { mode: layout.mode, revealHistory } : null}><div ref={geometry.host} data-studio-conversation-viewport={enabled || undefined} data-focus-conversation={enabled && focusConversation || undefined} data-focus-mode={layout.mode} hidden={!visible}
    className={enabled ? "pointer-events-none absolute inset-0 z-30" : "h-full w-full"}>
    {enabled && geometry.dragging && <div data-studio-drag-shield className="pointer-events-auto fixed inset-0 z-40 cursor-grabbing" />}
    {/* Keep no-drag on header controls only. Inheriting it into scrolled messages
        makes Electron exclude their offscreen rectangles from the titlebar. */}
    <div ref={node => { geometry.panel.current = node; if (panelRef) panelRef.current = node; }} data-studio-conversation-shell={enabled || undefined} data-mode={enabled ? layout.mode : undefined}
      data-focused={focused || undefined}
      data-dragging={geometry.dragging || undefined}
      data-inline={inline || undefined}
      className={enabled ? "studio-conversation pointer-events-auto absolute z-50 text-popover-foreground" : "pointer-events-auto h-full w-full"}
      style={!enabled ? undefined : inline ? { inset: 0, width: "100%", height: "100%" } : geometry.style}
      onPointerDownCapture={onActivate}
      onFocusCapture={(event) => {
        onActivate?.();
        focusEpoch.current++;
        // The notice sits above the input. Focusing it must not move its own
        // click target by revealing or hiding a header between down and up.
        if (!(event.target as HTMLElement).closest("[data-studio-notice]")) setFocused(true);
      }}
      onBlurCapture={() => {
        const epoch = ++focusEpoch.current;
        requestAnimationFrame(() => { if (focusEpoch.current === epoch && !geometry.panel.current?.contains(document.activeElement)) setFocused(false); });
      }}>
      {enabled && docked && <AppTooltip content={t(summary.attention ? "studio.conversation.attention" : "studio.conversation.expand")}>
        <Button data-studio-conversation-toggle type="button" variant="ghost" className="relative h-10 w-8 touch-none rounded-none"
          aria-label={t("studio.conversation.expand")} aria-expanded={false} aria-controls={panelID}
          onPointerDown={inline ? undefined : geometry.onPointerDown} onClickCapture={geometry.onClickCapture}
          onClick={() => { setMode(summary.attention ? "full" : layout.expanded); focus(); }}>
          {summary.running ? <Spinner className="size-4" /> : <MessageCircle className="size-4" />}
          {(summary.attention || summary.failed) && <span data-studio-attention className="absolute right-1 top-1 size-2 rounded-full bg-destructive" />}
        </Button>
      </AppTooltip>}
      {enabled && showNotice && <div data-studio-notice className="studio-conversation-notice relative mb-2 shrink-0 rounded-xl border bg-popover shadow-sm">
        <button type="button" data-studio-notice-dismiss aria-label={t("common.close")}
          className="absolute -left-1.5 -top-1.5 z-10 flex size-4 items-center justify-center rounded-full border bg-popover text-muted-foreground hover:bg-[color-mix(in_oklch,var(--popover),var(--foreground)_12%)] hover:text-foreground"
          onClick={() => setNoticeOpen(false)}><X className="size-2.5" /></button>
        <button type="button" data-studio-summary data-studio-request-status={summary.status}
          className="flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs hover:bg-interactive-hover focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setMode("full")}>
          {summary.attention || summary.failed ? <CircleAlert className="size-3.5 shrink-0 text-destructive" /> : summary.running
            ? <Spinner className="size-3.5 shrink-0" />  : summary.status === "completed" ? <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" />
            : <MessageCircle className="size-3.5 shrink-0 text-muted-foreground" />}
          <span data-studio-request-excerpt className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{summary.text}</span>
        </button>
      </div>}
      {/* Keep the input mounted through all three modes, including uploads and voice. */}
      <section id={panelID} data-studio-conversation={enabled || undefined} data-attention={summary.attention || undefined}
        data-session-id={enabled && visible && !docked ? sessionKey || undefined : undefined} hidden={enabled && docked}
        tabIndex={enabled && !inline && !docked ? -1 : undefined}
        onPointerDown={(event) => {
          if (!enabled || inline || layout.mode !== "compact") return;
          const target = event.target as HTMLElement | null;
          if (!target?.closest('button,a,input,textarea,select,[contenteditable="true"]')) {
            event.currentTarget.focus({ preventScroll: true });
          }
        }}
        aria-label={t("studio.conversation.title")} className={enabled ? "studio-conversation-surface flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-popover shadow-lg outline-none" : "h-full w-full"}>
        {enabled && (inline && headerTarget ? createPortal(header, headerTarget) : header)}
        {enabled && layout.mode === "compact" && summary.attention && <button type="button" data-studio-attention-open
          className="flex w-full shrink-0 items-center gap-2 px-3 py-2 text-left text-xs text-destructive hover:bg-interactive-hover"
          onClick={() => setMode("full")}><CircleAlert className="size-3.5 shrink-0" />{t("studio.conversation.attention")}</button>}
        {children}
      </section>
      {enabled && !inline && !docked && (layout.mode === "full" ? ["n", "s", "e", "w", "ne", "nw", "se", "sw"] : ["e", "w"]).map((edge) =>
        <div key={edge} data-studio-resize={edge} className="studio-conversation-resize" aria-hidden="true"
          onPointerDown={(event) => geometry.onResizePointerDown(edge as ResizeEdge, event)} />)}
    </div>
  </div></ConversationPresentation.Provider></FloatingLayerScope>;
}
