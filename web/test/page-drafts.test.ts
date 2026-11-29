import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const drafts = await server.ssrLoadModule("/src/studio/page/drafts.ts");
const { studioKeys } = await server.ssrLoadModule(
  "/src/studio/client.ts",
);
const { getPage } = await server.ssrLoadModule("/src/studio/page/client.ts");
const base = {
  itemID: "doc",
  body: "Initial",
  contentHash: "a".repeat(64),
  revisionID: "b".repeat(64),
};
const item = { id: "doc", kind: "note", name: "Original", revision: 1, headRevision: "", activeRevision: "", bindings: {}, bindingVersion: 0, deleted: false, createdAt: "", updatedAt: "" };



test("a lost save reply retries the original request before writing newer input", async () => {
  const client = new QueryClient(), originalFetch = globalThis.fetch;
  const requests: any[] = [];
  globalThis.fetch = async (_url, init) => {
    const request = JSON.parse(String(init?.body)); requests.push(request);
    if (requests.length === 1) throw new Error("reply lost after commit");
    return Response.json({ ...base, body: request.body, contentHash: "c".repeat(64) });
  };
  try {
    drafts.changePageDraft("doc", "First", base, "token", client);
    assert.equal(await drafts.savePageDraft("doc", "token", client), false);
    drafts.changePageDraft("doc", "Second", base, "token", client);
    assert.equal(await drafts.savePageDraft("doc", "token", client), true);
    assert.deepEqual(requests[0], requests[1]);
    assert.equal(drafts.usePageDrafts.getState().drafts.doc.body, "Second");
    assert.equal(await drafts.savePageDraft("doc", "token", client), true);
    assert.equal(requests[2].body, "Second");
    assert.notEqual(requests[2].clientRequestID, requests[0].clientRequestID);
  } finally { drafts.discardPageDraft("doc"); globalThis.fetch = originalFetch; client.clear(); }
});


test("typing during an in-flight save keeps newer text and rebases its next save", async () => {
  const client = new QueryClient();
  const originalFetch = globalThis.fetch;
  let resolve!: (response: Response) => void;
  globalThis.fetch = async () =>
    new Promise<Response>((done) => {
      resolve = done;
    });
  try {
    drafts.changePageDraft("doc", "First", base, "token", client);
    const saving = drafts.savePageDraft("doc", "token", client);
    drafts.changePageDraft(
      "doc",
      "Typed while saving",
      base,
      "token",
      client,
    );
    const saved = {
      ...base,
      body: "First",
      contentHash: "c".repeat(64),
      revisionID: "d".repeat(64),
    };
    resolve(Response.json(saved));
    assert.equal(await saving, true);
    const current = drafts.usePageDrafts.getState().drafts.doc;
    assert.equal(current.body, "Typed while saving");
    assert.equal(current.base.contentHash, saved.contentHash);
    globalThis.fetch = async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      assert.equal(request.expectedHash, saved.contentHash);
      assert.equal(request.body, "Typed while saving");
      return Response.json({ ...saved, body: request.body });
    };
    await drafts.savePageDraft("doc", "token", client);
    assert.equal(drafts.usePageDrafts.getState().drafts.doc, undefined);
  } finally {
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("external changes pause autosave and loading latest archives the dirty buffer", async () => {
  const client = new QueryClient();
  const originalFetch = globalThis.fetch;
  const latest = { ...base, body: "AI changed", contentHash: "e".repeat(64) };
  try {
    drafts.changePageDraft("doc", "My unsaved edit", base, "token", client);
    drafts.observePage("doc", latest);
    assert.equal(drafts.usePageDrafts.getState().drafts.doc.conflict, true);
    assert.equal(await drafts.savePageDraft("doc", "token", client), false);
    globalThis.fetch = async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      assert.equal(request.preserveOnly, true);
      assert.equal(request.body, "My unsaved edit");
      assert.equal(request.expectedHash, base.contentHash);
      return Response.json(latest);
    };
    await drafts.preserveAndLoadPage("doc", "token", client);
    assert.equal(drafts.usePageDrafts.getState().drafts.doc, undefined);
    assert.deepEqual(client.getQueryData(["studio", "doc", "content"]), latest);
  } finally {
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("a save conflict preserves all local text and does not retry an overwrite", async () => {
  const client = new QueryClient();
  const originalFetch = globalThis.fetch;
  let count = 0;
  globalThis.fetch = async () => {
    count++;
    return Response.json(
      { error: "content_conflict", currentHash: "f".repeat(64) },
      { status: 409 },
    );
  };
  try {
    drafts.changePageDraft("doc", "Keep this text", base, "token", client);
    assert.equal(await drafts.savePageDraft("doc", "token", client), false);
    assert.equal(
      drafts.usePageDrafts.getState().drafts.doc.body,
      "Keep this text",
    );
    assert.equal(drafts.usePageDrafts.getState().drafts.doc.conflict, true);
    assert.equal(await drafts.savePageDraft("doc", "token", client), false);
    assert.equal(count, 1);
  } finally {
    drafts.usePageDrafts.setState({ drafts: {} });
    globalThis.fetch = originalFetch;
    client.clear();
  }
});

test("deleting a document prevents pending save or archive responses from restoring its buffer", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const save of [
      drafts.savePageDraft,
      drafts.preserveAndLoadPage,
    ]) {
      for (const status of [200, 404]) {
        const client = new QueryClient();
        let respond!: (response: Response) => void;
        globalThis.fetch = async () =>
          new Promise<Response>((resolve) => {
            respond = resolve;
          });
        drafts.changePageDraft(
          "doc",
          "Deleted pending text",
          base,
          "token",
          client,
        );
        const pending = save("doc", "token", client);
        drafts.discardPageDraft("doc");
        respond(
          Response.json(status === 200 ? base : { error: "not found" }, {
            status,
          }),
        );
        await pending;
        assert.equal(drafts.usePageDrafts.getState().drafts.doc, undefined);
        assert.equal(
          client.getQueryData(["studio", "doc", "content"]),
          undefined,
        );
        client.clear();
      }
    }
  } finally {
    drafts.discardPageDraft("doc");
    globalThis.fetch = originalFetch;
  }
});

test("reads started before save or archive cannot replace acknowledged content", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const save of [
      drafts.savePageDraft,
      drafts.preserveAndLoadPage,
    ]) {
      const client = new QueryClient();
      const key = studioKeys.content("doc");
      const saved = { ...base, body: "Saved", contentHash: "c".repeat(64) };
      let release!: (response: Response) => void;
      globalThis.fetch = async (_url, init) =>
        init?.method === "PUT"
          ? Response.json(saved)
          : new Promise<Response>((resolve) => {
              release = resolve;
            });
      const oldRead = client
        .fetchQuery({
          queryKey: key,
          queryFn: () => getPage("token", "doc"),
        })
        .catch(() => {});
      drafts.changePageDraft("doc", "Saved", base, "token", client);
      await save("doc", "token", client);
      release(Response.json(base));
      await oldRead;
      assert.equal((client.getQueryData(key) as typeof base).body, "Saved");
      client.clear();
    }
  } finally {
    drafts.discardPageDraft("doc");
    globalThis.fetch = originalFetch;
  }
});

test("same-body block moves are persisted with identities and their own revision",async()=>{
  const client=new QueryClient(),originalFetch=globalThis.fetch;
  const structured={...base,body:"Same\n\nSame",structure:{schemaVersion:1,generation:1,prefix:"",blocks:[
    {id:"block_first111",type:"paragraph",version:1,markdown:"Same\n\n"},
    {id:"block_second22",type:"paragraph",version:1,markdown:"Same"},
  ]}};
  const hints=[{id:"block_second22",from:0,to:6},{id:"block_first111",from:6,to:10}];
  let writes=0;
  globalThis.fetch=async(_url,init)=>{
    writes++;assert.equal(init?.method,"PUT");assert.deepEqual(JSON.parse(String(init?.body)).blockHints,hints);
    return Response.json({...structured,revisionID:"c".repeat(64),structure:{...structured.structure,generation:2,blocks:structured.structure.blocks.map((b,i)=>({...b,id:hints[i].id}))}});
  };
  try {
    drafts.changePageDraft("doc",structured.body,structured,"token",client,hints);
    assert.equal(await drafts.savePageDraft("doc","token",client),true);
    assert.equal(writes,1);assert.equal(drafts.usePageDrafts.getState().drafts.doc,undefined);
  } finally {drafts.discardPageDraft("doc");globalThis.fetch=originalFetch;client.clear();}
});
