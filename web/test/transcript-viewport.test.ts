import assert from "node:assert/strict";
import { test } from "node:test";
import type { Virtualizer } from "@tanstack/react-virtual";
import { useTranscriptViewportStore } from "../src/state/transcriptViewportStore.ts";
import { navigationLayout, navigationPages, navigationTurns, markerForTurn, navigationMarkerOffset, navigationScrollOffset, NAVIGATION_STEP, NAVIGATION_FADE_SIZE } from "../src/components/transcript/turnNavigation.ts";
import { measureTranscriptItems } from "../src/components/transcript/measureTranscriptItems.ts";

const pagesForCount = (count: number) => navigationPages(Array.from({ length: count }, () => ({})));

test("navigation covers every turn once and expands only whole groups", () => {
  for (const count of [1, 8, 19, 20, 25, 40, 60, 201, 513, 10000]) {
    for (const focus of [0, Math.floor(count / 2), count - 1]) {
      for (const height of [180, 320, 580]) {
        const pages = pagesForCount(count);
        const layout = navigationLayout(pages, focus, height);
        assert.equal(layout.markers[0].start, 0);
        assert.equal(layout.markers.at(-1)?.end, count);
        layout.markers.forEach((marker, i) => {
          assert.ok(marker.end > marker.start);
          if (i) assert.equal(layout.markers[i - 1].end, marker.start);
          if (marker.kind === "page") assert.deepEqual(pages.find(page => page.start === marker.start), {start: marker.start, end: marker.end});
        });
        for (const page of pages) {
          const markers = layout.markers.filter(marker => marker.start >= page.start && marker.start < page.end);
          assert.ok(markers.length === 1 && markers[0].kind === "page" || markers.length === page.end - page.start && markers.every(marker => marker.kind === "turn"));
        }
        assert.deepEqual(layout.markers[markerForTurn(layout.markers, focus)], {start: focus, end: focus + 1, kind: "turn"});
        const used = navigationMarkerOffset(layout.markers, layout.markers.length);
        if (used > height - 2 * NAVIGATION_STEP) assert.equal(layout.offset, 0, "overflow uses the scroll rail, never a negative offset");
        else assert.ok(layout.offset * 2 + used <= height - 2 * NAVIGATION_STEP);
      }
    }
  }
});

test("all turns become dots whenever the rail has room, including across topics", () => {
  for (const count of [4, 11, 19, 20, 30, 40]) {
    const pages = navigationPages(Array.from({length: count}, (_, i) => ({topicTitle: i % 7 === 0 ? `Topic ${i}` : undefined})));
    const layout = navigationLayout(pages, count - 1, count * 10 + 2 * NAVIGATION_STEP);
    assert.equal(layout.markers.length, count);
    assert.ok(layout.markers.every(marker => marker.kind === "turn"));
    for (let focus = 0; focus < count; focus++) assert.equal(navigationLayout(pages, focus, layout.height, layout), layout);
  }
});

test("expanded neighboring groups stay fixed until reading leaves the window", () => {
  const pages = pagesForCount(60);
  const layout = navigationLayout(pages, 30, 580);
  assert.ok(layout.end - layout.start > 10);
  assert.ok(layout.end - layout.start < 60);
  for (let focus = layout.start; focus < layout.end; focus++) assert.equal(navigationLayout(pages, focus, 580, layout), layout);
  const outside = layout.start ? layout.start - 1 : layout.end;
  const next = navigationLayout(pages, outside, 580, layout);
  assert.notEqual(next, layout);
  assert.equal(next.markers[markerForTurn(next.markers, outside)].kind, "turn");
  const resized = navigationLayout(pages, 30, 700, layout);
  assert.ok(resized.markers.every(marker => marker.kind === "turn"));
  const appended = navigationLayout(pagesForCount(61), 30, 580, layout);
  assert.equal(appended.start, layout.start);
  assert.equal(appended.end, 61, "the new one-turn tail also fits without moving existing groups");
  assert.deepEqual(appended.markers.slice(0, -1), layout.markers);
  const reduced = navigationLayout(pagesForCount(25), 20, 700, navigationLayout(pages, 59, 700));
  assert.equal(reduced.markers.length, 25);
});

test("edge jumps reveal the complete expanded group with mask clearance", () => {
  const viewportHeight = 224;
  for (const [focus, scrollTop] of [[150, 48], [59, 164]]) {
    const layout = navigationLayout(pagesForCount(200), focus, viewportHeight + 2 * NAVIGATION_STEP);
    const top = layout.offset + navigationMarkerOffset(layout.markers, markerForTurn(layout.markers, layout.start));
    const bottom = layout.offset + navigationMarkerOffset(layout.markers, markerForTurn(layout.markers, layout.end - 1) + 1);
    const next = navigationScrollOffset(layout, focus, scrollTop, viewportHeight);
    assert.ok(top >= next + NAVIGATION_FADE_SIZE);
    assert.ok(bottom <= next + viewportHeight - NAVIGATION_FADE_SIZE);
    assert.notEqual(next, scrollTop, "a partial group must be brought fully into view");
    // Once aligned, reading any other turn in this window must not move it.
    for (let turn = layout.start; turn < layout.end; turn++) assert.equal(navigationScrollOffset(layout, turn, next, viewportHeight), next);
    if (focus === 150) assert.equal(bottom, next + viewportHeight - NAVIGATION_FADE_SIZE, "use the smallest downward correction");
    else assert.equal(top, next + NAVIGATION_FADE_SIZE, "use the smallest upward correction");
  }
});

test("group alignment clamps at content edges and keeps the active dot usable in tiny panes", () => {
  for (const focus of [0, 199]) {
    const layout = navigationLayout(pagesForCount(200), focus, 256);
    const contentHeight = layout.offset * 2 + navigationMarkerOffset(layout.markers, layout.markers.length);
    const next = navigationScrollOffset(layout, focus, 100, 224);
    assert.equal(next, focus === 0 ? 0 : contentHeight - 224);
  }
  const layout = navigationLayout(pagesForCount(200), 150, 112);
  const next = navigationScrollOffset(layout, 150, 0, 80);
  const center = layout.offset + navigationMarkerOffset(layout.markers, markerForTurn(layout.markers, 150)) + 5;
  assert.equal(center - next, 40, "center the active dot when the whole group cannot fit");
  const fitting = navigationLayout(pagesForCount(20), 10, 440);
  assert.equal(navigationScrollOffset(fitting, 10, 20, 408), 0, "a fitting rail never scrolls");
});

test("navigation retries retain one stable input and live turns do not duplicate the outline", () => {
  const entry = (id: string, retryOfTurnID?: string) => ({ id, retryOfTurnID, createdAt: "2026-11-05T01:00:00Z", prompt: retryOfTurnID ? "" : id, answer: id });
  const entries = navigationTurns([entry("first"), entry("retry", "first"), entry("second")], [
    { kind: "canonical", key: "first", turnID: "first" },
    { kind: "live", key: "live", turnID: "live", user: { text: "new input" } },
    { kind: "pending", key: "pending", user: { text: "not submitted" } },
  ]);
  assert.deepEqual(entries.map(item => item.id), ["retry", "second", "live"]);
  assert.equal(entries[0].key, "first");
  assert.equal(entries[0].prompt, "first");
  assert.deepEqual(entries[0].aliases, ["first", "retry"]);
  assert.equal(entries[0].answer, "retry");
});

test("turns 185 and 183 stay in the same expanded window and spare space can include the tail", () => {
  const pages = pagesForCount(201);
  const current = navigationLayout(pages, 184, 580);
  assert.equal(navigationLayout(pages, 182, 580, current), current);
  assert.deepEqual(current.markers.at(-1), {start: 200, end: 201, kind: "page"});
  const larger = navigationLayout(pages, 184, 660, current);
  assert.deepEqual(larger.markers.at(-1), {start: 200, end: 201, kind: "turn"});
  assert.equal(navigationLayout(pages, 200, 660, larger), larger);
});

test("topic markers split at turn 96 and long topics keep multiple ten-turn bars", () => {
  const entries = Array.from({ length: 301 }, (_, i) => ({ topicTitle: i === 95 ? "主题 A" : i === 295 ? "主题 B" : undefined }));
  const pages = navigationPages(entries);
  assert.equal(pages.length, 31);
  assert.deepEqual(pages[8], { start: 80, end: 90 });
  assert.deepEqual(pages[9], { start: 90, end: 95 });
  assert.deepEqual(pages[10], { start: 95, end: 105, topicTitle: "主题 A" });
  assert.deepEqual(pages[29], { start: 285, end: 295, topicTitle: "主题 A" });
  assert.deepEqual(pages[30], { start: 295, end: 301, topicTitle: "主题 B" });
  const layout = navigationLayout(pages, 97, 800);
  assert.ok(layout.markers.filter(marker => marker.kind === "turn").length > 10);
  for (const marker of layout.markers.filter(marker => marker.kind === "page")) assert.ok(pages.some(page => page.start === marker.start && page.end === marker.end));
  assert.equal(navigationLayout(pages, 103, 800, layout), layout, "reading inside a topic group never rearranges the rail");
  const appended = navigationPages([...entries, {}]);
  assert.deepEqual(appended.slice(0, -1), pages.slice(0, -1), "appending without a marker preserves earlier groups");
});

test("retries preserve a topic marker and explicit repeated titles still start new groups", () => {
  const entry = (id: string, title?: string, retryOfTurnID?: string) => ({ id, topicTitle: title, retryOfTurnID, createdAt: "", prompt: id, answer: "" });
  const turns = navigationTurns([entry("a", "主题"), entry("retry", undefined, "a"), entry("b"), entry("c", "主题")], []);
  assert.deepEqual(navigationPages(turns), [{ start: 0, end: 2, topicTitle: "主题" }, { start: 2, end: 3, topicTitle: "主题" }]);
});

test("transcript viewport store retains independent atLatest state across sessions", () => {
  const store = useTranscriptViewportStore.getState();

  // Session A 离开底部 (未贴底)
  store.save("primary:session-a", {
    atLatest: false,
    measurements: [],
    scrollOffset: 450,
  });

  // Session B 处于最新内容 (贴底)
  store.save("primary:session-b", {
    atLatest: true,
    measurements: [],
    scrollOffset: 1200,
  });

  const latestState = useTranscriptViewportStore.getState().viewports;

  // 验证两会话状态独立，未贴底的会话保持 false，贴底会话保持 true
  assert.equal(latestState["primary:session-a"]?.atLatest, false);
  assert.equal(latestState["primary:session-a"]?.scrollOffset, 450);
  assert.equal(latestState["primary:session-b"]?.atLatest, true);
  assert.equal(latestState["primary:session-b"]?.scrollOffset, 1200);

  // 全新未访问会话默认回退为 true (即贴底，不展示跳到最新按钮)
  assert.equal(latestState["primary:session-c"]?.atLatest ?? true, true);
});

test("mounted transcript measurements commit once without changing the reading anchor", async () => {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
  class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
  dom.window.ResizeObserver = ResizeObserverStub;
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    ResizeObserver: ResizeObserverStub,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
  };
  const descriptors = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  try {
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    }
    // The adapter chooses layout effects at import time, after document exists.
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { flushSync } = await import("react-dom");
    const { useVirtualizer } = await import("@tanstack/react-virtual");
    type TranscriptVirtualizer = Virtualizer<HTMLDivElement, HTMLDivElement>;
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));

    async function run(batch: boolean) {
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      const heights = new Map<number, number>();
      const scrollWrites: number[] = [];
      let instance!: TranscriptVirtualizer;
      let notifyScroll!: (offset: number, isScrolling: boolean) => void;
      let commits = 0;
      const getItemKey = (index: number) => `turn-${index}`;
      const estimateSize = () => 320;
      const measureElement = (element: HTMLDivElement) => element.getBoundingClientRect().height;
      const observeRect = (_instance: TranscriptVirtualizer, callback: (rect: { width: number; height: number }) => void) => {
        callback({ width: 600, height: 720 });
        return () => {};
      };
      const observeOffset = (_instance: TranscriptVirtualizer, callback: typeof notifyScroll) => {
        notifyScroll = callback;
        callback(0, false);
        return () => {};
      };
      const scrollToFn = (offset: number, options: { adjustments?: number }, virtualizer: TranscriptVirtualizer) => {
        const target = offset + (options.adjustments ?? 0);
        virtualizer.scrollElement!.scrollTop = target;
        scrollWrites.push(target);
      };
      const setRow = (element: HTMLDivElement | null) => {
        if (element) {
          element.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 600, Number.parseFloat(element.style.height));
        }
      };
      function TranscriptRows() {
        const ref = React.useRef<HTMLDivElement>(null);
        instance = useVirtualizer<HTMLDivElement, HTMLDivElement>({
          count: 320, getScrollElement: () => ref.current, getItemKey, estimateSize,
          overscan: 8, observeElementRect: observeRect, observeElementOffset: observeOffset,
          measureElement, scrollToFn, useFlushSync: true,
        });
        instance.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, virtualizer) => {
          const offset = virtualizer.scrollOffset ?? 0;
          return virtualizer.itemSizeCache.has(item.key) ? item.end <= offset : item.start < offset;
        };
        const items = instance.getVirtualItems();
        const total = instance.getTotalSize();
        React.useLayoutEffect(() => { commits++; });
        // Normal-flow rows with synthetic heights; no browser layout/paint claim.
        return React.createElement("div", { ref }, React.createElement("div", {
          role: "list",
          style: { paddingTop: items[0]?.start ?? 0, paddingBottom: total - (items.at(-1)?.end ?? 0) },
        }, items.map(item => React.createElement("div", {
          key: item.key, ref: setRow, "data-index": item.index,
          style: { height: heights.get(item.index) ?? 100 },
        }))));
      }

      try {
        flushSync(() => root.render(React.createElement(TranscriptRows)));
        await settle();
        // A real offset notification enters user scrolling, independently of sizing.
        instance.scrollElement!.scrollTop = 32000;
        notifyScroll(32000, true);
        await settle();
        assert.equal(instance.isScrolling, true);
        const elements = Array.from(container.querySelectorAll<HTMLDivElement>("[data-index]"));
        const before = commits;
        scrollWrites.length = 0;
        if (batch) {
          assert.equal(measureTranscriptItems(instance, elements), true);
          assert.equal(commits - before, 1, "the real adapter commits the batch synchronously once");
        } else {
          flushSync(() => {
            for (const element of elements) {
              instance.measureElement(element);
              instance.resizeItem(instance.indexFromElement(element), measureElement(element));
            }
          });
        }
        await settle();
        const measurementCommits = commits - before;
        if (batch) assert.equal(measurementCommits, 1, "no deferred per-row commits remain");
        for (const element of elements) {
          const key = getItemKey(instance.indexFromElement(element));
          assert.equal(instance.elementsCache.get(key), element, "rows remain registered for later observation");
          assert.equal(instance.itemSizeCache.get(key), 100);
        }
        const list = container.querySelector<HTMLDivElement>("[role=list]")!;
        const snapshot = {
          offset: instance.scrollOffset, nativeOffset: instance.scrollElement!.scrollTop,
          range: { ...instance.range }, total: instance.getTotalSize(),
          items: instance.getVirtualItems().map(({ index, start, end }) => ({ index, start, end })),
          rendered: Array.from(list.children, element => Number(element.getAttribute("data-index"))),
          paddingTop: list.style.paddingTop, paddingBottom: list.style.paddingBottom,
        };
        assert.ok(scrollWrites.length > 0, "the fixture exercises above-viewport compensation");
        assert.equal(snapshot.offset, snapshot.nativeOffset);

        if (batch) {
          const unchanged = commits;
          const detached = document.createElement("div");
          detached.dataset.index = "250";
          detached.getBoundingClientRect = () => { throw new Error("disconnected rows must not be measured"); };
          assert.equal(measureTranscriptItems(instance, [...elements, detached]), false);
          await settle();
          assert.equal(commits, unchanged, "equal heights and disconnected nodes do not commit");
          assert.equal(instance.elementsCache.has(getItemKey(250)), false);

          const below = elements.find(element => element.dataset.index === "108")!;
          assert.ok(instance.getVirtualItems().find(item => item.index === 108)!.start >= snapshot.offset! + 720);
          heights.set(108, 180);
          below.style.height = "180px";
          const beforeBelow = commits;
          const beforeWrites = scrollWrites.length;
          assert.equal(measureTranscriptItems(instance, [below]), false);
          assert.equal(commits - beforeBelow, 1, "below-viewport sizing still commits the virtual layout");
          await settle();
          assert.equal(commits - beforeBelow, 1);
          assert.equal(instance.scrollOffset, snapshot.offset);
          assert.equal(instance.scrollElement!.scrollTop, snapshot.nativeOffset);
          assert.equal(scrollWrites.length, beforeWrites, "below-viewport growth does not adjust scrolling");
          assert.equal(instance.itemSizeCache.get(getItemKey(108)), 180);
        }
        return { snapshot, commits: measurementCommits };
      } finally {
        flushSync(() => root.unmount());
        container.remove();
      }
    }

    const baseline = await run(false);
    const batched = await run(true);
    assert.ok(baseline.commits > batched.commits);
    assert.deepEqual(batched.snapshot, baseline.snapshot, "batching preserves offsets, ranges and normal-flow spacers");
  } finally {
    // React's scheduler can finish a queued callback after unmount. Keep the
    // DOM globals available until that turn drains, then restore the process.
    await new Promise<void>(resolve => setImmediate(resolve));
    dom.window.close();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
