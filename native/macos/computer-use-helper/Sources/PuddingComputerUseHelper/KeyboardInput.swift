import AppKit
import ApplicationServices
import Foundation

struct KeyboardInput: Equatable {
  let action: String
  let key: String?
  let modifiers: [String]
  let value: String?

  static let keyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
    "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28,
    "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "enter": 36, "l": 37,
    "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42, ",": 43, "/": 44, "n": 45, "m": 46,
    ".": 47, "tab": 48, "space": 49, "`": 50, "backspace": 51, "escape": 53,
    "home": 115, "pageup": 116, "delete": 117, "end": 119, "pagedown": 121,
    "left": 123, "right": 124, "down": 125, "up": 126,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98,
    "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111,
  ]
  static let modifierFlags: [String: CGEventFlags] = [
    "command": .maskCommand, "shift": .maskShift, "option": .maskAlternate, "control": .maskControl,
  ]

  static func validated(action: String, key: String?, modifiers: [String]?, value: String?) throws
    -> KeyboardInput
  {
    let modifiers = modifiers ?? []
    guard Set(modifiers).count == modifiers.count,
      modifiers.allSatisfy({ modifierFlags[$0] != nil })
    else {
      throw ArgumentError.invalidOption("modifiers", "use unique command, shift, option, control")
    }
    if action == "press_key" {
      guard let key, keyCodes[key.lowercased()] != nil, value == nil else {
        throw ArgumentError.invalidOption("key", "press_key requires a supported key and no value")
      }
      return KeyboardInput(action: action, key: key.lowercased(), modifiers: modifiers, value: nil)
    }
    guard ["type_text", "paste"].contains(action), key == nil, modifiers.isEmpty,
      let value, !value.isEmpty, value.unicodeScalars.count <= 20_000
    else {
      throw ArgumentError.invalidOption(
        "value", "type_text/paste require 1–20000 characters and no key/modifiers")
    }
    return KeyboardInput(action: action, key: nil, modifiers: [], value: value)
  }
}

// Bind once per request. A changed or unreadable window must stop input, not
// trigger another resolution that could silently select a different target.
struct KeyboardWindowBinding<Window> {
  private var window: Window?

  init() {}

  mutating func validatedWindow(
    reported: Window?, resolve: () -> Window?, matches: (Window, Window) -> Bool
  ) -> Window? {
    guard let target = window ?? resolve(), matches(reported ?? target, target) else { return nil }
    window = target
    return target
  }
}

struct KeyboardFocusBinding<Control> {
  private(set) var control: Control?
  var windowFocusSource: Control?

  init() {}

  mutating func validate(_ focused: Control, matches: (Control, Control) -> Bool) throws {
    if let control {
      guard matches(focused, control) else {
        throw HelperError.elementNotActionable("focused control changed during text input")
      }
    } else {
      control = focused
    }
  }
}

final class KeyboardService {
  private let attribute: (AXUIElement, String) -> Any?

  init(attribute: @escaping (AXUIElement, String) -> Any? = KeyboardService.copyAttribute) {
    self.attribute = attribute
  }

  func perform(bundleID: String, target: CapturableWindowSnapshot, input: KeyboardInput) throws
    -> KeyboardSnapshot
  {
    guard AXIsProcessTrusted() else { throw HelperError.permissionRequired("accessibility") }
    guard AppPolicy.allows(bundleID: bundleID, pid: target.pid) else {
      throw HelperError.appNotAllowed(bundleID)
    }
    let application = AXUIElementCreateApplication(target.pid)
    try AccessibilityService.enableElectronAccessibility(pid: target.pid, application: application)
    var windowBinding = KeyboardWindowBinding<AXUIElement>()
    var focusBinding = KeyboardFocusBinding<AXUIElement>()
    try validateTarget(
      bundleID: bundleID, target: target, application: application,
      editable: input.action != "press_key", windowBinding: &windowBinding,
      focusBinding: &focusBinding)
    guard let source = CGEventSource(stateID: .privateState) else {
      throw HelperError.actionFailed("cannot create keyboard event source")
    }
    switch input.action {
    case "press_key":
      let flags = input.modifiers.reduce(CGEventFlags()) {
        $0.union(KeyboardInput.modifierFlags[$1]!)
      }
      try postKey(
        source: source, pid: target.pid, key: KeyboardInput.keyCodes[input.key!]!, flags: flags)
    case "type_text":
      // Committed Unicode text is separate from physical keys, which use the current IME.
      try Self.deliverText(
        input.value!,
        validate: {
          try validateTarget(
            bundleID: bundleID, target: target, application: application, editable: true,
            windowBinding: &windowBinding, focusBinding: &focusBinding)
        },
        post: { character in
          let units = Array(String(character).utf16)
          for down in [true, false] {
            guard let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: down)
            else {
              throw HelperError.actionFailed("cannot create text event")
            }
            event.flags = []
            event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
            event.postToPid(target.pid)
          }
        })
    case "paste":
      try paste(input.value!, source: source, pid: target.pid)
    default: throw ArgumentError.invalidOption("action", input.action)
    }
    return KeyboardSnapshot(
      bundleID: bundleID, elementID: "", action: input.action, completed: true, key: input.key,
      modifiers: input.modifiers)
  }

  // An explicit paste writes the system clipboard and sends a single Command-V.
  func paste(_ value: String, source: CGEventSource, pid: pid_t, validate: () throws -> Void = {}) throws {
    NSPasteboard.general.clearContents()
    guard NSPasteboard.general.setString(value, forType: .string) else {
      throw HelperError.actionFailed("cannot write clipboard text")
    }
    try validate()
    try postKey(source: source, pid: pid, key: 9, flags: .maskCommand)
  }

  static func deliverText(
    _ value: String, validate: () throws -> Void, post: (Character) throws -> Void
  ) throws {
    var emitted = false
    for character in value {
      do {
        try validate()
      } catch {
        if emitted {
          throw HelperError.actionFailed(
            "text input interrupted after partial delivery: \(error.localizedDescription)")
        }
        throw error
      }
      try post(character)
      emitted = true
    }
  }

  private func validateTarget(
    bundleID: String, target: CapturableWindowSnapshot, application: AXUIElement, editable: Bool,
    windowBinding: inout KeyboardWindowBinding<AXUIElement>,
    focusBinding: inout KeyboardFocusBinding<AXUIElement>
  ) throws {
    guard let app = NSRunningApplication(processIdentifier: target.pid), !app.isTerminated,
      app.bundleIdentifier == bundleID
    else {
      throw HelperError.appNotFound(bundleID)
    }
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == target.pid else {
      throw HelperError.appNotForeground(
        bundleID, NSWorkspace.shared.frontmostApplication?.localizedName ?? "unknown")
    }
    try validateFocus(application: application, windowID: target.windowID, editable: editable,
      windowBinding: &windowBinding, focusBinding: &focusBinding,
      resolveWindow: { AccessibilityService().resolvedWindow(for: target) })
  }

  func validateFocus(
    application: AXUIElement, windowID: UInt32, editable: Bool,
    windowBinding: inout KeyboardWindowBinding<AXUIElement>,
    focusBinding: inout KeyboardFocusBinding<AXUIElement>, resolveWindow: () -> AXUIElement?
  ) throws {
    let appWindow = elementAttribute(application, kAXFocusedWindowAttribute)
    let appFocus = elementAttribute(application, kAXFocusedUIElementAttribute)
    let owner = appFocus.flatMap(owningWindow)
    guard let window = windowBinding.validatedWindow(reported: appWindow ?? owner, resolve: resolveWindow,
      matches: { current, bound in
        CFEqual(current, bound) && self.attribute(current, kAXRoleAttribute) is String
      }), owner.map({ CFEqual($0, window) }) != false
    else { throw HelperError.windowNotFound(windowID) }

    let appControl = appFocus.flatMap { CFEqual($0, window) || CFEqual($0, application) ? nil : $0 }
    let windowControl = appControl == nil ? elementAttribute(window, kAXFocusedUIElementAttribute) : nil
    let reported = appControl ?? windowControl.flatMap { CFEqual($0, window) ? nil : $0 }
    var focused: AXUIElement
    if let reported, appWindow != nil || owner != nil || windowControl != nil {
      focused = reported
    } else if let source = focusBinding.windowFocusSource,
      reported.map({ CFEqual($0, source) }) != false,
      attribute(source, kAXFocusedAttribute) as? Bool == true {
      // The window's focused descendant can be a web host. Resolve its current
      // editor below, then compare that editor with the one bound for this input.
      focused = source
    } else if let child = try focusedDescendant(in: window, reported: reported) {
      focusBinding.windowFocusSource = child
      focused = child
    } else if reported == nil && (appWindow != nil || appFocus.map({ CFEqual($0, window) }) == true
      || attribute(window, kAXFocusedAttribute) as? Bool == true) {
      focused = window
    } else {
      throw HelperError.elementNotActionable("keyboard input requires a focused control and window")
    }
    try requireControl(focused, in: window, windowID: windowID)
    var webViews = Set<AXUIElement>()
    while isWebView(focused) {
      guard webViews.insert(focused).inserted else {
        throw HelperError.elementNotActionable("web view focus links form a cycle")
      }
      guard attribute(focused, kAXEnabledAttribute) as? Bool != false else {
        throw HelperError.elementNotActionable("focused web view is disabled")
      }
      // The window can identify the editor inside its web host. Nested web
      // areas then resolve their own focus, including secure text fields.
      let linked = webFocusLink(focused, window: window, outermost: webViews.count == 1)
      guard let next = try linked ?? focusedDescendant(in: focused, reported: nil) else { break }
      try requireControl(next, in: window, windowID: windowID)
      focused = next
    }
    if editable {
      let role = attribute(focused, kAXRoleAttribute) as? String ?? ""
      let enabled = attribute(focused, kAXEnabledAttribute) as? Bool
      let textRoles = [kAXTextFieldRole as String, kAXTextAreaRole as String, kAXComboBoxRole as String]
      guard (textRoles.contains(role) && enabled == true)
        || (enabled != false && isWebView(focused, role: role))
      else { throw HelperError.elementNotActionable("text input requires a focused enabled text control or web view") }
    }
    try focusBinding.validate(focused, matches: { CFEqual($0, $1) })
  }

  // A post-action read follows only published focus links. Some background
  // windows do not publish focus; avoid guessing from the dispatched action.
  func reportedFocus(in application: AXUIElement) -> (window: AXUIElement?, control: AXUIElement?) {
    let appFocus = elementAttribute(application, kAXFocusedUIElementAttribute)
    guard let window = elementAttribute(application, kAXFocusedWindowAttribute) ?? appFocus.flatMap(owningWindow)
    else { return (nil, nil) }
    let appControl = appFocus.flatMap { CFEqual($0, application) || CFEqual($0, window) ? nil : $0 }
    let firstControl = appControl ?? elementAttribute(window, kAXFocusedUIElementAttribute)
    var control = firstControl
    var seen: Set<AXUIElement> = [application, window]
    var last: AXUIElement?
    while let current = control, seen.insert(current).inserted {
      guard owningWindow(current).map({ CFEqual($0, window) }) != false else { break }
      last = current
      guard isWebView(current) else { break }
      control = webFocusLink(current, window: window, outermost: current == firstControl)
    }
    return (window, last)
  }

  private func webFocusLink(_ focused: AXUIElement, window: AXUIElement, outermost: Bool) -> AXUIElement? {
    let sources = outermost ? [focused, window] : [focused]
    return sources.lazy.compactMap { self.elementAttribute($0, kAXFocusedUIElementAttribute) }
      .first { !CFEqual($0, focused) && !CFEqual($0, window) }
  }

  private func requireControl(_ element: AXUIElement, in window: AXUIElement, windowID: UInt32) throws {
    if let owner = owningWindow(element), !CFEqual(owner, window) {
      throw HelperError.windowNotFound(windowID)
    }
    guard attribute(element, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole as String
    else { throw HelperError.elementNotActionable("secure fields cannot be operated") }
  }

  private func owningWindow(_ element: AXUIElement) -> AXUIElement? {
    if attribute(element, kAXRoleAttribute) as? String == kAXWindowRole as String { return element }
    return elementAttribute(element, kAXWindowAttribute)
  }

  private func isWebView(_ element: AXUIElement, role: String? = nil) -> Bool {
    let role = role ?? attribute(element, kAXRoleAttribute) as? String
    if role == "AXWebArea" { return true }
    guard role == kAXGroupRole as String else { return false }
    return [kAXIdentifierAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXRoleDescriptionAttribute,
      kAXSubroleAttribute].contains { key in
      Self.isWebHostName(attribute(element, key) as? String, description: key == kAXDescriptionAttribute)
    }
  }

  static func isWebHostName(_ value: String?, description: Bool) -> Bool {
    guard let name = value?.lowercased() else { return false }
    return ["webview", "web view", "wkwebview", "multiwebview", "axwebarea"].contains(name)
      || (description && name.hasPrefix("multiwebview - "))
  }

  private func focusedDescendant(in window: AXUIElement, reported: AXUIElement?) throws -> AXUIElement? {
    // When the app supplies neither focus link, only a focused descendant of
    // this resolved window can establish the recipient. Prefer a focused leaf
    // over its container; competing branches do not establish a unique focus.
    var candidates: [AXUIElement] = []
    let root = (element: window, ancestor: Optional<AXUIElement>.none)
    let truncated = ElementTraversal.walk(root: root, limit: 1_000) { node in
      if reported != nil && !candidates.isEmpty { return [] }
      var ancestor = node.ancestor
      if !CFEqual(node.element, window) {
        if self.attribute(node.element, kAXRoleAttribute) as? String == kAXWindowRole as String { return [] }
        let matches = reported.map { CFEqual($0, node.element) }
          ?? (self.attribute(node.element, kAXFocusedAttribute) as? Bool == true)
        if matches {
          if let ancestor { candidates.removeAll { CFEqual($0, ancestor) } }
          candidates.append(node.element)
          ancestor = node.element
        }
      }
      let children = self.attribute(node.element, kAXChildrenAttribute) as? [AXUIElement] ?? []
      return children.map { (element: $0, ancestor: ancestor) }
    }
    guard candidates.count <= 1 && (!truncated || (reported != nil && candidates.count == 1)) else {
      throw HelperError.elementNotActionable("cannot determine a unique focused control in the target window")
    }
    return candidates.first
  }

  private func postKey(source: CGEventSource, pid: pid_t, key: CGKeyCode, flags: CGEventFlags)
    throws
  {
    guard let down = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: true),
      let up = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: false)
    else {
      throw HelperError.actionFailed("cannot create key events")
    }
    down.flags = flags
    up.flags = flags
    down.postToPid(pid)
    up.postToPid(pid)
  }

  private func elementAttribute(_ element: AXUIElement, _ name: String) -> AXUIElement? {
    guard let value = attribute(element, name),
      CFGetTypeID(value as CFTypeRef) == AXUIElementGetTypeID()
    else { return nil }
    return unsafeBitCast(value as CFTypeRef, to: AXUIElement.self)
  }

  private static func copyAttribute(_ element: AXUIElement, _ name: String) -> Any? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
      return nil
    }
    return value
  }
}

struct KeyboardSnapshot: Encodable {
  let bundleID: String
  let elementID: String
  let action: String
  let completed: Bool
  let key: String?
  let modifiers: [String]
}
