import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { createTestViteServer } from "./vite-test-server.ts";

const server = await createTestViteServer();
const { removeBrowserHistoryFromCache } = await server.ssrLoadModule("/src/browser/historyCache.ts");
const { queryKeys } = await server.ssrLoadModule("/src/api/queryKeys.ts");
const keys = [
  [...queryKeys.browserHistory(""), 5],
  [...queryKeys.browserHistory(""), 1000],
  [...queryKeys.browserHistory("example"), 1000],
  queryKeys.browserHistoryRecent(16),
];

for (const entryID of [undefined, "deleted"]) {
  test(`${entryID ? "deleting an entry" : "clearing history"} updates inactive recent, full, search and start-page caches`, async () => {
    const client = new QueryClient();
    const history = [{ id: "deleted" }, { id: "kept" }];
    keys.forEach(key => client.setQueryData(key, { history }));
    const unrelated = ["browser", "tabs", "session"];
    client.setQueryData(unrelated, { tabs: ["unchanged"] });
    await removeBrowserHistoryFromCache(client, entryID);
    for (const key of keys) {
      assert.deepEqual(client.getQueryData(key), { history: entryID ? [{ id: "kept" }] : [] });
      assert.equal(client.getQueryState(key)?.isInvalidated, true, "next visit can refill the recent limit");
    }
    assert.deepEqual(client.getQueryData(unrelated), { tabs: ["unchanged"] });
    client.clear();
  });
}

test("an old history response cannot resurrect deleted visits after switching views", async () => {
  const client = new QueryClient();
  const key = keys[0];
  client.setQueryData(key, { history: [{ id: "deleted" }] });
  let finish!: (value: object) => void;
  const request = client.fetchQuery({ queryKey: key, queryFn: () => new Promise(resolve => { finish = resolve; }) });
  const cancelled = request.catch(() => undefined);
  await removeBrowserHistoryFromCache(client);
  finish({ history: [{ id: "deleted" }] });
  await cancelled;
  assert.deepEqual(client.getQueryData(key), { history: [] });
  client.clear();
});
