import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { createNativeItem, nativeImportIntent } = await server.ssrLoadModule("/src/studio/nativeCreation.ts");
const { importCSV } = await server.ssrLoadModule("/src/studio/sheetModel.ts");
const date = "2026-10-22T00:00:00Z";
const item = (input: any) => ({ ...input, id: input.clientRequestID, revision: 1, headRevision: "initial", activeRevision: "", bindings: {}, bindingVersion: 0, deleted: false, createdAt: date, updatedAt: date });
const page = () => ({ kind: "page", name: "New page", nameFallback: "Untitled", body: "# Imported\n" });

test("lost replies retry the exact Page/Sheet payload; acknowledgement starts a new creation", async (t) => {
  const requests: any[] = [];
  let lose = true;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const input = JSON.parse(init.body); requests.push(input);
    if (lose) { lose = false; throw new TypeError("committed reply lost"); }
    return Response.json(item(input));
  });
  for (const [intent, prepare] of [
    ["new:page", page],
    ["new:sheet", () => ({ kind: "sheet", name: "Sheet", body: importCSV("Name,Count\nAlpha,1\n") })],
  ] as const) {
    const client = new QueryClient(); lose = true;
    const start = requests.length;
    await assert.rejects(createNativeItem(client, "token", intent, prepare), /reply lost/);
    const result = await createNativeItem(client, "token", intent, () => { throw new Error("retry regenerated payload"); });
    assert.deepEqual(requests[start + 1], requests[start], "body, IDs, name and appearance are all stable");
    assert.equal(result.id, requests[start].clientRequestID);
    const next = await createNativeItem(client, "token", intent, prepare);
    assert.notEqual(next.id, result.id, "confirmed content is never deduplicated by body");
  }
});

test("concurrent calls share one request and a rejected HTTP response remains retryable", async (t) => {
  const client = new QueryClient();
  let resolve!: (value: Response) => void;
  const pending = new Promise<Response>(done => { resolve = done; });
  const fetch = t.mock.method(globalThis, "fetch", async () => pending);
  const first = createNativeItem(client, "token", "new:page", page);
  assert.equal(createNativeItem(client, "token", "new:page", page), first);
  assert.equal(fetch.mock.calls.length, 1);
  resolve(Response.json({ error: "unavailable" }, { status: 503 }));
  await assert.rejects(first, /unavailable/);
  const body = fetch.mock.calls[0].arguments[1].body;
  fetch.mock.mockImplementation(async (_url, init) => {
    assert.equal(init.body, body);
    return Response.json(item(JSON.parse(init.body)));
  });
  await createNativeItem(client, "token", "new:page", page);
});

test("file retry identity uses filename and source before random CSV IDs are generated", async (t) => {
  const client = new QueryClient(), requests: any[] = [];
  let lose = true;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const input = JSON.parse(init.body); requests.push(input);
    if (lose) { lose = false; throw new TypeError("offline"); }
    return Response.json(item(input));
  });
  const importFile = (name: string, source: string) => createNativeItem(client, "token", nativeImportIntent("sheet:host", name, source),
    () => ({ kind: "sheet", name, body: importCSV(source) }));
  await assert.rejects(importFile("data.csv", "Name\nAlpha"), /offline/);
  await importFile("data.csv", "Name\nBeta");
  await importFile("other.csv", "Name\nAlpha");
  await importFile("data.csv", "Name\nAlpha");
  assert.deepEqual(requests[3], requests[0], "other successful imports cannot consume the failed intent");
  assert.equal(new Set(requests.map(request => request.clientRequestID)).size, 3);
  await importFile("data.csv", "Name\nAlpha");
  assert.notEqual(requests[4].clientRequestID, requests[0].clientRequestID);
});

test("failed preparation does not poison retries; clients and credentials isolate pending intents", async (t) => {
  const first = new QueryClient(), second = new QueryClient(), requests: any[] = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => { requests.push(JSON.parse(init.body)); throw new Error("offline"); });
  assert.throws(() => createNativeItem(first, "a", "new:page", () => { throw new Error("invalid file"); }), /invalid file/);
  for (const [client, token] of [[first, "a"], [first, "b"], [second, "a"]] as const)
    await assert.rejects(createNativeItem(client, token, "new:page", page), /offline/);
  assert.equal(new Set(requests.map(request => request.clientRequestID)).size, 3);
});
