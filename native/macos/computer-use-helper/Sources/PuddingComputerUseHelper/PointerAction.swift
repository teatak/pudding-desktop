import AppKit
import ApplicationServices
import Foundation

private struct PointerWindowTarget: Equatable {
  let pid: pid_t
  let windowID: UInt32?
}

enum PointerWindowResolver {
  static func accessibilityPID(at point: CGPoint) -> pid_t? {
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(
      AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit
    ) == .success, let hit else {
      return nil
    }
    var pid: pid_t = 0
    guard AXUIElementGetPid(hit, &pid) == .success, pid > 0 else {
      return nil
    }
    return pid
  }

  // AX can hit a click-through overlay. AppKit asks WindowServer which window
  // would actually receive the mouse-down at this location.
  static func mouseWindow(at point: CGPoint) -> UInt32? {
    @MainActor func query() -> UInt32? {
      let appKitPoint = CGPoint(x: point.x, y: CGDisplayBounds(CGMainDisplayID()).maxY - point.y)
      let number = NSWindow.windowNumber(at: appKitPoint, belowWindowWithWindowNumber: 0)
      return number > 0 ? UInt32(exactly: number) : nil
    }
    if Thread.isMainThread { return MainActor.assumeIsolated { query() } }
    return DispatchQueue.main.sync { query() }
  }
}

enum PointerCoordinatePolicy {
  static func globalPoint(
    frame: FrameSnapshot,
    x: Double,
    y: Double
  ) throws -> CGPoint {
    guard frame.width > 0, frame.height > 0,
      x.isFinite, y.isFinite, x >= 0, y >= 0, x < 1, y < 1
    else {
      throw HelperError.invalidPointerInput("invalid normalized window coordinates")
    }
    return CGPoint(
      x: frame.x + x * frame.width,
      y: frame.y + y * frame.height
    )
  }
}

final class PointerService {
  private static let doubleClickGapMicroseconds: UInt32 = 80_000
  private static let dragSteps = 8

  private let isTrusted: () -> Bool
  private let frontmostPID: () -> pid_t?
  private let accessibilityPIDAtPoint: (CGPoint) -> pid_t?
  private let mouseWindowAtPoint: (CGPoint) -> UInt32?
  private let postEvent: (CGEvent) -> Void
  private let wait: (UInt32) -> Void

  init(
    isTrusted: @escaping () -> Bool = AXIsProcessTrusted,
    frontmostPID: @escaping () -> pid_t? = {
      NSWorkspace.shared.frontmostApplication?.processIdentifier
    },
    accessibilityPIDAtPoint: @escaping (CGPoint) -> pid_t? = PointerWindowResolver.accessibilityPID,
    mouseWindowAtPoint: @escaping (CGPoint) -> UInt32? = PointerWindowResolver.mouseWindow,
    postEvent: @escaping (CGEvent) -> Void = { event in
      event.post(tap: .cghidEventTap)
    },
    wait: @escaping (UInt32) -> Void = { microseconds in
      usleep(microseconds)
    }
  ) {
    self.isTrusted = isTrusted
    self.frontmostPID = frontmostPID
    self.accessibilityPIDAtPoint = accessibilityPIDAtPoint
    self.mouseWindowAtPoint = mouseWindowAtPoint
    self.postEvent = postEvent
    self.wait = wait
  }

  func perform(
    bundleID: String,
    pid: pid_t,
    windowID: UInt32,
    input: PointerInput,
    start: CGPoint,
    end: CGPoint?
  ) throws -> PointerSnapshot {
    guard input.delivery == "foreground" else {
      throw HelperError.invalidPointerInput("the foreground event path requires explicit delivery=foreground")
    }
    guard isTrusted() else {
      throw HelperError.permissionRequired("accessibility")
    }
    guard AppPolicy.allows(bundleID: bundleID, pid: pid) else {
      throw HelperError.appNotAllowed(bundleID)
    }
    try requireCurrentTarget(bundleID: bundleID, pid: pid, windowID: windowID, points: targetPoints(start, end))
    guard let source = CGEventSource(stateID: .privateState) else {
      throw HelperError.actionFailed("could not create a pointer event source")
    }

    postEvent(try mouseEvent(source: source, type: .mouseMoved, point: start, button: .left))
    wait(20_000)
    try requireCurrentTarget(bundleID: bundleID, pid: pid, windowID: windowID, points: targetPoints(start, end))
    let targetIsCurrent = { [self] in
      isCurrentTarget(pid: pid, windowID: windowID, points: targetPoints(start, end))
    }
    switch input.action {
    case .click:
      guard let button = input.button, let count = input.clickCount else {
        throw HelperError.actionFailed("click parameters are missing")
      }
      try click(
        source: source,
        point: start,
        button: button,
        count: count,
        targetIsCurrent: targetIsCurrent
      )
    case .drag:
      guard let end else {
        throw HelperError.actionFailed("drag endpoint is missing")
      }
      try drag(
        source: source,
        start: start,
        end: end,
        targetIsCurrent: targetIsCurrent
      )
    case .scroll:
      guard let deltaX = input.deltaX, let deltaY = input.deltaY else {
        throw HelperError.actionFailed("scroll parameters are missing")
      }
      try scroll(source: source, point: start, deltaX: deltaX, deltaY: deltaY)
    }

    return PointerSnapshot(
      bundleID: bundleID,
      elementID: "",
      action: input.action.rawValue,
      completed: true,
      x: input.x,
      y: input.y,
      toX: input.toX,
      toY: input.toY,
      button: input.button?.rawValue,
      clickCount: input.clickCount,
      deltaX: input.deltaX,
      deltaY: input.deltaY,
      delivery: input.delivery
    )
  }

  private func click(
    source: CGEventSource,
    point: CGPoint,
    button: PointerButton,
    count: Int,
    targetIsCurrent: () -> Bool
  ) throws {
    let mouseButton: CGMouseButton = button == .left ? .left : .right
    let downType: CGEventType = button == .left ? .leftMouseDown : .rightMouseDown
    let upType: CGEventType = button == .left ? .leftMouseUp : .rightMouseUp
    let events = try (1...count).map { index in
      (
        try mouseEvent(
          source: source, type: downType, point: point, button: mouseButton,
          clickState: Int64(index)),
        try mouseEvent(
          source: source, type: upType, point: point, button: mouseButton,
          clickState: Int64(index))
      )
    }
    for (index, pair) in events.enumerated() {
      guard targetIsCurrent() else {
        throw index == 0
          ? HelperError.pointerTargetChanged("target window is no longer topmost")
          : HelperError.actionFailed("pointer target changed during a double-click")
      }
      postEvent(pair.0)
      wait(40_000)
      let targetStayedCurrent = targetIsCurrent()
      postEvent(pair.1)
      guard targetStayedCurrent else {
        throw HelperError.actionFailed("pointer target changed while a click was in progress")
      }
      if index + 1 < events.count {
        wait(Self.doubleClickGapMicroseconds)
      }
    }
  }

  private func drag(
    source: CGEventSource,
    start: CGPoint,
    end: CGPoint,
    targetIsCurrent: () -> Bool
  ) throws {
    let down = try mouseEvent(
      source: source, type: .leftMouseDown, point: start, button: .left, clickState: 1)
    let dragged = try (1...Self.dragSteps).map { step in
      let progress = CGFloat(step) / CGFloat(Self.dragSteps)
      let point = CGPoint(
        x: start.x + (end.x - start.x) * progress,
        y: start.y + (end.y - start.y) * progress
      )
      return try mouseEvent(
        source: source, type: .leftMouseDragged, point: point, button: .left,
        clickState: 1)
    }
    let up = try mouseEvent(
      source: source, type: .leftMouseUp, point: end, button: .left, clickState: 1)

    guard targetIsCurrent() else {
      throw HelperError.pointerTargetChanged("target window is no longer topmost")
    }
    postEvent(down)
    wait(40_000)
    var lastPoint = start
    for event in dragged {
      guard targetIsCurrent() else {
        postEvent(try mouseEvent(
          source: source, type: .leftMouseUp, point: lastPoint, button: .left, clickState: 1))
        throw HelperError.actionFailed("pointer target changed while a drag was in progress")
      }
      postEvent(event)
      lastPoint = event.location
      wait(12_000)
    }
    let targetStayedCurrent = targetIsCurrent()
    postEvent(up)
    guard targetStayedCurrent else {
      throw HelperError.actionFailed("pointer target changed while a drag was in progress")
    }
  }

  private func scroll(source: CGEventSource, point: CGPoint, deltaX: Int, deltaY: Int) throws {
    guard let event = CGEvent(
      scrollWheelEvent2Source: source,
      units: .pixel,
      wheelCount: 2,
      wheel1: Int32(-deltaY),
      wheel2: Int32(-deltaX),
      wheel3: 0
    ) else {
      throw HelperError.actionFailed("could not create a scroll event")
    }
    event.flags = []
    // Bind delivery to the point we validated, not the cursor location sampled
    // while constructing the event after the asynchronous mouse move.
    event.location = point
    postEvent(event)
  }

  private func mouseEvent(
    source: CGEventSource,
    type: CGEventType,
    point: CGPoint,
    button: CGMouseButton,
    clickState: Int64? = nil
  ) throws -> CGEvent {
    guard let event = CGEvent(
      mouseEventSource: source,
      mouseType: type,
      mouseCursorPosition: point,
      mouseButton: button
    ) else {
      throw HelperError.actionFailed("could not create a pointer event")
    }
    if let clickState {
      event.setIntegerValueField(.mouseEventClickState, value: clickState)
    }
    event.flags = []
    return event
  }

  private func targetPoints(_ start: CGPoint, _ end: CGPoint?) -> [CGPoint] {
    end == nil ? [start] : [start, end!]
  }

  private func targetAtPoint(_ point: CGPoint, expectedPID: pid_t) -> PointerWindowTarget? {
    guard let pid = accessibilityPIDAtPoint(point) else { return nil }
    // AX identifies the app. Only WindowServer knows where a mouse-down will land.
    let windowID = pid == expectedPID ? mouseWindowAtPoint(point) : nil
    return PointerWindowTarget(pid: pid, windowID: windowID)
  }

  private func isCurrentTarget(pid: pid_t, windowID: UInt32, points: [CGPoint]) -> Bool {
    guard frontmostPID() == pid else { return false }
    let expected = PointerWindowTarget(pid: pid, windowID: windowID)
    return points.allSatisfy { targetAtPoint($0, expectedPID: pid) == expected }
  }

  private func requireCurrentTarget(
    bundleID: String,
    pid: pid_t,
    windowID: UInt32,
    points: [CGPoint]
  ) throws {
    let foregroundPID = frontmostPID()
    guard foregroundPID == pid else {
      let name = foregroundPID.flatMap {
        NSRunningApplication(processIdentifier: $0)?.localizedName
      } ?? "unknown"
      throw HelperError.appNotForeground(bundleID, name)
    }
    let expected = PointerWindowTarget(pid: pid, windowID: windowID)
    for point in points {
      let actual = targetAtPoint(point, expectedPID: pid)
      guard actual == expected else {
        let actualDescription = actual.map {
          let name = NSRunningApplication(processIdentifier: $0.pid)?.localizedName ?? "unknown"
          let recipient = $0.windowID.map(String.init) ?? "unknown"
          return "AX app=\(name), pid=\($0.pid), mouse windowID=\(recipient)"
        } ?? "none"
        throw HelperError.pointerTargetChanged(
          "target window pid=\(pid), windowID=\(windowID) is not topmost at "
            + "x=\(point.x), y=\(point.y); found \(actualDescription)"
        )
      }
    }
  }
}
