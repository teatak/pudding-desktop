# Desktop Release

Build once, verify once, and publish the verified candidate. Mac and Windows share the source version but
publish independently; Mac does not wait for Microsoft Store certification. Keep existing logos and Store
promotional images unless the owner explicitly requests a change.

## Routine release

### Default release conventions (unless specified otherwise)

- **Version**: Determined by the release agent using SemVer based on `desktop` and `core` changes since the last published release (patch for fixes or minor tweaks, minor for new features).
- **Platforms**: Build and release both macOS and Windows Store stable channels by default.
- **Changes and worktree**: Include all changes since the previous release; review, commit, and push existing worktree changes before starting the build unless told otherwise.
- **Core pin**: Check `pudding-core` for newer changes (including pending worktree edits), commit and push them first, then update `core.lock.json` and run `npm run core:prepare`.

After the version, core pin and release notes are committed and pushed:

```sh
# Build and verify local candidates for both platforms
make desktop-release-run RELEASE_ARGS='prepare --config dist/windows-vm.json'

# Inspect the exact receipt; complete any change-specific upgrade/migration acceptance
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=status

# Once authorized, recover/create the public draft, verify it, then publish Mac
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=publish
```

`prepare` runs the full build checks and retains accepted packages locally. It does not upload packages to
GitHub, create a draft, or publish. The generated
`acceptance-summary.md` is build evidence, not proof of database migration, live Store upgrade or native relaunch
acceptance. Continue to select additional checks by [change impact](#pre-release-assessment).

Mac and Windows build concurrently; Windows architectures run serially with independent results. Mac's receipt
is usable as soon as Mac passes, even while Windows is running. Mac draft/publication verifies only the Mac candidate;
missing or changed Windows artifacts cannot block it. The local `status` command still verifies all passed platforms.
Use the separate `store-prepare` / `store-submit` commands for both accepted Windows APPX files;
Microsoft certification remains asynchronous. See [Store API setup and recovery](windows-store-api.md)
and [build configuration and recovery](desktop-build.md).

```sh
# Same source/toolchain: reconnect running work and retry only failed units
make desktop-release-run RELEASE_ARGS='prepare --resume /absolute/path/to/build-result.json --config dist/windows-vm.json'
```

A source or build-toolchain change requires a new candidate. Old receipts remain valid for status and
publication, but cannot resume without the new `build-state.json`. For upload interruption, repeat `publish`
against the same receipt, or repeat the corresponding Store upload command; never rebuild accepted bytes. Use `draft` instead of `publish` if a
separate public-draft review is needed. Existing `desktop-build-*`, `desktop-publish` and
`desktop-release-finalize` commands remain available with their original responsibilities.

## Repository and core revision

Run all desktop commands in `pudding-desktop`. `core.lock.json` pins one full core SHA;
`scripts/core-dependency.cjs` checks it out into ignored `.core/source` and exports its
contracts into ignored `web/contracts`. Do not edit the generated files.

For a core update, commit and push the intended core revision first, update `core.lock.json`,
then run `npm run core:prepare` and the desktop checks. Development may use
`PUDDING_CORE_DIR=/absolute/path/to/pudding-core`; packaging accepts this override only
when its HEAD matches the lock and its worktree is clean. There is no tracking of core `main`.
Core is public under Apache-2.0. Desktop CI uses the built-in GitHub token to check it out; no cross-repository secret is required.

The core daemon no longer embeds the UI. Packaging copies `web/dist` to
`Contents/Resources/app/web/dist`, outside ASAR, and Electron passes that absolute path
with `-ui-dir`. The existing loopback page origin and user-data directories remain unchanged.
Core runtime and language-server builds run in the selected core checkout; Swift helpers,
UI, signing, notarization and final artifacts belong to desktop.

The release manifest records both the desktop source tag/commit and the locked core SHA.
New application tags belong to `teatak/pudding-desktop`; old application tags in core are
preserved. Public release assets and update feeds stay in `teatak/pudding`.
Artifact ownership, Store material revisions, and website references follow the canonical
[release artifact management convention](https://github.com/teatak/pudding/blob/main/docs/artifact-management.md).
Keep build and verification instructions here; do not duplicate that convention or overwrite a published
manifest when another channel uses the same app version with different source commits.

## CI execution

Desktop CI runs manually from **Actions → Desktop CI → Run workflow**. Pushes and pull
requests do not start it automatically. Desktop checks and local release validation remain
required. The website and OAuth Worker are maintained in the separate teatak.com repository;
their removed CI job is no longer part of this desktop workflow.

## Desktop license

Desktop and its pinned Core dependency are both released under the [Apache License 2.0](../LICENSE).
Third-party components retain their own terms and attribution. Previously published binaries retain
their bundled licenses. The package manifests declare Apache-2.0. Release builds copy the root
`LICENSE` to `PUDDING-LICENSE.txt` and verify it byte for byte, alongside third-party and Chromium notices.

## Version source

`package.json` is the canonical Pudding app version. `package-lock.json` must carry the same root version.

For a formal release, update both files with:

```bash
npm version 0.1.2 --no-git-tag-version
```

Commit and push that version before building or creating the release tag. `PUDDING_APP_VERSION` is only for
local cross-version update tests; do not use it for a formal release.

Preview releases use the next stable version with a beta suffix:

```bash
npm version 0.1.3-beta.1 --no-git-tag-version
```

Increment only the final beta number (`beta.2`, `beta.3`, ...), then remove the suffix for `0.1.3`. Git tags use
`v0.1.3-beta.1`. `preview` is the product-facing name; `beta` is the update channel understood by
electron-updater.

Ship the preview-channel setting in stable `0.1.2` first. The first preview offered through it should then be
`0.1.3-beta.1`; never publish `0.1.2-beta.*` after stable `0.1.2`, because SemVer treats that preview as older.

## Release invariants

- Stable candidates normally build macOS and Windows Store together: one app version, one Desktop commit
  and one locked core commit. Each platform must pass its own acceptance before submission/publication.
- Publishing is independent: Mac may ship as soon as its candidate is approved, without waiting for
  Windows build recovery or Store certification. Record actual channel availability; do not claim a
  Windows update is available merely because the Mac release is public.
- Scripts validate channel artifacts, not Partner Center certification. Only coordinate a shared public
  release window when the owner explicitly requests it; Store propagation remains asynchronous.
- Local bundle commands do not require a Git tag.
- Published releases always come from an annotated `v<package version>` tag.
- `package.json`, `package-lock.json`, and the lockfile root package must have the same version.
- Formal publishing rejects `PUDDING_APP_VERSION`; that override is only for local update tests.
- The worktree must be clean and the current branch must exactly match its upstream before creating a tag.
- Release tags and published assets are immutable. A correction always uses a new beta or patch version.
- A build receipt fixes the artifact directory, source commits, version, channel, sizes and hashes.
  Publish that candidate directly; never infer its source from the latest HEAD or substitute rebuilt files.
- `main` remains the development line. Use short-lived feature branches and temporary hotfix branches rather
  than permanent stable/preview branches.

## Pre-release assessment

Review the changed range against the latest published version and select additional checks by impact.
The isolated build already runs tests, packaging, signing/notarization, resource checks and packaged probes.
Do not repeat passing checks for the same immutable candidate during draft upload or final publication.
New changes, a failed check or an unresolved relevant issue require verification of the affected scope.

| Scope | Required acceptance |
| --- | --- |
| Every candidate | Automated tests/build/package checks in the build pipeline; source and SHA-256 checks at upload; review release notes and unresolved issues |
| Schema or persistence changes | Review migrations, released fingerprints and downgrade behavior; rehearse on a disposable database copy, including data preservation and rollback |
| Installer, updater, data paths, signing or helper identity changes | Relevant install/upgrade and native identity scenarios, including Store identity when affected |
| Remote, Relay, pairing or credential-storage changes | Relevant connection, reconnection and credential scenarios; do not rerun the entire matrix for unrelated patches |
| Product interaction changes | Targeted native UI regression; no requirement to regenerate marketing screenshots |
| Owner explicitly requests logo or promotional material changes | Produce the requested assets, then verify their applicable layouts, themes/scales and Store previews |

**Logo and Store promotional images are reused by default.** Version increments and routine releases do not
trigger new designs, screenshots, uploads, or the Windows light/dark × 100%/150%/200% icon matrix.
Only change these materials at the owner's explicit request. Automated checks of packaged icon resources
remain mandatory. If a defect or misleading old image is found, report it and request direction rather than
silently redesigning assets or expanding a release into a visual-production task.

When the schema changes, increment `currentSchemaVersion`, add a transactional forward migration, append the
immutable fingerprint, and test rollback plus backup. With no schema change, do not add an empty migration,
increment `PRAGMA user_version`, or inspect the user's live database on every release. Never rehearse a migration
against `~/.pudding/data/pudding.db` itself.

Keep `docs/archive/releases/release-report-<version>.md` brief: baseline and source pins, user-visible changes,
data/compatibility impact, completed check results and remaining issues. Link reusable acceptance evidence
instead of repeating old reports. Include a grouped `## Release Notes 草案` section; missing/empty notes block
draft creation. Candidate builds do not constitute approval to publish.

## Build

The supported macOS packaging command is:

```bash
make desktop-bundle
```

The isolated build calls this complete packaging entry internally. Use `desktop-release-run RELEASE_ARGS=prepare`
(or the build-only `desktop-build-all` / `desktop-build-mac`) for publishable receipts; `desktop-bundle` alone is for local package tests.
Do not invoke Electron Builder or files under `scripts/` directly. The target builds the web UI, release daemon, and language server before packaging, then runs the full
release verifier. It cross-compiles a separate Intel runtime on Apple Silicon and produces independent `arm64`
and `x64` apps; it does not create a universal app. Direct Electron Builder configuration loads are rejected by
a pipeline guard.

The first x64 build downloads checksum-pinned WebRTC Audio Processing and PortAudio sources, then caches their
build inputs under ignored `dist/` directories. Xcode command-line tools, Meson, Ninja, and pkg-config are
required. The current Sherpa ONNX binaries set the effective minimum versions to macOS 14.0 for arm64 and macOS
15.5 for x64; the verifier checks that each app advertises the matching requirement.

For a preview version, use `make desktop-preview-bundle`. Stable builds require an `x.y.z` version and preview
builds require `x.y.z-beta.n`; packaging fails when the version and release channel disagree.

Desktop updates check and download in the background without showing progress. Manually initiated downloads
(including manual update checks) show progress in the sidebar. Both modes show the ready-to-restart action
in the original sidebar position. The six-hour poll continues while an update awaits installation.
macOS downloads a replacement only when its version is newer than the one staged for restart.
Installation waits for an explicit restart or the next normal app quit.
The ready action waits for native Squirrel staging, not just completion of the ZIP download. Late query/download
callbacks during shutdown cannot start another download or show an installation prompt.
Every macOS package therefore requires a Developer ID identity and notarization credentials. It produces arm64 and x64
DMGs, ZIPs, their blockmaps, and one combined `latest-mac.yml` under
`dist/release`, then verifies:

- `Info.plist`, bundled `package.json`, and `latest-mac.yml` use the canonical version.
- All nine release artifacts exist and the update metadata references both architectures.
- The staged app plus the apps extracted from ZIP and DMG contain no read-only files that can block Squirrel.Mac.
- The app, daemon, language server, and bundled dylibs use the expected Developer ID and portable dependencies.
- Before signing, `afterPack` namespaces the main Electron executable and each Electron Helper's Mach-O UUID
  by its bundle ID, architecture and upstream UUID. This separates Pudding from the development Electron runtime;
  repeated identical builds keep identical UUIDs. Shared frameworks and dylibs are not rewritten.
  `Contents/Resources/pudding-electron-uuids.json` records original UUIDs for verification and upstream crash-symbol
  lookup. Staged, ZIP and DMG app checks reject missing provenance, unchanged or conflicting UUIDs. Never patch an
  installed/signed app in place. Bundle IDs and Developer ID signing identity remain unchanged across releases.
  Run `node electron/smoke/electron-uuids-smoke.cjs` on macOS to verify a temporary source-Electron copy with
  ad-hoc signing and main/renderer/utility process startup; this does not replace notarized release or wake testing.
- The app and daemon retain camera/audio-input entitlements, and the bundle declares camera, microphone, screen
  capture, and local-network usage descriptions. Unused Bluetooth and system-audio declarations are removed.
- The app bundles the current Pudding Desktop license, Electron/Chromium licenses, and generated notices for Go, npm, and native
  third-party components. The verifier checks the staged app and the copies extracted from ZIP and DMG.
- The managed-browser partition denies remote-page permission and device requests by default; native camera and
  microphone access remains daemon-owned.
- ZIP/DMG signatures, notarization tickets, Gatekeeper assessments, and the DMG checksum are valid.

The packaging pipeline automatically selects the only installed Developer ID Application identity and defaults
to the `pudding-notary` keychain profile. Set `PUDDING_MAC_IDENTITY` only when the keychain contains multiple
Developer ID identities. Alternative complete Apple ID or App Store Connect API notarization credentials are
also accepted; partial or competing credential methods are rejected.

The optional `Developer ID Application:` prefix is accepted and stripped before invoking Electron Builder.
`PUDDING_UPDATE_MODE` is no longer supported. The release verifier rejects unsigned or unstapled apps, unexpected
signing authorities, non-portable dylib paths, read-only bundle files, and artifacts that fail Gatekeeper.

## Publish

Publishing consumes an existing build receipt. Before the first build and upload on a Mac:

- Install a valid Developer ID Application certificate and private key in the login keychain.
- Run `make desktop-notary-store` to store notarization credentials as the `pudding-notary` keychain profile.
- Run `gh auth login` with an account that can create Releases in `teatak/pudding`.

Set `PUDDING_NOTARY_APPLE_ID` and `PUDDING_NOTARY_TEAM_ID` locally when running `desktop-notary-store`. It prompts for
the app-specific password. The password is stored only in Keychain. Run `make desktop-notary-check` at any time
to verify that the profile exists and Apple accepts the stored credentials. The packaging pipeline performs the
same check before packaging; uploading an already verified candidate does not contact Apple again.

After changing the version, commit and push it, then build using `desktop-build-all` or `desktop-build-mac`.
The build prints a `build-result.json` path and its upload command. Stable and preview use the same entry:

```bash
# Optional offline check: source, artifact names, sizes and hashes; no writes or network
make desktop-publish BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=--plan

# Create or resume the draft for the receipt's version and channel
make desktop-publish BUILD_RESULT=/absolute/path/to/build-result.json
```

The upload command requires a passed Mac result and validates its exact committed version/core pin, complete
artifact set, sizes and SHA-256. It reads files directly from the receipt's `mac/artifacts/` directory; do not
copy them to `dist/release`. It does not rerun tests, build, sign, notarize or repeat full package verification.
It then checks GitHub state and the clean pushed branch, creates or verifies the immutable annotated source tag
at the receipt's Desktop SHA, and uploads to a Draft Release in `teatak/pudding`. Later report-only commits do
not move the candidate tag to the current HEAD. Published versions cannot be uploaded again.

Before creating the public Draft Release, the script commits `releases/v<version>.json` to the public repository.
The manifest records the source tag and commit, channel, user-facing feature list, and SHA-256 plus size of every
release asset. Publishing the Draft creates the public tag at that unique manifest commit, so public tags are
meaningful release anchors and GitHub can order releases consistently. Do not create the public tag before the
Draft is published; GitHub detaches drafts that collide with an existing tag. The Release title keeps the full
`v<version>` form and its body is generated from the report's feature list.

Packaging and uploading are separate phases. The apps are fully built and verified first; the release script
then creates one draft and uploads its nine assets sequentially. A retry reuses the draft and skips only assets
whose uploaded size and SHA-256 match the candidate; completed mismatched uploads are rejected, not overwritten.
Missing or incomplete uploads are resumed. Source/tag/manifest protections remain in place.

The draft is not visible to update clients. The publish command verifies it automatically; it can also be
checked again with:

```bash
make desktop-release-status BUILD_RESULT=/absolute/path/to/build-result.json
```

Status and finalization both use the same build receipt as upload. They recheck local artifact hashes, the exact
remote asset set/sizes/digests, the public manifest at its immutable commit, the remote source tag, and any existing
public tag before a publish request. Status is read-only. A mismatch fails closed; rerun the upload command to
repair an interrupted/untagged draft. No packaging, signing or notarization is repeated.
If publication succeeded but its network response was lost, rerun `desktop-release-status` or
`desktop-release-finalize` with the same receipt. An already published release is fully verified, including a
mandatory public tag, then reported as published without any writes or changing the latest-release pointer.
After inspection, publish explicitly with:

```bash
make desktop-release-finalize BUILD_RESULT=/absolute/path/to/build-result.json
```

Finalizing a stable tag publishes a normal GitHub Release and marks it latest. Finalizing a beta tag publishes a
GitHub Prerelease without changing latest. Stable clients keep `allowPrerelease=false` and never receive a
preview package. Draft creation refuses an existing public release/tag. This check does not rebuild the app.

The source tag in `teatak/pudding-desktop` identifies the desktop commit for releases built from this public repository.
The manifest separately identifies the exact core SHA. The matching
tag in `teatak/pudding` identifies that version's release-manifest commit. Keep previous releases available for
rollback.

When a stable Desktop release first ships `builtin_request_capability`, enter the version, publication date
and six-month expiry in [Core’s capability tool retirement record](https://github.com/teatak/pudding-core/blob/main/docs/agent-modes-design.md#权限申请工具旧名退役).

The developer setting **Receive Pudding preview releases** opts the existing app into the beta channel. Preview
and stable builds intentionally share `Pudding.app`, the bundle identifier, and `~/.pudding`. Turning the setting
off disables future beta updates but never downgrades the installed app; the next higher stable release returns
the installation to stable code. Database migrations in previews must therefore be forward-only and remain in
the eventual stable release.

The public download page is permanently:

https://github.com/teatak/pudding/releases/latest

## Local package tests

Local macOS DMG/ZIP tests use the same Developer ID signing, notarization, and automatic-update configuration as a
published release. Use the build command above; unsigned macOS packages are intentionally unsupported.

When updater changes require a real upgrade test, use a writable copy of an older signed app in a temporary
directory. Never point the test at `/Applications/Pudding.app`. Temporary home and Electron data do not isolate
Squirrel's per-user launchd ShipIt label. If a formal installation has already registered the same label, use a
disposable macOS user or VM; do not remove or replace the existing service to run the test. Close any Pudding
running in that test environment. Stable and preview share the same target; the receipt selects the version,
channel and artifacts:

```bash
pudding_update_dir=$(mktemp -d)
ditto /path/to/older/Pudding.app "$pudding_update_dir/Pudding.app"
PUDDING_UPDATE_TEST_APP="$pudding_update_dir/Pudding.app/Contents/MacOS/Pudding" \
  make desktop-update-test BUILD_RESULT=/absolute/path/to/build-result.json
```

The command checks the receipt and hashes without repeating full candidate verification. It starts its own
loopback feed on an available port, launches only the temporary old app, and creates fresh temporary daemon and
Electron data directories with an independent daemon port. It never adopts a pre-existing update feed.
Before any app entry code runs, a loopback main-process inspector blocks protocol registration/removal in memory,
including old releases such as 0.4.1 that do not recognize the environment switch. The signed bundle is unchanged;
failure to install the guard stops the test without resuming the entry point.

Choose **Update** when it appears. In this test only, native automatic relaunch is disabled: after the old process
exits and Squirrel replaces the bundle, the runner verifies the version/signature/notarization/Gatekeeper/permissions
and starts the new copy with the same temporary environment and entry guard. Success additionally requires a new
app PID, expected executable/resources/version, actual Electron userData, isolated home, managed daemon PID/home,
OS-confirmed ownership of the expected loopback port, and a renderer using that daemon. A changed on-disk version
alone is not success. Evidence is saved to `upgrade-result.json` in the printed test data directory; the runner then
quits its test app. The temporary app and data directory are retained for inspection.

This validates installation plus a runner-controlled isolated restart, **not Squirrel's native relaunch environment
inheritance**. Native automatic-relaunch acceptance requires a disposable macOS user/VM before it can be marked
passed; this runner must not claim that coverage or risk the real user's profile to obtain it.
Do not point this test at an installed app or real user data. App-selection UI tools may launch an app when it is no longer running.
Do not query or select the test app during the update/restart handoff or after exit; release the UI handle
before the runner quits. Native relaunch testing belongs in a disposable OS user/VM. When recovering a
previous app version, preserve and clear incompatible HTTP/code caches as needed, in addition to restoring
its matching database backup; keep Local Storage, drafts and preferences.
Background downloads do not open a Pudding confirmation. macOS may still request system authorization if
Squirrel cannot write to the installed bundle or its parent directory while preparing the update.

After both the old test app and target packages contain Computer Use Helper, use the strict target with the same
receipt and temporary app environment. It additionally requires the Helper identifier, Team ID, and complete designated requirement to
remain identical across the update:

```bash
PUDDING_UPDATE_TEST_APP="$pudding_update_dir/Pudding.app/Contents/MacOS/Pudding" \
  make desktop-computer-use-update-test BUILD_RESULT=/absolute/path/to/build-result.json
```

Keep the user-facing installation instructions in the public
[`teatak/pudding` README](https://github.com/teatak/pudding#download-and-install), next to the release downloads.

## Windows local validation boundary

Windows release distribution is **Microsoft Store only** (x64 and ARM64). GitHub releases
contain the nine Mac assets and do not require a Windows installer or update index. Artifact formats
remain separate, but public release follows the joint macOS/Windows policy above.

On Windows, use `npm.cmd run package:windows -- --unsigned --x64` (or `--arm64`) with the
matching Node, Go/CGO and Electron dependencies in a separate checkout for each architecture.
In PowerShell use `npm.cmd`, not `npm.ps1`, which can consume the bare `--`.
Use the pinned npm version (currently 11.6.0).

Local packaging creates only an unpacked **Pudding Dev** under `dist/windows-dev/`:
`win-unpacked/Pudding Dev.exe` or `win-arm64-unpacked/Pudding Dev.exe`.
Its app ID, OAuth scheme (`pudding-dev`), data (`~/.pudding-dev`), Electron userData
(`Pudding Dev`) and daemon port (9679) are isolated from the released app. No installer
or update feed is produced. Development startup rejects release data paths, including
parent/child paths and junctions, release userData and port 9669 before reading preferences
or opening logs. Electron and daemon channels are checked during packaging.

Production identity requires **both `--release --store`**; either flag alone is rejected.
Store versions must be stable `x.y.z`; beta builds remain Mac-only. Never double-click
an unpacked release candidate against real user data. The packaged smoke uses temporary
home/userData and ports, disables protocol registration and updates, removes development
Node/Go from PATH, and drives the production renderer and TypeScript tools:

```powershell
node scripts/windows-packaged-smoke.cjs dist/windows-dev/win-unpacked
# ARM64: dist/windows-dev/win-arm64-unpacked
# Store unpacked acceptance: dist/windows/win-unpacked or win-arm64-unpacked
```

Run packaging and GUI smoke in the logged-in desktop session. No installed app or data is
replaced. This smoke does not prove Store installation, package identity or a Store upgrade.
Never change Windows security policy to bypass a failing verifier.

Packaging requires a clean core matching `core.lock.json`, checks the schema contract,
builds both desktop and Remote browser entries, and stages the daemon, language servers,
Widget compiler and legal notices. Remote assets and `browser-build.json` are checked
against the exact source/version/protocol/hash, including their actual AppX contents.
PE architectures and Widget compilation are checked with packaged Electron.

For unpublished local core commits, use an exact clean checkout via `PUDDING_CORE_DIR`
only for local validation. Push the pinned core commit before shared CI or formal release.
For Mac-hosted isolated builds, use [the unified build entrypoint](desktop-build.md).

### Microsoft Store AppX

`npm.cmd run package:windows -- --unsigned [--x64|--arm64] --release --store` builds
`dist/windows/Pudding-<version>-windows-<arch>.appx`. The package
uses the identity reserved in Partner Center (`Teatak.Pudding`, publisher
`CN=B4CD8474-3C41-4CDF-A03E-3610A8D0DE64`, display name `Teatak`). It is left unsigned: the Store
signs, hosts and updates it. Base logos come from `packaging/appx`; the source Electron derives
48 target-size/theme/scale variants from `assets/macos/AppIcon.png` into ignored
`dist/windows-store-resources/appx`. Only Store builds use these resources; macOS icons
remain unchanged. `pudding://` is declared in the manifest from `protocols`. The
packaging check confirms that no `app-update.yml` is bundled, and that the manifest has the
identity, the protocol and `runFullTrust`.

When the app runs from a package (`process.windowsStore`), both in-app updates and the Microsoft
Store app use Store distribution. No GitHub feed or self-managed package replacement is used.
The app does not register `pudding://` at runtime because packaged HKCU writes are virtualized.
The GitHub preview-channel switch is disabled for Store installations.

Store builds include `bin/StoreUpdateQuery.exe` (AnyCPU .NET Framework/WinRT) and
`bin/StoreRestart.node` (matching ARM64/x64 Node-API bridge). Check queries only the current
package family. While a downloaded update awaits installation, each poll asks the silent Store helper
to refresh the package currently offered by Store. Automatic downloads use only the silent Store API with the helper's hidden owner window.
They show no download progress, never activate a Pudding window or fall back to a consent prompt. Manual
checks/downloads show progress; checking during an existing automatic download does not reveal its progress.
If Store policy disallows the initial silent download (automatic app updates disabled or a metered network),
or a transfer fails, the sidebar offers a manual download. A policy refusal during a later refresh leaves the
Install action available to request the current offer. Only a user action may request consent using a real Electron owner HWND.
Installation requires a separate user action; downloading
never automatically installs. After downloading, a passive hint beside the update icon points to
the install action. Clicking it checks active work and proceeds without a Pudding confirmation;
Store installs silently when policy permits. Otherwise Windows asks for confirmation. Only the explicit “Quit and Open Microsoft Store” fallback opens the Store application.

Before installation, Pudding checks root conversations and child tasks (including queued children),
allows unsaved documents to block closing, then rechecks activity after closing the main window.
Both installation and explicit Store handoff abort if new work is detected or the check failed;
the main window is restored without stopping its daemon. When idle, Pudding waits for the managed
daemon, bridges and remote access to stop. A separate update window remains alive for WinRT UI. Only then does the helper receive
an install command. The owner stays hidden for silent installation. For interactive installation it shows localized confirmation, download, installation,
final-result waiting and restoration states in Simplified Chinese, Traditional Chinese and English.
Installation progress uses the native package state and the 80–100% installation portion of
`PackageDownloadProgress`; download-only progress stays separate. Package progress reaching 100%
is not a successful operation result. After 45 seconds without a visible state/progress change,
the window adds a waiting notice without advancing progress or declaring a timeout. Cancellation or an explicit Store error restores the main window and services.
An unexpected helper disconnect after installation starts is an unknown outcome: keep the journal,
exit, and reconcile the installed package version at the next successful check. Progress 100% or
process exit alone is never treated as installation success. Helpers stay inside the package.

The main Electron process registers `RegisterApplicationRestart` through the native bridge, with
crash/hang/reboot restart disabled. Windows controls update restart, including its minimum running
time requirement; the UI promises to close for installation, not unconditional automatic relaunch.
For updates initiated externally in Store, confirmed `session-end` synchronously requests Electron
quit and drains managed services. A shutdown query or cancellation keeps the app running. Windows
force termination after the grace period targets the managed daemon tree, including LSP/MCP children.

Run `electron/smoke/store-updates.cjs` with source Electron for download/install UI and cancellation
fixtures. Run `node electron/smoke/windows-store-exit.cjs` in the logged-in Windows desktop for real
main-process/daemon shutdown and recovery with temporary profiles. Neither test contacts Store to
install a package. A live Store offer, cross-version installation and subsequent relaunch must still
be accepted using Store-distributed packages before release; local smoke tests do not prove those.

To try a package locally without signing it, enable Developer Mode and extract the `.appx` with
System32 `tar.exe`. For an isolated launch, add a test-only App Execution Alias to the extracted
manifest. Then run `Add-AppxPackage -Register` from the logged-in desktop session: SSH sessions
fail with `0x80070005`.
Initial Store setup (listing, age rating and `runFullTrust` justification) is done in Partner Center.
Routine package/release-note updates can use the [Store API workflow](windows-store-api.md),
preserving the existing listing, artwork and pricing. Do not mix Portal edits with an API-created draft.
Use Partner Center manually when credentials or API feature compatibility are unavailable.

#### Packaged Remote acceptance

From an interactive Windows session run:

```powershell
node scripts/windows-remote-packaged-smoke.cjs <unpacked-app-directory> <fresh-relay-executable>
```

The runner uses the real packaged main/preload, production Remote resources, isolated data and
a real Go relay behind temporary HTTPS/WSS. Its CA is trusted only by the test child processes;
it does not change firewall rules, OS trust or the existing installation. It verifies opt-in,
pairing/replay/denied routes, canonical submit/SSE and Studio writes, DPAPI persistence across
restart, revocation, relay/LAN independence, shutdown and owned-port release. This does not verify
reachability from a physical phone or a public cellular network.

2026-10-07: both architectures passed all nine packaged checks. Windows x64 Electron: 383 passed,
9 platform skips; ARM64 targeted tests: 27 passed; TypeScript and both actual AppX builds passed.
ARM64 Web: 342/342. x64 Web: 341 passed, one unchanged Widget test timed out at its 30-second
per-build limit; isolated current-source Widget tests passed 2/2 and the original VM baseline
also timed out. Do not report the x64 full command as passed or infer a resolved native crash.
macOS common packaging/update regressions: 36 passed. Evidence and test-only package hashes are
under `dist/windows/next-20261007/`; package source is `4ac12c9`, harness source is `a287ebd`.

2026-10-07 transparent Relay follow-up: `bfebaad` integrates Desktop main and uses Relay
`55e0fcc` with core `1571c7b`. Desktop still generates `browser-build.json` for package
verification; Relay receives no browser resource directory. Fresh x64 and ARM64 AppX builds
and all nine packaged Remote checks passed on each architecture. The runner now compares
root/index/pair/session HTML and linked JS/CSS bytes with the actual Desktop package, verifies
cache headers, and checks that disconnecting the desktop returns 503 while Relay admin and
LAN remain available. Targeted Electron tests passed 60/60 on each architecture; TypeScript
passed on both. ARM64 Web passed 349/349 after reinstalling its older dependency directory
from the unchanged lockfile to restore `qrcode`. x64 Web passed 347 tests with one existing
Widget test-file failure; isolated Widget tests passed 2/2. This does not resolve the full-run
failure. Evidence and new test-only AppX hashes are in the main checkout's
`dist/windows/relay-transparent-20261007/`. The installed Store package was unchanged;
no package, Docker image or release tag was published.

2026-10-07 透明中继复查：Windows 分支 `bfebaad` 已同步 Desktop main，使用 Relay
`55e0fcc` 和锁定 core `1571c7b`。桌面保留构建清单用于安装包校验，中继不再接收网页
资源目录。x64、ARM64 新 AppX 打包和各 9 项 Remote 实包检查全部通过，覆盖页面与资源
逐字节比对、缓存头、离线 503、管理页及局域网独立可用。两种架构的相关 Electron 测试
均为 60/60，类型检查通过。ARM64 按原锁文件补齐旧依赖目录中缺失的二维码库后，Web
349/349 通过；x64 Web 为 347 通过、1 个已有 Widget 测试文件失败，单独复测 2/2 通过，
全量失败仍未解决。日志及新测试包哈希保存在主工作区上述目录。未更改已安装的商店版，
未发布安装包、镜像或版本标签。

Before formal release, complete phone/public-network and package-identity icon checks, verify a
real Store update, and resolve or explain the x64 Widget test failure. The unchanged Web lockfile
audit at that point reported 11 alerts (2 critical, 8 high, 1 moderate), including
[proxy-addr](https://github.com/advisories/GHSA-jqcg-44mw-7w3h) and
[seroval](https://github.com/advisories/GHSA-jp82-f5mq-hwhp); assess shipped/runtime reachability
and remediation separately. See the 2026-10-08 assessment below for the subsequent fixes.

## Failure recovery

- Background download failures are logged without a dialog and keep the sidebar download action retryable.
  Subsequent scheduled checks retry; manual download errors are shown to the user. Completed downloads
  wait for an explicit install/restart action (macOS also installs on normal quit). Store downloads never
  automatically initiate installation on quit, open the Store application, or request consent in the background.
- For failures during source tagging, draft creation, upload or final status retrieval, fix the reported issue
  and rerun `make desktop-publish BUILD_RESULT=/absolute/path/to/the/same/build-result.json`.
  The command reuses the source tag and draft, checks receipt hashes, and skips byte-identical complete assets.
  It never rebuilds, re-signs or re-notarizes during recovery.
- If a build stopped or failed without source/toolchain changes, use `desktop-release-run` with
  `RELEASE_ARGS='prepare --resume /absolute/path/to/build-result.json --config ...'`. Running workers are
  reconnected; failed units get a new attempt; accepted platforms/architectures are hash-checked and reused.
  If code or toolchain changes are needed, create a new candidate rather than mixing sources.
- An unknown job-start or public-draft creation outcome requires reconciling the recorded task/release first;
  never delete recovery markers merely to force a duplicate operation. Private Release archival is no longer part of preparation or publication.
- If candidate artifacts are missing or modified, restore an exact saved candidate/receipt, or build a new
  candidate. Do not edit receipt statuses/hashes to bypass verification or replace completed draft assets with
  different rebuilt bytes. Delete a draft only when it is corrupt or duplicated, after checking its exact scope.
  Never replace assets after final publication.
- If the tagged source itself is wrong, bump the version and create a new tag.
- The Help menu always contains `Download Latest Version...`, independently of update-check state.
- If update checking breaks but Pudding still opens, use that permanent menu item.
- If Pudding cannot start, download the latest or a previous DMG directly from the public Releases page.
- Keep at least the previous known-good release and its DMG available.
- Before rolling back across a database migration, back up `~/.pudding`.
