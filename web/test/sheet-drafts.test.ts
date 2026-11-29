import assert from "node:assert/strict";
import { after, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";
const server = await createTestViteServer();
const drafts = await server.ssrLoadModule("/src/studio/sheetDrafts.ts");
const key = ["studio", "table", "content"];
const base = () => ({
  itemID: "table",
  body: {
    columns: [
      { id: "a", name: "A", type: "text" },
      { id: "b", name: "B", type: "text" },
    ],
    rows: [{ id: "r", cells: { a: "Original", b: "Original" } }],
  },
  contentHash: "a".repeat(64),
  revisionID: "b".repeat(64),
});
after(() => server.close());
function context() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(key, base());
  return client;
}
test("raw input rebases onto an AI update to another cell without sending a whole-body replacement", async () => {
  const client = context(),
    fetch = globalThis.fetch;
  const latest = base();
  latest.body.rows[0].cells.b = "AI";
  try {
    drafts.editSheetCell("table", "r", "a", "Human", "token", client);
    client.setQueryData(key, latest);
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "POST") {
        const request = JSON.parse(String(init.body));
        assert.equal(request.body, undefined);
        assert.deepEqual(request.operations, [
          { kind: "set_cell", rowID: "r", columnID: "a", value: "Human" },
        ]);
        latest.body.rows[0].cells.a = "Human";
      }
      return Response.json(latest);
    };
    assert.equal(await drafts.saveSheetDraft("table", "token", client), true);
    assert.deepEqual((client.getQueryData(key) as any).body.rows[0].cells, {
      a: "Human",
      b: "AI",
    });
    assert.equal(drafts.useSheetDrafts.getState().drafts.table, undefined);
  } finally {
    globalThis.fetch = fetch;
    drafts.discardSheetDraft("table");
    client.clear();
  }
});
test("typing during a save survives acknowledgement and can be saved afterwards", async () => {
  const client = context(),
    fetch = globalThis.fetch;
  let resolve!: (response: Response) => void;
  const saved = base();
  saved.body.rows[0].cells.a = "First";
  try {
    globalThis.fetch = async (_url, init) =>
      init?.method === "POST"
        ? new Promise((done) => {
            resolve = done;
          })
        : Response.json(saved);
    drafts.editSheetCell("table", "r", "a", "First", "token", client);
    const pending = drafts.saveSheetDraft("table", "token", client);
    drafts.editSheetCell("table", "r", "a", "Second", "token", client);
    resolve(Response.json(saved));
    await pending;
    assert.equal(
      drafts.useSheetDrafts.getState().drafts.table.cells["r/a"].text,
      "Second",
    );
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "POST") {
        assert.equal(
          JSON.parse(String(init.body)).operations[0].value,
          "Second",
        );
        saved.body.rows[0].cells.a = "Second";
      }
      return Response.json(saved);
    };
    assert.equal(await drafts.saveSheetDraft("table", "token", client), true);
    assert.equal(drafts.useSheetDrafts.getState().drafts.table, undefined);
  } finally {
    globalThis.fetch = fetch;
    drafts.discardSheetDraft("table");
    client.clear();
  }
});
test("retry retains the exact request ID and payload after a lost response, then refreshes newer canonical content", async () => {
  const client = context(),
    fetch = globalThis.fetch;
  const requests: any[] = [];
  const acknowledged = base(),
    latest = base();
  acknowledged.body.rows[0].cells.a = "Human";
  latest.body.rows[0].cells = { a: "Human", b: "Later AI" };
  try {
    globalThis.fetch = async (_url, init) => {
      if (init?.method !== "POST") return Response.json(latest);
      requests.push(JSON.parse(String(init.body)));
      if (requests.length === 1) throw new Error("lost response after commit");
      return Response.json(acknowledged);
    };
    drafts.editSheetCell("table", "r", "a", "Human", "token", client);
    assert.equal(await drafts.saveSheetDraft("table", "token", client), false);
    assert.equal(await drafts.saveSheetDraft("table", "token", client), true);
    assert.deepEqual(requests[0], requests[1]);
    assert.equal(
      (client.getQueryData(key) as any).body.rows[0].cells.b,
      "Later AI",
    );
  } finally {
    globalThis.fetch = fetch;
    drafts.discardSheetDraft("table");
    client.clear();
  }
});
test("deleted targets and invalid raw values remain unsaved instead of being silently dropped", async () => {
  const client = context(),
    fetch = globalThis.fetch;
  try {
    drafts.editSheetCell("table", "r", "a", "Retained", "token", client);
    const latest = base();
    latest.body.rows = [];
    client.setQueryData(key, latest);
    globalThis.fetch = async () => {
      throw new Error("must not write deleted target");
    };
    assert.equal(await drafts.saveSheetDraft("table", "token", client), false);
    assert.equal(
      drafts.useSheetDrafts.getState().drafts.table.cells["r/a"].text,
      "Retained",
    );
    assert.equal(
      drafts.useSheetDrafts.getState().drafts.table.error,
      "sheet.error.deleted",
    );
    drafts.discardSheetDraft("table");
    const numeric: any = base();
    numeric.body.columns[0].type = "number";
    numeric.body.rows[0].cells.a = 1;
    client.setQueryData(key, numeric);
    drafts.editSheetCell("table", "r", "a", "invalid", "token", client);
    assert.equal(await drafts.saveSheetDraft("table", "token", client), false);
    assert.equal(
      drafts.useSheetDrafts.getState().drafts.table.cells["r/a"].text,
      "invalid",
    );
  } finally {
    globalThis.fetch = fetch;
    drafts.discardSheetDraft("table");
    client.clear();
  }
});
test("deletion during a save does not resurrect the buffer or cached content", async () => {
  const client = context(),
    fetch = globalThis.fetch;
  let resolve!: (response: Response) => void;
  try {
    globalThis.fetch = async () =>
      new Promise((done) => {
        resolve = done;
      });
    drafts.editSheetCell("table", "r", "a", "Saving", "token", client);
    const pending = drafts.saveSheetDraft("table", "token", client);
    drafts.discardSheetDraft("table");
    client.removeQueries({ queryKey: key });
    resolve(Response.json(base()));
    assert.equal(await pending, false);
    assert.equal(drafts.useSheetDrafts.getState().drafts.table, undefined);
    assert.equal(client.getQueryData(key), undefined);
  } finally {
    globalThis.fetch = fetch;
    drafts.discardSheetDraft("table");
    client.clear();
  }
});

test("a read started before a save cannot replace the acknowledged table", async () => {
  const client = context(),
    originalFetch = globalThis.fetch;
  let release!: (response: Response) => void;
  let reads = 0;
  const saved = base();
  saved.body.rows[0].cells.a = "Saved";
  const { getSheet } = await server.ssrLoadModule("/src/studio/client.ts");
  try {
    globalThis.fetch = async (_url, init) => {
      if (init?.method === "POST") return Response.json(saved);
      if (++reads === 1)
        return new Promise((done) => {
          release = done;
        });
      return Response.json(saved);
    };
    const oldRead = client
      .fetchQuery({
        queryKey: key,
        queryFn: () => getSheet("token", "table"),
        staleTime: 0,
      })
      .catch(() => {});
    drafts.editSheetCell("table", "r", "a", "Saved", "token", client);
    const pending = drafts.saveSheetDraft("table", "token", client);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release(Response.json(base()));
    await oldRead;
    await pending;
    assert.equal(
      (client.getQueryData(key) as any).body.rows[0].cells.a,
      "Saved",
    );
  } finally {
    globalThis.fetch = originalFetch;
    drafts.discardSheetDraft("table");
    client.clear();
  }
});
