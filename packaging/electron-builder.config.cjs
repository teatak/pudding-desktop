const path = require("node:path");

const packageMetadata = require("../package.json");
const webPackageMetadata = require("../web/package.json");
const { resolveReleaseChannel } = require("./release-channel.cjs");
const { buildResources: storeBuildResources } = require("./windows-store-icons.cjs");
const { buildProfile } = require("../electron/runtime-profile.cjs");
const { minimumVersion } = require("./macos/minimum-version.cjs");

const root = path.resolve(__dirname, "..");
const windows = process.platform === "win32";
// Microsoft Store builds are AppX packages that the Store signs, hosts and updates.
const windowsStore = windows && process.env.PUDDING_WINDOWS_STORE === "1";
const profile = buildProfile(windows ? (process.env.PUDDING_BUILD_CHANNEL || "dev") : "release");
if (windowsStore && !profile.release) throw new Error("Store packaging requires explicit --release");
if (windows && profile.release && !windowsStore) throw new Error("Windows releases require --store");
if (process.env.PUDDING_PACKAGING_PIPELINE !== "1") {
  throw new Error("direct Electron Builder packaging is unsupported; run make desktop-bundle");
}
if (windows && process.env.PUDDING_WINDOWS_UNSIGNED !== "1") {
  throw new Error("Windows packaging currently requires explicit --unsigned local validation");
}
const requestedSigningIdentity = String(process.env.PUDDING_MAC_IDENTITY || "-").trim() || "-";
const signingIdentity = normalizeSigningIdentity(requestedSigningIdentity);
if (String(process.env.PUDDING_UPDATE_MODE || "").trim()) {
  throw new Error("PUDDING_UPDATE_MODE is no longer supported; desktop updates are always automatic");
}
const requestedVersion = String(process.env.PUDDING_APP_VERSION || "").trim();
const releaseVersion = requestedVersion || packageMetadata.version;
const releaseChannel = resolveReleaseChannel(process.env.PUDDING_RELEASE_CHANNEL, releaseVersion);
if (windowsStore && releaseChannel.channel !== "stable") throw new Error("Store builds require a stable version");
const electronVersion = exactElectronVersion(webPackageMetadata.devDependencies?.electron);
const notarizationConfigured =
  Boolean(String(process.env.APPLE_KEYCHAIN_PROFILE || "").trim()) ||
  Boolean(process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID) ||
  Boolean(process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER);
if (!windows && signingIdentity === "-") {
  throw new Error("PUDDING_MAC_IDENTITY is required for macOS desktop packaging");
}
if (!windows && !notarizationConfigured) {
  throw new Error("Developer ID builds require Apple notarization credentials");
}

const extraMetadata = {
  puddingBuildChannel: profile.channel,
  puddingReleaseChannel: releaseChannel.channel,
};
if (requestedVersion) {
  extraMetadata.version = requestedVersion;
}

module.exports = {
  appId: profile.appId,
  productName: profile.name,
  electronVersion,
  forceCodeSigning: !windows,
  asar: true,
  artifactName: "${productName}-${version}-${arch}.${ext}",
  extraMetadata,
  directories: {
    output: windows ? profile.output : "dist/release",
    // AppX logos are read from <buildResources>/appx.
    ...(windowsStore ? { buildResources: storeBuildResources } : {}),
  },
  files: [
    "electron/**/*.cjs",
    "electron/browser-prompt.html",
    "electron/browser-network-auth.html",
    "electron/startup-recovery.html",
    "electron/browser-webauthn-picker.html",
    "electron/locales.json",
    "electron/local-file-types.json",
    "electron/locales/*.json",
    "electron/WidgetComponents.tsx",
    "web/contracts/runtime.json",
    "web/contracts/widget.json",
    "web/contracts/plugin.json",
    "web/contracts/*.mjs",
    "!electron/smoke{,/**/*}",
    "!electron/test{,/**/*}",
    "package.json",
  ],
  extraResources: [
    // Copy from the arch directory: electron-builder always drops a node_modules
    // at the root of `from`, which would leave the widget compiler without its dependencies.
    { from: "dist/widget-runtime/${arch}", to: "widget-runtime" },
    { from: "web/dist", to: "app/web/dist" },
    { from: windows ? "assets/windows/AppIcon.png" : "assets/macos/AppIcon.png", to: "AppIcon.png" },
    ...(!windows ? [
      { from: "assets/macos/TrayTemplate.png", to: "TrayTemplate.png" },
      { from: "packaging/macos/zh-Hans.lproj", to: "zh-Hans.lproj" },
      { from: "packaging/macos/zh-Hant.lproj", to: "zh-Hant.lproj" },
    ] : []),
  ],
  afterPack: path.join(root, "packaging", "electron-builder-after-pack.cjs"),
  ...(!windows ? { mac: {
    category: "public.app-category.productivity",
    icon: "assets/macos/AppIcon.icns",
    identity: signingIdentity,
    hardenedRuntime: true,
    ...require('./macos-webauthn.cjs').releaseWebAuthnSigning({
      identity:requestedSigningIdentity, appID:profile.appId,
      profilePath:process.env.PUDDING_MAC_WEBAUTHN_PROFILE,
      teamID:process.env.PUDDING_MAC_TEAM_ID || '', outputDir:path.join(root,'dist','packaging'),
    }),
    entitlementsInherit: "packaging/macos/entitlements.plist",
    target: ["dmg", "zip"],
    extendInfo: {
      LSHasLocalizedDisplayName: true,
      LSMinimumSystemVersion: minimumVersion("arm64"),
      NSCameraUsageDescription: "Pudding uses the camera when you choose to capture a photo.",
      NSLocalNetworkUsageDescription:
        "Pudding uses your local network to access local services you choose.",
      NSMicrophoneUsageDescription: "Pudding uses the microphone for local dictation.",
      NSScreenCaptureUsageDescription:
        "Pudding captures the screen only when you choose to take a desktop screenshot.",
    },
  }} : { win: {
    target: [windowsStore ? "appx" : "dir"],
    icon: "assets/windows/AppIcon.png",
    signExecutable: false,
  }, appx: {
    // Package identity reserved in Partner Center for the Teatak publisher.
    identityName: "Teatak.Pudding",
    publisher: "CN=B4CD8474-3C41-4CDF-A03E-3610A8D0DE64",
    publisherDisplayName: "Teatak",
    applicationId: "Pudding",
    displayName: "Pudding",
    backgroundColor: "transparent",
    languages: ["zh-CN", "en-US"],
    minVersion: "10.0.19041.0",
    maxVersionTested: "10.0.26100.0",
    artifactName: "${productName}-${version}-windows-${arch}.${ext}",
  }}),
  protocols: [
    {
      name: profile.name,
      schemes: [profile.protocol],
    },
  ],
  ...(!windows ? { dmg: {
    background: "assets/macos/dmg-background.tiff",
    contents: [
      { x: 165, y: 210, type: "file" },
      { x: 475, y: 210, type: "link", path: "/Applications" },
    ],
    iconSize: 92,
    iconTextSize: 13,
    title: "Pudding ${version}",
    window: {
      width: 640,
      height: 400,
    },
  }} : {}),
  // Windows is Store-only, with no GitHub updater metadata for either architecture.
  // Packaging uses --publish never; Mac uploading is a separate release step.
  publish: windows ? null : [
    {
      provider: "github",
      owner: "teatak",
      repo: "pudding",
      channel: releaseChannel.updateChannel,
      releaseType: releaseChannel.releaseType,
    },
  ],
};

function normalizeSigningIdentity(identity) {
  if (identity === "-") {
    return identity;
  }
  return identity.replace(/^Developer ID Application:\s*/i, "");
}

function exactElectronVersion(version) {
  const normalized = String(version || "").trim();
  if (!/^\d+\.\d+\.\d+$/.test(normalized)) {
    throw new Error("web devDependency electron must use an exact x.y.z version");
  }
  return normalized;
}
