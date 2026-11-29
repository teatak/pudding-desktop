import XCTest

@testable import PuddingComputerUseHelper

final class AppPolicyTests: XCTestCase {
  func testKeepsTerminalSecurityAndPasswordManagerRestrictions() {
    for bundleID in [
      "com.apple.Terminal",
      "com.googlecode.iterm2",
      "dev.warp.Warp-Stable",
      "com.apple.SecurityAgent",
      "com.apple.systempreferences",
      "com.apple.keychainaccess",
      "com.1password.1password",
      "com.agilebits.onepassword7",
      "com.bitwarden.desktop",
      "org.keepassxc.keepassxc",
    ] {
      XCTAssertFalse(AppPolicy.allows(bundleID: bundleID))
      XCTAssertFalse(AppPolicy.allows(bundleID: bundleID, pid: 20, parentPID: 10, helperPID: 11))
    }
  }

  func testProtectsOnlyCurrentHostAndHelperRegardlessOfBundleID() {
    for bundleID in [
      "com.teatak.pudding", "com.teatak.pudding.dev",
      "com.teatak.pudding.computer-use-helper", "com.teatak.pudding.dev.computer-use-helper",
      "com.github.Electron", "com.apple.TextEdit",
    ] {
      XCTAssertTrue(AppPolicy.allows(bundleID: bundleID))
      XCTAssertFalse(AppPolicy.allows(bundleID: bundleID, pid: 10, parentPID: 10, helperPID: 11))
      XCTAssertFalse(AppPolicy.allows(bundleID: bundleID, pid: 11, parentPID: 10, helperPID: 11))
      XCTAssertTrue(AppPolicy.allows(bundleID: bundleID, pid: 20, parentPID: 10, helperPID: 11))
    }
  }

  func testUsesActualHostAndHelperProcessByDefault() {
    XCTAssertFalse(AppPolicy.allows(bundleID: "com.teatak.pudding", pid: getppid()))
    XCTAssertFalse(AppPolicy.allows(bundleID: "com.teatak.pudding.dev.computer-use-helper", pid: getpid()))
  }

  func testInventoryDoesNotBlockIndependentInstancesSharingHostBundleID() {
    for bundleID in ["com.teatak.pudding", "com.teatak.pudding.dev", "com.github.Electron"] {
      for pids: [pid_t] in [[], [20], [10, 20], [11, 20], [10, 11, 20]] {
        XCTAssertTrue(AppPolicy.allowsAnyInstance(bundleID: bundleID, pids: pids, parentPID: 10, helperPID: 11))
      }
      for pids: [pid_t] in [[10], [11], [10, 11]] {
        XCTAssertFalse(AppPolicy.allowsAnyInstance(bundleID: bundleID, pids: pids, parentPID: 10, helperPID: 11))
      }
    }
    for pids: [pid_t] in [[], [20], [10, 20]] {
      XCTAssertFalse(AppPolicy.allowsAnyInstance(bundleID: "com.apple.Terminal", pids: pids, parentPID: 10, helperPID: 11))
    }
  }

  func testBlocksBundleBeforeLaunch() {
    XCTAssertFalse(AppPolicy.allows(bundleID: "com.apple.Terminal"))
    XCTAssertTrue(AppPolicy.allows(bundleID: "com.apple.calculator"))
  }
}
