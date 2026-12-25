const assert = require("node:assert/strict");
const test = require("node:test");
const { requestPath, allowedBusiness, checkOrigin, normalizeSettings, defaultSettings, defaultLANAddress, lanOrigin } = require("../remote-access-policy.cjs");

test("remote subtask archives are scoped to explicit archive and restore actions", () => {
  for (const path of ["/sessions/parent/children/archive", "/sessions/parent/children/child/archive", "/sessions/parent/children/child/restore"]) {
    assert.equal(allowedBusiness("POST", path), true);
    assert.equal(allowedBusiness("DELETE", path), false);
  }
  for (const path of ["/sessions/parent/children/restore", "/sessions/parent/children/child/delete", "/sessions/parent/archive"]) {
    assert.equal(allowedBusiness("POST", path), false);
  }
});

test("remote policy derives HTTP LAN from a concrete local IPv4 and requires HTTPS for relay", () => {
  const value = defaultSettings();
  value.enabled = true;
  value.lan = { enabled: true, port: 18443 };
  assert.deepEqual(normalizeSettings(value).lan, value.lan);
  assert.equal(lanOrigin("192.168.1.10", 18443), "http://192.168.1.10:18443");
  assert.equal(lanOrigin("192.168.1.10", 80), "http://192.168.1.10");
  for (const listenHost of ["0.0.0.0", "8.8.8.8", "::"]) assert.deepEqual(normalizeSettings({ ...value, lan: { ...value.lan, listenHost } }).lan, value.lan);
  for (const port of [0, -1, 65536]) assert.throws(() => normalizeSettings({ ...value, lan: { ...value.lan, port } }));
  for (const url of ["http://relay.example", "https://user:pass@example.com", "https://example.com/path", "https://example.com?token=secret"]) assert.throws(() => normalizeSettings({ ...value, relay: { enabled: true, url } }));
});

test("remote policy preserves permitted session queries and rejects desktop mismatch, traversal and daemon-token URLs", () => {
  assert.deepEqual(requestPath("/d/desktop_a/api/sessions/s1/events?after=4", "desktop_a"), { pathname: "/api/sessions/s1/events", search: "?after=4" });
  for (const path of ["//evil.example", "/d/other/api/sessions", "/api/../settings", "/api/%2e%2e/settings", "/api/sessions%2fs1", "/api/sessions%252fs1", "/api/sessions?token=secret", "/api/sessions?api=http://evil.example", "/api/sessions?url=http://evil.example", "/api/\\settings"]) assert.throws(() => requestPath(path, "desktop_a"), path);
});

test("remote business allowlist admits owner conversation actions and rejects machine/configuration paths", () => {
  assert.equal(allowedBusiness("POST", "/sessions/s1/project/file"), true);
  assert.equal(allowedBusiness("DELETE", "/sessions/s1/project/file"), false);
  assert.equal(allowedBusiness("GET", "/sessions/s1/output-image"), true);
  assert.equal(allowedBusiness("POST", "/sessions/s1/output-image"), false);
  assert.equal(allowedBusiness("GET", "/sessions/s1/output-turns"), true);
  assert.equal(allowedBusiness("POST", "/sessions/s1/output-turns"), false);
  for (const [method, path] of [["GET", "/sessions"], ["POST", "/sessions"], ["GET", "/sessions/s1/events"], ["POST", "/sessions/s1/submit"], ["POST", "/sessions/s1/cancel"], ["POST", "/sessions/s1/approvals/a1/approve"], ["POST", "/sessions/s1/input-requests/r1"], ["GET", "/sessions/s1/input-requests/turn_1%3Aquestion_call"], ["POST", "/sessions/s1/input-requests/turn_1%3Aquestion_call"], ["POST", "/sessions/s1/messages/search"], ["POST", "/sessions/s1/attachments"], ["GET", "/projects"]]) assert.equal(allowedBusiness(method, path), true, `${method} ${path}`);
  for (const [method, path] of [["GET", "/providers"], ["GET", "/settings"], ["GET", "/remote/access"], ["POST", "/remote/pairings"], ["GET", "/desktop/about"], ["POST", "/sessions/s1/desktop/screenshot"], ["DELETE", "/sessions/s1"], ["POST", "/projects"], ["GET", "/plugins/private/mcp-config"], ["GET", "/mcp/browser-sessions"], ["POST", "/sessions/s1/audio/input"], ["POST", "/sessions/s1/browser/actions"]]) assert.equal(allowedBusiness(method, path), false, `${method} ${path}`);
});

test("remote origin and Fetch Metadata checks reject cross-site reads and all missing-origin writes", () => {
  const expected = "https://phone.example.com";
  checkOrigin({ origin: expected, "sec-fetch-site": "same-origin" }, expected, "POST");
  checkOrigin({}, expected, "GET");
  for (const [headers, method] of [[{}, "POST"], [{ origin: "https://evil.example" }, "GET"], [{ origin: expected, "sec-fetch-site": "same-site" }, "POST"], [{ "sec-fetch-site": "cross-site" }, "GET"]]) assert.throws(() => checkOrigin(headers, expected, method), { code: "remote_origin_rejected" });
});


test("remote defaults select an available private IPv4 on macOS and Windows without enabling listeners", () => {
  for (const [name, address] of [["en0", "192.168.1.24"], ["Wi-Fi", "10.1.2.3"], ["以太网", "192.168.77.10"]]) {
    const interfaces = { lo: [{ address: "127.0.0.1", internal: true }], tunnel: [{ address: "100.64.0.2", internal: false }], [name]: [{ address: "fe80::1", internal: false }, { address, internal: false }] };
    const defaults = defaultSettings();
    assert.equal(defaultLANAddress(interfaces), address);
    assert.equal(defaults.enabled, false);
    assert.equal(defaults.lan.enabled, false);
  }
  assert.equal(defaultLANAddress({ lo: [{ address: "127.0.0.1", internal: true }], offline: [{ address: "169.254.1.1", internal: false }] }), "");
});
