import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchAccountAvatar, localizeAccountAvatar } from "../src/studio/accountAvatar.ts";

test("only the selected App account avatar in a query is converted to a sandbox-safe image", async () => {
  const originalFetch = globalThis.fetch;
  const avatar = "https://avatars.githubusercontent.com/u/6175845?v=4";
  const queryAvatar = "https://avatars.githubusercontent.com/u/6175845?u=cache-key&v=4";
  const requests: Array<{ url: string; options: RequestInit }> = [];
  globalThis.fetch = (async (url, options) => {
    requests.push({ url: String(url), options: options || {} });
    return new Response(Uint8Array.of(0xff, 0xd8, 0xff), {
      headers: { "content-type": "image/jpeg", "content-length": "3" },
    });
  }) as typeof fetch;
  try {
    const result = { data: { data: { viewer: { avatarUrl: queryAvatar, other: queryAvatar } } }, requestID: "one" };
    const localized = await localizeAccountAvatar(result, avatar, new AbortController().signal);
    assert.equal(localized.data.data.viewer.avatarUrl, "data:image/jpeg;base64,/9j/");
    assert.equal(localized.data.data.viewer.other, queryAvatar, "non-avatar fields retain their URL");
    assert.equal(result.data.data.viewer.avatarUrl, queryAvatar, "the App result is not mutated");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, avatar);
    assert.equal(requests[0].options.credentials, "omit");
    assert.equal(requests[0].options.redirect, "error");
    assert.equal(requests[0].options.referrerPolicy, "no-referrer");
    const unmatched = await localizeAccountAvatar(result, "https://avatars.githubusercontent.com/u/other?v=4", new AbortController().signal);
    assert.equal(unmatched, result);
    assert.equal(requests.length, 1, "an arbitrary URL in canvas data does not trigger a fetch");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("avatar loading rejects local URLs, unsupported images, and oversized responses", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } });
  }) as typeof fetch;
  try {
    const signal = new AbortController().signal;
    await assert.rejects(fetchAccountAvatar("http://127.0.0.1/avatar", signal));
    await assert.rejects(fetchAccountAvatar("https://127.0.0.1/avatar", signal));
    await assert.rejects(fetchAccountAvatar("https://localhost/avatar", signal));
    assert.equal(calls, 0);
    await assert.rejects(fetchAccountAvatar("https://avatars.githubusercontent.com/u/1", signal), /Unsupported/);
    globalThis.fetch = (async () => new Response("a", {
      headers: { "content-type": "image/png", "content-length": "262145" },
    })) as typeof fetch;
    await assert.rejects(fetchAccountAvatar("https://avatars.githubusercontent.com/u/1", signal), /too large/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
