import Testing

@testable import PuddingComputerUseHelper

@Test func electronReadinessDoesNotWaitForNativeDialogsOrTruncatedObservations() async throws {
  typealias Node = (role: String?, subrole: String?)
  let cases: [[Node]] = [
    [("AXWindow", "AXDialog"), ("AXButton", nil)],
    [("AXWindow", "AXSystemDialog")],
    [("AXSheet", nil)],
    [("AXWebArea", nil)],
    [("AXWindow", "AXStandardWindow"), ("AXOutline", nil)],
    [("AXWindow", "AXStandardWindow"), ("AXTextField", "AXSearchField")],
  ]
  for nodes in cases {
    var reads = 0
    let tree = try await ElementTraversal.collectUntilReady(
      collect: { reads += 1; return nodes },
      isReady: { ElementTraversal.isElectronTreeReady(truncated: false, nodes: $0) },
      wait: { Issue.record("native panels and ready web trees must not wait") }
    )
    #expect(tree.count == nodes.count)
    #expect(reads == 1)
  }
  let shell: [Node] = [
    ("AXWindow", "AXStandardWindow"), ("AXGroup", nil), ("AXMenuButton", nil),
    ("AXButton", "AXCloseButton"), ("AXButton", "AXMinimizeButton"), ("AXButton", "AXZoomButton"),
  ]
  #expect(!ElementTraversal.isElectronTreeReady(truncated: false, nodes: shell))
  #expect(ElementTraversal.isElectronTreeReady(truncated: true, nodes: shell))
  let messengerShell = shell + [("AXRadioButton", nil), ("AXTextField", "AXSearchField")]
  #expect(!ElementTraversal.isElectronTreeReady(truncated: false, nodes: messengerShell, hasWebHost: true))
  #expect(ElementTraversal.isElectronTreeReady(truncated: false, nodes: messengerShell + [("AXWebArea", nil)], hasWebHost: true))
}

@Test func firstElectronTreeCanArriveAfterItsTwoSecondActivationDebounce() async throws {
  let start = ContinuousClock.now
  var time = start
  var reads = 0
  let tree = try await ElementTraversal.collectUntilReady(
    collect: {
      reads += 1
      return start.duration(to: time) >= .milliseconds(2400) ? ["AXWebArea", "AXTextField"] : ["AXWindow"]
    },
    isReady: { $0.contains("AXWebArea") },
    now: { time },
    wait: { time = time.advanced(by: .milliseconds(50)) }
  )
  #expect(tree.contains("AXTextField"))
  #expect(start.duration(to: time) == .milliseconds(2400))
  #expect(reads == 49)
}

@Test func browserToolbarWaitsForThePageOfItsDocumentWindow() {
  let browserTypes = [["CFBundleURLSchemes": ["http"]], ["CFBundleURLSchemes": ["https", "file"]]]
  let hasDocument = AccessibilityService.isBrowserDocument("https://example.org/", urlTypes: browserTypes)
  #expect(hasDocument)
  let toolbar = [("AXWindow", "AXStandardWindow"), ("AXTabGroup", nil), ("AXTextField", nil)]
  #expect(!ElementTraversal.isElectronTreeReady(truncated: false, nodes: toolbar, hasWebHost: hasDocument))
  #expect(ElementTraversal.isElectronTreeReady(truncated: false, nodes: toolbar + [("AXWebArea", nil)], hasWebHost: hasDocument))
  #expect(!AccessibilityService.isBrowserDocument("", urlTypes: browserTypes))
  #expect(!AccessibilityService.isBrowserDocument("https://example.org/", urlTypes: [["CFBundleURLSchemes": ["notes"]]]))
}

@Test(arguments: [false, true])
func electronReadinessAlsoWaitsWhenAXWasAlreadyEnabled(_ alreadyEnabled: Bool) async throws {
  var writes = 0
  let needsReadiness = try AccessibilityService.requestRendererAccessibility(
    "AXManualAccessibility", supported: true, isEnabled: { alreadyEnabled }, enable: { writes += 1; return .success })
  #expect(writes == (alreadyEnabled ? 0 : 1))
  let start = ContinuousClock.now
  var time = start
  let collect = { start.duration(to: time) >= .milliseconds(2400) ? ["AXWebArea", "AXTextField"] : ["AXWindow"] }
  let tree = needsReadiness
    ? try await ElementTraversal.collectUntilReady(
      collect: collect, isReady: { $0.contains("AXWebArea") },
      now: { time }, wait: { time = time.advanced(by: .milliseconds(50)) })
    : collect()
  #expect(tree.contains("AXTextField"))
  #expect(start.duration(to: time) == .milliseconds(2400))
}

@Test func unsupportedAppsDoNotReadOrWriteRendererActivationValues() throws {
  let needsReadiness = try AccessibilityService.requestRendererAccessibility(
    "AXManualAccessibility", supported: false,
    isEnabled: { Issue.record("native app must not read Electron flags"); return false },
    enable: { Issue.record("native app must not write Electron flags"); return .failure })
  #expect(!needsReadiness)
}

@Test func electronActivationFailureIsNotReportedAsReady() {
  #expect(throws: HelperError.self) {
    try AccessibilityService.requestRendererAccessibility(
      "AXManualAccessibility", supported: true, isEnabled: { false }, enable: { .cannotComplete })
  }
}

@Test func enhancedRendererActivationChecksWhetherAnUnimplementedWriteTookEffect() throws {
  var enabled = false
  let needsReadiness = try AccessibilityService.requestRendererAccessibility(
    "AXEnhancedUserInterface", supported: true, isEnabled: { enabled },
    enable: { enabled = true; return .notImplemented })
  #expect(needsReadiness)
  #expect(throws: HelperError.self) {
    try AccessibilityService.requestRendererAccessibility(
      "AXEnhancedUserInterface", supported: true, isEnabled: { false }, enable: { .notImplemented })
  }
}

@Test func readyElectronTreeReturnsWithoutWaiting() async throws {
  var reads = 0
  let tree = try await ElementTraversal.collectUntilReady(
    collect: { reads += 1; return ["AXWebArea"] },
    isReady: { $0.contains("AXWebArea") },
    wait: { Issue.record("a ready tree must not wait") }
  )
  #expect(tree == ["AXWebArea"])
  #expect(reads == 1)
}

@Test func electronTreeReadinessIsBoundedForNativeWindowsWithoutAWebArea() async throws {
  let start = ContinuousClock.now
  var time = start
  let tree = try await ElementTraversal.collectUntilReady(
    collect: { ["AXWindow"] }, isReady: { $0.contains("AXWebArea") },
    now: { time }, wait: { time = time.advanced(by: .milliseconds(50)) }
  )
  #expect(tree == ["AXWindow"])
  #expect(start.duration(to: time) == .seconds(5))
}

@Test func electronTreeReadinessDoesNotSwallowReadErrorsOrCancellation() async {
  enum Unavailable: Error { case window }
  await #expect(throws: Unavailable.self) {
    try await ElementTraversal.collectUntilReady(
      collect: { () throws -> Bool in throw Unavailable.window }, isReady: { $0 },
      wait: { Issue.record("failed reads must not retry") }
    )
  }
  var reads = 0
  await #expect(throws: CancellationError.self) {
    try await ElementTraversal.collectUntilReady(
      collect: { reads += 1; return false }, isReady: { $0 },
      wait: { throw CancellationError() }
    )
  }
  #expect(reads == 1)
}

@Test func traversalStopsWhenLiveIdentityCannotBeRead() {
  enum Unavailable: Error { case element }
  var visited: [Int] = []
  #expect(throws: Unavailable.self) {
    try ElementTraversal.walk(root: 0, limit: 100) { node in
      visited.append(node)
      if node == 1 { throw Unavailable.element }
      return [1, 2]
    }
  }
  #expect(visited == [0, 1])
}

@Test func traversalReachesControlsDeeperThanEightLevels() {
  var visited: [Int] = []
  let truncated = ElementTraversal.walk(root: 0, limit: 100) { node in
    visited.append(node)
    return node < 20 ? [node + 1] : []
  }
  #expect(visited == Array(0...20))
  #expect(!truncated)
}

@Test func traversalReportsTheNodeBudgetInsteadOfSilentlyDroppingChildren() {
  var visited: [Int] = []
  let truncated = ElementTraversal.walk(root: 0, limit: 10) { node in
    visited.append(node)
    return [node + 1]
  }
  #expect(visited == Array(0..<10))
  #expect(truncated)
}

@Test func traversalDoesNotTruncateAnExactlyFullTree() {
  var visited: [Int] = []
  let truncated = ElementTraversal.walk(root: 0, limit: 3) { node in
    visited.append(node)
    return node == 0 ? [1, 2] : []
  }
  #expect(visited == [0, 1, 2])
  #expect(!truncated)
}

@Test func traversalBoundsWideTreesAndKeepsBreadthFirstOrder() {
  var visited: [Int] = []
  let truncated = ElementTraversal.walk(root: 0, limit: 4) { node in
    visited.append(node)
    return node == 0 ? [1, 2] : Array(10...20)
  }
  #expect(visited == [0, 1, 2, 10])
  #expect(truncated)
}
