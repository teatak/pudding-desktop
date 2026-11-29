import AppKit
import ApplicationServices

// Some NSAlerts expose an offscreen AX parent while ScreenCaptureKit exposes
// its presentation child. Resolve that exact WindowServer relation, never a
// containing/nearby rectangle. This is a read-only, optional compatibility path.
enum NativeDialogWindowMapping {
  struct Candidate {
    let index: Int
    let windowID: UInt32
    let pid: pid_t
    let subrole: String
    let frame: FrameSnapshot
  }

  struct WindowInfo {
    let windowID: UInt32
    let pid: pid_t
    let frame: FrameSnapshot
    let onScreen: Bool
  }

  struct Relation {
    let child: WindowInfo
    let parent: WindowInfo
  }

  enum RelationLookup {
    case unavailable
    case noParent
    case relation(Relation)
  }

  static func match(
    target: CapturableWindowSnapshot, candidates: [Candidate], lookup: RelationLookup
  ) -> WindowResolver.DialogMatch {
    switch lookup {
    case .noParent:
      return .notApplicable
    case .unavailable:
      // A failed query cannot prove that the target is an ordinary window.
      // Do not let the caller fall back to an unrelated equal-frame window.
      return .rejected
    case .relation(let relation):
      guard let index = resolveIndex(target: target, candidates: candidates, relation: relation)
      else { return .rejected }
      return .matched(index)
    }
  }

  static func resolveIndex(
    target: CapturableWindowSnapshot, candidates: [Candidate], relation: Relation?
  ) -> Int? {
    guard let relation,
      relation.child.windowID == target.windowID,
      relation.parent.windowID != target.windowID,
      relation.child.pid == target.pid, relation.parent.pid == target.pid,
      relation.child.onScreen, !relation.parent.onScreen,
      WindowResolver.framesMatch(relation.child.frame, target.frame)
    else { return nil }
    let matches = candidates.filter {
      $0.pid == target.pid && $0.windowID == relation.parent.windowID
        && isDialog(subrole: $0.subrole)
        && WindowResolver.framesMatch($0.frame, relation.parent.frame)
    }
    return matches.count == 1 ? matches[0].index : nil
  }

  static func isDialog(subrole: String) -> Bool {
    subrole == "AXDialog" || subrole == "AXSystemDialog"
  }

  static func windowID(of element: AXUIElement) -> UInt32? {
    typealias GetWindow = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow") else {
      return nil
    }
    let getWindow = unsafeBitCast(symbol, to: GetWindow.self)
    var windowID: CGWindowID = 0
    guard getWindow(element, &windowID) == .success, windowID != 0 else { return nil }
    return windowID
  }

  static func relation(for windowID: UInt32) -> RelationLookup {
    relation(for: windowID, parentID: parentWindowID(of: windowID), readWindows: {
      // optionIncludingWindow omits NSAlert's offscreen parent even when its
      // exact ID is supplied. Read both identities from the same all-window list.
      CGWindowListCopyWindowInfo(.optionAll, kCGNullWindowID) as? [[String: Any]]
    })
  }

  static func relation(
    for windowID: UInt32, parentID: UInt32?, readWindows: () -> [[String: Any]]?
  ) -> RelationLookup {
    guard let parentID else { return .unavailable }
    guard parentID != 0 else { return .noParent }
    guard parentID != windowID else { return .unavailable }
    guard let rows = readWindows(),
      let child = windowInfo(windowID, rows: rows), let parent = windowInfo(parentID, rows: rows)
    else { return .unavailable }
    return .relation(Relation(child: child, parent: parent))
  }

  private static func windowInfo(_ windowID: UInt32, rows: [[String: Any]]) -> WindowInfo? {
    guard let row = rows.first(where: { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == windowID }),
      let pid = row[kCGWindowOwnerPID as String] as? NSNumber,
      let bounds = row[kCGWindowBounds as String] as? NSDictionary,
      let frame = CGRect(dictionaryRepresentation: bounds)
    else { return nil }
    return WindowInfo(
      windowID: windowID, pid: pid.int32Value,
      frame: FrameSnapshot(x: frame.minX, y: frame.minY, width: frame.width, height: frame.height),
      onScreen: row[kCGWindowIsOnscreen as String] as? Bool ?? false)
  }

  private static func parentWindowID(of windowID: UInt32) -> UInt32? {
    // Optional private symbols: unavailable APIs leave the existing not-found
    // error intact. No cache, activation, window ordering, or input is involved.
    // Signatures: asmvik/yabai src/misc/extern.h (WindowServer query API).
    typealias Connection = @convention(c) () -> Int32
    typealias Query = @convention(c) (Int32, CFArray, Int32) -> Unmanaged<CFTypeRef>?
    typealias Results = @convention(c) (CFTypeRef) -> Unmanaged<CFTypeRef>?
    typealias Advance = @convention(c) (CFTypeRef) -> Bool
    typealias Identifier = @convention(c) (CFTypeRef) -> UInt32
    let scope = UnsafeMutableRawPointer(bitPattern: -2)
    guard let connectionSymbol = dlsym(scope, "SLSMainConnectionID"),
      let querySymbol = dlsym(scope, "SLSWindowQueryWindows"),
      let resultsSymbol = dlsym(scope, "SLSWindowQueryResultCopyWindows"),
      let advanceSymbol = dlsym(scope, "SLSWindowIteratorAdvance"),
      let windowSymbol = dlsym(scope, "SLSWindowIteratorGetWindowID"),
      let parentSymbol = dlsym(scope, "SLSWindowIteratorGetParentID")
    else { return nil }
    let connection = unsafeBitCast(connectionSymbol, to: Connection.self)
    let query = unsafeBitCast(querySymbol, to: Query.self)
    let results = unsafeBitCast(resultsSymbol, to: Results.self)
    let advance = unsafeBitCast(advanceSymbol, to: Advance.self)
    let identifier = unsafeBitCast(windowSymbol, to: Identifier.self)
    let parent = unsafeBitCast(parentSymbol, to: Identifier.self)
    guard let queryResult = query(connection(), [NSNumber(value: windowID)] as CFArray, 1)?.takeRetainedValue(),
      let iterator = results(queryResult)?.takeRetainedValue()
    else { return nil }
    return withExtendedLifetime(queryResult) {
      while advance(iterator) {
        if identifier(iterator) == windowID { return parent(iterator) }
      }
      return nil
    }
  }
}
