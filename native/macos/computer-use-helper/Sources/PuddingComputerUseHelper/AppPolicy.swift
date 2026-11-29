import Foundation

enum AppPolicy {
  private static let blockedBundleIDs: Set<String> = [
    "com.1password.1password",
    "com.agilebits.onepassword7",
    "com.apple.SecurityAgent",
    "com.apple.Terminal",
    "com.apple.keychainaccess",
    "com.apple.systempreferences",
    "com.bitwarden.desktop",
    "com.googlecode.iterm2",
    "dev.warp.Warp-Stable",
    "org.keepassxc.keepassxc",
  ]

  static func allows(bundleID: String) -> Bool {
    !blockedBundleIDs.contains(bundleID)
  }

  // Protect this host/helper instance, not every app sharing its bundle ID.
  static func allows(bundleID: String, pid: pid_t, parentPID: pid_t = getppid(),
                     helperPID: pid_t = getpid()) -> Bool {
    pid != parentPID && pid != helperPID && allows(bundleID: bundleID)
  }

  static func allowsAnyInstance(bundleID: String, pids: [pid_t],
                               parentPID: pid_t = getppid(), helperPID: pid_t = getpid()) -> Bool {
    allows(bundleID: bundleID) && (pids.isEmpty || pids.contains {
      allows(bundleID: bundleID, pid: $0, parentPID: parentPID, helperPID: helperPID)
    })
  }
}
