import AppKit
import ApplicationServices
import Darwin
import Foundation

final class ApplicationLifecycleService {
  private let screenCapture = ScreenCaptureService()
  private var knownApplications: [String: String] = [:]

  func listApplications() -> [ApplicationSnapshot] {
    var discovered: [String: String] = [:]
    for url in installedApplicationURLs() {
      guard let bundle = Bundle(url: url), let bundleID = bundle.bundleIdentifier,
        !bundleID.isEmpty, isUserFacingApplication(bundle)
      else { continue }
      if discovered[bundleID] == nil {
        discovered[bundleID] = ValueSanitizer.bounded(applicationName(bundle: bundle, url: url))
      }
    }

    for application in runningGUIApplications() {
      guard let bundleID = application.bundleIdentifier, discovered[bundleID] == nil else {
        continue
      }
      discovered[bundleID] = ValueSanitizer.bounded(application.localizedName ?? bundleID)
    }
    for (bundleID, name) in knownApplications where discovered[bundleID] == nil {
      discovered[bundleID] = name
    }

    return discovered.map { bundleID, name in
      let instances = runningApplications(bundleID: bundleID)
        .filter { $0.activationPolicy == .regular }
      return ApplicationSnapshot(
        bundleID: bundleID,
        name: name,
        running: !instances.isEmpty,
        active: instances.contains(where: \.isActive),
        controllable: AppPolicy.allowsAnyInstance(
          bundleID: bundleID, pids: instances.map(\.processIdentifier)),
        instances: instances.map {
          ApplicationInstanceSnapshot(
            pid: $0.processIdentifier, appPath: $0.bundleURL?.resolvingSymlinksInPath().path,
            active: $0.isActive)
        }
      )
    }.sorted {
      if $0.active != $1.active { return $0.active }
      if $0.running != $1.running { return $0.running }
      return $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
    }
  }

  func identity(bundleID: String, locale: String) throws -> ApplicationIdentitySnapshot {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) else {
      throw HelperError.applicationNotInstalled(bundleID)
    }
    let bundle = Bundle(url: url)
    let name = ValueSanitizer.bounded(
      ApplicationDisplayName.resolve(bundle: bundle, url: url, preferredLanguages: [locale])
    ) ?? bundleID
    return ApplicationIdentitySnapshot(
      bundleID: bundleID,
      name: name,
      iconPNGBase64: applicationIconPNGBase64(bundle: bundle)
    )
  }

  func launcherAppIdentity(pid: Int32) -> ApplicationIdentitySnapshot? {
    var launcherPID = pid
    for _ in 0..<4 {
      guard let executable = try? BackgroundProcessStamp.executablePath(launcherPID) else { return nil }
      if let bundle = Self.launcherAppBundle(executable: executable), let bundleID = bundle.bundleIdentifier {
        return ApplicationIdentitySnapshot(
          bundleID: bundleID,
          name: applicationName(bundle: bundle, url: bundle.bundleURL),
          iconPNGBase64: renderIconPNGBase64(NSWorkspace.shared.icon(forFile: bundle.bundlePath))
        )
      }
      // These system launchers can sit between a desktop app and its STDIO server.
      // Stop at terminals and arbitrary proxies, whose owning app can be unrelated.
      guard executable == "/usr/bin/sandbox-exec" || executable == "/usr/bin/env" else { return nil }
      var info = proc_bsdinfo()
      let size = Int32(MemoryLayout<proc_bsdinfo>.size)
      guard proc_pidinfo(launcherPID, PROC_PIDTBSDINFO, 0, &info, size) == size,
        let parent = Int32(exactly: info.pbi_ppid), parent > 1
      else { return nil }
      launcherPID = parent
    }
    return nil
  }

  static func launcherAppBundle(executable: String) -> Bundle? {
    let components = URL(fileURLWithPath: executable).pathComponents
    // Nested helpers belong to the outer app shown in Finder and the Dock.
    guard let index = components.firstIndex(where: { $0.hasSuffix(".app") }),
      components.dropFirst(index + 1).first == "Contents",
      let bundle = Bundle(path: NSString.path(withComponents: Array(components[...index]))),
      bundle.bundleIdentifier != nil, bundle.executableURL != nil
    else { return nil }
    return bundle
  }

  func use(
    bundleID: String, foreground: Bool, appPath: String? = nil, pid: Int32? = nil,
    onLaunch: ((ApplicationLaunchIdentity) throws -> Void)? = nil
  )
    async throws -> UseApplicationSnapshot
  {
    guard AppPolicy.allows(bundleID: bundleID) else {
      throw HelperError.appNotAllowed(bundleID)
    }
    let allRunning = runningApplications(bundleID: bundleID)
    // Ownership includes accessory/background processes even when they have no
    // selectable GUI yet. Waking one is not a launch owned by this session.
    let launchBaseline = ApplicationLaunchBaseline(applications: allRunning)
    let runningInstances = allRunning.filter { $0.activationPolicy == .regular }
    if let pid, pid <= 0 { throw ArgumentError.invalidOption("pid", "must be positive") }
    let requestedURL: URL?
    if let appPath {
      guard appPath.hasPrefix("/") else {
        throw ArgumentError.invalidOption("appPath", "must be absolute")
      }
      let url = URL(fileURLWithPath: appPath).resolvingSymlinksInPath()
      guard url.pathExtension == "app", Bundle(url: url)?.bundleIdentifier == bundleID else {
        throw ArgumentError.invalidOption("appPath", "must be an app bundle matching appID")
      }
      requestedURL = url
    } else {
      requestedURL = nil
    }
    let matches = runningInstances.filter { app in
      (pid == nil || app.processIdentifier == pid)
        && (requestedURL == nil || app.bundleURL?.resolvingSymlinksInPath() == requestedURL)
    }
    guard matches.count <= 1 else {
      throw HelperError.ambiguousApplication(
        "\(bundleID): \(matches.map { String($0.processIdentifier) }.joined(separator: ", ")); choose appPath or pid from list_apps"
      )
    }
    if pid != nil, matches.isEmpty {
      throw HelperError.appNotFound("requested PID/path does not match \(bundleID)")
    }
    let selected = matches.first
    if let selected, !AppPolicy.allows(bundleID: bundleID, pid: selected.processIdentifier) {
      throw HelperError.appNotAllowed(bundleID)
    }
    guard
      let url = requestedURL ?? selected?.bundleURL
        ?? NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID)
    else {
      throw HelperError.applicationNotInstalled(bundleID)
    }
    guard CGPreflightScreenCaptureAccess() else {
      throw HelperError.permissionRequired("screen_recording")
    }
    do {
      let application = try await Self.reuseOrLaunch(selected: selected) {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = false
        configuration.addsToRecentItems = false
        configuration.createsNewApplicationInstance = requestedURL != nil && selected == nil
        do {
          return try await NSWorkspace.shared.openApplication(
            at: url,
            configuration: configuration
          )
        } catch {
          throw HelperError.launchFailed(error.localizedDescription)
        }
      }
      let newlyLaunched = launchBaseline.isNew(pid: application.processIdentifier)
      guard AppPolicy.allows(bundleID: bundleID, pid: application.processIdentifier) else {
        throw HelperError.appNotAllowed(bundleID)
      }
      guard application.bundleIdentifier == bundleID,
        requestedURL == nil || application.bundleURL?.resolvingSymlinksInPath() == requestedURL,
        pid == nil || application.processIdentifier == pid
      else {
        throw HelperError.useFailed("launched application did not match the requested identity")
      }
      // Publish ownership before window discovery/activation can stall. The
      // host can then normally quit exactly this process if the request expires.
      if newlyLaunched {
        try onLaunch?(ApplicationLaunchIdentity(bundleID: bundleID, pid: application.processIdentifier))
      }
      knownApplications[bundleID] =
        ValueSanitizer.bounded(
          application.localizedName ?? bundleID
        ) ?? bundleID
      let discovery:
        (
          status: WindowDiscoveryStatus,
          error: ErrorDetail?,
          windows: [CapturableWindowSnapshot]
        )
      do {
        let windows = try await screenCapture.waitForWindows(
          bundleID: bundleID,
          pid: application.processIdentifier
        )
        discovery = (windows.isEmpty ? .none : .ready, nil, windows)
      } catch {
        discovery = (.failed, errorDetail(for: error), [])
      }
      let result = snapshot(
        application,
        newlyLaunched: newlyLaunched,
        windowStatus: discovery.status,
        windowError: discovery.error,
        windows: discovery.windows
      )
      return await Self.finalizeUse(result, foreground: foreground) {
        try await self.ensureForeground(
          pid: result.pid,
          bundleID: result.bundleID,
          targetWindows: result.windows
        )
      }
    } catch let error as HelperError {
      throw error
    } catch {
      throw HelperError.useFailed(error.localizedDescription)
    }
  }

  // Foreground entry reuses the selected process too; reopening a running app
  // may create a new document/window before the explicit activation step.
  static func reuseOrLaunch<Application>(
    selected: Application?, launch: () async throws -> Application
  ) async rethrows -> Application {
    if let selected { return selected }
    return try await launch()
  }

  // A validated app may already have been launched. Preserve its identity and
  // window discovery even when showing it fails, so the caller can retain or
  // release ownership without replaying the launch.
  static func finalizeUse(
    _ snapshot: UseApplicationSnapshot,
    foreground: Bool,
    ensureForeground: () async throws -> Void
  ) async -> UseApplicationSnapshot {
    guard foreground else { return snapshot }
    do {
      try await ensureForeground()
      return snapshot
    } catch {
      let cause = error as? HelperError ?? .useFailed(error.localizedDescription)
      let detail = errorDetail(for: cause)
      return UseApplicationSnapshot(
        bundleID: snapshot.bundleID,
        name: snapshot.name,
        pid: snapshot.pid,
        newlyLaunched: snapshot.newlyLaunched,
        foregroundError: ErrorDetail(
          code: detail.code, message: detail.message, permission: detail.permission,
          retryable: false, outcome: .unknown),
        windowStatus: snapshot.windowStatus,
        windowError: snapshot.windowError,
        windows: snapshot.windows
      )
    }
  }

  func quit(bundleID: String, pid: pid_t) async throws -> QuitApplicationSnapshot {
    guard AppPolicy.allows(bundleID: bundleID, pid: pid) else {
      throw HelperError.appNotAllowed(bundleID)
    }
    guard let running = NSRunningApplication(processIdentifier: pid) else {
      return QuitApplicationSnapshot(bundleID: bundleID, pid: pid, closed: true)
    }
    guard running.bundleIdentifier == bundleID else {
      throw HelperError.appNotFound(bundleID)
    }
    if running.isTerminated {
      return QuitApplicationSnapshot(bundleID: bundleID, pid: pid, closed: true)
    }
    guard running.terminate() else {
      throw HelperError.actionFailed("application rejected the normal quit request")
    }
    for _ in 0..<10 {
      if applicationIsClosed(bundleID: bundleID, pid: pid) {
        return QuitApplicationSnapshot(bundleID: bundleID, pid: pid, closed: true)
      }
      try await Task.sleep(for: .milliseconds(100))
    }
    return QuitApplicationSnapshot(
      bundleID: bundleID,
      pid: pid,
      closed: applicationIsClosed(bundleID: bundleID, pid: pid)
    )
  }

  private func runningApplications(bundleID: String) -> [NSRunningApplication] {
    NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
      .filter { !$0.isTerminated }
  }

  private func runningGUIApplications() -> [NSRunningApplication] {
    NSWorkspace.shared.runningApplications.filter {
      !$0.isTerminated && $0.activationPolicy == .regular && $0.bundleIdentifier != nil
    }
  }

  func revealWindow(_ target: CapturableWindowSnapshot) async throws {
    guard let bundleID = target.bundleID,
      let application = NSRunningApplication(processIdentifier: target.pid),
      !application.isTerminated, application.bundleIdentifier == bundleID,
      AppPolicy.allows(bundleID: bundleID, pid: target.pid)
    else { throw HelperError.windowNotFound(target.windowID) }
    try await ensureForeground(pid: target.pid, bundleID: bundleID, targetWindows: [target])
  }

  private func ensureForeground(
    pid: pid_t,
    bundleID: String,
    targetWindows: [CapturableWindowSnapshot]
  ) async throws {
    try await ForegroundPolicy.ensure(
      bundleID: bundleID,
      isActive: { NSWorkspace.shared.frontmostApplication?.processIdentifier == pid },
      activate: {
        NSRunningApplication(processIdentifier: pid)?.activate(options: [.activateAllWindows])
          ?? false
      },
      windowsReady: { self.windowsAreAboveOtherApplications(pid: pid, targetWindows: targetWindows) },
      raiseWindows: { try self.raiseWindows(pid: pid, targetWindows: targetWindows) }
    )
  }

  private func raiseWindows(pid: pid_t, targetWindows: [CapturableWindowSnapshot]) throws -> [String] {
    guard AXIsProcessTrusted() else { throw HelperError.permissionRequired("accessibility") }
    let application = AXUIElementCreateApplication(pid)
    var rawWindows: CFTypeRef?
    let readError = AXUIElementCopyAttributeValue(
      application, kAXWindowsAttribute as CFString, &rawWindows)
    guard readError == .success, let windows = rawWindows as? [AXUIElement] else {
      return ["AXWindows returned \(readError.rawValue)"]
    }
    let accessibility = AccessibilityService()
    let targets = windows.filter { window in
      targetWindows.contains { accessibility.matchesWindow(window, target: $0, among: windows) }
    }
    guard !targets.isEmpty else { return ["no AX window matches the requested window IDs"] }
    var errors: [String] = []
    for (index, window) in targets.reversed().enumerated() {
      let error = AXUIElementPerformAction(window, kAXRaiseAction as CFString)
      if error != .success {
        errors.append("AXRaise window[\(index)] returned \(error.rawValue)")
      }
    }
    return errors
  }

  private func windowsAreAboveOtherApplications(
    pid: pid_t,
    targetWindows: [CapturableWindowSnapshot]
  ) -> Bool {
    guard !targetWindows.isEmpty else { return true }
    guard
      let ordered = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements], CGWindowID(0)
      ) as? [[String: Any]]
    else {
      return false
    }
    for target in targetWindows {
      guard
        let targetIndex = ordered.firstIndex(where: {
          ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == target.windowID
            && ($0[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value == pid
        }),
        let targetBounds = ordered[targetIndex][kCGWindowBounds as String] as? NSDictionary,
        let targetFrame = CGRect(dictionaryRepresentation: targetBounds as CFDictionary)
      else {
        return false
      }
      for candidate in ordered[..<targetIndex] {
        guard
          (candidate[kCGWindowLayer as String] as? NSNumber)?.intValue == 0,
          (candidate[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value != pid,
          let boundsDictionary = candidate[kCGWindowBounds as String] as? NSDictionary,
          let bounds = CGRect(dictionaryRepresentation: boundsDictionary as CFDictionary)
        else {
          continue
        }
        if bounds.intersects(targetFrame) { return false }
      }
    }
    return true
  }

  private func installedApplicationURLs() -> [URL] {
    let roots = [
      URL(fileURLWithPath: "/Applications", isDirectory: true),
      URL(fileURLWithPath: "/System/Applications", isDirectory: true),
      URL(fileURLWithPath: "/System/Library/CoreServices", isDirectory: true),
      FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
        "Applications",
        isDirectory: true
      ),
    ]
    var urls: [URL] = []
    for root in roots where FileManager.default.fileExists(atPath: root.path) {
      guard
        let enumerator = FileManager.default.enumerator(
          at: root,
          includingPropertiesForKeys: [.isApplicationKey],
          options: [.skipsHiddenFiles, .skipsPackageDescendants]
        )
      else { continue }
      for case let url as URL in enumerator where url.pathExtension.lowercased() == "app" {
        urls.append(url)
      }
    }
    return urls
  }

  private func isUserFacingApplication(_ bundle: Bundle) -> Bool {
    let packageType = bundle.object(forInfoDictionaryKey: "CFBundlePackageType") as? String
    let backgroundOnly = bundle.object(forInfoDictionaryKey: "LSBackgroundOnly") as? Bool ?? false
    let agent = bundle.object(forInfoDictionaryKey: "LSUIElement") as? Bool ?? false
    return (packageType == nil || packageType == "APPL") && !backgroundOnly && !agent
  }

  private func applicationName(bundle: Bundle, url: URL) -> String {
    ApplicationDisplayName.resolve(bundle: bundle, url: url, preferredLanguages: Locale.preferredLanguages)
  }

  private func applicationIconPNGBase64(bundle: Bundle?) -> String? {
    guard
      let bundle,
      let resourceURL = bundle.resourceURL,
      let iconFile = bundle.object(forInfoDictionaryKey: "CFBundleIconFile") as? String,
      !iconFile.isEmpty
    else {
      return nil
    }
    var iconURL = resourceURL.appendingPathComponent(iconFile)
    if iconURL.pathExtension.isEmpty {
      iconURL.appendPathExtension("icns")
    }
    guard let source = NSImage(contentsOf: iconURL) else {
      return nil
    }
    return renderIconPNGBase64(source)
  }

  private func renderIconPNGBase64(_ source: NSImage) -> String? {
    let size = NSSize(width: 64, height: 64)
    let rendered = NSImage(size: size)
    rendered.lockFocus()
    NSGraphicsContext.current?.imageInterpolation = .high
    source.draw(
      in: NSRect(origin: .zero, size: size),
      from: .zero,
      operation: .copy,
      fraction: 1
    )
    rendered.unlockFocus()
    guard
      let tiff = rendered.tiffRepresentation,
      let bitmap = NSBitmapImageRep(data: tiff),
      let png = bitmap.representation(using: .png, properties: [:])
    else {
      return nil
    }
    return png.base64EncodedString()
  }

  private func applicationIsClosed(bundleID: String, pid: pid_t) -> Bool {
    guard let current = NSRunningApplication(processIdentifier: pid) else {
      return true
    }
    return current.isTerminated || current.bundleIdentifier != bundleID
  }

  private func snapshot(
    _ application: NSRunningApplication,
    newlyLaunched: Bool,
    windowStatus: WindowDiscoveryStatus,
    windowError: ErrorDetail?,
    windows: [CapturableWindowSnapshot]
  ) -> UseApplicationSnapshot {
    UseApplicationSnapshot(
      bundleID: application.bundleIdentifier ?? "",
      name: ValueSanitizer.bounded(
        application.localizedName ?? application.bundleIdentifier ?? "Application"
      ) ?? "Application",
      pid: application.processIdentifier,
      newlyLaunched: newlyLaunched,
      foregroundError: nil,
      windowStatus: windowStatus,
      windowError: windowError,
      windows: windows
    )
  }
}

struct ApplicationLaunchIdentity: Encodable {
  let bundleID: String
  let pid: Int32
  let newlyLaunched = true
}

struct ApplicationLaunchBaseline {
  private let pids: Set<Int32>

  init(applications: [NSRunningApplication]) {
    pids = Set(applications.map(\.processIdentifier))
  }

  func isNew(pid: Int32) -> Bool { !pids.contains(pid) }
}
