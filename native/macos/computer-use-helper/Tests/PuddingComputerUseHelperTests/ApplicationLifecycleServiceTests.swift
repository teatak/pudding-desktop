import AppKit
import Foundation
import Testing

@testable import PuddingComputerUseHelper

@Test func launchOwnershipIncludesExistingNonGUIProcesses() {
  // The Swift test runner is a real non-GUI process; no target app is started.
  let running = NSRunningApplication.current
  #expect(running.activationPolicy != .regular)
  let baseline = ApplicationLaunchBaseline(applications: [running])
  #expect(!baseline.isNew(pid: running.processIdentifier))
  #expect(baseline.isNew(pid: Int32.max))
}

@Test func applicationEntryReusesSelectedProcessWithoutOpeningAgain() async throws {
  var launches = 0
  let selected = try await ApplicationLifecycleService.reuseOrLaunch(selected: 42) {
    launches += 1
    return 99
  }
  #expect(selected == 42)
  #expect(launches == 0)
  let started = try await ApplicationLifecycleService.reuseOrLaunch(selected: Int?.none) {
    launches += 1
    return 99
  }
  #expect(started == 99)
  #expect(launches == 1)
}

@Test func applicationLaunchProgressCarriesIdentityWithoutCompletingRequest() throws {
  let message = ProtocolApplicationLaunch(id: "launch-1", result: ApplicationLaunchIdentity(bundleID: "test.app", pid: 42))
  let json = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(message)) as? [String: Any])
  #expect(json["id"] as? String == "launch-1")
  #expect(json["event"] as? String == "app_launched")
  #expect(json["ok"] == nil)
  let result = try #require(json["result"] as? [String: Any])
  #expect(result["pid"] as? Int == 42)
  #expect(result["newlyLaunched"] as? Bool == true)
}

@Test func applicationIdentityIncludesRenderedAppIcon() throws {
  let identity = try ApplicationLifecycleService().identity(bundleID: "com.apple.finder", locale: "en")
  guard
    let encoded = identity.iconPNGBase64,
    let data = Data(base64Encoded: encoded)
  else {
    Issue.record("Finder identity did not include a PNG icon")
    return
  }

  #expect(identity.name == "Finder")
  #expect(NSImage(data: data) != nil)
}

@Test func launcherAppBundleUsesTheOuterInstalledApplication() {
  let finder = "/System/Library/CoreServices/Finder.app"
  #expect(ApplicationLifecycleService.launcherAppBundle(
    executable: finder + "/Contents/Helpers/Nested.app/Contents/MacOS/helper")?.bundleIdentifier == "com.apple.finder")
  #expect(ApplicationLifecycleService.launcherAppBundle(executable: "/bin/bash") == nil)
}

@Test func applicationIdentityReadsCalculatorLocalizationsWithoutChangingIdentity() throws {
  let service = ApplicationLifecycleService()
  for (locale, name) in [("zh-CN", "计算器"), ("en", "Calculator"), ("zh-TW", "計算機"), ("zh-CN", "计算器")] {
    let identity = try service.identity(bundleID: "com.apple.calculator", locale: locale)
    #expect(identity.bundleID == "com.apple.calculator")
    #expect(identity.name == name)
    #expect(identity.iconPNGBase64?.isEmpty == false)
  }
}

@Test func applicationInventoryIncludesInstalledAppsThatNeedNotBeRunning() {
  let apps = ApplicationLifecycleService().listApplications()
  let calculator = apps.first(where: { $0.bundleID == "com.apple.calculator" })
  #expect(calculator != nil)
  #expect(calculator?.name.isEmpty == false)
}

@Test(arguments: [false, true])
func applicationEntryPreservesIdentityAfterForegroundFailure(newlyLaunched: Bool) async throws {
  let snapshot = applicationEntrySnapshot(newlyLaunched: newlyLaunched)
  for failure in [
    HelperError.activationFailed("activation was rejected"),
    HelperError.windowRaiseFailed("AXRaise returned -25206"),
  ] {
    var attempts = 0
    let result = await ApplicationLifecycleService.finalizeUse(snapshot, foreground: true) {
      attempts += 1
      throw failure
    }
    #expect(attempts == 1)
    #expect(result.bundleID == snapshot.bundleID)
    #expect(result.name == snapshot.name)
    #expect(result.pid == snapshot.pid)
    #expect(result.newlyLaunched == newlyLaunched)
    #expect(result.windowStatus == snapshot.windowStatus)
    #expect(result.windowError == snapshot.windowError)
    #expect(result.windows == snapshot.windows)
    let detail = try #require(result.foregroundError)
    #expect(detail.code == failure.code)
    #expect(detail.message == errorDetail(for: failure).message)
    #expect(detail.outcome == .unknown)
    #expect(!detail.retryable)
    let roundTrip = try JSONDecoder().decode(
      UseApplicationSnapshot.self, from: JSONEncoder().encode(result))
    #expect(roundTrip == result)
  }
}

@Test func applicationEntryCancellationKeepsIndependentWindowDiscoveryError() async throws {
  let windowError = errorDetail(for: HelperError.permissionRequired("screen_recording"))
  let snapshot = UseApplicationSnapshot(
    bundleID: "test.app", name: "Example", pid: 42, newlyLaunched: true,
    foregroundError: nil, windowStatus: .failed, windowError: windowError, windows: [])
  let result = await ApplicationLifecycleService.finalizeUse(snapshot, foreground: true) {
    throw CancellationError()
  }
  #expect(result.bundleID == snapshot.bundleID)
  #expect(result.pid == snapshot.pid)
  #expect(result.newlyLaunched)
  #expect(result.windowStatus == .failed)
  #expect(result.windowError == windowError)
  #expect(result.windows.isEmpty)
  let detail = try #require(result.foregroundError)
  #expect(detail.code == "computer_use_failed")
  #expect(detail.outcome == .unknown)
  #expect(!detail.retryable)
}

@Test(arguments: [false, true])
func applicationEntryOmitsSuccessfulForegroundError(foreground: Bool) async throws {
  let snapshot = applicationEntrySnapshot(newlyLaunched: true)
  var attempts = 0
  let result = await ApplicationLifecycleService.finalizeUse(snapshot, foreground: foreground) {
    attempts += 1
  }
  #expect(attempts == (foreground ? 1 : 0))
  #expect(result == snapshot)
  #expect(result.foregroundError == nil)
  let encoded = try JSONEncoder().encode(result)
  let object = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
  #expect(object["foregroundError"] == nil)
  let roundTrip = try JSONDecoder().decode(UseApplicationSnapshot.self, from: encoded)
  #expect(roundTrip == snapshot)
}

private func applicationEntrySnapshot(newlyLaunched: Bool) -> UseApplicationSnapshot {
  UseApplicationSnapshot(
    bundleID: "test.app", name: "Example", pid: 42, newlyLaunched: newlyLaunched,
    foregroundError: nil, windowStatus: .ready, windowError: nil,
    windows: [
      CapturableWindowSnapshot(
        windowID: 7, pid: 42, bundleID: "test.app", applicationName: "Example", title: "Document",
        frame: FrameSnapshot(x: 0, y: 0, width: 100, height: 80))
    ])
}
