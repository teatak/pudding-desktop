import ApplicationServices
import Testing

@testable import PuddingComputerUseHelper

private let targetFrame = FrameSnapshot(x: 336, y: -1232, width: 1385, height: 818)

@Test func windowResolverPrefersTheAccessibilityWindowID() {
  let candidates = [
    window(index: 0, windowID: 12448, title: "Other", frame: nil),
    window(index: 1, title: "Mail", frame: targetFrame),
  ]

  let resolved = WindowResolver.resolveIndex(
    requestedWindowID: 12448,
    targetWindow: target(title: "Mail"),
    candidates: candidates
  )

  #expect(resolved == 0)
}

@Test func windowResolverAcceptsAUniqueFrameWhenTheTitleChanges() {
  let candidates = [
    window(
      index: 0,
      title: "收件箱 — iCloud – 16,365封邮件",
      frame: targetFrame
    )
  ]

  let resolved = WindowResolver.resolveIndex(
    requestedWindowID: 12448,
    targetWindow: target(title: "收件箱 — iCloud"),
    candidates: candidates
  )

  #expect(resolved == 0)
}

@Test func windowResolverUsesTheTitleOnlyToDisambiguateEqualFrames() {
  let candidates = [
    window(index: 0, title: "Drafts", frame: targetFrame),
    window(index: 1, title: "Inbox", frame: targetFrame),
  ]

  let resolved = WindowResolver.resolveIndex(
    requestedWindowID: 12448,
    targetWindow: target(title: "Inbox"),
    candidates: candidates
  )

  #expect(resolved == 1)
}

@Test func windowResolverRejectsAnAmbiguousFrame() {
  let candidates = [
    window(index: 0, title: "Drafts", frame: targetFrame),
    window(index: 1, title: "Inbox", frame: targetFrame),
  ]

  let resolved = WindowResolver.resolveIndex(
    requestedWindowID: 12448,
    targetWindow: target(title: "Unknown"),
    candidates: candidates
  )

  #expect(resolved == nil)
}

@Test func windowResolverRejectsAConflictingKnownIDDespiteEqualFrameAndTitle() {
  #expect(WindowResolver.resolveIndex(requestedWindowID: 12448, targetWindow: target(title: "same"),
    candidates: [window(index: 0, windowID: 999, title: "same", frame: targetFrame)]) == nil)
}

@Test func windowResolverRejectsDuplicateExactIDs() {
  #expect(WindowResolver.resolveIndex(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: [window(index: 0, windowID: 12448, title: nil, frame: nil),
      window(index: 1, windowID: 12448, title: nil, frame: nil)]) == nil)
}

@Test func windowResolverDoesNotConsultDialogMappingForAnOrdinaryExactWindow() {
  let resolved = WindowResolver.resolve(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: [window(index: 0, windowID: 12448, title: nil, frame: targetFrame)],
    dialogMatch: { Issue.record("ordinary exact window entered dialog mapping"); return .rejected })
  #expect(resolved?.index == 0 && resolved?.usesCaptureFrame == false)
}

@Test func windowResolverPrefersAProvenDialogOverAnUnrelatedEqualFrame() {
  let candidates = [window(index: 0, title: nil, frame: targetFrame),
    window(index: 1, windowID: 12447, title: nil, frame: nil)]
  let resolved = WindowResolver.resolve(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: candidates, dialogMatch: { .matched(1) })
  #expect(resolved?.index == 1 && resolved?.usesCaptureFrame == true)
  #expect(WindowResolver.resolve(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: candidates, dialogMatch: { .rejected }) == nil)
}

private func window(
  index: Int,
  windowID: UInt32? = nil,
  title: String?,
  frame: FrameSnapshot?
) -> ApplicationWindowSnapshot {
  ApplicationWindowSnapshot(index: index, windowID: windowID, title: title, frame: frame)
}

private func target(title: String?) -> CapturableWindowSnapshot {
  CapturableWindowSnapshot(
    windowID: 12448,
    pid: 42,
    bundleID: "com.apple.mail",
    applicationName: "Mail",
    title: title,
    frame: targetFrame
  )
}

@Test func nativeDialogMappingUsesTheExactParentNotTheContainingFrame() {
  let parentFrame = FrameSnapshot(x: 411, y: -1157, width: 1235, height: 668)
  let parent = NativeDialogWindowMapping.WindowInfo(windowID: 12447, pid: 42, frame: parentFrame, onScreen: false)
  let child = NativeDialogWindowMapping.WindowInfo(windowID: 12448, pid: 42, frame: targetFrame, onScreen: true)
  let candidates = [
    NativeDialogWindowMapping.Candidate(index: 0, windowID: 12000, pid: 42, subrole: "AXDialog", frame: parentFrame),
    NativeDialogWindowMapping.Candidate(index: 1, windowID: 12447, pid: 42, subrole: "AXDialog", frame: parentFrame),
  ]
  #expect(WindowResolver.resolveIndex(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: [window(index: 0, title: nil, frame: parentFrame)]) == nil)
  #expect(NativeDialogWindowMapping.resolveIndex(target: target(title: nil), candidates: candidates,
    relation: .init(child: child, parent: parent)) == 1)
  let resolved = WindowResolver.resolve(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: [window(index: 0, title: nil, frame: targetFrame),
      window(index: 1, windowID: 12447, title: nil, frame: parentFrame)],
    dialogMatch: {
      NativeDialogWindowMapping.match(target: target(title: nil), candidates: candidates,
        lookup: .relation(.init(child: child, parent: parent)))
    })
  #expect(resolved?.index == 1 && resolved?.usesCaptureFrame == true)
}

@Test(arguments: ["unavailable", "wrongChild", "wrongParent", "childPID", "parentPID", "candidatePID",
  "visibleParent", "hiddenChild", "staleCaptureFrame", "staleAXFrame", "notDialog", "ambiguous"])
func nativeDialogMappingRejectsUnprovenRelationships(_ failure: String) {
  let parentFrame = FrameSnapshot(x: 411, y: -1157, width: 1235, height: 668)
  let child = NativeDialogWindowMapping.WindowInfo(
    windowID: failure == "wrongChild" ? 1 : 12448, pid: failure == "childPID" ? 9 : 42,
    frame: failure == "staleCaptureFrame" ? parentFrame : targetFrame, onScreen: failure != "hiddenChild")
  let parent = NativeDialogWindowMapping.WindowInfo(
    windowID: failure == "wrongParent" ? 2 : 12447, pid: failure == "parentPID" ? 9 : 42,
    frame: parentFrame, onScreen: failure == "visibleParent")
  let candidate = NativeDialogWindowMapping.Candidate(
    index: 0, windowID: 12447, pid: failure == "candidatePID" ? 9 : 42,
    subrole: failure == "notDialog" ? "AXStandardWindow" : "AXDialog",
    frame: failure == "staleAXFrame" ? targetFrame : parentFrame)
  #expect(NativeDialogWindowMapping.resolveIndex(target: target(title: nil),
    candidates: failure == "ambiguous" ? [candidate, candidate] : [candidate],
    relation: failure == "unavailable" ? nil : .init(child: child, parent: parent)) == nil)
}

@Test(arguments: ["queryUnavailable", "windowListUnavailable", "missingChild", "missingParent", "unreadableBounds", "selfParent"])
func failedDialogLookupNeverFallsBackToAnUnrelatedEqualFrame(_ failure: String) {
  func row(_ id: UInt32) -> [String: Any] {
    var row: [String: Any] = [
      kCGWindowNumber as String: NSNumber(value: id),
      kCGWindowOwnerPID as String: NSNumber(value: 42),
      kCGWindowIsOnscreen as String: id == 12448,
    ]
    if failure != "unreadableBounds" {
      row[kCGWindowBounds as String] = CGRect(x: 336, y: -1232, width: 1385, height: 818).dictionaryRepresentation
    }
    return row
  }
  let lookup = NativeDialogWindowMapping.relation(
    for: 12448, parentID: failure == "queryUnavailable" ? nil : (failure == "selfParent" ? 12448 : 12447),
    readWindows: {
      switch failure {
      case "queryUnavailable", "selfParent": Issue.record("invalid parent query must not read window list"); return nil
      case "windowListUnavailable": return nil
      case "missingChild": return [row(12447)]
      case "missingParent": return [row(12448)]
      default: return [row(12447), row(12448)]
      }
    })
  let resolved = WindowResolver.resolve(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: [window(index: 0, title: nil, frame: targetFrame),
      window(index: 1, windowID: 12447, title: nil, frame: nil)],
    dialogMatch: {
      NativeDialogWindowMapping.match(target: target(title: nil), candidates: [], lookup: lookup)
    })
  #expect(resolved == nil)
}

@Test func confirmedOrdinaryWindowStillSupportsUniqueFrameMatching() {
  let lookup = NativeDialogWindowMapping.relation(for: 12448, parentID: 0, readWindows: {
    Issue.record("a parentless window must not query the whole window list"); return nil
  })
  let resolved = WindowResolver.resolve(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: [window(index: 0, title: nil, frame: targetFrame),
      window(index: 1, windowID: 12447, title: nil, frame: nil)],
    dialogMatch: {
      NativeDialogWindowMapping.match(target: target(title: nil), candidates: [], lookup: lookup)
    })
  #expect(resolved?.index == 0 && resolved?.usesCaptureFrame == false)
}

@Test(arguments: ["hiddenParent", "omittedParent", "visibleParent", "hiddenChild", "omittedChild"])
func nativeDialogLookupPreservesWindowServerVisibilitySemantics(_ scenario: String) {
  let parentRect = CGRect(x: 411, y: -1157, width: 1235, height: 668)
  let parentFrame = FrameSnapshot(x: 411, y: -1157, width: 1235, height: 668)
  func row(_ id: UInt32, frame: CGRect, onScreen: Bool?) -> [String: Any] {
    var result: [String: Any] = [
      kCGWindowNumber as String: NSNumber(value: id),
      kCGWindowOwnerPID as String: NSNumber(value: 42),
      kCGWindowBounds as String: frame.dictionaryRepresentation,
    ]
    if let onScreen { result[kCGWindowIsOnscreen as String] = onScreen }
    return result
  }
  // CGWindow.h defines an omitted kCGWindowIsOnscreen as offscreen, not an
  // unreadable window. Exercise the raw dictionary path, not just Relation.
  let lookup = NativeDialogWindowMapping.relation(for: 12448, parentID: 12447, readWindows: {
    [
      row(12447, frame: parentRect,
        onScreen: scenario == "omittedParent" ? nil : scenario == "visibleParent"),
      row(12448, frame: CGRect(x: 336, y: -1232, width: 1385, height: 818),
        onScreen: scenario == "omittedChild" ? nil : scenario != "hiddenChild"),
    ]
  })
  let resolved = WindowResolver.resolve(requestedWindowID: 12448, targetWindow: target(title: nil),
    candidates: [window(index: 0, title: nil, frame: targetFrame),
      window(index: 1, windowID: 12447, title: nil, frame: parentFrame)],
    dialogMatch: {
      NativeDialogWindowMapping.match(target: target(title: nil), candidates: [
        .init(index: 1, windowID: 12447, pid: 42, subrole: "AXDialog", frame: parentFrame),
      ], lookup: lookup)
    })
  if scenario == "hiddenParent" || scenario == "omittedParent" {
    #expect(resolved == .init(index: 1, usesCaptureFrame: true))
  } else {
    #expect(resolved == nil)
  }
}
