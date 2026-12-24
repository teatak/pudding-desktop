import { observeElementOffset, observeElementRect, useVirtualizer, type Virtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { flushSync } from "react-dom";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { TranscriptTurnReveal } from "@/state/transcriptRevealStore";
import { useTranscriptViewportStore } from "@/state/transcriptViewportStore";

import { TranscriptItemMeasureContext } from "./TranscriptItemMeasureContext";
import { TranscriptTurn } from "./TranscriptTurn";
import { measureTranscriptItems } from "./measureTranscriptItems";
import type { SubagentResetHistory } from "./subagentReset";
import { isCollapsedNotificationTurn } from "./widgetNotifications";
import {
  type TranscriptDisplaySettings,
  type TranscriptSearchState,
  type TranscriptSearchTarget,
  type TranscriptTurnVM,
  type TurnDisclosureState,
} from "./types";

const HISTORY_LOAD_SCROLL_TOP_PX = 600;
const LIST_PADDING_TOP_PX = 24;
const TURN_GAP_PX = 18;
const TURN_OVERSCAN = 3;
const SCROLL_END_THRESHOLD_PX = 8;
const TURN_ESTIMATED_HEIGHT_PX = 320;
const NOTIFICATION_SUMMARY_HEIGHT_PX = 24;
const TAIL_ESTIMATED_HEIGHT_PX = 180;
const TAIL_ITEM_KEY = "pudding-transcript-tail";
const TURN_REVEAL_CLEAR_MS = 2400;
const TURN_REVEAL_TOP_RATIO = 0.38;
const SCROLL_SETTLE_MS = 160;
const JUMP_LATEST_MIN_DURATION_MS = 220;
const JUMP_LATEST_MAX_DURATION_MS = 340;
const JUMP_LATEST_MAX_DISTANCE_SCREENS = 2.5;
const JUMP_LATEST_MIN_MAX_DISTANCE_PX = 1600;

type FollowMode = "following" | "pending" | "reading";
type HistoryLoadState = "idle" | "loading" | "settling";
type ResizeAnchor = { index: number; key: VirtualItem["key"]; offset: number };

export const TranscriptList = memo(function TranscriptList({
  cloningMessageID,
  disclosure,
  displaySettings,
  footer,
  hasMoreHistory,
  isLoadingHistory,
  jumpLatestSignal,
  onAssistantRevealComplete,
  onCloneMessage,
  onLatestChange,
  onFocusTurnChange,
  onLoadHistory,
  onTurnRevealComplete,
  scrollElement,
  searchSlot,
  searchState,
  sessionID,
  token,
  turnReveal,
  turnRevealReady = true,
  turns,
  resetHistory,
  viewportTopInset = 0,
}: {
  cloningMessageID?: string;
  disclosure?: TurnDisclosureState;
  displaySettings?: TranscriptDisplaySettings;
  footer?: ReactNode;
  hasMoreHistory: boolean;
  isLoadingHistory: boolean;
  jumpLatestSignal: number;
  onAssistantRevealComplete?: (turnID: string) => void;
  onCloneMessage?: (messageID: string) => void;
  onLatestChange?: (isAtLatest: boolean) => void;
  onFocusTurnChange?: (turnID: string | undefined) => void;
  onLoadHistory: () => Promise<unknown> | void;
  onTurnRevealComplete?: (serial: number) => void;
  scrollElement: HTMLDivElement | null;
  searchSlot: "primary" | "split" | `workspace:${string}`;
  searchState: TranscriptSearchState;
  sessionID: string;
  token: string;
  turnReveal?: TranscriptTurnReveal;
  turnRevealReady?: boolean;
  turns: TranscriptTurnVM[];
  resetHistory?: SubagentResetHistory;
  viewportTopInset?: number;
}) {
  const viewportKey = `${searchSlot}:${sessionID}`;
  const [savedViewport] = useState(() => useTranscriptViewportStore.getState().viewports[viewportKey]);
  const activeSearchElementsRef = useRef<HTMLElement[]>([]);
  const activeSearchTargetRef = useRef("");
  const followModeRef = useRef<FollowMode>(savedViewport?.atLatest === false ? "reading" : "following");
  const jumpAnimationRef = useRef<{ cancel: () => void } | null>(null);
  const initialScrollCompleteRef = useRef(false);
  const isAtLatestRef = useRef(savedViewport?.atLatest ?? true);
  const previousJumpLatestSignalRef = useRef(jumpLatestSignal);
  const listElementRef = useRef<HTMLDivElement | null>(null);
  const previousLastTurnKeyRef = useRef<string | null>(null);
  // The viewport width the resize anchoring last handled; null before it observes.
  const anchoredWidthRef = useRef<number | null>(null);
  const reflowAnchorIndexRef = useRef<number | null>(null);
  const resizeAnchorRef = useRef<ResizeAnchor | null>(null);
  const revealedMessageElementsRef = useRef<HTMLElement[]>([]);
  const revealedTurnSerialRef = useRef(0);
  const revealClearTimerRef = useRef<number | null>(null);
  const pendingMeasurementsRef = useRef(new Set<HTMLDivElement>());
  const touchAnchor = useRef({ active: false, touching: false, padding: 0 }).current;
  const listVirtualizerRef = useRef<Virtualizer<HTMLDivElement, HTMLDivElement> | null>(null);
  const structure = useTranscriptStructure(sessionID, turns);
  const { itemKeys, turnIndexByID } = structure;
  const previousItemKeysRef = useRef(itemKeys);
  const turnCount = itemKeys.length - 1;
  const lastTurnKey = itemKeys[turnCount - 1] || "";
  const navigating = Boolean((turnReveal && turnRevealReady) || (searchState.target &&
    activeSearchTargetRef.current !== searchTargetKey(searchState.target, searchState.terms)));
  const navigationRef = useRef({ active: navigating, version: 0 });
  if (navigating && !navigationRef.current.active) navigationRef.current.version += 1;
  navigationRef.current.active = navigating;

  const syncViewportScrollbar = useCallback(
    (atLatest: boolean) => {
      if (scrollElement) {
        scrollElement.dataset.scrollbarState = atLatest ? "hidden" : "visible";
      }
    },
    [scrollElement],
  );

  const setLatestState = useCallback(
    (next: boolean, force = false) => {
      syncViewportScrollbar(next);
      if (!force && isAtLatestRef.current === next) {
        return;
      }
      isAtLatestRef.current = next;
      onLatestChange?.(next);
    },
    [onLatestChange, syncViewportScrollbar],
  );

  const getItemKey = useCallback((index: number) => itemKeys[index] ?? index, [itemKeys]);
  const estimateSize = useCallback(
    (index: number) => index === turnCount ? TAIL_ESTIMATED_HEIGHT_PX
      : isCollapsedNotificationTurn(turns[index], disclosure) ? TURN_GAP_PX + NOTIFICATION_SUMMARY_HEIGHT_PX
        : TURN_ESTIMATED_HEIGHT_PX,
    [disclosure, turnCount, turns],
  );
  const keepTouchAnchor = touchAnchor.active && !navigating &&
    jumpLatestSignal === previousJumpLatestSignalRef.current;
  const basePadding = viewportTopInset + LIST_PADDING_TOP_PX - (turnCount > 0 ? TURN_GAP_PX : 0);
  let prependedHeight = 0;
  if (keepTouchAnchor && previousItemKeysRef.current !== itemKeys && previousItemKeysRef.current.length > 1) {
    const firstPreviousIndex = itemKeys.indexOf(previousItemKeysRef.current[0]);
    for (let index = 0; index < firstPreviousIndex; index += 1) {
      prependedHeight += listVirtualizerRef.current?.itemSizeCache.get(itemKeys[index]) ?? estimateSize(index);
    }
  }
  const cancelJumpAnimation = useCallback(() => {
    const active = jumpAnimationRef.current;
    if (!active) return;
    jumpAnimationRef.current = null;
    active.cancel();
  }, []);

  const reportViewportState = useCallback(() => {
    if (!scrollElement || !scrollElement.clientHeight || jumpAnimationRef.current) {
      return;
    }
    const atLatest = isViewportAtLatest(scrollElement);
    // Following may still be settling a streaming resize. Reading mode must
    // report a collapse reaching the end even when scrollTop never changes.
    if (atLatest || followModeRef.current === "reading") {
      setLatestState(atLatest);
    }
  }, [scrollElement, setLatestState]);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    // Key anchoring must run when the rows change; query loading is already
    // false when an older page arrives. Between changes, keep resize anchoring
    // separate from the virtualizer's automatic end following.
    anchorTo: !keepTouchAnchor && !navigating && previousItemKeysRef.current !== itemKeys ? "end" : "start",
    count: itemKeys.length,
    estimateSize,
    followOnAppend: false,
    getItemKey,
    getScrollElement: () => scrollElement,
    initialMeasurementsCache: savedViewport?.measurements,
    initialOffset: savedViewport?.scrollOffset,
    measureElement: measureTranscriptItem,
    observeElementRect: observeTranscriptRect,
    observeElementOffset: observeTranscriptOffset,
    overscan: TURN_OVERSCAN,
    // Keep every turn's leading gap stable when older history is prepended.
    paddingStart: basePadding + (keepTouchAnchor ? touchAnchor.padding - prependedHeight : 0),
    scrollPaddingStart: viewportTopInset,
    scrollEndThreshold: SCROLL_END_THRESHOLD_PX,
    // Streaming height changes must not synchronously resize an observed ancestor.
    useAnimationFrameWithResizeObserver: true,
    // resizeItem 会同步修正 scrollTop；虚拟占位必须在同一帧提交。
    useFlushSync: true,
  });
  listVirtualizerRef.current = virtualizer;
  const commitTouchOffset = useCallback((node: HTMLDivElement) => {
    if (touchAnchor.padding === 0) return;
    // Commit the restored layout and native offset in one frame. Seed the
    // virtual range first so the visible rows stay mounted.
    const offset = Math.max(0, node.scrollTop - touchAnchor.padding);
    touchAnchor.padding = 0;
    virtualizer.scrollOffset = offset;
    virtualizer.options.onChange?.(virtualizer, true);
    node.scrollTop = offset;
    reportViewportState();
  }, [reportViewportState, touchAnchor, virtualizer]);
  const settleAtHistoryStart = useCallback((node: HTMLDivElement) => {
    if (touchAnchor.padding > 0 && node.scrollTop - touchAnchor.padding <= LIST_PADDING_TOP_PX) {
      // The finger has reached the beginning of the loaded content. Remove
      // the temporary space before it can scroll into a blank area.
      commitTouchOffset(node);
    }
  }, [commitTouchOffset, touchAnchor]);
  // Explicit navigation owns the scroll target. Pending row measurements must
  // not compensate against the old offset before its scroll event arrives.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, delta, instance) => {
    if (navigating || jumpAnimationRef.current) {
      return false;
    }
    // A width reflow keeps its anchor row's top fixed, even after the row's end
    // has moved above the viewport.
    const offset = (instance.scrollOffset ?? 0) + viewportTopInset;
    // Reflow can clamp native scrolling backwards without a reading gesture.
    // Above-fold rows must still compensate when they are measured again.
    const aboveReadingPosition = reflowAnchorIndexRef.current !== null
      ? item.index < reflowAnchorIndexRef.current
      : instance.itemSizeCache.has(item.key) ? item.end <= offset : item.start < offset;
    if (aboveReadingPosition && touchAnchor.active && followModeRef.current !== "following") {
      // Keep the measured content stationary without writing scrollTop during
      // a native fling. Include the offset in the range calculation as well.
      touchAnchor.padding -= delta;
      instance.setOptions({ ...instance.options, paddingStart: basePadding + touchAnchor.padding });
      return false;
    }
    return aboveReadingPosition;
  };
  const virtualItems = virtualizer.getVirtualItems();
  const scrollOffset = virtualizer.scrollOffset ?? 0;
  const readingItem = virtualizer.getVirtualItemForOffset(
    scrollOffset + transcriptReadingLine(scrollElement?.clientHeight ?? 0, viewportTopInset) + 1,
  );
  // The actual start of history wins over the reading line (and the bottom
  // boundary for short conversations). A loaded page's top is not history's top.
  const atHistoryStart = scrollElement && !hasMoreHistory && scrollElement.scrollTop <= 1;
  const focusedTurn = turns[Math.min(turns.length - 1, atHistoryStart ? 0 : scrollElement && isViewportAtLatest(scrollElement)
    ? turns.length - 1 : readingItem?.index ?? 0)];
  const focusedTurnID = focusedTurn?.turnID || focusedTurn?.anchorID;
  useLayoutEffect(() => {
    onFocusTurnChange?.(focusedTurnID);
  }, [focusedTurnID, onFocusTurnChange]);
  const virtualRenderVersion = virtualItems.map((item) => item.key).join("\u0000");
  const resizeDisclosedElement = useCallback((index: number, node: HTMLDivElement) => {
    if (!node.isConnected) {
      return;
    }
    // Disclosure schedules this outside the React commit. Commit virtual spacers
    // before scrolling, so the expanded content and its anchor paint together.
    flushSync(() => {
      virtualizer.resizeItem(index, measureTranscriptItem(node, undefined, virtualizer));
    });
    if (followModeRef.current === "following" && !navigating) {
      virtualizer.scrollToEnd({ behavior: "auto" });
    }
    reportViewportState();
  }, [navigating, reportViewportState, virtualizer]);
  const measureElement = useCallback((node: HTMLDivElement | null) => {
    if (!node) {
      virtualizer.measureElement(null);
      return;
    }
    const pending = pendingMeasurementsRef.current;
    const scheduled = pending.size > 0;
    pending.add(node);
    if (scheduled) return;
    queueMicrotask(() => {
      const elements = Array.from(pending);
      pending.clear();
      // 仅显式导航期间保持逐条测量，初始挂载、吸底与普通滚动统一走批量测量并一次提交。
      if (!navigationRef.current.active) {
        const viewport = virtualizer.scrollElement;
        const navigationVersion = navigationRef.current.version;
        const adjusted = measureTranscriptItems(virtualizer, elements);
        if (viewport?.clientHeight && virtualizer.scrollElement === viewport &&
          !navigationRef.current.active && navigationRef.current.version === navigationVersion) {
          if (followModeRef.current === "following") {
            if (!isViewportAtLatest(viewport)) virtualizer.scrollToEnd({ behavior: "auto" });
          } else if (adjusted) {
            const target = virtualizer.scrollOffset ?? viewport.scrollTop;
            if (Math.abs(viewport.scrollTop - target) >= 1) viewport.scrollTop = target;
          }
          settleAtHistoryStart(viewport);
        }
        return;
      }
      for (const element of elements) {
        if (!element.isConnected) continue;
        virtualizer.measureElement(element);
        // Reconcile normal-flow heights before paint, including programmatic
        // navigation where the virtualizer may defer an off-target row.
        virtualizer.resizeItem(virtualizer.indexFromElement(element), measureTranscriptItem(element, undefined, virtualizer));
      }
    });
  }, [settleAtHistoryStart, virtualizer]);
  const setListElement = useCallback((node: HTMLDivElement | null) => {
    listElementRef.current = node;
  }, []);

  const isNearTop = useCallback(
    () => Boolean(scrollElement && scrollElement.scrollTop < HISTORY_LOAD_SCROLL_TOP_PX + touchAnchor.padding),
    [scrollElement, touchAnchor],
  );
  const historyLoader = useHistoryLoadController({
    getScrollElement: () => scrollElement,
    hasMore: hasMoreHistory,
    isLoading: isLoadingHistory,
    isNearTop,
    loadMore: onLoadHistory,
  });

  useLayoutEffect(() => {
    if (keepTouchAnchor) {
      touchAnchor.padding -= prependedHeight;
    } else {
      touchAnchor.active = false;
      touchAnchor.padding = 0;
    }
    previousItemKeysRef.current = itemKeys;
    // _willUpdate has applied the key anchor. An offscreen append may not
    // render again, so end following must be disabled before later resizes.
    virtualizer.setOptions({ ...virtualizer.options, anchorTo: "start" });
  }, [itemKeys, keepTouchAnchor, prependedHeight, touchAnchor, virtualizer]);

  useLayoutEffect(() => () => {
    if (initialScrollCompleteRef.current) {
      useTranscriptViewportStore.getState().save(viewportKey, {
        atLatest: isAtLatestRef.current,
        measurements: virtualizer.takeSnapshot(),
        scrollOffset: Math.max(0, (virtualizer.scrollOffset ?? 0) - touchAnchor.padding),
      });
    }
  }, [touchAnchor, viewportKey, virtualizer]);

  useLayoutEffect(() => {
    if (
      !scrollElement ||
      itemKeys.length === 0 ||
      initialScrollCompleteRef.current ||
      turnReveal ||
      searchState.target
    ) {
      return;
    }
    initialScrollCompleteRef.current = true;
    if (savedViewport && !savedViewport.atLatest) {
      followModeRef.current = "reading";
      virtualizer.scrollToOffset(savedViewport.scrollOffset, { behavior: "instant" });
      setLatestState(false, true);
      return;
    }
    followModeRef.current = "following";
    virtualizer.scrollToEnd({ behavior: "instant" });
    setLatestState(true, true);
  }, [itemKeys.length, savedViewport, scrollElement, searchState.target, setLatestState, turnReveal, virtualizer]);

  useLayoutEffect(() => {
    const previousLastTurnKey = previousLastTurnKeyRef.current;
    previousLastTurnKeyRef.current = lastTurnKey;
    if (!previousLastTurnKey || previousLastTurnKey === lastTurnKey || followModeRef.current !== "following") {
      return;
    }
    virtualizer.scrollToEnd({ behavior: "auto" });
  }, [lastTurnKey, virtualizer]);

  useLayoutEffect(() => {
    if (jumpLatestSignal === previousJumpLatestSignalRef.current) {
      return;
    }
    previousJumpLatestSignalRef.current = jumpLatestSignal;
    cancelJumpAnimation();
    if (!scrollElement) {
      followModeRef.current = "following";
      virtualizer.scrollToEnd({ behavior: "instant" });
      return;
    }
    const savedScrollTop = scrollElement.scrollTop;
    // Discard the native scroll box that owns the fling. Restore it in the
    // same layout effect so the smooth jump starts from the current offset
    // without fighting residual momentum.
    const display = scrollElement.style.display;
    scrollElement.style.display = "none";
    void scrollElement.offsetHeight;
    scrollElement.style.display = display;
    scrollElement.scrollTop = savedScrollTop;

    const finishInstant = () => {
      followModeRef.current = "following";
      virtualizer.scrollToEnd({ behavior: "instant" });
      setLatestState(true);
    };

    const reducedMotion = scrollElement.ownerDocument.defaultView
      ?.matchMedia?.("(prefers-reduced-motion: reduce)")
      .matches;
    const initialMaxScrollTop = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
    const initialDistance = initialMaxScrollTop - savedScrollTop;
    if (
      reducedMotion ||
      initialDistance <= SCROLL_END_THRESHOLD_PX ||
      typeof window.requestAnimationFrame !== "function"
    ) {
      finishInstant();
      return;
    }

    const maxAnimatedDistance = Math.max(
      scrollElement.clientHeight * JUMP_LATEST_MAX_DISTANCE_SCREENS,
      JUMP_LATEST_MIN_MAX_DISTANCE_PX,
    );
    const startScrollTop = initialDistance > maxAnimatedDistance
      ? initialMaxScrollTop - maxAnimatedDistance
      : savedScrollTop;
    if (startScrollTop !== savedScrollTop) {
      scrollElement.scrollTop = startScrollTop;
    }

    const animatedDistance = initialMaxScrollTop - startScrollTop;
    const durationMs = Math.min(
      JUMP_LATEST_MAX_DURATION_MS,
      Math.max(JUMP_LATEST_MIN_DURATION_MS, Math.round(animatedDistance * 0.22)),
    );
    followModeRef.current = "reading";
    setLatestState(true);

    let rafID = 0;
    let cancelled = false;
    const startTime = performance.now();

    const step = (now: number) => {
      if (cancelled || !scrollElement.isConnected) {
        return;
      }
      const progress = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      const targetTop = Math.max(0, scrollElement.scrollHeight - scrollElement.clientHeight);
      if (progress >= 1 || targetTop - scrollElement.scrollTop <= 1) {
        jumpAnimationRef.current = null;
        followModeRef.current = "following";
        virtualizer.scrollToEnd({ behavior: "instant" });
        setLatestState(true);
        return;
      }
      scrollElement.scrollTop = startScrollTop + (targetTop - startScrollTop) * eased;
      rafID = window.requestAnimationFrame(step);
    };

    jumpAnimationRef.current = {
      cancel: () => {
        cancelled = true;
        window.cancelAnimationFrame(rafID);
      },
    };
    rafID = window.requestAnimationFrame(step);
  }, [cancelJumpAnimation, jumpLatestSignal, scrollElement, setLatestState, virtualizer]);

  // A virtualizer notification can precede the updated DOM. Read geometry
  // after every commit instead, including resizes that produce no scroll event.
  useLayoutEffect(reportViewportState);

  useEffect(() => {
    const node = listElementRef.current;
    if (!node) {
      return;
    }
    let previousHeight = node.getBoundingClientRect().height;
    const observer = new ResizeObserver(() => {
      const nextHeight = node.getBoundingClientRect().height;
      if (!nextHeight) return;
      if (Math.abs(nextHeight - previousHeight) >= 1) {
        previousHeight = nextHeight;
        // The content has reflowed. Correct scrolling before this paint,
        // not on the next animation frame after the stale bottom was visible.
        if (followModeRef.current === "following") {
          virtualizer.scrollToEnd({ behavior: "auto" });
        }
      }
      reportViewportState();
      historyLoader.fillViewport();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [historyLoader, reportViewportState, virtualizer]);

  useEffect(() => {
    if (!scrollElement) {
      return;
    }
    let previousHeight = scrollElement.clientHeight;
    anchoredWidthRef.current = scrollElement.clientWidth;
    const observer = new ResizeObserver(() => {
      const nextHeight = scrollElement.clientHeight;
      const nextWidth = scrollElement.clientWidth;
      // Keep the last visible width and row measurements while hidden.
      if (!nextHeight || !nextWidth) {
        previousHeight = 0;
        return;
      }
      if (nextHeight === previousHeight && nextWidth === anchoredWidthRef.current) {
        return;
      }
      const widthChanged = nextWidth !== anchoredWidthRef.current;
      const resumed = previousHeight === 0;
      previousHeight = nextHeight;
      anchoredWidthRef.current = nextWidth;
      if (widthChanged) {
        // Reflow and virtual offsets must commit together, both while following
        // latest and while reading history. Reading keeps the anchor recorded
        // while the width was settled, as the offset may already have moved for
        // this reflow; following re-anchors on the rows it is pinned to.
        const recorded = resizeAnchorRef.current;
        const anchor = followModeRef.current !== "following" && recorded && virtualizer.options.getItemKey(recorded.index) === recorded.key
          ? recorded
          : resolveResizeAnchor(virtualizer, recorded);
        resizeAnchorRef.current = anchor;
        const measurements = Array.from(virtualizer.elementsCache.values())
          .filter((element) => element.isConnected)
          .map((element) => [virtualizer.indexFromElement(element), measureTranscriptItem(element, undefined, virtualizer)] as const);
        reflowAnchorIndexRef.current = anchor?.index ?? null;
        try {
          flushSync(() => {
            for (const [index, height] of measurements) {
              virtualizer.resizeItem(index, height);
            }
          });
        } finally {
          reflowAnchorIndexRef.current = null;
        }
        // Those adjustments are relative to the offset they found, which the new
        // layout can have clamped before this observer ran. Place the anchor row
        // absolutely once every mounted row has its new height.
        if (anchor && followModeRef.current !== "following" && !touchAnchor.active) {
          const target = resizeAnchorScrollOffset(virtualizer, anchor);
          if (Math.abs(scrollElement.scrollTop - target) >= 1) {
            scrollElement.scrollTop = target;
          }
        }
      } else if (resumed && followModeRef.current !== "following" && virtualizer.scrollOffset !== null) {
        // Moving a hidden portal can reset the native scroll position even
        // when the transcript returns at exactly the same width.
        scrollElement.scrollTop = virtualizer.scrollOffset;
      }
      if (followModeRef.current === "following") {
        virtualizer.scrollToEnd({ behavior: "auto" });
      }
      reportViewportState();
      historyLoader.fillViewport();
    });
    // A classic scrollbar changes clientWidth without changing the border box.
    // Keep the reflow guard in sync so it still accepts the thumb's scrolls.
    observer.observe(scrollElement);
    return () => {
      observer.disconnect();
      anchoredWidthRef.current = null;
    };
  }, [historyLoader, reportViewportState, scrollElement, touchAnchor, virtualizer]);

  useEffect(() => {
    const node = scrollElement;
    if (!node) return;
    // scrollTop retains subpixels. Keep the last followed offset across small
    // upward steps so neither rounding nor streamed content counts as input.
    let followedTop = node.scrollTop;
    let scrollbarPointer: number | undefined;
    let settleTimer: number | undefined;
    const scheduleSettle = () => {
      if (!touchAnchor.active && followModeRef.current !== "pending") return;
      window.clearTimeout(settleTimer);
      if (touchAnchor.touching || scrollbarPointer !== undefined) return;
      settleTimer = window.setTimeout(() => {
        if (touchAnchor.active) {
          touchAnchor.active = false;
          commitTouchOffset(node);
        }
        if (followModeRef.current === "pending") {
          followModeRef.current = "following";
          if (!isViewportAtLatest(node)) virtualizer.scrollToEnd({ behavior: "auto" });
        }
      }, SCROLL_SETTLE_MS);
    };
    let touchStart: Touch | undefined;
    const onTouchStart = (event: TouchEvent) => {
      touchStart = event.touches.length === 1 ? event.touches[0] : undefined;
      window.clearTimeout(settleTimer);
      touchAnchor.active = true;
      touchAnchor.touching = true;
    };
    const endTouch = (event: TouchEvent) => {
      if (!touchAnchor.touching || event.touches.length > 0) return;
      touchAnchor.touching = false;
      scheduleSettle();
    };
    const onScroll = () => {
      settleAtHistoryStart(node);
      scheduleSettle();
      if (jumpAnimationRef.current) {
        return;
      }
      // A scroll during a pending width reflow comes from that layout (clamps,
      // rows measured on mount), not from reading: it must neither move the
      // reading anchor nor resume following. The resize observer re-anchors and
      // reports the viewport right after it.
      if (anchoredWidthRef.current !== null && anchoredWidthRef.current !== node.clientWidth) {
        return;
      }
      resizeAnchorRef.current = resolveResizeAnchor(virtualizer, resizeAnchorRef.current);
      const atLatest = isViewportAtLatest(node);
      if (followModeRef.current === "pending" && !atLatest && followedTop - node.scrollTop > SCROLL_END_THRESHOLD_PX) {
        followModeRef.current = "reading";
      }
      // A narrower/shorter transcript can clamp scrollTop backwards to its end.
      // Only moving forward to the end resumes following latest messages.
      if (atLatest && virtualizer.scrollDirection === "forward" && followModeRef.current === "reading") {
        followModeRef.current = "following";
      }
      if (followModeRef.current === "following") followedTop = node.scrollTop;
      if (atLatest || followModeRef.current === "reading") {
        setLatestState(atLatest);
      }
      // At the latest reply a short page can also be within 600px of the top.
      if (!atLatest) {
        historyLoader.request();
      }
    };
    const beginReading = () => {
      cancelJumpAnimation();
      if (followModeRef.current === "following" && node.scrollHeight > node.clientHeight) {
        followedTop = Math.max(followedTop, node.scrollTop);
        followModeRef.current = "pending";
      }
      scheduleSettle();
    };
    const readEarlier = (event: Event) => {
      if (!event.defaultPrevented && upwardInputReachesViewport(event.target, node)) {
        beginReading();
        historyLoader.request();
        return true;
      }
      return false;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) readEarlier(event);
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!touchStart || event.touches.length !== 1 || touch.identifier !== touchStart.identifier) return;
      const dy = touch.clientY - touchStart.clientY;
      if (dy > 4 && dy > Math.abs(touch.clientX - touchStart.clientX) && readEarlier(event)) touchStart = undefined;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        isEditableTarget(event.target) ||
        isDisclosureToggleTarget(event.target)
      ) {
        return;
      }
      if (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") {
        readEarlier(event);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.button === 0 && pointerHitsVerticalScrollbar(event, node)) {
        scrollbarPointer = event.pointerId;
        beginReading();
      }
    };
    const endScrollbarDrag = (event: PointerEvent) => {
      if (scrollbarPointer !== event.pointerId) return;
      scrollbarPointer = undefined;
      scheduleSettle();
    };
    const onDetachFollow = () => {
      cancelJumpAnimation();
      followModeRef.current = "reading";
    };
    node.addEventListener("scroll", onScroll, { passive: true });
    node.addEventListener("wheel", onWheel, { passive: true });
    node.addEventListener("touchstart", onTouchStart, { passive: true });
    node.addEventListener("touchmove", onTouchMove, { passive: true });
    node.addEventListener("pointerdown", onPointerDown, { passive: true });
    node.addEventListener("transcript:detach-follow", onDetachFollow);
    window.addEventListener("pointerup", endScrollbarDrag, true);
    window.addEventListener("pointercancel", endScrollbarDrag, true);
    window.addEventListener("touchend", endTouch, { capture: true, passive: true });
    window.addEventListener("touchcancel", endTouch, { capture: true, passive: true });
    window.addEventListener("keydown", onKeyDown);
    reportViewportState();
    return () => {
      window.clearTimeout(settleTimer);
      if (followModeRef.current === "pending") followModeRef.current = "following";
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("touchstart", onTouchStart);
      node.removeEventListener("touchmove", onTouchMove);
      node.removeEventListener("pointerdown", onPointerDown);
      node.removeEventListener("transcript:detach-follow", onDetachFollow);
      window.removeEventListener("pointerup", endScrollbarDrag, true);
      window.removeEventListener("pointercancel", endScrollbarDrag, true);
      window.removeEventListener("touchend", endTouch, true);
      window.removeEventListener("touchcancel", endTouch, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [cancelJumpAnimation, commitTouchOffset, historyLoader, reportViewportState, scrollElement, setLatestState, settleAtHistoryStart, touchAnchor, virtualizer]);

  useLayoutEffect(() => {
    if (!scrollElement || !turnReveal || !turnRevealReady || revealedTurnSerialRef.current === turnReveal.serial) {
      return;
    }
    cancelJumpAnimation();
    followModeRef.current = "reading";
    const turnIndex = turnIndexByID.get(turnReveal.turnID);
    if (turnIndex === undefined) {
      return;
    }
    const turnElement = findTurnElement(scrollElement, turnReveal.turnID);
    if (!turnElement) {
      virtualizer.scrollToIndex(turnIndex, { align: "center", behavior: "auto" });
      return;
    }
    if (!alignElementInViewport(virtualizer, scrollElement, turnElement, viewportTopInset)) return;
    initialScrollCompleteRef.current = true;
    revealedTurnSerialRef.current = turnReveal.serial;
    setLatestState(false);

    if (revealClearTimerRef.current !== null) {
      window.clearTimeout(revealClearTimerRef.current);
    }
    clearElementAttribute(revealedMessageElementsRef.current, "data-transcript-turn-reveal");
    const roleElements = turnReveal.messageRole
      ? Array.from(
          turnElement.querySelectorAll<HTMLElement>(
            `[data-transcript-message-role="${turnReveal.messageRole}"]`,
          ),
        )
      : [];
    const revealElements = roleElements.length > 0 ? roleElements : [turnElement];
    revealedMessageElementsRef.current = revealElements;
    for (const element of revealElements) {
      element.setAttribute("data-transcript-turn-reveal", "true");
    }
    revealClearTimerRef.current = window.setTimeout(() => {
      clearElementAttribute(revealElements, "data-transcript-turn-reveal");
      revealedMessageElementsRef.current = [];
      revealClearTimerRef.current = null;
    }, TURN_REVEAL_CLEAR_MS);
    onTurnRevealComplete?.(turnReveal.serial);
  }, [
    onTurnRevealComplete,
    scrollElement,
    scrollOffset,
    sessionID,
    setLatestState,
    turnIndexByID,
    turnReveal,
    turnRevealReady,
    viewportTopInset,
    virtualizer,
    virtualRenderVersion,
  ]);

  useLayoutEffect(() => {
    const target = searchState.target;
    if (!scrollElement || !target) {
      activeSearchTargetRef.current = "";
      return;
    }
    const targetKey = searchTargetKey(target, searchState.terms);
    if (activeSearchTargetRef.current === targetKey) {
      return;
    }
    cancelJumpAnimation();
    followModeRef.current = "reading";
    const turnIndex = turnIndexByID.get(target.turnID);
    if (turnIndex === undefined) {
      return;
    }
    const turnElement = findTurnElement(scrollElement, target.turnID);
    if (!turnElement) {
      virtualizer.scrollToIndex(turnIndex, { align: "center", behavior: "auto" });
      return;
    }
    const activeRange = transcriptSearchTargetRange(scrollElement, target, searchState.terms);
    const messageElement = turnElement.querySelector<HTMLElement>(
      `[data-transcript-message-id="${CSS.escape(target.messageID)}"]`,
    );
    if (!alignElementInViewport(virtualizer, scrollElement, activeRange?.getBoundingClientRect() || messageElement || turnElement, viewportTopInset)) return;
    initialScrollCompleteRef.current = true;
    activeSearchTargetRef.current = targetKey;
    setLatestState(false);
  }, [
    scrollElement,
    scrollOffset,
    searchState.target,
    searchState.terms,
    sessionID,
    setLatestState,
    turnIndexByID,
    viewportTopInset,
    virtualizer,
    virtualRenderVersion,
  ]);

  useLayoutEffect(() => {
    clearElementAttribute(activeSearchElementsRef.current, "data-transcript-search-active");
    activeSearchElementsRef.current = [];
    const names = transcriptSearchHighlightNames(searchSlot);
    clearTranscriptSearchHighlights(names);
    const listElement = listElementRef.current;
    if (!listElement || searchState.terms.length === 0) {
      return;
    }
    const target = searchState.target;
    if (target) {
      const turnElement = findTurnElement(listElement, target.turnID);
      if (turnElement) {
        const messageElements = Array.from(
          turnElement.querySelectorAll<HTMLElement>(
            `[data-transcript-message-id="${CSS.escape(target.messageID)}"]`,
          ),
        );
        const roleElements = Array.from(
          turnElement.querySelectorAll<HTMLElement>(
            `[data-transcript-message-role="${target.role}"]`,
          ),
        );
        const activeElements = messageElements.length > 0
          ? messageElements
          : roleElements.length > 0
            ? roleElements
            : [turnElement];
        activeSearchElementsRef.current = activeElements;
        for (const element of activeElements) {
          element.setAttribute("data-transcript-search-active", "true");
        }
      }
    }

    const registry = transcriptHighlightRegistry();
    const HighlightConstructor = transcriptHighlightConstructor();
    if (!registry || !HighlightConstructor) {
      return;
    }
    ensureTranscriptSearchHighlightStyles(names);
    const messageRoots = Array.from(
      listElement.querySelectorAll<HTMLElement>("[data-transcript-message-id]"),
    );
    const matchRanges = messageRoots.flatMap((root) => textMatchRanges(root, searchState.terms));
    const activeRange = target
      ? transcriptSearchTargetRange(listElement, target, searchState.terms)
      : undefined;
    if (matchRanges.length > 0) {
      registry.set(names.matches, new HighlightConstructor(...matchRanges));
    }
    if (activeRange) {
      registry.set(names.active, new HighlightConstructor(activeRange));
    }
    return () => clearTranscriptSearchHighlights(names);
  }, [searchSlot, searchState.target, searchState.terms, virtualRenderVersion]);

  useEffect(() => {
    return () => {
      cancelJumpAnimation();
      if (revealClearTimerRef.current !== null) {
        window.clearTimeout(revealClearTimerRef.current);
      }
      clearElementAttribute(revealedMessageElementsRef.current, "data-transcript-turn-reveal");
      clearElementAttribute(activeSearchElementsRef.current, "data-transcript-search-active");
      clearTranscriptSearchHighlights(transcriptSearchHighlightNames(searchSlot));
      revealedMessageElementsRef.current = [];
      activeSearchElementsRef.current = [];
    };
  }, [searchSlot]);

  if (turns.length === 0 && !footer) {
    return null;
  }

  return (
    <div
      ref={setListElement}
      className="relative min-w-0"
      role="list"
      // Only unmounted rows need estimated space. Mounted rows stay in normal
      // flow so text reflow cannot leave a stale virtual height below the tail.
      style={{
        paddingTop: Math.max(0, virtualItems[0]?.start ?? 0),
        marginTop: Math.min(0, virtualItems[0]?.start ?? 0),
        paddingBottom: virtualizer.getTotalSize() - (virtualItems.at(-1)?.end ?? 0),
      }}
    >
      {virtualItems.length > 0 ? (
        <div className="grid w-full min-w-0">
          {virtualItems.map((virtualItem) => {
            if (virtualItem.index === turnCount) {
              return (
                <div
                  key={virtualItem.key}
                  ref={measureElement}
                  aria-hidden={!footer}
                  className="min-w-0"
                  style={{ paddingTop: turnCount > 0 ? TURN_GAP_PX : 0 }}
                  data-index={virtualItem.index}
                  role="presentation"
                >
                  <div className={footer ? "grid" : undefined} style={footer ? { gap: TURN_GAP_PX } : undefined}>
                    {footer}
                    <div
                      aria-hidden="true"
                      style={{
                        height: `calc(var(--pudding-composer-mask-height) - ${TURN_GAP_PX}px + var(--pudding-composer-overlay-height))`,
                      }}
                    />
                  </div>
                </div>
              );
            }
            const turn = turns[virtualItem.index];
            if (!turn) {
              return null;
            }
            return (
              <MeasuredTurnItem
                key={virtualItem.key}
                aria-posinset={virtualItem.index + 1}
                aria-setsize={turns.length}
                index={virtualItem.index}
                registerElement={measureElement}
                resizeElement={resizeDisclosedElement}
              >
                <TranscriptTurn
                  cloningMessageID={cloningMessageID}
                  disclosure={disclosure}
                  displaySettings={displaySettings}
                  sessionID={sessionID}
                  onAssistantRevealComplete={onAssistantRevealComplete}
                  onCloneMessage={onCloneMessage}
                  revealTurnID={searchState.target?.turnID || turnReveal?.turnID}
                  token={token}
                  turn={turn}
                  resetHistory={resetHistory}
                />
              </MeasuredTurnItem>
            );
          })}
        </div>
      ) : null}
    </div>
  );
});

function MeasuredTurnItem({
  children,
  index,
  registerElement,
  resizeElement,
  ...aria
}: {
  children: ReactNode;
  index: number;
  registerElement: (node: HTMLDivElement | null) => void;
  resizeElement: (index: number, node: HTMLDivElement) => void;
  "aria-posinset": number;
  "aria-setsize": number;
}) {
  const elementRef = useRef<HTMLDivElement | null>(null);
  const setElement = useCallback((node: HTMLDivElement | null) => {
    elementRef.current = node;
    registerElement(node);
  }, [registerElement]);
  const measureItem = useCallback(() => {
    const node = elementRef.current;
    if (node) {
      resizeElement(index, node);
    }
  }, [index, resizeElement]);

  return (
    <div
      ref={setElement}
      {...aria}
      className="min-w-0"
      // Include the gap in measurements without changing it when the row moves.
      style={{ paddingTop: TURN_GAP_PX }}
      data-index={index}
      role="listitem"
    >
      <TranscriptItemMeasureContext.Provider value={measureItem}>
        {children}
      </TranscriptItemMeasureContext.Provider>
    </div>
  );
}

function measureTranscriptItem(element: HTMLDivElement, _entry: ResizeObserverEntry | undefined, instance: Virtualizer<HTMLDivElement, HTMLDivElement>) {
  if (!element.getClientRects().length) {
    const index = instance.indexFromElement(element);
    return instance.itemSizeCache.get(instance.options.getItemKey(index)) ?? instance.options.estimateSize(index);
  }
  // Observer entries are deferred to the next frame. A disclosure can already
  // have changed and measured again, so an old entry must not restore its size.
  return element.getBoundingClientRect().height;
}

function observeTranscriptRect(
  instance: Virtualizer<HTMLDivElement, HTMLDivElement>,
  callback: (rect: { width: number; height: number }) => void,
) {
  // A zero viewport clears every virtual row. Preserve the last visible range
  // while hidden so returning to Studio can paint text immediately.
  return observeElementRect(instance, rect => {
    if (rect.width > 0 && rect.height > 0) callback(rect);
  });
}

// virtual-core's debounced scroll-end callback replays the offset read at the
// last scroll event. A long frame can delay it past reflow corrections written
// since, rewinding the virtualizer so later corrections land at a stale offset.
// Ending a scroll must not move the offset.
function observeTranscriptOffset(
  instance: Virtualizer<HTMLDivElement, HTMLDivElement>,
  callback: (offset: number, isScrolling: boolean) => void,
) {
  return observeElementOffset(instance, (offset, isScrolling) => {
    if (!instance.scrollElement?.clientHeight) return;
    callback(isScrolling ? offset : instance.scrollOffset ?? offset, isScrolling);
  });
}

// A continuous resize keeps one anchor row. Re-anchoring on the row at the
// viewport top would switch rows once the anchor's end crosses that top, and
// reversing the resize could no longer restore the reading position. Only a
// scroll that moves the anchor row (not a reflow correction) re-anchors.
// Reading records it on scrolls while the width is settled, where the
// virtualizer's offset is the reading offset rather than a reflow clamp.
function resolveResizeAnchor(
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>,
  previous: ResizeAnchor | null,
): ResizeAnchor | null {
  const scrollOffset = virtualizer.scrollOffset ?? 0;
  // Resolving an offset also rebuilds measurements after pending resizes.
  const current = virtualizer.getVirtualItemForOffset(scrollOffset + (virtualizer.options.scrollPaddingStart ?? 0));
  if (previous && virtualizer.options.getItemKey(previous.index) === previous.key) {
    const offset = virtualizer.measurementsCache[previous.index].start - scrollOffset;
    // Corrections move the row and the offset together.
    if (Math.abs(offset - previous.offset) < 1) {
      return { ...previous, offset };
    }
  }
  return current ? { index: current.index, key: current.key, offset: current.start - scrollOffset } : null;
}

// The scroll offset that puts the anchor row back at its recorded distance
// from the viewport top.
function resizeAnchorScrollOffset(
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>,
  anchor: ResizeAnchor,
) {
  // Resolving an offset also rebuilds measurements after pending resizes.
  virtualizer.getVirtualItemForOffset(0);
  return virtualizer.measurementsCache[anchor.index].start - anchor.offset;
}

function findTurnElement(root: HTMLElement, turnID: string) {
  return root.querySelector<HTMLElement>(
    `[data-transcript-turn-id="${CSS.escape(turnID)}"], [data-transcript-attempt-id="${CSS.escape(turnID)}"]`,
  );
}

function transcriptReadingLine(viewportHeight: number, topInset: number) {
  return topInset + Math.max(0, viewportHeight - topInset) * TURN_REVEAL_TOP_RATIO;
}

function alignElementInViewport(
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>,
  scrollElement: HTMLElement,
  target: HTMLElement | DOMRect,
  viewportTopInset: number,
) {
  const viewportRect = scrollElement.getBoundingClientRect();
  const targetRect = target instanceof HTMLElement ? target.getBoundingClientRect() : target;
  const elementTop = targetRect.top - viewportRect.top;
  const targetOffset = Math.max(0, Math.min(
    scrollElement.scrollTop + elementTop - transcriptReadingLine(scrollElement.clientHeight, viewportTopInset),
    scrollElement.scrollHeight - scrollElement.clientHeight,
  ));
  // Keep navigation in charge until the scroll observer has caught up. Ending
  // it earlier lets pending row measurements compensate from the old viewport.
  const aligned = Math.abs(scrollElement.scrollTop - targetOffset) < 1 &&
    Math.abs((virtualizer.scrollOffset ?? 0) - targetOffset) < 1;
  // Replace the provisional scrollToIndex target as well as the DOM offset.
  // Otherwise its pending measurement reconciliation can center the row again
  // after this precise alignment, moving the reading line into an earlier turn.
  virtualizer.scrollToOffset(
    targetOffset,
    { behavior: "auto" },
  );
  return aligned;
}

function clearElementAttribute(elements: HTMLElement[], attribute: string) {
  for (const element of elements) {
    element.removeAttribute(attribute);
  }
}

function searchTargetKey(target: TranscriptSearchTarget, terms: string[]) {
  return `${target.turnID}:${target.messageID}:${target.occurrenceIndex}:${terms.join("\u0000")}`;
}

type TranscriptHighlightNames = {
  active: string;
  matches: string;
};

type TranscriptHighlightRegistry = {
  delete: (name: string) => boolean;
  set: (name: string, highlight: object) => void;
};

type TranscriptHighlightConstructor = new (...ranges: Range[]) => object;
const TRANSCRIPT_SEARCH_HIGHLIGHT_STYLE_ID = "pudding-conversation-search-highlight-styles";

function transcriptSearchHighlightNames(slot: "primary" | "split" | `workspace:${string}`): TranscriptHighlightNames {
  return {
    active: `pudding-conversation-search-active-${slot.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
    matches: `pudding-conversation-search-match-${slot.replace(/[^a-zA-Z0-9_-]/g, "-")}`,
  };
}

function transcriptHighlightRegistry(): TranscriptHighlightRegistry | undefined {
  return (CSS as unknown as { highlights?: TranscriptHighlightRegistry }).highlights;
}

function transcriptHighlightConstructor(): TranscriptHighlightConstructor | undefined {
  return (globalThis as unknown as { Highlight?: TranscriptHighlightConstructor }).Highlight;
}

function clearTranscriptSearchHighlights(names: TranscriptHighlightNames) {
  const registry = transcriptHighlightRegistry();
  registry?.delete(names.matches);
  registry?.delete(names.active);
  document.getElementById(`${TRANSCRIPT_SEARCH_HIGHLIGHT_STYLE_ID}-${names.matches}`)?.remove();
}

function ensureTranscriptSearchHighlightStyles(names: TranscriptHighlightNames) {
  const id = `${TRANSCRIPT_SEARCH_HIGHLIGHT_STYLE_ID}-${names.matches}`;
  let style = document.getElementById(id) as HTMLStyleElement | null;
  if (!style) { style = document.createElement("style"); style.id = id; document.head.append(style); }
  style.textContent = `
    ::highlight(${names.matches}) { color: #171717; background-color: #f9e663; }
    ::highlight(${names.active}) { color: #171717; background-color: #ff9632; }
  `;
}

function transcriptSearchTargetRange(
  scrollElement: HTMLElement,
  target: TranscriptSearchTarget,
  terms: string[],
) {
  const roots = Array.from(
    scrollElement.querySelectorAll<HTMLElement>(
      `[data-transcript-message-id="${CSS.escape(target.messageID)}"]`,
    ),
  );
  const ranges = roots.flatMap((root) => textMatchRanges(root, terms));
  return ranges[target.occurrenceIndex];
}

function textMatchRanges(root: HTMLElement, terms: string[]) {
  const normalizedTerms = Array.from(
    new Set(terms.map((term) => term.toLocaleLowerCase()).filter(Boolean)),
  ).sort((left, right) => right.length - left.length);
  if (normalizedTerms.length === 0) {
    return [];
  }
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node.textContent || "";
    const normalizedText = text.toLocaleLowerCase();
    const occupied: Array<{ end: number; start: number }> = [];
    for (const term of normalizedTerms) {
      let start = normalizedText.indexOf(term);
      while (start >= 0) {
        const end = start + term.length;
        if (
          end <= text.length &&
          !occupied.some((range) => start < range.end && end > range.start)
        ) {
          const range = document.createRange();
          range.setStart(node, start);
          range.setEnd(node, end);
          ranges.push(range);
          occupied.push({ end, start });
        }
        start = normalizedText.indexOf(term, start + Math.max(1, term.length));
      }
    }
    node = walker.nextNode();
  }
  return ranges;
}

function useHistoryLoadController({
  getScrollElement,
  hasMore,
  isLoading,
  isNearTop,
  loadMore,
}: {
  getScrollElement: () => HTMLDivElement | null;
  hasMore: boolean;
  isLoading: boolean;
  isNearTop: () => boolean;
  loadMore: () => Promise<unknown> | unknown;
}) {
  const optionsRef = useRef({ getScrollElement, hasMore, isLoading, isNearTop, loadMore });
  const pendingMoreRef = useRef<"fill" | "read" | null>(null);
  const pumpRef = useRef<() => void>(() => {});
  const stateRef = useRef<HistoryLoadState>("idle");

  useEffect(() => {
    optionsRef.current = { getScrollElement, hasMore, isLoading, isNearTop, loadMore };
  }, [getScrollElement, hasMore, isLoading, isNearTop, loadMore]);

  const pump = useCallback(() => {
    if (stateRef.current !== "idle" || !pendingMoreRef.current) {
      return;
    }
    const reason = pendingMoreRef.current;
    pendingMoreRef.current = null;
    const options = optionsRef.current;
    const node = options.getScrollElement();
    if (!options.hasMore || options.isLoading || !node?.clientHeight) {
      return;
    }
    if (reason === "fill" ? node.scrollHeight > node.clientHeight : !options.isNearTop()) return;
    stateRef.current = "loading";
    void Promise.resolve(options.loadMore())
      .catch(() => undefined)
      .then(async () => {
        stateRef.current = "settling";
        await waitForScrollSettle(options.getScrollElement);
      })
      .finally(() => {
        stateRef.current = "idle";
        window.requestAnimationFrame(() => pumpRef.current());
      });
  }, []);

  useEffect(() => {
    pumpRef.current = pump;
  }, [pump]);

  // A page can still be too short. Remember the resize even if the previous
  // request is settling, and check the final geometry before fetching again.
  const fillViewport = useCallback(() => {
    pendingMoreRef.current = "fill";
    pump();
  }, [pump]);
  const request = useCallback(() => {
    if (stateRef.current !== "idle") {
      return;
    }
    pendingMoreRef.current = "read";
    pump();
  }, [pump]);
  return useMemo(() => ({ fillViewport, request }), [fillViewport, request]);
}

function waitForScrollSettle(getScrollElement: () => HTMLElement | null) {
  return new Promise<void>((resolve) => {
    let frameCount = 0;
    let lastScrollHeight = -1;
    let lastScrollTop = -1;
    let stableFrames = 0;
    const tick = () => {
      const node = getScrollElement();
      if (!node) {
        resolve();
        return;
      }
      frameCount += 1;
      const scrollHeight = node.scrollHeight;
      const scrollTop = node.scrollTop;
      if (Math.abs(scrollTop - lastScrollTop) < 0.5 && Math.abs(scrollHeight - lastScrollHeight) < 1) {
        stableFrames += 1;
      } else {
        stableFrames = 0;
      }
      lastScrollHeight = scrollHeight;
      lastScrollTop = scrollTop;
      if (stableFrames >= 2 || frameCount >= 12) {
        resolve();
        return;
      }
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  });
}

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tagName = target.tagName.toLowerCase();
  return tagName === "input" || tagName === "textarea" || tagName === "select";
}

function isDisclosureToggleTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest("summary, [data-transcript-disclosure-toggle]"))
  );
}

function isViewportAtLatest(element: HTMLElement) {
  return element.scrollHeight - element.clientHeight - element.scrollTop <= SCROLL_END_THRESHOLD_PX;
}

function upwardInputReachesViewport(target: EventTarget | null, viewport: HTMLElement) {
  if (!(target instanceof Element) || !viewport.contains(target)) {
    return false;
  }
  for (let element: Element | null = target; element && element !== viewport; element = element.parentElement) {
    const style = window.getComputedStyle(element);
    if (
      (style.overflowY === "auto" || style.overflowY === "scroll") &&
      (element.scrollTop > 0 || style.overscrollBehaviorY === "contain" || style.overscrollBehaviorY === "none")
    ) {
      return false;
    }
  }
  return true;
}

function pointerHitsVerticalScrollbar(event: PointerEvent, element: HTMLElement) {
  if (element.scrollHeight <= element.clientHeight || (element.dataset.scrollbarState === "hidden" && event.target !== element)) {
    return false;
  }
  const rect = element.getBoundingClientRect();
  const scrollbarWidth = Math.max(12, element.offsetWidth - element.clientWidth);
  return event.clientX >= rect.right - scrollbarWidth && event.clientX <= rect.right;
}

function useTranscriptStructure(sessionID: string, turns: TranscriptTurnVM[]) {
  const tailItemKey = `${TAIL_ITEM_KEY}:${sessionID}`;
  const structureRef = useRef<{
    indexKeys: string[];
    itemKeys: string[];
    turnIndexByID: Map<string, number>;
  }>({
    indexKeys: [],
    itemKeys: [tailItemKey],
    turnIndexByID: new Map(),
  });
  const current = structureRef.current;
  const indexKeys = turns.map(
    (turn) => `${turn.key}\u0000${turn.anchorID || ""}\u0000${turn.turnID || ""}\u0000${turn.previousAttempts?.map((attempt) => attempt.turnID).join("\u0000") || ""}`,
  );
  const itemKeysChanged =
    current.itemKeys.length !== turns.length + 1 ||
    current.itemKeys[current.itemKeys.length - 1] !== tailItemKey ||
    turns.some((turn, index) => current.itemKeys[index] !== turn.key);
  const indexesChanged =
    current.indexKeys.length !== indexKeys.length ||
    indexKeys.some((key, index) => current.indexKeys[index] !== key);
  if (!itemKeysChanged && !indexesChanged) {
    return current;
  }
  const indexes = new Map<string, number>();
  const itemKeys = turns.map((turn, index) => {
    indexes.set(turn.key, index);
    if (turn.anchorID) {
      indexes.set(turn.anchorID, index);
    }
    if (turn.turnID) {
      indexes.set(turn.turnID, index);
    }
    for (const attempt of turn.previousAttempts || []) {
      if (attempt.turnID) indexes.set(attempt.turnID, index);
    }
    return turn.key;
  });
  const next = {
    indexKeys,
    itemKeys: itemKeysChanged ? [...itemKeys, tailItemKey] : current.itemKeys,
    turnIndexByID: indexes,
  };
  structureRef.current = next;
  return next;
}
