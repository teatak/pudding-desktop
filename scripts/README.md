# Internal Scripts

Use Make targets as the public entry points. Files in this directory are pipeline internals and should not be
called directly unless debugging the pipeline itself.

## Supported commands

| Goal | Command |
| --- | --- |
| Run the desktop app in development | `make desktop-dev` |
| Run with the sibling `../pudding-core` checkout and hot reload | `make desktop-dev-local` |
| Build and run with the sibling `../pudding-core` checkout without hot reload | `make desktop-local` |
| Sync committed code to the ARM64 VM and leave the development app open | `make windows-dev` |
| Build the macOS Computer Use C0 helper | `make computer-use-helper-dev` |
| Test the macOS Computer Use C0 helper | `make computer-use-helper-test` |
| Run the native Computer Use fixture smoke | `make computer-use-fixture-smoke` |
| Capture the macOS model picker, including the Antigravity and Codex CLI installation prompts | `PUDDING_REASONING_SMOKE_OUTPUT=/tmp/pudding-picker npm --prefix web run smoke:reasoning` |
| Run the full Computer Use product smoke | `make computer-use-product-smoke` |
| Run the real Calculator product smoke | `make computer-use-calculator-smoke` |
| Verify an already-running Calculator is not session-owned | `make computer-use-calculator-existing-smoke` |
| Build and fully verify a stable package | `make desktop-bundle` |
| Build and fully verify a preview package | `make desktop-preview-bundle` |
| Build isolated Mac + Windows Store candidates, without publishing | `make desktop-build-all BUILD_ARGS='--config dist/windows-vm.json'` |
| Build only Windows candidates over SSH | `make desktop-build-windows BUILD_ARGS='--config dist/windows-vm.json'` |
| Build only an isolated Mac candidate | `make desktop-build-mac` |
| Build accepted platforms locally; resume interrupted work | `make desktop-release-run RELEASE_ARGS='prepare --config dist/windows-vm.json'` |
| Configure Store API credentials locally | `make desktop-store-configure` |
| Check Store credentials without creating a draft | `make desktop-release-run RELEASE_ARGS=store-check` |
| Prepare accepted Windows packages for submission | `make desktop-release-run BUILD_RESULT=/path/to/build-result.json RELEASE_ARGS='store-prepare --notes /path/to/notes.json --publish-mode Immediate'` |
| Submit the prepared Windows candidate to certification | `make desktop-release-run BUILD_RESULT=/path/to/build-result.json RELEASE_ARGS=store-submit` |
| Query Store certification/publication status | `make desktop-release-run BUILD_RESULT=/path/to/build-result.json RELEASE_ARGS=store-status` |
| Preview cleanup from local receipts without connecting to the VM | `make clean-preview` |
| Keep the latest successful release per platform and channel, archive records and retry published VM cleanup | `make clean` |
| Register an owned temporary workspace and all versions it contains | `make clean-register-temp TEMP_DIR=/absolute/temporary/path TEMP_VERSIONS=0.11.1,0.11.2` |
| Recheck existing stable artifacts | `make desktop-verify` |
| Recheck existing preview artifacts | `make desktop-preview-verify` |
| Test an older temporary app copy updating to the stable/preview candidate | `PUDDING_UPDATE_TEST_APP=/temporary/Pudding.app/Contents/MacOS/Pudding make desktop-update-test BUILD_RESULT=/path/to/build-result.json` |
| Verify Computer Use identity across that update | `PUDDING_UPDATE_TEST_APP=/temporary/Pudding.app/Contents/MacOS/Pudding make desktop-computer-use-update-test BUILD_RESULT=/path/to/build-result.json` |
| Check the saved Apple notarization profile | `make desktop-notary-check` |
| Store or restore the Apple notarization profile | `make desktop-notary-store` |
| Inspect a verified candidate offline | `make desktop-publish BUILD_RESULT=/path/to/build-result.json RELEASE_ARGS=--plan` |
| Create/resume a stable or preview Draft from that candidate | `make desktop-publish BUILD_RESULT=/path/to/build-result.json` |
| Check the candidate Draft without mutations | `make desktop-release-status BUILD_RESULT=/path/to/build-result.json` |
| Publish a verified Draft Release | `make desktop-release-finalize BUILD_RESULT=/path/to/build-result.json` |

`package-desktop.cjs` is guarded by `PUDDING_PACKAGING_PIPELINE=1`; only the matching Make targets set it. The
Electron Builder config has the same guard. This prevents packaging a stale daemon or skipping artifact checks.

Successful isolated build/prepare Make targets run cleanup automatically. Set `CLEAN_AFTER_BUILD=0`
to opt out for one build. Plans, failed builds and publication commands leave local installers in place.
The Mac keeps the latest successful dual-architecture version per platform and channel.
Idle finished candidates shed generated sources, dependencies and caches.
Superseded records move intact to `dist/build-history/<version>/<candidate>/`. Active/unfinished workspaces,
pending Store packages and application update caches are protected.
Once the Store confirms `Published` for a matching candidate, cleanup removes the two verified Windows VM
packages and their private build workspaces. A new Store draft also checks the previous published submission.
Run `make clean` to retry after a connection failure. The VM retains logs and receipts.
See [cleanup scope and temporary registration](../docs/desktop-build.md#清理本机构建).

The build and release stages are separate:

1. Build an isolated candidate from committed source and its exact core pin. The build runs tests, then builds,
   signs, notarizes and verifies the Mac apps/archives. Windows tests, packaging and native smoke run in the VM.
2. Keep the generated `build-result.json` beside its original artifact directories. Each platform records its
   own result; do not rebuild a passed candidate during publication or because the other platform failed.
3. Publish using that receipt: validate committed source, versions, artifact sizes and SHA-256, then check
   the clean pushed checkout and existing GitHub release state. No repeated package verification or notarization.
4. Create/push or reuse the immutable source tag at the receipt's commit, not the latest HEAD.
5. Commit `releases/v<version>.json` to `teatak/pudding`, including the feature list and artifact hashes.
6. Create a `v<version>` titled Draft Release targeting that public commit, upload all nine artifacts, and verify
   the complete asset set plus generated feature list. On retry, skip only complete assets matching the receipt's
   size and digest. GitHub does not create the real tag while the release is a draft.
7. Before publishing, recheck the same receipt, exact remote asset set/sizes/digests, public manifest at its
   immutable commit, remote source tag, and any existing public tag. Only then publish the draft, and verify
   that the resulting public tag points to the manifest commit. No full package verification is repeated.
   Status and repeated finalization also verify an already published release, then return without writes.

Upgrade acceptance uses that same receipt rather than `dist/release` or the current checkout version. Stable
and preview use one target. It requires a temporary old app copy, creates isolated temporary data, disables
OAuth registration in the paused process before entry (including 0.4.1), and owns its loopback feed; an occupied
requested port fails instead of reusing a stale feed. The runner controls the restart and verifies the new process,
actual data paths, managed daemon and listener ownership before reporting success. It does not claim native Squirrel
relaunch-environment coverage. See [the exact acceptance boundary](../docs/releasing.md#local-package-tests).

Windows Store submission uses explicit commands and does not block approved Mac publication.
See [Store credentials, publication policy and recovery](../docs/windows-store-api.md); no Store credentials
are committed, and API-created drafts must not be edited through Partner Center. Routine releases reuse
existing logos and promotional images; changing them requires the owner's explicit request. See the
[release assessment](../docs/releasing.md#pre-release-assessment) for change-triggered checks.

Packaging helpers belong under `packaging/`; Electron smoke fixtures belong under `electron/smoke/`. Do not add
one-off asset or test helpers back to this directory.

## Electron smoke windows

Renderer tests run in hidden windows with background throttling disabled. Target input at the test
window's `webContents`. Fixtures that load `electron/main.cjs` call the helper in
`electron/smoke/background-shell.cjs` before Electron becomes ready. It sets
`PUDDING_SMOKE_BACKGROUND=1` and prevents macOS activation. Packaged apps ignore the flag.

Visibility tests can show an inactive window. Tests that exercise native focus, IME, window dragging,
OS menus, notifications or popup focus restoration can still bring a window to the front.
