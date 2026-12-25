BUILDTAGS := sqlite_fts5 webrtcaec
PUDDING_NOTARY_PROFILE ?= pudding-notary
CLEAN_AFTER_BUILD ?= 1

# Release prerequisites and child npm/node commands must share Node 24, even if
# the interactive shell defaults to an older Node. Development targets are unchanged.
RELEASE_TARGETS := desktop-release desktop-runtime-arm64 desktop-runtime-x64 desktop-runtimes desktop-bundle desktop-verify desktop-preview-bundle desktop-preview-verify desktop-build-all desktop-build-mac desktop-build-windows desktop-release-run desktop-store-configure desktop-publish desktop-release-status desktop-release-finalize desktop-update-test desktop-computer-use-update-test
ifneq ($(filter $(RELEASE_TARGETS),$(MAKECMDGOALS)),)
RELEASE_TOOLCHAIN_PATH := $(shell node "$(CURDIR)/scripts/release-toolchain.cjs")
ifeq ($(strip $(RELEASE_TOOLCHAIN_PATH)),)
$(error Node.js 24 release toolchain is unavailable; see the error above)
endif
export PATH := $(RELEASE_TOOLCHAIN_PATH)
endif

ifeq ($(shell uname -s),Darwin)
SDKROOT ?= $(shell xcrun --sdk macosx --show-sdk-path 2>/dev/null)
export SDKROOT
endif

.PHONY: brand-assets mascot-scene-lab core-ready web-build desktop desktop-dev desktop-release language-servers language-servers-ready computer-use-helper-dev computer-use-helper-test computer-use-fixture-dev computer-use-fixture-smoke computer-use-product-smoke computer-use-electron-smoke computer-use-electron-ime-smoke computer-use-calculator-smoke computer-use-calculator-existing-smoke desktop-runtime-arm64 desktop-runtime-x64 desktop-runtimes desktop-bundle desktop-verify desktop-update-test desktop-computer-use-update-test desktop-notary-check desktop-notary-store desktop-publish desktop-preview-bundle desktop-preview-verify desktop-release-status desktop-release-finalize test schema-check clean

brand-assets:
	@bash scripts/render-brand-assets.sh

# 独立启动 Mascot 2.5D Scene Lab；不需要 daemon。
mascot-scene-lab:
	@echo "Mascot Scene Lab: http://127.0.0.1:5175/dev/mascot-scene-lab.html"
	@npm --prefix web run dev -- --port 5175 --strictPort

core-ready:
	@node scripts/core-dependency.cjs prepare

web-build: core-ready
	@npm --prefix web run build

# —— 桌面壳(Electron shell + daemon)——
# 构建开发通道的外置前端与所选 core daemon
desktop: web-build
	@node scripts/core-dependency.cjs run make daemon DAEMON_OUT="$(CURDIR)/bin/puddingd"

# 热更循环:Electron shell + Vite(HMR) + daemon;首次自动准备固定版本语言服务
desktop-dev:
	@BUILDTAGS="$(BUILDTAGS)" node scripts/desktop-dev.cjs

# 同级 core 工作区联调；复用完整开发流程，不修改 core.lock.json。
.PHONY: desktop-dev-local desktop-local
desktop-dev-local:
	@$(MAKE) desktop-dev PUDDING_CORE_DIR="$(abspath ../pudding-core)"

# 用同级 Core 构建并启动静态界面，修改源码时不触发热更新。
desktop-local: export PUDDING_CORE_DIR := $(abspath ../pudding-core)
desktop-local: desktop
ifeq ($(shell uname -s),Darwin)
	@$(MAKE) computer-use-helper-dev
endif
	@PUDDING_DEV_URL= npm --prefix web run desktop:dev

.PHONY: windows-dev
windows-dev:
	@node scripts/windows-dev.cjs $(WINDOWS_DEV_ARGS)

# 发布桌面 daemon(release 通道:端口 9669 / ~/.pudding;供 .app bundle 使用)
desktop-release: schema-check web-build
	@PUDDING_PACKAGING_PIPELINE=1 node scripts/core-dependency.cjs run make daemon-release DAEMON_OUT="$(CURDIR)/bin/puddingd"

# 发布包内置语言服务(固定版本;构建期下载,运行时不联网安装)
language-servers: core-ready
	@PUDDING_LANGUAGE_SERVER_OUT_DIR="$(CURDIR)/bin/language-servers" node scripts/core-dependency.cjs run make language-servers

# 开发态只在缺失或版本变化时重新准备,避免每次启动都执行 npm/go install
language-servers-ready: core-ready
	@PUDDING_LANGUAGE_SERVER_OUT_DIR="$(CURDIR)/bin/language-servers" node scripts/core-dependency.cjs run make language-servers-ready

# macOS Computer Use C0 Helper。开发构建使用稳定 identifier 的本地签名。
computer-use-helper-dev:
	@swift build --package-path native/macos/computer-use-helper --scratch-path bin/computer-use-helper-build -c debug
	@bash packaging/macos/create-computer-use-app.sh bin/computer-use-helper-build/debug/PuddingComputerUseHelper "bin/Pudding Computer Use.app" com.teatak.pudding.dev.computer-use-helper "Pudding Computer Use (Dev)"
	@identity="$${PUDDING_COMPUTER_USE_DEV_IDENTITY:-Pudding Dev Local}"; \
	if ! security find-identity -v -p codesigning | grep -Fq "\"$$identity\""; then \
		echo "warning: Computer Use dev signing identity '$$identity' not found; using ad-hoc signing (Accessibility must be added manually)." >&2; \
		identity="-"; \
	fi; \
	codesign --force --deep --sign "$$identity" "bin/Pudding Computer Use.app"
	@rm -f bin/PuddingComputerUseHelper

computer-use-helper-test:
	@swift test --package-path native/macos/computer-use-helper --scratch-path bin/computer-use-helper-build
	@swift test --package-path native/macos/computer-use-helper --scratch-path bin/computer-use-helper-build --configuration release

# 确定性 macOS GUI fixture,只用于 Computer Use 开发和真实 TCC smoke。
computer-use-fixture-dev: computer-use-helper-dev
	@bash packaging/macos/create-computer-use-app.sh \
		bin/computer-use-helper-build/debug/PuddingComputerUseFixture \
		"bin/Pudding Computer Use Fixture.app" \
		com.teatak.pudding.computer-use-fixture \
		"Pudding Computer Use Fixture" \
		native/macos/computer-use-helper/Sources/PuddingComputerUseFixture/Info.plist
	@identity="$${PUDDING_COMPUTER_USE_DEV_IDENTITY:-Pudding Dev Local}"; \
	if ! security find-identity -v -p codesigning | grep -Fq "\"$$identity\""; then identity="-"; fi; \
	codesign --force --deep --sign "$$identity" "bin/Pudding Computer Use Fixture.app"

computer-use-fixture-smoke: computer-use-fixture-dev
	@node scripts/computer-use-fixture-smoke.cjs

# 产品链路 smoke: scripted model -> session approval -> Engine/Manager -> Electron bridge -> Helper -> fixture。
computer-use-product-smoke: computer-use-fixture-dev
	@node scripts/computer-use-product-smoke.cjs

# 真实系统 App smoke:在 Calculator 中执行 1+1=2,并验证 session-owned quit。
computer-use-electron-smoke: computer-use-helper-dev
	@node scripts/computer-use-electron-smoke.cjs

computer-use-electron-ime-smoke: computer-use-helper-dev
	@node scripts/computer-use-electron-smoke.cjs --ime

computer-use-calculator-smoke: computer-use-helper-dev
	@node scripts/computer-use-product-smoke.cjs --calculator

# 已运行 App smoke:session 可以操作 Calculator,但不能取得 launchID 或关闭它。
computer-use-calculator-existing-smoke: computer-use-helper-dev
	@node scripts/computer-use-product-smoke.cjs --calculator-existing

# 分架构准备发布 runtime。x64 在 Apple Silicon 上交叉编译。
desktop-runtime-arm64: schema-check web-build
	@PUDDING_PACKAGING_PIPELINE=1 bash packaging/macos/prepare-runtime.sh arm64

desktop-runtime-x64: schema-check web-build
	@PUDDING_PACKAGING_PIPELINE=1 bash packaging/macos/prepare-runtime.sh x64

desktop-runtimes: schema-check web-build
	@PUDDING_PACKAGING_PIPELINE=1 bash packaging/macos/prepare-runtime.sh arm64
	@PUDDING_PACKAGING_PIPELINE=1 bash packaging/macos/prepare-runtime.sh x64

# macOS 双架构安装与更新产物(DMG + ZIP + latest-mac.yml;正式自动更新需要签名/公证)
.PHONY: desktop-build-all desktop-build-mac desktop-build-windows desktop-release-run desktop-store-configure
# Local candidate preparation and explicit publication. See docs/desktop-build.md.
desktop-store-configure:
	@node scripts/store-configure.cjs $(STORE_ARGS)

desktop-release-run:
	@BUILD_RESULT="$(BUILD_RESULT)" node scripts/release-run.cjs $(RELEASE_ARGS)
	@if [ "$(CLEAN_AFTER_BUILD)" = "1" ] && [ "$(firstword $(RELEASE_ARGS))" = "prepare" ] && [ -z "$(filter --plan,$(RELEASE_ARGS))" ]; then node scripts/clean-builds.cjs --auto; fi

# Build-only entries do not upload or publish.
desktop-build-all:
	@node scripts/desktop-build.cjs --platform all $(BUILD_ARGS)
	@if [ "$(CLEAN_AFTER_BUILD)" = "1" ] && [ -z "$(filter --plan,$(BUILD_ARGS))" ]; then node scripts/clean-builds.cjs --auto; fi

desktop-build-mac:
	@node scripts/desktop-build.cjs --platform mac $(BUILD_ARGS)
	@if [ "$(CLEAN_AFTER_BUILD)" = "1" ] && [ -z "$(filter --plan,$(BUILD_ARGS))" ]; then node scripts/clean-builds.cjs --auto; fi

desktop-build-windows:
	@node scripts/desktop-build.cjs --platform windows $(BUILD_ARGS)
	@if [ "$(CLEAN_AFTER_BUILD)" = "1" ] && [ -z "$(filter --plan,$(BUILD_ARGS))" ]; then node scripts/clean-builds.cjs --auto; fi

desktop-bundle: desktop-runtimes
	@PUDDING_PACKAGING_PIPELINE=1 PUDDING_RELEASE_CHANNEL=stable node scripts/package-desktop.cjs

desktop-verify:
	@PUDDING_PACKAGING_PIPELINE=1 PUDDING_RELEASE_CHANNEL=stable node scripts/package-desktop.cjs --verify-only

desktop-update-test:
	@BUILD_RESULT="$(BUILD_RESULT)" node scripts/run-update-test.cjs

# 要求升级前后都包含 Computer Use Helper,并比较完整 designated requirement。
desktop-computer-use-update-test:
	@BUILD_RESULT="$(BUILD_RESULT)" PUDDING_UPDATE_TEST_REQUIRE_COMPUTER_USE_IDENTITY=1 node scripts/run-update-test.cjs

# 验证 Keychain 中的公证 profile 存在且 Apple 凭据有效。
desktop-notary-check:
	@xcrun notarytool history \
		--keychain-profile "$(PUDDING_NOTARY_PROFILE)" \
		--output-format json >/dev/null
	@echo "Notarization credentials are valid: $(PUDDING_NOTARY_PROFILE)"

# 重新保存公证凭据。应用专用密码由 notarytool 安全提示输入,不进入 Makefile。
desktop-notary-store:
	@test -n "$(PUDDING_NOTARY_APPLE_ID)" && test -n "$(PUDDING_NOTARY_TEAM_ID)" || { echo "Set PUDDING_NOTARY_APPLE_ID and PUDDING_NOTARY_TEAM_ID." >&2; exit 1; }
	@xcrun notarytool store-credentials "$(PUDDING_NOTARY_PROFILE)" \
		--apple-id "$(PUDDING_NOTARY_APPLE_ID)" \
		--team-id "$(PUDDING_NOTARY_TEAM_ID)"

# 只上传已验证的候选；稳定/预览渠道来自回执。失败时重跑同一命令续传。
desktop-publish:
	@BUILD_RESULT="$(BUILD_RESULT)" node scripts/release-local.cjs $(RELEASE_ARGS)

# Preview 与正式版共用 Pudding.app / appId / ~/.pudding,仅发布为 GitHub Prerelease beta 通道。
desktop-preview-bundle: desktop-runtimes
	@PUDDING_PACKAGING_PIPELINE=1 PUDDING_RELEASE_CHANNEL=preview node scripts/package-desktop.cjs

desktop-preview-verify:
	@PUDDING_PACKAGING_PIPELINE=1 PUDDING_RELEASE_CHANNEL=preview node scripts/package-desktop.cjs --verify-only

# Draft 出现即表示签名、公证和产物上传均已完成；显式确认后才公开 Release。
desktop-release-status:
	@BUILD_RESULT="$(BUILD_RESULT)" node scripts/release-draft.cjs status

desktop-release-finalize:
	@BUILD_RESULT="$(BUILD_RESULT)" node scripts/release-draft.cjs publish

test:
	@node scripts/core-dependency.cjs run make test
	@npm run test:electron
	@npm --prefix web test

schema-check:
	@node scripts/core-dependency.cjs run make schema-check

clean:
	@node scripts/clean-builds.cjs $(CLEAN_ARGS)

.PHONY: clean-preview clean-register-temp
clean-preview:
	@node scripts/clean-builds.cjs --dry-run

# Only explicitly owned temporary workspaces are eligible; list every contained version.
clean-register-temp:
	@node scripts/clean-builds.cjs --register-temp "$(TEMP_DIR)" --versions "$(TEMP_VERSIONS)"
