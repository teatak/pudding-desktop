import AppKit
import ApplicationServices

struct WebEditorContext: Equatable {
  struct Container: Equatable {
    let element: AXUIElement
    let name: String?
  }

  let title: String?
  let description: String?
  let placeholder: String?
  let containers: [Container]
  let heading: Container?
  let documentURL: URL?

  var label: String? { title ?? description ?? placeholder }
}

struct DisplayOnlyEditorHint {
  let text: String
  // The selection offset can exclude a block separator present in AXValue.
  let bodyStart: Int

  static func emptyBody(in value: String, after hint: String) -> String? {
    guard !hint.isEmpty, value.hasPrefix(hint) else { return nil }
    let body = value.dropFirst(hint.count)
    return body.allSatisfy({ $0 == "\u{200b}" || $0 == "\n" }) ? String(body) : nil
  }
}

struct ExpectedEditorPaste {
  private let text: String
  private let caret: Int
  private let withoutHint: (text: String, caret: Int)?

  init(before: String, selection: CFRange, value: String, displayOnlyHint: DisplayOnlyEditorHint?) throws {
    text = try AccessibilityService.replacingSelection(text: before, range: selection, value: value)
    caret = selection.location + value.utf16.count
    guard let hint = displayOnlyHint, selection.length == 0,
      let body = DisplayOnlyEditorHint.emptyBody(in: before, after: hint.text),
      selection.location == 0 || selection.location >= hint.bodyStart else { withoutHint = nil; return }
    let offset = max(0, selection.location - hint.bodyStart)
    guard offset <= body.utf16.count else { withoutHint = nil; return }
    withoutHint = (try AccessibilityService.replacingSelection(text: body,
      range: CFRange(location: offset, length: 0), value: value), offset + value.utf16.count)
  }

  func matches(_ actual: String?, selection: CFRange?) -> Bool {
    guard let actual, let selection, selection.length == 0 else { return false }
    if actual == text && selection.location == caret { return true }
    guard let withoutHint else { return false }
    return actual == withoutHint.text && selection.location == withoutHint.caret
  }
}

struct WebEditorReference {
  let id: String
  let pid: pid_t
  let windowID: UInt32
  let element: AXUIElement
  let area: AXUIElement
  let context: WebEditorContext
  var observedDraft: String?
  let expires: ContinuousClock.Instant
}

// The protocol server owns these live AX objects. An old ID is never rebound to
// a new object, even when a web app reuses the same HTML ID or screen position.
final class WebEditorService {
  static let idPrefix = "editor_"
  static let capacity = 128
  private var references: [WebEditorReference] = []

  func bind(_ element: AXUIElement, area: AXUIElement, target: CapturableWindowSnapshot,
    context: WebEditorContext, observedDraft: String?, now: ContinuousClock.Instant = .now) -> WebEditorReference {
    references.removeAll { $0.expires <= now }
    var id = Self.idPrefix + UUID().uuidString
    if let index = references.firstIndex(where: {
      $0.pid == target.pid && $0.windowID == target.windowID && CFEqual($0.element, element)
    }) {
      let previous = references.remove(at: index)
      if CFEqual(previous.area, area) && previous.context == context && previous.observedDraft == observedDraft {
        id = previous.id
      }
    }
    let reference = WebEditorReference(id: id, pid: target.pid,
      windowID: target.windowID, element: element, area: area, context: context, observedDraft: observedDraft,
      expires: now.advanced(by: .seconds(120)))
    if references.count == Self.capacity { references.removeFirst() }
    references.append(reference)
    return reference
  }

  func didWrite(_ text: String, to editor: WebEditorReference) {
    if editor.observedDraft != nil, let index = references.firstIndex(where: { $0.id == editor.id }) {
      references[index].observedDraft = text
    }
  }

  func lookup(_ id: String, target: CapturableWindowSnapshot,
    now: ContinuousClock.Instant = .now) -> WebEditorReference? {
    references.first { $0.id == id && $0.pid == target.pid && $0.windowID == target.windowID && $0.expires > now }
  }
}

extension AccessibilityService {
  private func searchWebArea(_ root: AXUIElement, for key: String, limit: Int, before element: AXUIElement? = nil) -> [AXUIElement] {
    var predicate: [String: Any] = ["AXSearchKey": key, "AXVisibleOnly": true, "AXResultsLimit": limit]
    if let element {
      predicate["AXStartElement"] = element
      predicate["AXDirection"] = "AXDirectionPrevious"
    }
    var result: CFTypeRef?
    guard AXUIElementCopyParameterizedAttributeValue(root, "AXUIElementsForSearchPredicate" as CFString,
      predicate as CFDictionary, &result) == .success else { return [] }
    return result as? [AXUIElement] ?? []
  }

  func visibleWebTextAreas(in area: AXUIElement) -> [AXUIElement] {
    searchWebArea(area, for: "AXTextFieldSearchKey", limit: 32).filter {
      attributeString($0, kAXRoleAttribute as CFString) == "AXTextArea"
    }
  }

  func elementAttribute(_ element: AXUIElement, _ key: String) -> AXUIElement? {
    guard let raw = copyAttribute(element, key as CFString),
      CFGetTypeID(raw as CFTypeRef) == AXUIElementGetTypeID() else { return nil }
    return unsafeBitCast(raw as CFTypeRef, to: AXUIElement.self)
  }

  func webEditorContext(_ element: AXUIElement, area: AXUIElement) -> WebEditorContext? {
    guard attributeString(element, kAXRoleAttribute as CFString) == "AXTextArea",
      attributeString(element, kAXSubroleAttribute as CFString) != kAXSecureTextFieldSubrole as String,
      copyAttribute(element, kAXEnabledAttribute as CFString) as? Bool == true,
      Self.attributeIsSettable(element, kAXValueAttribute as CFString),
      Self.attributeIsSettable(element, kAXFocusedAttribute as CFString)
    else { return nil }
    func name(_ node: AXUIElement, _ key: String) -> String? {
      guard let value = attributeString(node, key as CFString), !value.isEmpty else { return nil }
      return value
    }
    var parent = elementAttribute(element, kAXParentAttribute)
    var visited = Set<AXUIElement>()
    var containers: [WebEditorContext.Container] = []
    while let node = parent {
      // Table rows keep the ordinary traversal's absolute-index identity rules.
      guard visited.insert(node).inserted, attributeString(node, kAXRoleAttribute as CFString) != "AXRow" else { return nil }
      containers.append(.init(element: node, name: name(node, kAXTitleAttribute) ?? name(node, kAXDescriptionAttribute)))
      if CFEqual(node, area) {
        // A single-page view may keep the very same editor when its heading changes.
        let heading = searchWebArea(area, for: "AXHeadingSearchKey", limit: 1, before: element).first.map { heading in
          let text = name(heading, kAXTitleAttribute) ?? name(heading, kAXDescriptionAttribute)
            ?? searchWebArea(heading, for: "AXStaticTextSearchKey", limit: 1).first.flatMap { name($0, kAXValueAttribute) }
          return WebEditorContext.Container(element: heading, name: text)
        }
        return WebEditorContext(title: name(element, kAXTitleAttribute), description: name(element, kAXDescriptionAttribute),
          placeholder: name(element, kAXPlaceholderValueAttribute), containers: containers, heading: heading,
          documentURL: copyAttribute(area, kAXURLAttribute as CFString) as? URL)
      }
      parent = elementAttribute(node, kAXParentAttribute)
    }
    return nil
  }

  private func displayOnlyHint(in editor: AXUIElement, before: String, selection: CFRange) async throws -> DisplayOnlyEditorHint? {
    guard selection.length == 0, !before.isEmpty,
      let hint = searchWebArea(editor, for: "AXStaticTextSearchKey", limit: 1).first,
      let value = attributeString(hint, kAXValueAttribute as CFString),
      let tail = DisplayOnlyEditorHint.emptyBody(in: before, after: value),
      let owner = elementAttribute(hint, "AXFocusableAncestor"), CFEqual(owner, editor),
      Self.attributeIsSettable(editor, kAXSelectedTextRangeAttribute as CFString)
    else { return nil }
    var names: CFArray?
    guard AXUIElementCopyAttributeNames(hint, &names) == .success, let attributes = names as? [String],
      !attributes.contains("AXEditableAncestor") else { return nil }

    // A real, read-only token can look just like a generated hint. Select the
    // range once: only the editable body is selectable for a generated prefix.
    // Restore the original caret before the clipboard or any key is touched.
    var markerRange: CFTypeRef?
    var length: CFTypeRef?
    guard AXUIElementCopyParameterizedAttributeValue(editor, "AXTextMarkerRangeForUIElement" as CFString,
      editor, &markerRange) == .success, let markerRange,
      AXUIElementCopyParameterizedAttributeValue(editor, "AXLengthForTextMarkerRange" as CFString,
        markerRange, &length) == .success, let length = length as? Int, length >= value.utf16.count,
      setEditorSelection(CFRange(location: 0, length: length), on: editor) else { return nil }
    var restored = false
    var result: DisplayOnlyEditorHint?
    do {
      defer { restored = setEditorSelection(selection, on: editor) }
      let mayBeEmpty = tail.isEmpty || tail == "\n"
      let readable = mayBeEmpty ? true : try await verifyChange({ (self.editorSelection(editor)?.length ?? 0) > 0 })
      if readable, let selected = editorSelection(editor),
        selected.location == value.utf16.count || (tail.first == "\n" && selected.location == value.utf16.count + 1),
        let selectedText = attributeString(editor, kAXSelectedTextAttribute as CFString) {
        let selectedBody = selected.length > 0 && !selectedText.isEmpty &&
          selectedText.allSatisfy { $0 == "\u{200b}" || $0 == "\n" }
        let emptyBody = mayBeEmpty && selected.length == 0 && selectedText.isEmpty &&
          (selected.location != selection.location || attributeString(editor, kAXPlaceholderValueAttribute as CFString) == value)
        if selectedBody || emptyBody {
          let blockSeparator = tail.first == "\n" && selectedText.first != "\n"
          result = DisplayOnlyEditorHint(text: blockSeparator ? value + "\n" : value, bodyStart: selected.location)
        }
      }
    }
    guard restored, try await verifyChange({
      guard let current = self.editorSelection(editor) else { return false }
      return current.location == selection.location && current.length == selection.length
    }) else { throw HelperError.elementNotActionable("editor selection could not be restored; no text was pasted") }
    return result
  }

  func requireCurrentEditor(_ editor: WebEditorReference, target: CapturableWindowSnapshot) throws {
    guard let window = elementAttribute(editor.element, kAXWindowAttribute), matchesWindow(window, target: target),
      visibleWebTextAreas(in: editor.area).contains(where: { CFEqual($0, editor.element) }),
      webEditorContext(editor.element, area: editor.area) == editor.context else {
      throw HelperError.elementNotActionable("editor or its containing view changed; observe the window again")
    }
  }

  private func requireForegroundEditorWindow(_ target: CapturableWindowSnapshot, bundleID: String,
    editor: AXUIElement, preparingFocus: Bool = false) throws {
    let front = NSWorkspace.shared.frontmostApplication
    guard front?.processIdentifier == target.pid else {
      throw HelperError.appNotForeground(bundleID, front?.localizedName ?? "unknown")
    }
    let app = AXUIElementCreateApplication(target.pid)
    let focusedWindow = elementAttribute(app, kAXFocusedWindowAttribute)
    if let focusedWindow, matchesWindow(focusedWindow, target: target) { return }
    // A floating panel may be the reported focused window while the system
    // keyboard focus is still in the target editor.
    guard let focused = elementAttribute(AXUIElementCreateSystemWide(), kAXFocusedUIElementAttribute),
      let owner = elementAttribute(focused, kAXWindowAttribute), matchesWindow(owner, target: target),
      preparingFocus || CFEqual(focused, editor) else { throw HelperError.windowNotFound(target.windowID) }
  }

  private func editorSelection(_ element: AXUIElement) -> CFRange? {
    guard let raw = copyAttribute(element, kAXSelectedTextRangeAttribute as CFString),
      CFGetTypeID(raw as CFTypeRef) == AXValueGetTypeID() else { return nil }
    var range = CFRange()
    return AXValueGetValue(unsafeBitCast(raw as CFTypeRef, to: AXValue.self), .cfRange, &range) ? range : nil
  }

  private func setEditorSelection(_ selection: CFRange, on element: AXUIElement) -> Bool {
    var range = selection
    guard let value = AXValueCreate(.cfRange, &range) else { return false }
    return AXUIElementSetAttributeValue(element, kAXSelectedTextRangeAttribute as CFString, value) == .success
  }

  func pasteIntoEditor(_ editor: WebEditorReference, value: String, bundleID: String,
    target: CapturableWindowSnapshot) async throws -> String {
    try requireForegroundEditorWindow(target, bundleID: bundleID, editor: editor.element, preparingFocus: true)
    let focused = { self.copyAttribute(editor.element, kAXFocusedAttribute as CFString) as? Bool == true }
    if !focused() {
      guard AXUIElementSetAttributeValue(editor.element, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success,
        try await verifyChange(focused) else {
        throw HelperError.elementNotActionable("editor did not receive focus; no text was pasted")
      }
    }
    func validateTarget() throws {
      try requireCurrentEditor(editor, target: target)
      try requireForegroundEditorWindow(target, bundleID: bundleID, editor: editor.element)
      guard focused() else { throw HelperError.elementNotActionable("editor lost focus; no text was pasted") }
    }
    try validateTarget()
    guard let text = attributeString(editor.element, kAXValueAttribute as CFString),
      let selection = editorSelection(editor.element) else {
      throw HelperError.elementNotActionable("editor text or selection cannot be read; no text was pasted")
    }
    if let observed = editor.observedDraft, text != observed {
      throw HelperError.elementNotActionable("editor contents changed since observation; observe the window again")
    }
    let hint = try await displayOnlyHint(in: editor.element, before: text, selection: selection)
    let expected = try ExpectedEditorPaste(before: text, selection: selection, value: value, displayOnlyHint: hint)
    guard let source = CGEventSource(stateID: .privateState) else {
      throw HelperError.elementNotActionable("cannot create paste event source")
    }
    try KeyboardService().paste(value, source: source, pid: target.pid) {
      try validateTarget()
      guard attributeString(editor.element, kAXValueAttribute as CFString) == text,
        let current = editorSelection(editor.element), current.location == selection.location,
        current.length == selection.length else {
        throw HelperError.elementNotActionable("editor text or selection changed; no text was pasted")
      }
    }
    do {
      var actual: String?
      if try await verifyChange({
        actual = self.attributeString(editor.element, kAXValueAttribute as CFString)
        return expected.matches(actual, selection: self.editorSelection(editor.element))
      }), let actual {
        try requireCurrentEditor(editor, target: target)
        return actual
      }
    } catch {
      // A read failure or cancellation after Command-V has the same uncertain
      // outcome as a mismatched value. The caller must never replay this paste.
    }
    throw HelperError.actionFailed("paste was dispatched but the draft or its editor could not be verified; observe, do not replay")
  }
}
