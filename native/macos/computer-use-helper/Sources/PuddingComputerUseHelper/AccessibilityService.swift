import AppKit
import ApplicationServices
import Foundation

enum SubmitDispatch: Equatable {
  case accessibilityConfirm
  case returnKey
}

enum SubmitPolicy {
  static func resolve(
    secure: Bool,
    enabled: Bool?,
    focused: Bool?,
    editableText: Bool,
    supportsAccessibilityConfirm: Bool
  ) -> SubmitDispatch? {
    guard !secure, enabled == true, focused == true, editableText else {
      return nil
    }
    return supportsAccessibilityConfirm ? .accessibilityConfirm : .returnKey
  }
}

enum AXStringValuePolicy {
  private static let editorMarkers = CharacterSet(charactersIn: "\u{200B}\u{FEFF}")
  private static let editorPadding = editorMarkers.union(CharacterSet(charactersIn: "\r\n"))

  static func string(_ value: Any?) -> String? {
    guard let value, CFGetTypeID(value as CFTypeRef) == CFStringGetTypeID() else {
      return nil
    }
    return value as? String
  }

  static func supportsWrite(value: Any?, settable: Bool) -> Bool {
    settable && string(value) != nil
  }

  static func verifiedReadback(_ raw: Any?, expected: String, webTextControl: Bool, previousValue: Any? = nil) -> String? {
    guard let actual = string(raw) else { return nil }
    if actual == expected { return actual }
    guard webTextControl else { return nil }

    // Rich web editors can surround the requested text with caret markers and
    // block separators. The entire requested text must still be present verbatim.
    let body: Range<String.Index>
    if expected.isEmpty {
      body = actual.startIndex..<actual.startIndex
    } else {
      guard expected.rangeOfCharacter(from: editorPadding.inverted) != nil,
        let range = actual.range(of: expected, options: .literal) else { return nil }
      body = range
    }
    let prefix = actual[..<body.lowerBound]
    let suffix = actual[body.upperBound...]
    let padding = prefix + suffix
    guard padding.unicodeScalars.allSatisfy(editorPadding.contains),
      padding.unicodeScalars.contains(where: editorMarkers.contains) else { return nil }
    if let first = expected.unicodeScalars.first, let last = expected.unicodeScalars.last,
      editorPadding.contains(first) || editorPadding.contains(last) {
      // A requested edge newline or marker can overlap the editor's own padding.
      // Only count it as user text when the previous value confirms the same wrapper.
      guard let previous = string(previousValue),
        previous == prefix + previous.trimmingCharacters(in: editorPadding) + suffix else { return nil }
    }
    return actual
  }

  static func write(
    _ replacement: String, currentValue: Any?, settable: Bool,
    apply: (String) throws -> Void
  ) throws {
    guard supportsWrite(value: currentValue, settable: settable) else {
      throw HelperError.elementNotActionable("set_value requires a writable string AXValue")
    }
    try apply(replacement)
  }
}

final class AccessibilityService {
  private let webEditors: WebEditorService?
  private var observedFocusTargets: (target: CapturableWindowSnapshot, window: AXUIElement, ids: [AXUIElement: String])?

  init(keepEditorReferences: Bool = false) {
    webEditors = keepEditorReferences ? WebEditorService() : nil
  }

  // Returns whether renderer readiness must be checked, not whether this
  // invocation changed AXManualAccessibility. An already-enabled tree can
  // still be pending after a previous keyboard request or a truncated read.
  @discardableResult
  static func enableElectronAccessibility(pid: pid_t, application: AXUIElement) throws -> Bool {
    let attribute = "AXManualAccessibility"
    // Some Electron versions implement the setter without advertising it.
    let supported = Self.attributeIsSettable(application, attribute as CFString)
      || NSRunningApplication(processIdentifier: pid)?.bundleURL.map {
        FileManager.default.fileExists(atPath: $0.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path)
      } == true
    return try enableRendererAttribute(attribute, on: application, supported: supported)
  }

  private static func enableRendererAttribute(_ attribute: String, on application: AXUIElement, supported: Bool) throws -> Bool {
    try requestRendererAccessibility(attribute, supported: supported, isEnabled: {
      var current: CFTypeRef?
      return AXUIElementCopyAttributeValue(application, attribute as CFString, &current)
        == .success && current as? Bool == true
    }, enable: {
      AXUIElementSetAttributeValue(application, attribute as CFString, kCFBooleanTrue)
    })
  }

  static func requestRendererAccessibility(
    _ attribute: String, supported: Bool, isEnabled: () -> Bool, enable: () -> AXError
  ) throws -> Bool {
    guard supported else { return false }
    if isEnabled() { return true }
    let result = enable()
    // Some renderers apply the switch but return the superclass's notImplemented error.
    if result == .notImplemented, attribute == "AXEnhancedUserInterface", isEnabled() { return true }
    guard result == .success else {
      throw HelperError.elementNotActionable(
        "renderer accessibility activation (\(attribute)) failed: \(result.rawValue)")
    }
    return true
  }

  static func uniqueTextRange(text: String, selection: String) throws -> NSRange {
    let source = text as NSString
    let found = source.range(of: selection)
    guard !selection.isEmpty, found.location != NSNotFound else {
      throw HelperError.elementNotActionable("selected text was not found")
    }
    let remaining = NSRange(
      location: found.location + 1, length: source.length - found.location - 1)
    guard source.range(of: selection, range: remaining).location == NSNotFound else {
      throw HelperError.ambiguousElement(
        "select_text matches more than once; supply a unique text span")
    }
    return found
  }

  static func replacingSelection(text: String, range: CFRange, value: String) throws -> String {
    let source = text as NSString
    func isScalarBoundary(_ offset: Int) -> Bool {
      offset == 0 || offset == source.length
        || !(0xD800...0xDBFF).contains(source.character(at: offset - 1))
        || !(0xDC00...0xDFFF).contains(source.character(at: offset))
    }
    guard range.location >= 0, range.length >= 0, range.location <= source.length,
      range.length <= source.length - range.location,
      isScalarBoundary(range.location), isScalarBoundary(range.location + range.length) else {
      throw HelperError.elementNotActionable("selected text range is invalid")
    }
    return source.replacingCharacters(in: NSRange(location: range.location, length: range.length), with: value)
  }

  private struct ElementRecord {
    let element: AXUIElement
    let parent: AXUIElement?
    let elementID: String
    let role: String?
    let subrole: String?
    let label: String?
    let identityStable: Bool
    var webHost = false
    var webTextControl = false

    var secure: Bool { subrole == (kAXSecureTextFieldSubrole as String) }
  }

  private struct ElementPosition {
    let element: AXUIElement
    let parent: AXUIElement?
    let path: [Int]
    let parentID: String?
    let identityStable: Bool
    var insideWebArea = false
  }

  private struct ObservationChild {
    let element: AXUIElement
    let pathIndex: Int
    let identityStable: Bool
  }

  func observe(
    bundleID: String,
    windowID: UInt32,
    targetWindow: CapturableWindowSnapshot,
    maxElements: Int
  ) async throws -> ObservationSnapshot {
    try requireAccessibility()
    let app = try runningApplication(bundleID: bundleID, pid: targetWindow.pid)
    let collection = try await collectElements(
      app: app,
      windowID: windowID,
      targetWindow: targetWindow,
      maxElements: maxElements
    )
    var records = collection.records
    var bindings: [AXUIElement: WebEditorReference] = [:]
    if let webEditors, maxElements > 1 {
      var editors: [ElementRecord] = []
      let observed = Dictionary(records.map { ($0.element, $0) }, uniquingKeysWith: { first, _ in first })
      for area in records where area.role == "AXWebArea" && area.identityStable {
        for element in visibleWebTextAreas(in: area.element) where bindings[element] == nil {
          guard editors.count < min(maxElements - 1, WebEditorService.capacity), observed[element]?.identityStable != false,
            let context = webEditorContext(element, area: area.element)
          else { continue }
          // A reused unnamed control can show a different draft in the same window.
          let draft = context.label == nil ? attributeString(element, kAXValueAttribute as CFString) : nil
          guard context.label != nil || draft != nil else { continue }
          let binding = webEditors.bind(element, area: area.element, target: targetWindow, context: context, observedDraft: draft)
          bindings[element] = binding
          let record = observed[element] ?? recordForEditor(binding)
          if attributeBool(element, kAXFocusedAttribute as CFString) == true {
            editors.insert(record, at: 0)
          } else {
            editors.append(record)
          }
        }
      }
      if !editors.isEmpty {
        // Keep the window first. Querying the renderer for visible editors avoids
        // spending the model's whole observation budget on a long message list.
        let rest = records.dropFirst().filter { bindings[$0.element] == nil }
        records = [records[0]] + editors + rest
      }
    }
    let truncated = collection.truncated || records.count > maxElements
    let visible = records.prefix(maxElements)
    let indices = Dictionary(visible.enumerated().map { ($0.element.element, $0.offset) },
      uniquingKeysWith: { first, _ in first })
    let elements = visible.enumerated().map { index, record in
      snapshot(for: record, index: index, parentIndex: record.parent.flatMap { indices[$0] },
        windowID: windowID, editor: bindings[record.element])
    }
    if let root = visible.first {
      let counts = elements.reduce(into: [String: Int]()) { $0[$1.elementID, default: 0] += 1 }
      var ids: [AXUIElement: String] = [:]
      for (record, element) in zip(visible, elements) where counts[element.elementID] == 1 {
        ids[record.element] = element.elementID
      }
      observedFocusTargets = (targetWindow, root.element, ids)
    }
    return ObservationSnapshot(
      bundleID: bundleID,
      windowID: windowID,
      name: app.localizedName ?? bundleID,
      pid: app.processIdentifier,
      observedAt: Date(),
      truncated: truncated,
      windows: collection.windows,
      elements: elements
    )
  }

  func act(
    bundleID: String,
    windowID: UInt32,
    targetWindow: CapturableWindowSnapshot,
    elementID: String,
    action: ElementAction,
    value: String?
  ) async throws -> ActionSnapshot {
    try requireAccessibility()
    let app = try runningApplication(bundleID: bundleID, pid: targetWindow.pid)
    let editor: WebEditorReference?
    let record: ElementRecord
    if elementID.hasPrefix(WebEditorService.idPrefix) {
      let reference = try currentEditor(elementID, target: targetWindow)
      editor = reference
      record = recordForEditor(reference)
    } else {
      editor = nil
      let collection = try await collectElements(
        app: app, windowID: windowID, targetWindow: targetWindow, maxElements: 1_000)
      record = try ElementIdentity.resolveUnique(
        elementID: elementID, records: collection.records, truncated: collection.truncated,
        identifier: { $0.elementID })
    }
    guard !record.secure else {
      throw HelperError.elementNotActionable("secure fields cannot be operated")
    }
    guard record.identityStable else {
      throw HelperError.elementNotActionable("the element has no stable identity")
    }

    let focusBefore = action == .press || action == .focus ? currentFocus(pid: app.processIdentifier) : nil
    switch action {
    case .paste:
      guard let editor, let value, !value.isEmpty else {
        throw HelperError.elementNotActionable("targeted paste requires an observed editor and nonempty text")
      }
      let draft = try await pasteIntoEditor(editor, value: value, bundleID: bundleID, target: targetWindow)
      webEditors?.didWrite(draft, to: editor)
    case .insertText:
      // Atomic text fields expose an entire plain value. Do not rewrite a rich
      // text area, and do not rely on AXSelectedText setters that may be no-ops.
      guard let value, supportsTextInsertion(record.element),
        let text = copyAttribute(record.element, kAXValueAttribute as CFString) as? String,
        let rawRange = copyAttribute(record.element, kAXSelectedTextRangeAttribute as CFString),
        CFGetTypeID(rawRange as CFTypeRef) == AXValueGetTypeID() else {
        throw HelperError.elementNotActionable("insert_text requires an enabled AXTextField with writable value/selection and a readable full text value")
      }
      var range = CFRange()
      guard AXValueGetValue(unsafeBitCast(rawRange as CFTypeRef, to: AXValue.self), .cfRange, &range) else {
        throw HelperError.elementNotActionable("selected text range is unavailable")
      }
      let expected = try Self.replacingSelection(text: text, range: range, value: value)
      let error = AXUIElementSetAttributeValue(record.element, kAXValueAttribute as CFString, expected as CFString)
      guard error == .success else {
        throw HelperError.actionFailed("insert_text set AXValue returned \(error.rawValue); do not replay")
      }
      guard try await verifyChange({
        self.copyAttribute(record.element, kAXValueAttribute as CFString) as? String == expected
      }) else {
        throw HelperError.actionFailed("insert_text value verification failed; do not replay")
      }
      var caret = CFRange(location: range.location + (value as NSString).length, length: 0)
      guard let axCaret = AXValueCreate(.cfRange, &caret),
        AXUIElementSetAttributeValue(record.element, kAXSelectedTextRangeAttribute as CFString, axCaret) == .success,
        try await verifyChange({
          guard let raw = self.copyAttribute(record.element, kAXSelectedTextRangeAttribute as CFString),
            CFGetTypeID(raw as CFTypeRef) == AXValueGetTypeID() else { return false }
          var actual = CFRange()
          return AXValueGetValue(unsafeBitCast(raw as CFTypeRef, to: AXValue.self), .cfRange, &actual)
            && actual.location == caret.location && actual.length == 0
            && self.copyAttribute(record.element, kAXValueAttribute as CFString) as? String == expected
        }) else {
        throw HelperError.actionFailed("insert_text caret verification failed after writing text; do not replay")
      }
    case .focus:
      guard Self.attributeIsSettable(record.element, kAXFocusedAttribute as CFString) else {
        throw HelperError.elementNotActionable("control cannot receive focus")
      }
      guard
        AXUIElementSetAttributeValue(
          record.element, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success
      else {
        throw HelperError.actionFailed("control rejected focus")
      }
      guard
        try await verifyChange({
          self.attributeBool(record.element, kAXFocusedAttribute as CFString) == true
        })
      else {
        throw HelperError.actionFailed("control did not receive focus")
      }
    case .selectText:
      guard let value, !value.isEmpty,
        let text = copyAttribute(record.element, kAXValueAttribute as CFString) as? String,
        Self.attributeIsSettable(record.element, kAXSelectedTextRangeAttribute as CFString)
      else {
        throw HelperError.elementNotActionable(
          "select_text requires text and a selectable text control")
      }
      let range = try Self.uniqueTextRange(text: text, selection: value)
      var selected = CFRange(location: range.location, length: range.length)
      guard let axRange = AXValueCreate(.cfRange, &selected),
        AXUIElementSetAttributeValue(
          record.element, kAXSelectedTextRangeAttribute as CFString, axRange) == .success
      else {
        throw HelperError.actionFailed("cannot set selected text range")
      }
      guard
        try await verifyChange({
          guard
            let result = self.copyAttribute(
              record.element, kAXSelectedTextRangeAttribute as CFString),
            CFGetTypeID(result as CFTypeRef) == AXValueGetTypeID()
          else { return false }
          var actual = CFRange()
          return AXValueGetValue(
            unsafeBitCast(result as CFTypeRef, to: AXValue.self), .cfRange, &actual)
            && actual.location == selected.location && actual.length == selected.length
        })
      else {
        throw HelperError.actionFailed("selected text range did not match")
      }
    case .press:
      guard actionNames(record.element).contains(kAXPressAction as String) else {
        throw HelperError.elementNotActionable("AXPress is unavailable")
      }
      let error = AXUIElementPerformAction(record.element, kAXPressAction as CFString)
      guard error == .success else {
        throw HelperError.actionFailed("AXPress returned \(error.rawValue)")
      }
    case .setValue:
      guard let value else {
        throw HelperError.elementNotActionable("value is required")
      }
      let previousValue = copyAttribute(record.element, kAXValueAttribute as CFString)
      try AXStringValuePolicy.write(
        value,
        currentValue: previousValue,
        settable: Self.attributeIsSettable(record.element, kAXValueAttribute as CFString)
      ) { replacement in
        let error = AXUIElementSetAttributeValue(
          record.element, kAXValueAttribute as CFString, replacement as CFString)
        guard error == .success else {
          throw HelperError.actionFailed("set AXValue returned \(error.rawValue)")
        }
      }
      // AX writes may be applied asynchronously (notably Electron). Wait only
      // for readback; never resend a write whose effect may already have occurred.
      var verifiedValue: String?
      guard try await verifyChange({
        verifiedValue = AXStringValuePolicy.verifiedReadback(
          self.copyAttribute(record.element, kAXValueAttribute as CFString),
          expected: value, webTextControl: record.webTextControl, previousValue: previousValue)
        return verifiedValue != nil
      }), let verifiedValue else {
        throw HelperError.actionFailed("AXValue verification failed")
      }
      if let editor { webEditors?.didWrite(verifiedValue, to: editor) }
    case .select:
      guard
        supportedActions(
          record.element, parent: record.parent, secure: false,
          currentValue: copyAttribute(record.element, kAXValueAttribute as CFString))
          .contains(ElementAction.select.rawValue)
      else {
        throw HelperError.elementNotActionable("AX selection is unavailable")
      }
      try select(record)
    case .submit:
      guard
        let dispatch = submitDispatch(
          record.element,
          secure: record.secure
        )
      else {
        throw HelperError.elementNotActionable(
          "submit requires a focused, enabled, editable text control"
        )
      }
      switch dispatch {
      case .accessibilityConfirm:
        let error = AXUIElementPerformAction(record.element, kAXConfirmAction as CFString)
        guard error == .success else {
          throw HelperError.actionFailed("AXConfirm returned \(error.rawValue)")
        }
      case .returnKey:
        try postReturnKey(to: app.processIdentifier)
      }
    }

    var result = ActionSnapshot(
      bundleID: bundleID,
      elementID: elementID,
      action: action,
      completed: true,
      effectVerified: action != .press && action != .submit
    )
    if let focusBefore {
      result.focusAfter = await focusAfterAction(pid: app.processIdentifier, before: focusBefore)
    }
    return result
  }

  struct ApplicationFocus: Equatable {
    let appActive: Bool
    let window: AXUIElement?
    let control: AXUIElement?
  }

  func currentFocus(pid: pid_t) -> ApplicationFocus {
    let focus = KeyboardService().reportedFocus(in: AXUIElementCreateApplication(pid))
    return ApplicationFocus(appActive: NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
      window: focus.window, control: focus.control)
  }

  // AXPress and mouse-up can return before Electron publishes its focus change.
  // Sample only focus links; never replay the click or wait for a particular control.
  func focusAfterAction(pid: pid_t, before: ApplicationFocus) async -> FocusSnapshot {
    let deadline = ContinuousClock.now.advanced(by: .milliseconds(250))
    var last = currentFocus(pid: pid)
    while ContinuousClock.now < deadline {
      do { try await Task.sleep(for: .milliseconds(25)) } catch { break }
      let current = currentFocus(pid: pid)
      if current != before && current == last { break }
      last = current
    }
    return describeFocus(last, pid: pid)
  }

  // Read the target app's own focus links. A click can move focus to another
  // control or open a different window; the action target cannot stand in for either.
  private func describeFocus(_ focus: ApplicationFocus, pid: pid_t) -> FocusSnapshot {
    var result = FocusSnapshot(appActive: focus.appActive)
    guard let window = focus.window else { return result }
    let known = observedFocusTargets.flatMap { $0.target.pid == pid && CFEqual($0.window, window) ? $0 : nil }
    result.windowID = known?.target.windowID ?? windowID(of: window)
    result.windowTitle = boundedAttributeString(window, kAXTitleAttribute as CFString)

    if let control = focus.control, let role = attributeString(control, kAXRoleAttribute as CFString) {
      result.role = role
      if let known, let id = known.ids[control] {
        // A single-page app can reuse the focused editor in a different chat.
        result.elementID = id.hasPrefix(WebEditorService.idPrefix) ? (try? currentEditor(id, target: known.target))?.id : id
      }
      if attributeString(control, kAXSubroleAttribute as CFString) != kAXSecureTextFieldSubrole as String {
        result.label = [kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute].lazy
          .compactMap { self.boundedAttributeString(control, $0 as CFString) }.first { !$0.isEmpty }
      }
    }
    return result
  }

  private func currentEditor(_ id: String, target: CapturableWindowSnapshot) throws -> WebEditorReference {
    guard let reference = webEditors?.lookup(id, target: target) else {
      throw HelperError.elementNotActionable("editor reference expired or belongs to another window; observe again")
    }
    try requireCurrentEditor(reference, target: target)
    if let draft = reference.observedDraft, draft != attributeString(reference.element, kAXValueAttribute as CFString) {
      throw HelperError.elementNotActionable("editor contents changed since observation; observe the window again")
    }
    return reference
  }

  private func requireAccessibility() throws {
    guard AXIsProcessTrusted() else {
      throw HelperError.permissionRequired("accessibility")
    }
  }

  private func runningApplication(bundleID: String, pid: pid_t) throws -> NSRunningApplication {
    guard let app = NSRunningApplication(processIdentifier: pid), !app.isTerminated,
      app.bundleIdentifier == bundleID
    else {
      throw HelperError.appNotFound(bundleID)
    }
    guard AppPolicy.allows(bundleID: bundleID, pid: app.processIdentifier) else {
      throw HelperError.appNotAllowed(bundleID)
    }
    return app
  }

  func verifyChange(_ matches: () -> Bool) async throws -> Bool {
    let deadline = Date().addingTimeInterval(1)
    while !matches(), Date() < deadline { try await Task.sleep(for: .milliseconds(20)) }
    return matches()
  }

  private func collectElements(
    app: NSRunningApplication,
    windowID requestedWindowID: UInt32,
    targetWindow: CapturableWindowSnapshot,
    maxElements: Int
  ) async throws -> (
    windows: [ApplicationWindowSnapshot], records: [ElementRecord], truncated: Bool
  ) {
    let pid = app.processIdentifier
    let appElement = AXUIElementCreateApplication(pid)
    let isElectron = try Self.enableElectronAccessibility(pid: pid, application: appElement)
    let collect = {
      try self.collectElementsOnce(
        pid: pid, windowID: requestedWindowID, targetWindow: targetWindow, maxElements: maxElements)
    }
    let first = try collect()
    if first.records.contains(where: { $0.role == "AXWebArea" }) { return first }
    let hasWebHost = first.records.contains(where: \.webHost) || hasBrowserDocument(first.records.first, app: app)
    if !isElectron {
      // Branded Chromium shells can expose only AXEnhancedUserInterface.
      // Native AppKit panels can also advertise it. Require evidence of web content in this window.
      let attribute = "AXEnhancedUserInterface"
      let supported = hasWebHost && Self.attributeIsSettable(appElement, attribute as CFString)
      guard try Self.enableRendererAttribute(attribute, on: appElement, supported: supported) else { return first }
    }
    if first.truncated { return first }
    return try await ElementTraversal.collectUntilReady(initial: first, collect: collect) {
      ElementTraversal.isElectronTreeReady(truncated: $0.truncated,
        nodes: $0.records.map { (role: $0.role, subrole: $0.subrole) }, hasWebHost: hasWebHost)
    }
  }

  private func hasBrowserDocument(_ window: ElementRecord?, app: NSRunningApplication) -> Bool {
    // A browser can expose its toolbar and document URL before it publishes any web descendants.
    guard let window, window.subrole == kAXStandardWindowSubrole as String,
      let document = attributeString(window.element, kAXDocumentAttribute as CFString),
      let bundleURL = app.bundleURL else { return false }
    let urlTypes = Bundle(url: bundleURL)?.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
    return Self.isBrowserDocument(document, urlTypes: urlTypes)
  }

  static func isBrowserDocument(_ document: String, urlTypes: [[String: Any]]?) -> Bool {
    guard URL(string: document)?.scheme != nil, let urlTypes else { return false }
    let schemes = Set(urlTypes.flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }.map { $0.lowercased() })
    return schemes.contains("http") && schemes.contains("https")
  }

  private func collectElementsOnce(
    pid: pid_t, windowID requestedWindowID: UInt32,
    targetWindow: CapturableWindowSnapshot, maxElements: Int
  ) throws -> (windows: [ApplicationWindowSnapshot], records: [ElementRecord], truncated: Bool) {
    let appElement = AXUIElementCreateApplication(pid)
    let allWindows = windows(of: appElement)
    let candidates = allWindows.enumerated().map { index, window in
      self.windowSnapshot(window, index: index)
    }
    guard let resolution = WindowResolver.resolve(
      requestedWindowID: requestedWindowID, targetWindow: targetWindow, candidates: candidates,
      dialogMatch: { self.nativeDialogMatch(allWindows, target: targetWindow) }
    ) else {
      throw HelperError.windowNotFound(requestedWindowID)
    }
    let resolvedIndex = resolution.index
    let window = allWindows[resolvedIndex]
    let windowSnapshot = ApplicationWindowSnapshot(
      index: 0,
      windowID: requestedWindowID,
      title: candidates[resolvedIndex].title,
      // AX children retain global coordinates. The public window stays in the
      // capture coordinate system, including the NSAlert presentation surface.
      frame: resolution.usesCaptureFrame ? targetWindow.frame : candidates[resolvedIndex].frame
    )
    var records: [ElementRecord] = []
    let root = ElementPosition(
      element: window, parent: nil, path: [], parentID: nil, identityStable: true
    )
    let identityAttributes = [kAXRoleAttribute, kAXSubroleAttribute, kAXIdentifierAttribute,
      kAXTitleAttribute, kAXDescriptionAttribute] as CFArray
    let truncated = try ElementTraversal.walk(root: root, limit: maxElements) { position in
      let element = position.element
      // Resolve live identity with one AX round trip per node. Unsupported optional
      // attributes are AXError/CFNull entries; transport failures must stop resolution.
      var rawIdentity: CFArray?
      let error = AXUIElementCopyMultipleAttributeValues(element, identityAttributes, [], &rawIdentity)
      guard error == .success, let identity = rawIdentity as? [Any], identity.count == 5 else {
        throw HelperError.elementNotActionable("cannot resolve live AX identity (error \(error.rawValue)); no action was sent")
      }
      let role = identity[0] as? String
      let subrole = identity[1] as? String
      let identifier = ValueSanitizer.bounded(identity[2] as? String, limit: 96)
      let label = ValueSanitizer.bounded(identity[3] as? String, limit: 96)
      let elementID = ElementIdentity.make(
        windowIndex: 0, path: position.path, role: role, subrole: subrole,
        identifier: identifier, label: label, parentID: position.parentID
      )
      records.append(
        ElementRecord(
          element: element, parent: position.parent, elementID: elementID,
          role: role, subrole: subrole, label: label, identityStable: position.identityStable,
          webHost: role == "AXGroup" && [2, 3, 4].contains {
            KeyboardService.isWebHostName(identity[$0] as? String, description: $0 == 4)
          }, webTextControl: position.insideWebArea && (role == "AXTextArea" || role == "AXTextField")
        ))
      return observationChildren(of: element, role: role).map { child in
        ElementPosition(
          element: child.element, parent: element,
          path: position.path + [child.pathIndex], parentID: elementID,
          identityStable: position.identityStable && child.identityStable,
          insideWebArea: position.insideWebArea || role == "AXWebArea"
        )
      }
    }
    return ([windowSnapshot], records, truncated)
  }

  // Full AX values and presentation attributes are read only for an explicit observe.
  // Actions share the identity traversal, then query capabilities on their target only.
  private func recordForEditor(_ editor: WebEditorReference) -> ElementRecord {
    ElementRecord(element: editor.element, parent: elementAttribute(editor.element, kAXParentAttribute),
      elementID: editor.id, role: "AXTextArea", subrole: attributeString(editor.element, kAXSubroleAttribute as CFString),
      label: ValueSanitizer.bounded(editor.context.label, limit: 96), identityStable: true, webTextControl: true)
  }

  private func snapshot(for record: ElementRecord, index: Int, parentIndex: Int?,
    windowID: UInt32, editor: WebEditorReference?) -> ObservedElementSnapshot {
    let element = record.element
    let rawValue = record.secure ? nil : copyAttribute(element, kAXValueAttribute as CFString)
    var actions: [String] = []
    if record.identityStable {
      actions = supportedActions(element, parent: record.parent, secure: record.secure, currentValue: rawValue)
    }
    if editor != nil { actions.append(ElementAction.paste.rawValue) }
    return ObservedElementSnapshot(
      elementID: editor?.id ?? record.elementID, index: index, parentIndex: parentIndex,
      windowIndex: 0, windowID: windowID,
      role: record.role, subrole: record.subrole,
      label: editor.flatMap { ValueSanitizer.bounded($0.context.label, limit: 96) } ?? record.label,
      description: boundedAttributeString(element, kAXDescriptionAttribute as CFString),
      value: ValueSanitizer.string(rawValue, secure: record.secure),
      valueTruncated: ValueSanitizer.isTruncated(rawValue, secure: record.secure),
      secure: record.secure,
      enabled: attributeBool(element, kAXEnabledAttribute as CFString),
      focused: attributeBool(element, kAXFocusedAttribute as CFString),
      selected: selectedState(element, parent: record.parent), frame: frame(of: element),
      actions: actions
    )
  }

  private func windows(of app: AXUIElement) -> [AXUIElement] {
    copyAttribute(app, kAXWindowsAttribute as CFString) as? [AXUIElement] ?? []
  }

  private func children(of element: AXUIElement) -> [AXUIElement] {
    copyAttribute(element, kAXChildrenAttribute as CFString) as? [AXUIElement] ?? []
  }

  private func observationChildren(of element: AXUIElement, role: String?) -> [ObservationChild] {
    if role == (kAXTableRole as String) || role == (kAXOutlineRole as String),
      let rows = elementArrayAttribute(element, kAXVisibleRowsAttribute as CFString)
    {
      let components = ElementIdentity.visibleRowPathComponents(
        indices: rows.map { attributeInt($0, kAXIndexAttribute as CFString) }
      )
      return zip(rows, components).map { row, component in
        ObservationChild(
          element: row,
          pathIndex: component.index,
          identityStable: component.stable
        )
      }
    }
    if let visible = elementArrayAttribute(element, kAXVisibleChildrenAttribute as CFString) {
      return visible.enumerated().map {
        ObservationChild(element: $0.element, pathIndex: $0.offset, identityStable: true)
      }
    }
    return children(of: element).enumerated().map {
      ObservationChild(element: $0.element, pathIndex: $0.offset, identityStable: true)
    }
  }

  private func elementArrayAttribute(
    _ element: AXUIElement,
    _ attribute: CFString
  ) -> [AXUIElement]? {
    var raw: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, attribute, &raw) == .success else {
      return nil
    }
    return raw as? [AXUIElement]
  }

  private func supportedActions(
    _ element: AXUIElement,
    parent: AXUIElement?,
    secure: Bool,
    currentValue: Any?
  ) -> [String] {
    guard !secure else { return [] }
    var actions: [String] = []
    let names = actionNames(element)
    if names.contains(kAXPressAction as String) {
      actions.append(ElementAction.press.rawValue)
    }

    if AXStringValuePolicy.supportsWrite(
      value: currentValue,
      settable: Self.attributeIsSettable(element, kAXValueAttribute as CFString)
    ) {
      actions.append(ElementAction.setValue.rawValue)
    }
    if Self.attributeIsSettable(element, kAXFocusedAttribute as CFString) {
      actions.append(ElementAction.focus.rawValue)
    }
    if Self.attributeIsSettable(element, kAXSelectedTextRangeAttribute as CFString) {
      actions.append(ElementAction.selectText.rawValue)
    }
    if supportsTextInsertion(element) {
      actions.append(ElementAction.insertText.rawValue)
    }
    if Self.attributeIsSettable(element, kAXSelectedAttribute as CFString)
      || parent.map({ Self.attributeIsSettable($0, kAXSelectedRowsAttribute as CFString) }) == true
    {
      actions.append(ElementAction.select.rawValue)
    }
    if submitDispatch(element, secure: secure) != nil {
      actions.append(ElementAction.submit.rawValue)
    }
    return actions
  }

  private func supportsTextInsertion(_ element: AXUIElement) -> Bool {
    attributeString(element, kAXRoleAttribute as CFString) == "AXTextField"
      && attributeBool(element, kAXEnabledAttribute as CFString) == true
      && Self.attributeIsSettable(element, kAXValueAttribute as CFString)
      && Self.attributeIsSettable(element, kAXSelectedTextRangeAttribute as CFString)
  }

  private func submitDispatch(
    _ element: AXUIElement,
    secure: Bool
  ) -> SubmitDispatch? {
    let role = attributeString(element, kAXRoleAttribute as CFString)
    let editableText =
      (role == (kAXTextFieldRole as String)
        || role == (kAXComboBoxRole as String))
      && Self.attributeIsSettable(element, kAXValueAttribute as CFString)
    return SubmitPolicy.resolve(
      secure: secure,
      enabled: attributeBool(element, kAXEnabledAttribute as CFString),
      focused: attributeBool(element, kAXFocusedAttribute as CFString),
      editableText: editableText,
      supportsAccessibilityConfirm: actionNames(element).contains(kAXConfirmAction as String)
    )
  }

  private func actionNames(_ element: AXUIElement) -> [String] {
    var raw: CFArray?
    guard AXUIElementCopyActionNames(element, &raw) == .success else {
      return []
    }
    return raw as? [String] ?? []
  }

  private func postReturnKey(to pid: pid_t) throws {
    guard let source = CGEventSource(stateID: .privateState),
      let keyDown = CGEvent(keyboardEventSource: source, virtualKey: 36, keyDown: true),
      let keyUp = CGEvent(keyboardEventSource: source, virtualKey: 36, keyDown: false)
    else {
      throw HelperError.elementNotActionable("Return key event could not be created")
    }
    keyDown.flags = []
    keyUp.flags = []
    keyDown.setIntegerValueField(.keyboardEventAutorepeat, value: 0)
    keyUp.setIntegerValueField(.keyboardEventAutorepeat, value: 0)
    keyDown.postToPid(pid)
    keyUp.postToPid(pid)
  }

  static func attributeIsSettable(_ element: AXUIElement, _ attribute: CFString) -> Bool {
    var settable = DarwinBoolean(false)
    return AXUIElementIsAttributeSettable(element, attribute, &settable) == .success
      && settable.boolValue
  }

  private func select(_ record: ElementRecord) throws {
    if Self.attributeIsSettable(record.element, kAXSelectedAttribute as CFString) {
      let error = AXUIElementSetAttributeValue(
        record.element,
        kAXSelectedAttribute as CFString,
        kCFBooleanTrue
      )
      guard error == .success else {
        throw HelperError.actionFailed("set AXSelected returned \(error.rawValue)")
      }
      guard attributeBool(record.element, kAXSelectedAttribute as CFString) == true else {
        throw HelperError.actionFailed("AXSelected verification failed")
      }
      return
    }

    guard let parent = record.parent,
      Self.attributeIsSettable(parent, kAXSelectedRowsAttribute as CFString)
    else {
      throw HelperError.elementNotActionable("AX selection is unavailable")
    }
    let rows = [record.element] as CFArray
    let error = AXUIElementSetAttributeValue(
      parent,
      kAXSelectedRowsAttribute as CFString,
      rows
    )
    guard error == .success else {
      throw HelperError.actionFailed("set AXSelectedRows returned \(error.rawValue)")
    }
    guard selectedRows(parent).contains(where: { CFEqual($0, record.element) }) else {
      throw HelperError.actionFailed("AXSelectedRows verification failed")
    }
  }

  private func selectedState(_ element: AXUIElement, parent: AXUIElement?) -> Bool? {
    if let selected = attributeBool(element, kAXSelectedAttribute as CFString) {
      return selected
    }
    guard let parent,
      elementArrayAttribute(parent, kAXSelectedRowsAttribute as CFString) != nil
    else {
      return nil
    }
    return selectedRows(parent).contains(where: { CFEqual($0, element) })
  }

  private func selectedRows(_ element: AXUIElement) -> [AXUIElement] {
    elementArrayAttribute(element, kAXSelectedRowsAttribute as CFString) ?? []
  }

  func copyAttribute(_ element: AXUIElement, _ attribute: CFString) -> Any? {
    var raw: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, attribute, &raw) == .success else {
      return nil
    }
    return raw
  }

  func attributeString(_ element: AXUIElement, _ attribute: CFString) -> String? {
    copyAttribute(element, attribute) as? String
  }

  private func boundedAttributeString(
    _ element: AXUIElement,
    _ attribute: CFString,
    limit: Int = 96
  ) -> String? {
    ValueSanitizer.bounded(attributeString(element, attribute), limit: limit)
  }

  private func attributeBool(_ element: AXUIElement, _ attribute: CFString) -> Bool? {
    if let value = copyAttribute(element, attribute) as? Bool {
      return value
    }
    return nil
  }

  private func attributeInt(_ element: AXUIElement, _ attribute: CFString) -> Int? {
    if let value = copyAttribute(element, attribute) as? NSNumber {
      return value.intValue
    }
    return nil
  }

  private func windowID(of window: AXUIElement) -> UInt32? {
    let value = copyAttribute(window, "AXWindowNumber" as CFString)
    if let number = value as? NSNumber, number.uint32Value != 0 {
      return number.uint32Value
    }
    if let number = value as? UInt32, number != 0 {
      return number
    }
    // AppKit/Electron often omit AXWindowNumber. Prefer a real identity over
    // frame/title matching, including ordinary windows overlapping an NSAlert.
    return NativeDialogWindowMapping.windowID(of: window)
  }

  func matchesWindow(
    _ window: AXUIElement, target: CapturableWindowSnapshot, among candidates: [AXUIElement]? = nil
  ) -> Bool {
    var pid: pid_t = 0
    guard AXUIElementGetPid(window, &pid) == .success, pid == target.pid else { return false }
    guard let resolved = resolvedWindow(for: target, among: candidates) else { return false }
    return CFEqual(resolved, window)
  }

  // Resolve against all candidate windows so an overlapping frame cannot look unique.
  func resolvedWindow(
    for target: CapturableWindowSnapshot, among candidates: [AXUIElement]? = nil
  ) -> AXUIElement? {
    let allWindows = candidates ?? windows(of: AXUIElementCreateApplication(target.pid))
    let snapshots = allWindows.enumerated().map { windowSnapshot($0.element, index: $0.offset) }
    guard let resolution = WindowResolver.resolve(
      requestedWindowID: target.windowID, targetWindow: target,
      candidates: snapshots, dialogMatch: { self.nativeDialogMatch(allWindows, target: target) }
    ) else { return nil }
    return allWindows[resolution.index]
  }

  private func nativeDialogMatch(_ windows: [AXUIElement], target: CapturableWindowSnapshot) -> WindowResolver.DialogMatch {
    var hasDialog = false
    let candidates = windows.enumerated().compactMap { index, window -> NativeDialogWindowMapping.Candidate? in
      guard let subrole = attributeString(window, kAXSubroleAttribute as CFString),
        NativeDialogWindowMapping.isDialog(subrole: subrole)
      else { return nil }
      hasDialog = true
      guard let windowID = windowID(of: window),
        let frame = frame(of: window)
      else { return nil }
      var pid: pid_t = 0
      guard AXUIElementGetPid(window, &pid) == .success else { return nil }
      return NativeDialogWindowMapping.Candidate(
        index: index, windowID: windowID, pid: pid, subrole: subrole, frame: frame)
    }
    guard hasDialog else { return .notApplicable }
    return NativeDialogWindowMapping.match(
      target: target, candidates: candidates,
      lookup: NativeDialogWindowMapping.relation(for: target.windowID))
  }

  private func windowSnapshot(_ window: AXUIElement, index: Int) -> ApplicationWindowSnapshot {
    ApplicationWindowSnapshot(
      index: index, windowID: windowID(of: window),
      title: boundedAttributeString(window, kAXTitleAttribute as CFString), frame: frame(of: window)
    )
  }

  private func frame(of element: AXUIElement) -> FrameSnapshot? {
    guard let positionValue = copyAttribute(element, kAXPositionAttribute as CFString),
      let sizeValue = copyAttribute(element, kAXSizeAttribute as CFString),
      CFGetTypeID(positionValue as CFTypeRef) == AXValueGetTypeID(),
      CFGetTypeID(sizeValue as CFTypeRef) == AXValueGetTypeID()
    else {
      return nil
    }
    let positionAX = unsafeBitCast(positionValue as CFTypeRef, to: AXValue.self)
    let sizeAX = unsafeBitCast(sizeValue as CFTypeRef, to: AXValue.self)
    guard AXValueGetType(positionAX) == .cgPoint,
      AXValueGetType(sizeAX) == .cgSize
    else {
      return nil
    }
    var position = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(positionAX, .cgPoint, &position),
      AXValueGetValue(sizeAX, .cgSize, &size)
    else {
      return nil
    }
    return FrameSnapshot(
      x: position.x,
      y: position.y,
      width: size.width,
      height: size.height
    )
  }
}
