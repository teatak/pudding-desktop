const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");

const { daemonProtocolVersion, probePuddingDaemon, requireDaemonUI } = require("../daemon-health.cjs");

test("daemon probe requires authenticated pudding identity", async () => {
  let request;
  const fetchImpl = async (url, options) => {
    request = { url, options };
    const challenge = new URL(url).searchParams.get("challenge");
    return {
      ok: true,
      async json() {
        return {
          service: "puddingd",
          protocolVersion: daemonProtocolVersion,
          proof: crypto.createHmac("sha256", "token").update(challenge).digest("hex"),
        };
      },
    };
  };

  assert.equal(await probePuddingDaemon("http://127.0.0.1:9669/", " token ", { fetchImpl }), true);
  assert.match(request.url, /^http:\/\/127\.0\.0\.1:9669\/desktop\/health\?challenge=[a-f0-9]{64}$/);
  assert.equal(request.options.headers, undefined);
  assert.equal(request.options.redirect, "error");
});

test("daemon probe rejects arbitrary listeners and protocol mismatches", async () => {
  const response = (payload, ok = true) => async () => ({ ok, json: async () => payload });

  assert.equal(
    await probePuddingDaemon("http://127.0.0.1:9669", "token", {
      fetchImpl: response({ service: "other", protocolVersion: daemonProtocolVersion, proof: "00" }),
    }),
    false,
  );
  assert.equal(
    await probePuddingDaemon("http://127.0.0.1:9669", "token", {
      fetchImpl: response({ service: "puddingd", protocolVersion: daemonProtocolVersion + 1, proof: "00" }),
    }),
    false,
  );
  assert.equal(
    await probePuddingDaemon("http://127.0.0.1:9669", "token", {
      fetchImpl: response({ service: "puddingd", protocolVersion: daemonProtocolVersion, proof: "00" }),
    }),
    false,
  );
  assert.equal(
    await probePuddingDaemon("http://127.0.0.1:9669", "token", { fetchImpl: response({}, false) }),
    false,
  );
});

test("daemon probe treats timeout as unavailable", async () => {
  const fetchImpl = (_url, options) =>
    new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  assert.equal(
    await probePuddingDaemon("http://127.0.0.1:9669", "token", { fetchImpl, timeoutMs: 5 }),
    false,
  );
});


test("an authenticated API-only daemon is rejected before loading the renderer", async () => {
  const response = (status, type) => async () => new Response(null, { status, headers: { "Content-Type": type } });
  await assert.rejects(requireDaemonUI("http://127.0.0.1:9679", {
    fetchImpl: response(404, "text/plain"),
  }), /does not serve the desktop UI/);
  await assert.rejects(requireDaemonUI("http://127.0.0.1:9679", {
    fetchImpl: response(200, "application/json"),
  }), /does not serve the desktop UI/);
  await requireDaemonUI("http://127.0.0.1:9679", {
    fetchImpl: async (url, options) => {
      assert.equal(url, "http://127.0.0.1:9679/");
      assert.equal(options.method, "HEAD");
      assert.equal(options.redirect, "error");
      return new Response(null, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    },
  });
});

test("renderer availability check is bounded when the daemon stops responding", async () => {
  await assert.rejects(requireDaemonUI("http://127.0.0.1:9679", {
    timeoutMs: 5,
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }),
  }), /aborted/);
});
