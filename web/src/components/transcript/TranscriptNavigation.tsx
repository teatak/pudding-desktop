import { useQuery } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { getTurnOutline } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { ChevronDown, ChevronUp, CircleAlert } from "@/components/icons";
import { Spinner } from "@/components/Spinner";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { useI18n } from "@/i18n";
import { assistantTaskPreview } from "@/lib/assistantTaskPreview";
import { hasAPIAuthentication } from "@/state/apiTransport";

import { markerForTurn, navigationLayout, navigationPages, navigationMarkerHeight, navigationScrollOffset, NAVIGATION_STEP, NAVIGATION_FADE_SIZE, navigationTurns, type NavigationLayout, type NavigationTurn } from "./turnNavigation";
import type { TranscriptTurnVM } from "./types";
import "./transcriptNavigation.css";

const EMPTY_OUTLINE: never[] = [];

type NavigationProps = {
  token: string;
  sessionID: string;
  turns: TranscriptTurnVM[];
  focusedTurnID?: string;
  requestedTurnID?: string;
  onNavigate: (turnID: string) => void;
};

export const TranscriptNavigation = memo(function TranscriptNavigation({ token, sessionID, turns, focusedTurnID, requestedTurnID, onNavigate }: NavigationProps) {
  const { t, locale } = useI18n();
  const previewID = useId();
  const outline = useQuery({
    queryKey: queryKeys.turnOutline(sessionID),
    queryFn: ({ signal }) => getTurnOutline(token, sessionID, signal),
    enabled: hasAPIAuthentication(token),
    staleTime: 30_000,
  });
  const entries = useMemo(() => navigationTurns(outline.data?.turns || EMPTY_OUTLINE, turns), [outline.data, turns]);
  const promptPreviews = useMemo(() => new WeakMap<NavigationTurn, string>(), []);
  const pages = useMemo(() => navigationPages(entries), [entries]);
  // A requested jump selects its page immediately, even while the transcript
  // is still loading older messages. Completion/failure releases the request.
  const foundFocus = entries.findIndex(turn => turn.aliases.includes(requestedTurnID || focusedTurnID || ""));
  const focus = foundFocus < 0 ? entries.length - 1 : foundFocus;
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState(0);
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const [hasRoom, setHasRoom] = useState(false);
  const [layout, setLayout] = useState<NavigationLayout>();
  const [{ frozen, previewKey }, setInteraction] = useState<{ frozen: boolean; previewKey?: string }>({ frozen: false });
  const [previewAnchor, setPreviewAnchor] = useState<{ key: string; current: HTMLButtonElement }>();
  const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointerInside = useRef(false);
  const keyboardInside = useRef(false);
  const browsingNavigation = useRef(false);

  const virtualizer = useVirtualizer({
    count: layout?.markers.length || 0,
    getScrollElement: () => scrollRoot,
    estimateSize: index => navigationMarkerHeight(layout!.markers[index]),
    getItemKey: index => `${layout!.markers[index].start}:${layout!.markers[index].kind}`,
    paddingStart: layout?.offset || 0,
    paddingEnd: layout?.offset || 0,
    scrollPaddingStart: NAVIGATION_FADE_SIZE,
    scrollPaddingEnd: NAVIGATION_FADE_SIZE,
    overscan: 2,
  });
  const updateEdges = useCallback(() => {
    if (!scrollRoot) return;
    const top = scrollRoot.scrollTop > 1;
    const bottom = scrollRoot.scrollTop + scrollRoot.clientHeight < scrollRoot.scrollHeight - 1;
    setEdges(previous => previous.top === top && previous.bottom === bottom ? previous : { top, bottom });
  }, [scrollRoot]);

  useEffect(() => {
    if (!root) return;
    const shell = root.parentElement!;
    const viewport = shell.querySelector<HTMLElement>(".pudding-transcript-viewport")!;
    const column = viewport.querySelector<HTMLElement>(".pudding-chat-column")!;
    const observer = new ResizeObserver(() => {
      const bounds = root.getBoundingClientRect();
      setHeight(bounds.height);
      // Read the current frame's gutter so workspace resizing keeps navigation
      // 16px clear of the text without reserving any extra reading-column space.
      const gutter = Number.parseFloat(getComputedStyle(viewport).getPropertyValue("--pudding-chat-column-edge-start"));
      setHasRoom(gutter >= root.offsetLeft + bounds.width + 16);
    });
    observer.observe(root);
    observer.observe(shell);
    observer.observe(column);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (hasRoom) return;
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
    setInteraction({ frozen: false });
    pointerInside.current = false;
    keyboardInside.current = false;
  }, [hasRoom]);

  // Explicit jumps update the expansion immediately. Hover keeps the current
  // visible markers stable while inspecting a preview.
  useLayoutEffect(() => {
    browsingNavigation.current = false;
  }, [focus, requestedTurnID]);

  useLayoutEffect(() => {
    const marker = layout ? markerForTurn(layout.markers, focus) : -1;
    const outsideView = !virtualizer.getVirtualItems().some(item => item.index === marker);
    if ((frozen && !requestedTurnID && !outsideView) || !outline.data || height < 64 || focus < 0) return;
    setLayout(previous => navigationLayout(pages, focus, height, previous));
  }, [pages, focus, frozen, height, Boolean(layout), outline.data, requestedTurnID]);

  useLayoutEffect(() => {
    if (!layout || !scrollRoot) return;
    if (requestedTurnID || (!frozen && !browsingNavigation.current)) {
      const offset = navigationScrollOffset(layout, focus, scrollRoot.scrollTop, scrollRoot.clientHeight);
      if (Math.abs(offset - scrollRoot.scrollTop) > 0.5) virtualizer.scrollToOffset(offset);
    }
    updateEdges();
  }, [layout, focus, requestedTurnID, scrollRoot, height, updateEdges]);

  useEffect(() => () => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
  }, []);

  const hold = useCallback(() => {
    clearTimeout(closeTimer.current);
    setInteraction(current => current.frozen ? current : { ...current, frozen: true });
  }, []);
  const leave = useCallback(() => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      if (pointerInside.current || keyboardInside.current) return;
      setInteraction({ frozen: false });
    }, 180);
  }, []);
  const preview = (key: string, button: HTMLButtonElement, immediate = false) => {
    hold();
    clearTimeout(openTimer.current);
    const open = () => {
      if (!button.isConnected) return;
      setPreviewAnchor({ key, current: button });
      setInteraction({ frozen: true, previewKey: key });
    };
    if (immediate || previewKey) open();
    else openTimer.current = setTimeout(open, 140);
  };
  const dismiss = () => {
    clearTimeout(openTimer.current);
    clearTimeout(closeTimer.current);
    keyboardInside.current = false;
    setInteraction({ frozen: false });
  };
  const navigate = (turn: NavigationTurn) => {
    dismiss();
    onNavigate(turn.id);
  };
  const date = (value: string, timeOnly = false) => value ? new Intl.DateTimeFormat(locale, timeOnly
    ? { hour: "numeric", minute: "2-digit" }
    : { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "";
  const label = (turn: NavigationTurn, index: number) => {
    let text = promptPreviews.get(turn);
    if (text === undefined) {
      text = turn.prompt && assistantTaskPreview(turn.prompt);
      promptPreviews.set(turn, text);
    }
    return text || t("transcript.navigationTurn", { number: index + 1 });
  };
  const activeMarker = layout ? markerForTurn(layout.markers, focus) : -1;

  if (!outline.isPending && !outline.isError && entries.length <= 3) return null;

  return (
    <nav
      ref={setRoot}
      className="pudding-turn-navigation"
      style={{ visibility: hasRoom ? "visible" : "hidden" }}
      inert={!hasRoom}
      aria-label={t("transcript.navigation")}
      onPointerEnter={() => { pointerInside.current = true; }}
      onPointerLeave={() => { pointerInside.current = false; leave(); }}
      onFocusCapture={event => {
        keyboardInside.current = event.target.matches(":focus-visible");
      }}
      onBlurCapture={event => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return;
        keyboardInside.current = false;
        leave();
      }}
    >
      {outline.isError ? (
        <button className="pudding-turn-navigation-error" type="button" aria-label={t("transcript.navigationRetry")} onClick={() => void outline.refetch()}>
          <CircleAlert className="size-3" />
        </button>
      ) : null}
      {!layout && outline.isPending ? <Spinner className="m-auto size-3 text-muted-foreground" /> : null}
      {edges.top ? <span className="pudding-turn-navigation-pager top-0" aria-hidden="true"><ChevronUp className="size-3" /></span> : null}
      {edges.bottom ? <span className="pudding-turn-navigation-pager bottom-0" aria-hidden="true"><ChevronDown className="size-3" /></span> : null}
      <div ref={setScrollRoot} className="pudding-turn-navigation-scroll"
        style={{ top: NAVIGATION_STEP, bottom: NAVIGATION_STEP }}
        data-overflow-top={edges.top} data-overflow-bottom={edges.bottom}
        onWheel={() => { browsingNavigation.current = true; dismiss(); }}
        onTouchMove={() => { browsingNavigation.current = true; dismiss(); }}
        onScroll={() => { updateEdges(); dismiss(); }}>
        <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
      {height >= 64 && layout && virtualizer.getVirtualItems().map(item => {
        const markerIndex = item.index;
        const marker = layout.markers[markerIndex];
        const first = entries[marker.start];
        if (!first) return null;
        const last = entries[Math.min(entries.length, marker.end) - 1];
        const grouped = marker.kind === "page";
        const key = `${first.key}:${grouped ? "group" : "turn"}`;
        const active = markerIndex === activeMarker;
        // Jump to the far edge in the direction of travel. A frozen page
        // containing the reading position still targets that exact turn.
        const target = active && grouped ? entries[focus] : grouped && marker.start > focus ? last : first;
        const rangeLabel = marker.end - marker.start === 1 ? t("transcript.navigationTurn", { number: marker.start + 1 })
          : t("transcript.navigationGroup", { start: marker.start + 1, end: marker.end });
        const pageIndex = layout.pages.findIndex(page => page.start <= marker.start && marker.start < page.end);
        const topicTitle = layout.pages[pageIndex]?.topicTitle;
        const groupTitle = topicTitle || t("transcript.navigationPage", { number: pageIndex + 1 });
        const groupLabel = `${groupTitle} · ${rangeLabel}`;
        const markerLabel = grouped ? groupLabel : label(first, marker.start);
        return (
          <Fragment key={key}>
            <button
              type="button"
              className="pudding-turn-navigation-marker"
              style={{ top: item.start, height: item.size }}
              data-navigation-index={markerIndex}
              aria-label={markerLabel}
              aria-current={active ? "step" : undefined}
              aria-haspopup="dialog"
              aria-expanded={previewKey === key}
              tabIndex={active ? 0 : -1}
              data-navigation-turn={grouped ? undefined : first.id}
              data-navigation-group={grouped ? first.key : undefined}
              onPointerEnter={event => preview(key, event.currentTarget)}
              onFocus={event => preview(key, event.currentTarget, true)}
              onClick={() => navigate(target)}
              onKeyDown={event => {
                if (event.key === "Escape") { event.preventDefault(); dismiss(); return; }
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  preview(key, event.currentTarget, true);
                  requestAnimationFrame(() => document.getElementById(`${previewID}-${first.key}`)?.focus());
                  return;
                }
                const direction = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
                if (!direction && event.key !== "Home" && event.key !== "End") return;
                event.preventDefault();
                browsingNavigation.current = true;
                const next = event.key === "Home" ? 0 : event.key === "End" ? layout.markers.length - 1 : Math.max(0, Math.min(layout.markers.length - 1, markerIndex + direction));
                virtualizer.scrollToIndex(next, { align: "auto" });
                requestAnimationFrame(() => root?.querySelector<HTMLButtonElement>(`[data-navigation-index="${next}"]`)?.focus({ preventScroll: true }));
              }}
            >
              {/* A frozen group containing the reading position temporarily
                  shows the current dot instead of drawing a dot over a bar. */}
              <span className={grouped && !active ? "pudding-turn-navigation-bar" : "pudding-turn-navigation-dot"} />
            </button>
            {previewAnchor?.key === key && (
              <Popover open={hasRoom && previewKey === key} onOpenChange={open => {
                if (!open) setInteraction(current => current.previewKey === key ? { frozen: false } : current);
              }}>
                <PopoverAnchor virtualRef={previewAnchor} />
                <PopoverContent
                  side="right" align="center" sideOffset={10} collisionPadding={12}
                  className="pudding-turn-navigation-preview"
                  aria-label={markerLabel}
                  onOpenAutoFocus={event => event.preventDefault()}
                  onCloseAutoFocus={event => event.preventDefault()}
                  onPointerEnter={() => { pointerInside.current = true; hold(); }}
                  onPointerLeave={() => { pointerInside.current = false; leave(); }}
                  onFocusCapture={event => {
                    keyboardInside.current = event.target.matches(":focus-visible");
                    if (keyboardInside.current) hold();
                  }}
                  onBlurCapture={event => {
                    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
                    keyboardInside.current = false;
                    leave();
                  }}
                  onEscapeKeyDown={() => {
                    root?.querySelector<HTMLButtonElement>(`[data-navigation-index="${markerIndex}"]`)?.focus({ preventScroll: true });
                    dismiss();
                  }}
                >
                  <div className="min-w-0 px-1">
                    <div className="line-clamp-2 font-medium">{markerLabel}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {date(first.createdAt)}{grouped && last.createdAt !== first.createdAt ? ` – ${date(last.createdAt)}` : ""}
                      <span className="ml-2">{grouped ? t("transcript.navigationCount", { count: marker.end - marker.start }) : t("transcript.navigationPosition", { index: marker.start + 1, count: entries.length })}</span>
                    </div>
                  </div>
                  {grouped ? (
                    <GroupPreview id={`${previewID}-${first.key}`} label={groupLabel} entries={entries} start={marker.start} end={marker.end}
                      formatLabel={label} formatTime={value => date(value, true)} onNavigate={navigate} />
                  ) : (
                    <button id={`${previewID}-${first.key}`} type="button" className="rounded-md px-1 py-0.5 text-left text-[13px] leading-5 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring" onClick={() => navigate(first)}>
                      <NavigationAnswerPreview answer={first.answer} />
                    </button>
                  )}
                </PopoverContent>
              </Popover>
            )}
          </Fragment>
        );
      })}
        </div>
      </div>
    </nav>
  );
}, (previous, next) => previous.token === next.token && previous.sessionID === next.sessionID &&
  previous.focusedTurnID === next.focusedTurnID && previous.requestedTurnID === next.requestedTurnID && previous.onNavigate === next.onNavigate &&
  previous.turns.length === next.turns.length && previous.turns.every((turn, index) => {
    const other = next.turns[index];
    // Streaming assistant tokens cannot change the directory. Avoid rebuilding
    // the whole history index for every token in an otherwise unchanged turn.
    return turn.turnID === other.turnID && turn.anchorID === other.anchorID &&
      turn.user?.text === other.user?.text && turn.user?.createdAt === other.user?.createdAt &&
      turn.header?.startedAt === other.header?.startedAt;
  }));

const PREVIEW_ROW_HEIGHT = 24;

function NavigationAnswerPreview({ answer }: { answer: string }) {
  const { t } = useI18n();
  const text = useMemo(() => answer && assistantTaskPreview(answer), [answer]);
  return <span className="line-clamp-3 text-muted-foreground">{text || t("transcript.navigationOpen")}</span>;
}

function GroupPreview({ id, label, entries, start, end, formatLabel, formatTime, onNavigate }: {
  id: string;
  label: string;
  entries: NavigationTurn[];
  start: number;
  end: number;
  formatLabel: (turn: NavigationTurn, index: number) => string;
  formatTime: (value: string) => string;
  onNavigate: (turn: NavigationTurn) => void;
}) {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const [selected, setSelected] = useState(0);
  const count = Math.min(end, entries.length) - start;
  const virtualizer = useVirtualizer({ count, getScrollElement: () => node, estimateSize: () => PREVIEW_ROW_HEIGHT, overscan: 3 });
  return (
    <div ref={setNode} id={id} role="menu" aria-label={label} tabIndex={0}
      aria-activedescendant={`${id}-${selected}`}
      className="pudding-turn-navigation-menu min-h-0 overflow-y-auto overscroll-contain rounded-md focus-visible:outline-2 focus-visible:outline-ring"
      style={{ height: count * PREVIEW_ROW_HEIGHT }}
      onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onNavigate(entries[start + selected]);
          return;
        }
        const direction = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
        if (!direction && event.key !== "Home" && event.key !== "End") return;
        event.preventDefault();
        event.stopPropagation();
        const index = event.key === "Home" ? 0 : event.key === "End" ? count - 1 : Math.max(0, Math.min(count - 1, selected + direction));
        setSelected(index);
        virtualizer.scrollToIndex(index, { align: "auto" });
      }}
    >
      <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map(item => {
          const turn = entries[start + item.index];
          return (
            <button key={turn.key} id={`${id}-${item.index}`} role="menuitem" tabIndex={-1}
              className="absolute inset-x-0 flex w-full items-center gap-2 rounded-md px-1 text-left text-[13px] leading-5 hover:bg-accent"
              data-selected={selected === item.index}
              style={{ top: item.start, height: item.size }}
              type="button" onClick={() => onNavigate(turn)}
            >
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatTime(turn.createdAt)}</span>
              <span className="truncate">{formatLabel(turn, start + item.index)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
