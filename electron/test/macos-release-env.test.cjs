const assert = require("node:assert/strict");
const test = require("node:test");
const path=require('node:path');
const os=require('node:os');
const { buildMacPackagingEnvironment, parseDeveloperIdentities } = require("../../packaging/macos-release-env.cjs");

test("finds a valid Developer ID identity", () => {
  assert.deepEqual(parseDeveloperIdentities('1) ABCDEF "Developer ID Application: Example (TEAM)"'), ["Developer ID Application: Example (TEAM)"]);
});

test("Mac packaging defaults to the saved local notary profile", () => {
  const env = buildMacPackagingEnvironment({ PUDDING_UPDATE_MODE: "manual" }, "identity");
  assert.equal(env.PUDDING_MAC_IDENTITY, "identity");
  assert.equal(env.APPLE_KEYCHAIN_PROFILE, "pudding-notary");
  assert.equal(env.PUDDING_UPDATE_MODE, undefined);
  assert.equal(env.PUDDING_MAC_WEBAUTHN_PROFILE,path.join(os.homedir(),'.config','pudding','signing','release.provisionprofile'));
});

test("explicit Apple credentials do not inject a keychain profile", () => {
  const env = buildMacPackagingEnvironment({ PUDDING_MAC_WEBAUTHN_PROFILE:'/profiles/release.provisionprofile',APPLE_ID: "developer@example.invalid", APPLE_APP_SPECIFIC_PASSWORD: "test", APPLE_TEAM_ID: "TEAM" }, "identity");
  assert.equal(env.APPLE_KEYCHAIN_PROFILE, undefined);
  assert.equal(env.PUDDING_MAC_WEBAUTHN_PROFILE,'/profiles/release.provisionprofile');
});

test("Mac packaging rejects incomplete or competing notarization credentials", () => {
  assert.throws(() => buildMacPackagingEnvironment({ APPLE_ID: "developer@example.invalid" }, "identity"), /credentials are incomplete/);
  assert.throws(() => buildMacPackagingEnvironment({ APPLE_KEYCHAIN_PROFILE: "pudding-notary", APPLE_ID: "developer@example.invalid", APPLE_APP_SPECIFIC_PASSWORD: "test", APPLE_TEAM_ID: "TEAM" }, "identity"), /multiple notarization methods/);
});
