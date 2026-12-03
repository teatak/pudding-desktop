import ApplicationServices
import Testing

@testable import PuddingComputerUseHelper

@Test func firstPasteVerifiesTheCompleteDraftWhenADisplayOnlyHintDisappears() throws {
  let hint = "Write a note 🙂"
  let prefix = hint + "\n"
  let suffix = "\u{200b}\n\u{200b}\n\u{200b}"
  let value = "草稿🙂"
  let after = CFRange(location: value.utf16.count, length: 0)
  let selection = CFRange(location: prefix.utf16.count, length: 0)
  let displayHint = DisplayOnlyEditorHint(text: prefix, bodyStart: selection.location)
  let expected = try ExpectedEditorPaste(before: prefix + suffix, selection: selection, value: value, displayOnlyHint: displayHint)
  #expect(expected.matches(value + suffix, selection: after))
  #expect(expected.matches(prefix + value + suffix, selection: CFRange(location: selection.location + after.location, length: 0)))
  #expect(!expected.matches(value + value + suffix, selection: after))
  #expect(!expected.matches(value, selection: after))
  #expect(!expected.matches(value + suffix, selection: CFRange(location: 0, length: 0)))
  let inline = try ExpectedEditorPaste(before: hint, selection: CFRange(location: 0, length: 0),
    value: value, displayOnlyHint: DisplayOnlyEditorHint(text: hint, bodyStart: hint.utf16.count))
  #expect(inline.matches(value, selection: after))
  let newlineInDraft = try ExpectedEditorPaste(before: prefix + suffix,
    selection: CFRange(location: hint.utf16.count, length: 0), value: value,
    displayOnlyHint: DisplayOnlyEditorHint(text: hint, bodyStart: hint.utf16.count))
  #expect(newlineInDraft.matches(value + "\n" + suffix, selection: after))
  #expect(!newlineInDraft.matches(value + suffix, selection: after))
  let existing = try ExpectedEditorPaste(before: prefix + "已有草稿" + suffix,
    selection: selection, value: value, displayOnlyHint: displayHint)
  #expect(!existing.matches(value + "已有草稿" + suffix, selection: after))
  let editablePrefix = try ExpectedEditorPaste(before: prefix + suffix, selection: selection, value: value, displayOnlyHint: nil)
  #expect(!editablePrefix.matches(value + suffix, selection: after))
}

@Test func unnamedEditorsAreScopedToTheObservedWindowViewDraftAndLifetime() {
  let service = WebEditorService()
  let element = AXUIElementCreateApplication(1234)
  let area = AXUIElementCreateApplication(5678)
  let now = ContinuousClock.now
  let frame = FrameSnapshot(x: 0, y: 0, width: 100, height: 100)
  func target(_ window: UInt32, _ pid: Int32) -> CapturableWindowSnapshot {
    CapturableWindowSnapshot(windowID: window, pid: pid, bundleID: "example", applicationName: nil, title: nil, frame: frame)
  }
  func binding(_ section: String, draft: String = "") -> WebEditorReference {
    service.bind(element, area: area, target: target(1, 10), context: WebEditorContext(
      title: nil, description: nil, placeholder: nil, containers: [.init(element: area, name: section)],
      heading: nil, documentURL: nil), observedDraft: draft, now: now)
  }
  let a = binding("A")
  #expect(binding("A").id == a.id)
  #expect(service.lookup(a.id, target: target(2, 10), now: now) == nil)
  #expect(service.lookup(a.id, target: target(1, 11), now: now) == nil)
  #expect(service.lookup(a.id, target: target(1, 10), now: now)?.id == a.id)
  #expect(service.lookup(a.id, target: target(1, 10), now: a.expires) == nil)
  service.didWrite("new draft", to: a)
  #expect(binding("A", draft: "new draft").id == a.id)
  let changedDraft = binding("A", draft: "another draft")
  #expect(changedDraft.id != a.id)
  #expect(binding("B", draft: "another draft").id != changedDraft.id)
  #expect(service.lookup(a.id, target: target(1, 10), now: now) == nil)
}

@Test func elementIdentityIsStableForTheSameElement() {
  let first = ElementIdentity.make(
    windowIndex: 0,
    path: [1, 2],
    role: "AXButton",
    subrole: nil,
    identifier: "save",
    label: "Save"
  )
  let second = ElementIdentity.make(
    windowIndex: 0,
    path: [9, 7],
    role: "AXButton",
    subrole: nil,
    identifier: "save",
    label: "Save changes"
  )

  #expect(first == second)
}

@Test func labeledElementIdentitySurvivesTreeRebuild() {
  let base = ElementIdentity.make(
    windowIndex: 0,
    path: [1, 2],
    role: "AXButton",
    subrole: nil,
    identifier: nil,
    label: "Save"
  )
  let rebuilt = ElementIdentity.make(
    windowIndex: 0,
    path: [8, 4, 2],
    role: "AXButton",
    subrole: nil,
    identifier: nil,
    label: "Save"
  )
  let changedRole = ElementIdentity.make(
    windowIndex: 0,
    path: [1, 2],
    role: "AXTextField",
    subrole: nil,
    identifier: nil,
    label: "Save"
  )

  #expect(base == rebuilt)
  #expect(base != changedRole)
}

@Test func unlabeledElementIdentityUsesStructuralPath() {
  let base = ElementIdentity.make(
    windowIndex: 0,
    path: [1, 2],
    role: "AXGroup",
    subrole: nil,
    identifier: nil,
    label: nil
  )
  let moved = ElementIdentity.make(
    windowIndex: 0,
    path: [1, 3],
    role: "AXGroup",
    subrole: nil,
    identifier: nil,
    label: nil
  )

  #expect(base != moved)
}

@Test func visibleRowsUseTheirAbsoluteAccessibilityIndex() {
  let firstViewport = ElementIdentity.visibleRowPathComponents(indices: [0, 1, 2])
  let scrolledViewport = ElementIdentity.visibleRowPathComponents(indices: [100, 101, 102])

  #expect(firstViewport.allSatisfy { $0.stable })
  #expect(scrolledViewport.allSatisfy { $0.stable })
  #expect(firstViewport.map(\.index) == [0, 1, 2])
  #expect(scrolledViewport.map(\.index) == [100, 101, 102])
  #expect(firstViewport.map(\.index) != scrolledViewport.map(\.index))
}

@Test func visibleRowsWithoutUniqueAbsoluteIndicesAreReadOnly() {
  let missing = ElementIdentity.visibleRowPathComponents(indices: [nil, nil])
  let duplicate = ElementIdentity.visibleRowPathComponents(indices: [4, 4])
  let invalid = ElementIdentity.visibleRowPathComponents(indices: [-1, 0])

  #expect(missing == [
    ElementPathComponent(index: 0, stable: false),
    ElementPathComponent(index: 1, stable: false),
  ])
  #expect(duplicate.allSatisfy { !$0.stable })
  #expect(invalid.allSatisfy { !$0.stable })
}

@Test func identicalLabelsAndIdentifiersAreScopedToTheirParents() {
  for identifier in [nil, "remove"] as [String?] {
    let first = ElementIdentity.make(
      windowIndex: 0, path: [1, 0], role: "AXButton", subrole: nil,
      identifier: identifier, label: "Remove", parentID: "first-row"
    )
    let second = ElementIdentity.make(
      windowIndex: 0, path: [2, 0], role: "AXButton", subrole: nil,
      identifier: identifier, label: "Remove", parentID: "second-row"
    )
    #expect(first != second)
  }
}

@Test func scopedIdentitySurvivesARebuiltNamedParent() {
  func childID(parentPath: [Int], childPath: [Int]) -> String {
    let parentID = ElementIdentity.make(
      windowIndex: 0, path: parentPath, role: "AXGroup", subrole: nil,
      identifier: "toolbar", label: nil
    )
    return ElementIdentity.make(
      windowIndex: 0, path: childPath, role: "AXButton", subrole: nil,
      identifier: nil, label: "Save", parentID: parentID
    )
  }
  #expect(childID(parentPath: [1], childPath: [1, 2]) ==
    childID(parentPath: [9], childPath: [9, 4]))
}

@Test func changingWindowTitleDoesNotRenameDescendants() {
  func childID(windowTitle: String) -> String {
    let windowID = ElementIdentity.make(
      windowIndex: 0, path: [], role: "AXWindow", subrole: nil,
      identifier: nil, label: windowTitle
    )
    return ElementIdentity.make(
      windowIndex: 0, path: [0], role: "AXButton", subrole: nil,
      identifier: "4", label: "4", parentID: windowID
    )
  }
  #expect(childID(windowTitle: "0") == childID(windowTitle: "4+4"))
}

@Test func equalRowLabelsKeepTheirAbsoluteRowIdentity() {
  let first = ElementIdentity.make(
    windowIndex: 0, path: [0, 1], role: "AXRow", subrole: nil,
    identifier: nil, label: "Unread", parentID: "table"
  )
  let second = ElementIdentity.make(
    windowIndex: 0, path: [0, 100], role: "AXRow", subrole: nil,
    identifier: nil, label: "Unread", parentID: "table"
  )
  #expect(first != second)
}

@Test func indistinguishableSiblingsRemainAmbiguous() {
  let first = ElementIdentity.make(
    windowIndex: 0, path: [0, 1], role: "AXButton", subrole: nil,
    identifier: nil, label: "Save", parentID: "toolbar"
  )
  let second = ElementIdentity.make(
    windowIndex: 0, path: [0, 2], role: "AXButton", subrole: nil,
    identifier: nil, label: "Save", parentID: "toolbar"
  )
  #expect(first == second)

  do {
    _ = try ElementIdentity.resolveUnique(
      elementID: first, records: [first, second], truncated: false, identifier: { $0 })
    Issue.record("indistinguishable siblings must not resolve to an action target")
  } catch HelperError.ambiguousElement(let elementID) {
    #expect(elementID == first)
    let detail = errorDetail(for: HelperError.ambiguousElement(elementID))
    #expect(detail.code == "computer_element_not_actionable")
    #expect(detail.outcome == .notStarted)
  } catch {
    Issue.record("duplicate targets must report ambiguity: \(error)")
  }
}

@Test(arguments: [false, true])
func truncatedActionTreesCannotHideADuplicateTarget(reverseChildren: Bool) {
  let rootID = ElementIdentity.make(
    windowIndex: 0, path: [], role: "AXWindow", subrole: nil, identifier: nil, label: nil)
  func identity(_ node: Int) -> String {
    guard node != 0 else { return rootID }
    return ElementIdentity.make(
      windowIndex: 0, path: [node], role: "AXButton", subrole: nil,
      identifier: nil, label: node == 1 || node == 1_000 ? "Save" : "Control \(node)",
      parentID: rootID)
  }
  let targetID = identity(1)
  #expect(targetID == identity(1_000))
  var records: [String] = []
  let children = reverseChildren ? Array((1...1_000).reversed()) : Array(1...1_000)
  let truncated = ElementTraversal.walk(root: 0, limit: 1_000) { node in
    records.append(identity(node))
    return node == 0 ? children : []
  }
  #expect(truncated)
  #expect(records.filter { $0 == targetID }.count == 1)
  do {
    _ = try ElementIdentity.resolveUnique(
      elementID: targetID, records: records, truncated: truncated, identifier: { $0 })
    Issue.record("the apparent unique match in a truncated tree must not authorize a write")
  } catch {
    let detail = errorDetail(for: error)
    #expect(detail.code == "computer_element_not_actionable")
    #expect(detail.outcome == .notStarted)
    #expect(!detail.retryable)
  }
}

@Test func completeActionTreesResolveUniqueTargetsAndReportMissingElements() throws {
  let record = try ElementIdentity.resolveUnique(
    elementID: "target", records: ["sibling", "target"], truncated: false, identifier: { $0 })
  #expect(record == "target")
  do {
    _ = try ElementIdentity.resolveUnique(
      elementID: "missing", records: ["target"], truncated: false, identifier: { $0 })
    Issue.record("missing action targets must remain not found")
  } catch {
    let detail = errorDetail(for: error)
    #expect(detail.code == "computer_element_not_found")
    #expect(detail.outcome == .notStarted)
  }
}
