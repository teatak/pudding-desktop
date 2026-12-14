import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { openSessionEventSource } = await server.ssrLoadModule("/src/hooks/useSessionEvents.ts");
const { useOverlayStore } = await server.ssrLoadModule("/src/state/overlayStore.ts");
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

test("successful assistant tools and reconnect refresh the profile without reopening the assistant chat", async (t) => {
  const previousSource = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  const listeners = new Map<string, (event: { data: string }) => void>();
  let eventSource: { onopen?: () => void };
  Object.defineProperty(globalThis, "EventSource", { configurable: true, value: class {
    constructor() { eventSource = this; }
    addEventListener(kind: string, listener: (event: { data: string }) => void) { listeners.set(kind, listener); }
    close() {}
  } });
  const now = new Date().toISOString();
  const turn = { id: "turn", sessionID: "assistant-chat", clientMessageID: "input", status: "running", createdAt: now, updatedAt: now, messages: [] };
  t.mock.method(globalThis, "fetch", async input => Response.json(String(input).endsWith("/turns/turn") ? turn : { approvals: [] }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let name = "小白", profileRequests = 0, opens = 0;
  const profile = new QueryObserver(client, { queryKey: ["assistant"], staleTime: Infinity,
    initialData: { assistant: { name: "", sessionID: "assistant-chat" } },
    queryFn: async () => { profileRequests++; return { assistant: { name, sessionID: "assistant-chat" } }; },
  });
  const chat = new QueryObserver(client, { queryKey: ["assistant", "chat"], staleTime: Infinity,
    initialData: { assistant: { sessionID: "assistant-chat" } },
    queryFn: async () => { opens++; return { assistant: { sessionID: "assistant-chat" } }; },
  });
  const unsubscribeProfile = profile.subscribe(() => {}), unsubscribeChat = chat.subscribe(() => {});
  const source = openSessionEventSource({ queryClient: client, sessionID: "assistant-chat", token: "test", syncMessages: false,
    applyEvent: (event: unknown) => useOverlayStore.getState().applyEvent(event),
  });
  const emit = (tool: string, phase: string) => listeners.get("turn.tool")!({ data: JSON.stringify({
    kind: "turn.tool", sessionID: "assistant-chat", turnID: "turn", callID: tool + phase, name: tool, phase,
  }) });
  try {
    for (const phase of ["streaming_args", "running", "error"]) emit("builtin_assistant_rename", phase);
    emit("builtin_time_get_current", "ok");
    await settle();
    assert.equal(profileRequests, 0);
    emit("builtin_assistant_rename", "ok");
    await settle();
    assert.equal(profileRequests, 1);
    assert.equal(profile.getCurrentResult().data?.assistant.name, "小白");
    emit("builtin_assistant_memory", "ok");
    await settle();
    assert.equal(profileRequests, 2, "memory changes refresh shared communication preferences");
    emit("builtin_assistant_user_name", "ok");
    await settle();
    assert.equal(profileRequests, 3, "preferred name updates refresh the profile");
    name = "";
    eventSource!.onopen!();
    await settle();
    assert.equal(profileRequests, 4, "reconnect recovers a rename missed while disconnected");
    assert.equal(profile.getCurrentResult().data?.assistant.name, "");
    assert.equal(opens, 0, "profile refresh never invalidates the assistant chat initialization");
  } finally {
    source.close(); unsubscribeProfile(); unsubscribeChat(); client.clear();
    useOverlayStore.getState().clearSession("assistant-chat");
    if (previousSource) Object.defineProperty(globalThis, "EventSource", previousSource);
    else Reflect.deleteProperty(globalThis, "EventSource");
  }
});
