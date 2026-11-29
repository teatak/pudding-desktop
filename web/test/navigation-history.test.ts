import assert from "node:assert/strict";
import { test } from "node:test";
import { createBrowserHistory } from "@tanstack/react-router";

// Exercise the browser-history adapter's asynchronous popstate rollback. A
// memory history cannot catch a forward cancellation moving in the wrong direction.
test("cancelling backward and forward navigation retains the original route and cursor", async () => {
  const events = new EventTarget();
  const entries: { url: URL; state: unknown }[] = [{ url: new URL("http://localhost/?session=a"), state: null }];
  let index = 0;
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const nativeHistory = {
    get length() { return entries.length; },
    get state() { return entries[index]!.state; },
    pushState(state: unknown, _unused: string, href: string) {
      entries.splice(++index, Infinity, { url: new URL(href, entries[index - 1]!.url), state });
    },
    replaceState(state: unknown, _unused: string, href?: string) {
      entries[index] = { url: new URL(href ?? entries[index]!.url.href, entries[index]!.url), state };
    },
    go(delta: number) {
      const next = index + delta;
      if (next < 0 || next >= entries.length) return;
      index = next;
      queueMicrotask(() => events.dispatchEvent(new Event("popstate")));
    },
    back() { this.go(-1); },
    forward() { this.go(1); },
  };
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: {} });
  const history = createBrowserHistory({ window: {
    history: nativeHistory,
    get location() { return entries[index]!.url; },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  } });
  try {
    history.push("/?view=settings"); history.flush();
    history.push("/?view=plugins"); history.flush();
    history.back(); await settle();
    assert.equal(index, 1);
    const unblock = history.block({ blockerFn: () => true, enableBeforeUnload: false });
    for (const direction of ["back", "forward"] as const) {
      history[direction](); await settle();
      assert.equal(index, 1, `cancelled ${direction} must retain the settings entry`);
      assert.equal(entries[index]!.url.search, "?view=settings");
      assert.equal(history.location.search, "?view=settings");
    }
    unblock();
    history.forward(); await settle();
    assert.equal(history.location.search, "?view=plugins");
  } finally {
    history.destroy();
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
