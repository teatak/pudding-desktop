import assert from "node:assert/strict";
import { after, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { restoreNativeVersion } = await server.ssrLoadModule("/src/studio/nativeHistory.ts");
const docs = await server.ssrLoadModule("/src/studio/page/drafts.ts");
const tables = await server.ssrLoadModule("/src/studio/sheetDrafts.ts");
const transport = await server.ssrLoadModule("/src/state/apiTransport.ts");
after(() => server.close());

for (const kind of ["note", "sheet"] as const) {
  const key = ["studio", kind, "content"];
  const snapshot = (text: string, hash: string) => ({
    itemID: kind,
    body: kind === "note" ? text : {
      columns: [{ id: "column", name: "Text", type: "text" }],
      rows: [{ id: "row", cells: { column: text } }],
    },
    contentHash: hash.repeat(64), revisionID: hash.repeat(64),
  });
  const base = snapshot("Current", "a");
  const restored = snapshot("Historical", "b");
  const setDraft = (client: QueryClient) => kind === "note"
    ? docs.changePageDraft(kind, "Unsaved", base, "token", client)
    : tables.editSheetCell(kind, "row", "column", "Unsaved", "token", client);
  const discard = () => kind === "note" ? docs.discardPageDraft(kind) : tables.discardSheetDraft(kind);

  test(`${kind}: restoring saves the local buffer as history before a whole-version write`, async () => {
    const client = new QueryClient();
    client.setQueryData(key, base);
    const fetch = globalThis.fetch;
    let current = base;
    const writes: any[] = [];
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "PUT" || init?.method === "POST") {
        const request = JSON.parse(String(init.body));
        writes.push(request);
        if (request.restoreRevision) {
          assert.equal(request.expectedHash, "c".repeat(64));
          assert.equal(request.undoRevision, undefined);
          assert.equal(request.rowID, undefined);
          current = restored;
        } else current = snapshot("Unsaved", "c");
      }
      return Response.json(current);
    };
    try {
      setDraft(client);
      await restoreNativeVersion("token", kind, kind, "d".repeat(64), client);
      assert.equal(writes.length, 2);
      assert.equal(writes[1].restoreRevision, "d".repeat(64));
      assert.deepEqual(client.getQueryData(key), restored);
    } finally { discard(); globalThis.fetch = fetch; client.clear(); }
  });

  test(`${kind}: HTTP restoration uses cookie authentication and a browser-random idempotency key`, async () => {
    const client = new QueryClient();
    client.setQueryData(key, base);
    const originalFetch = globalThis.fetch;
    const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    const browserCrypto = globalThis.crypto;
    const writes: any[] = [];
    Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: browserCrypto.getRandomValues.bind(browserCrypto) } });
    transport.configureCookieAuthentication(true);
    globalThis.fetch = async (_url, init) => {
      assert.equal(new Headers(init?.headers).has("Authorization"), false);
      if (init?.method) { writes.push(JSON.parse(String(init.body))); return Response.json(restored); }
      return Response.json(base);
    };
    try {
      await restoreNativeVersion("must-not-leak", kind, kind, "d".repeat(64), client);
      assert.equal(writes.length, 1);
      assert.match(writes[0].clientRequestID, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(writes[0].expectedHash, base.contentHash);
      assert.deepEqual(client.getQueryData(key), restored);
    } finally {
      globalThis.fetch = originalFetch;
      Object.defineProperty(globalThis, "crypto", originalCrypto!);
      transport.configureCookieAuthentication(false);
      client.clear();
    }
  });

  for (const autosaved of [false, true]) {
    test(`${kind}: an edit ${autosaved ? "saved" : "still pending"} during the pre-restore read prevents replacement`, async () => {
      const client = new QueryClient();
      client.setQueryData(key, base);
      const fetch = globalThis.fetch;
      let release!: (value: Response) => void;
      let writes = 0;
      globalThis.fetch = async (_url, init) => {
        if (init?.method) { writes++; return Response.json(restored); }
        return new Promise<Response>((resolve) => { release = resolve; });
      };
      try {
        const restoring = restoreNativeVersion("token", kind, kind, "d".repeat(64), client);
        if (autosaved) client.setQueryData(key, snapshot("Newer saved edit", "e"));
        else setDraft(client);
        release(Response.json(base));
        await assert.rejects(restoring, /editor.restoreChanged/);
        assert.equal(writes, 0);
        assert.deepEqual(client.getQueryData(key), autosaved ? snapshot("Newer saved edit", "e") : base);
      } finally { discard(); globalThis.fetch = fetch; client.clear(); }
    });
  }

  test(`${kind}: failed draft saving prevents restoration and retains the user's input`, async () => {
    const client = new QueryClient();
    client.setQueryData(key, base);
    const fetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls++; return Response.json({ error: "conflict" }, { status: 409 }); };
    try {
      setDraft(client);
      await assert.rejects(restoreNativeVersion("token", kind, kind, "d".repeat(64), client), /studio.ai.saveFirst/);
      assert.equal(calls, 1);
      const draft = kind === "note" ? docs.usePageDrafts.getState().drafts[kind] : tables.useSheetDrafts.getState().drafts[kind];
      assert.ok(draft);
      assert.deepEqual(client.getQueryData(key), base);
    } finally { discard(); globalThis.fetch = fetch; client.clear(); }
  });

  test(`${kind}: a concurrent remote write rejects restoration without replacing the cached body`, async () => {
    const client = new QueryClient();
    client.setQueryData(key, base);
    const fetch = globalThis.fetch;
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "PUT" || init?.method === "POST") {
        assert.equal(JSON.parse(String(init.body)).expectedHash, base.contentHash);
        return Response.json({ error: "conflict" }, { status: 409 });
      }
      return Response.json(base);
    };
    try {
      await assert.rejects(restoreNativeVersion("token", kind, kind, "d".repeat(64), client));
      assert.deepEqual(client.getQueryData(key), base);
    } finally { globalThis.fetch = fetch; client.clear(); }
  });
}
