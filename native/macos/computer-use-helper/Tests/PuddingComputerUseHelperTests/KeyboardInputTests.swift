import ApplicationServices
import Foundation
import Testing

@testable import PuddingComputerUseHelper

@Test func keyboardSeparatesTextFromPhysicalKeys() throws {
  let key = try KeyboardInput.validated(
    action: "press_key", key: "A", modifiers: ["command"], value: nil)
  #expect(key.key == "a")
  #expect(throws: (any Error).self) {
    try KeyboardInput.validated(action: "press_key", key: "a", modifiers: nil, value: "你好")
  }
  #expect(throws: (any Error).self) {
    try KeyboardInput.validated(action: "type_text", key: "a", modifiers: nil, value: "你好")
  }
  #expect(throws: (any Error).self) {
    try KeyboardInput.validated(
      action: "press_key", key: "a", modifiers: ["command", "command"], value: nil)
  }
  #expect(throws: (any Error).self) {
    try KeyboardInput.validated(action: "press_key", key: "unknown", modifiers: nil, value: nil)
  }
  #expect(
    try KeyboardInput.validated(action: "type_text", key: nil, modifiers: nil, value: "你好🙂").value
      == "你好🙂")
}

@Test(arguments: [1, 200])
func textInputResolvesItsWindowOnceAndChecksEveryCharacter(repetitions: Int) throws {
  var binding = KeyboardWindowBinding<Int>()
  var resolutions = 0
  var boundChecks = 0
  var validations = 0
  var posted = ""
  let value = String(repeating: "你好🙂", count: repetitions)
  func validate() throws {
    validations += 1
    guard binding.validatedWindow(reported: 42,
      resolve: { resolutions += 1; return 42 },
      matches: { current, bound in
        boundChecks += 1
        return current == bound
      }) != nil else {
      throw HelperError.windowNotFound(42)
    }
  }
  try validate()
  try KeyboardService.deliverText(value, validate: validate, post: { posted.append($0) })
  #expect(posted == value)
  #expect(resolutions == 1)
  #expect(boundChecks == value.count + 1)
  #expect(validations == value.count + 1)
}

@Test func keyboardWindowBindingRequiresAnInitialExactMatch() {
  var binding = KeyboardWindowBinding<Int>()
  var resolutions = 0
  let matched = binding.validatedWindow(reported: 43,
    resolve: { resolutions += 1; return 42 }, matches: { $0 == $1 })
  #expect(matched == nil)
  #expect(resolutions == 1)
  #expect(binding.validatedWindow(reported: 42,
    resolve: { resolutions += 1; return 42 }, matches: { $0 == $1 }) == 42)
  #expect(resolutions == 2)
}

@Test(arguments: [0, 1])
func textInputStopsWhenTheBoundWindowChangesOrExpires(deliveredCharacters: Int) throws {
  // Both windows belong to the same application. Losing the original AX
  // reference, or being unable to read it, must never trigger re-resolution.
  for changedWindow in [false, true] {
    var binding = KeyboardWindowBinding<Int>()
    var resolutions = 0
    var posted = ""
    let matched = binding.validatedWindow(reported: 42, resolve: { resolutions += 1; return 42 },
      matches: { $0 == $1 })
    #expect(matched == 42)
    do {
      try KeyboardService.deliverText(
        "abc",
        validate: {
          let interrupted = posted.count == deliveredCharacters
          let current = interrupted && changedWindow ? 43 : 42
          let readable = !interrupted || changedWindow
          guard binding.validatedWindow(reported: current,
            resolve: { resolutions += 1; return 42 },
            matches: { $0 == $1 && readable }) != nil else {
            throw HelperError.windowNotFound(42)
          }
        },
        post: { posted.append($0) })
      Issue.record("input must stop when the bound window changes or expires")
    } catch {
      let detail = errorDetail(for: error)
      #expect(detail.code == (deliveredCharacters == 0
        ? "computer_window_not_found" : "computer_action_failed"))
      #expect(detail.outcome == (deliveredCharacters == 0 ? .notStarted : .unknown))
      #expect(!detail.retryable)
    }
    #expect(posted == (deliveredCharacters == 0 ? "" : "a"))
    #expect(resolutions == 1)
  }
}

@Test(arguments: [0, 1])
func textInputPreservesFocusAndControlFailures(deliveredCharacters: Int) {
  let failures: [HelperError] = [
    .appNotForeground("test.app", "another.app"),
    .elementNotActionable("secure fields cannot be operated"),
    .elementNotActionable("text input requires a focused enabled text control"),
  ]
  for failure in failures {
    var posted = ""
    do {
      try KeyboardService.deliverText(
        "abc",
        validate: {
          if posted.count == deliveredCharacters { throw failure }
        },
        post: { posted.append($0) })
      Issue.record("input must stop as soon as foreground or control validation fails")
    } catch {
      let detail = errorDetail(for: error)
      #expect(detail.code == (deliveredCharacters == 0
        ? failure.code : "computer_action_failed"))
      #expect(detail.outcome == (deliveredCharacters == 0 ? .notStarted : .unknown))
      #expect(!detail.retryable)
    }
    #expect(posted == (deliveredCharacters == 0 ? "" : "a"))
  }
}

@Test(arguments: [0, 1])
func textInputStopsWhenFocusMovesToAnotherControlInTheSameWindow(deliveredCharacters: Int) throws {
  var window = KeyboardWindowBinding<Int>()
  var focus = KeyboardFocusBinding<Int>()
  let windowMatched = window.validatedWindow(reported: 42, resolve: { 42 }, matches: { $0 == $1 })
  #expect(windowMatched == 42)
  try focus.validate(101, matches: { $0 == $1 })
  var posted = ""
  do {
    try KeyboardService.deliverText(
      "abc",
      validate: {
        guard window.validatedWindow(reported: 42, resolve: { 42 }, matches: { $0 == $1 }) != nil else {
          throw HelperError.windowNotFound(42)
        }
        let focusedControl = posted.count == deliveredCharacters ? 102 : 101
        try focus.validate(focusedControl, matches: { $0 == $1 })
      },
      post: { posted.append($0) })
    Issue.record("remaining text must not enter another control in the same window")
  } catch {
    let detail = errorDetail(for: error)
    #expect(detail.code == (deliveredCharacters == 0
      ? "computer_element_not_actionable" : "computer_action_failed"))
    #expect(detail.outcome == (deliveredCharacters == 0 ? .notStarted : .unknown))
    #expect(!detail.retryable)
  }
  #expect(posted == (deliveredCharacters == 0 ? "" : "a"))

  // A later action may intentionally follow Tab or a click to the new control.
  var nextRequest = KeyboardFocusBinding<Int>()
  try nextRequest.validate(102, matches: { $0 == $1 })
  var nextPosted = ""
  try KeyboardService.deliverText(
    "def", validate: { try nextRequest.validate(102, matches: { $0 == $1 }) },
    post: { nextPosted.append($0) })
  #expect(nextPosted == "def")
}

// AX references stand in for a single application's tree. The validator reads
// the same focus, role and ownership attributes as it does for a live window.
private final class WebViewFocusFixture {
  let app = AXUIElementCreateApplication(101)
  let window = AXUIElementCreateApplication(102)
  let view = AXUIElementCreateApplication(103)
  let otherWindow = AXUIElementCreateApplication(104)
  let field = AXUIElementCreateApplication(105)
  var values: [AXUIElement: [String: Any]] = [:]
  var binding = KeyboardWindowBinding<AXUIElement>()
  var focus = KeyboardFocusBinding<AXUIElement>()

  init() {
    values[window] = [kAXRoleAttribute: kAXWindowRole, kAXFocusedAttribute: false,
      kAXChildrenAttribute: [view]]
    values[otherWindow] = [kAXRoleAttribute: kAXWindowRole]
    values[view] = [kAXRoleAttribute: kAXGroupRole, kAXDescriptionAttribute: "MultiWebView",
      kAXFocusedAttribute: true]
    values[field] = [kAXRoleAttribute: kAXTextFieldRole, kAXEnabledAttribute: true,
      kAXSubroleAttribute: kAXSecureTextFieldSubrole, kAXFocusedAttribute: true]
  }

  func validate(_ action: String) throws {
    let service = KeyboardService { self.values[$0]?[$1] }
    try service.validateFocus(application: app, windowID: 654, editable: action != "press_key",
      windowBinding: &binding, focusBinding: &focus, resolveWindow: { self.window })
  }
}

@Test func postActionFocusFollowsTheReportedWindowAndEditor() {
  let tree = WebViewFocusFixture()
  let service = KeyboardService { tree.values[$0]?[$1] }
  #expect(service.reportedFocus(in: tree.app).window == nil)
  tree.values[tree.app] = [kAXFocusedWindowAttribute: tree.window, kAXFocusedUIElementAttribute: tree.view]
  tree.values[tree.view]?[kAXWindowAttribute] = tree.window
  tree.values[tree.view]?[kAXFocusedUIElementAttribute] = tree.field
  tree.values[tree.field]?[kAXWindowAttribute] = tree.window
  #expect(service.reportedFocus(in: tree.app).control == tree.field)

  tree.values[tree.app]?[kAXFocusedWindowAttribute] = tree.otherWindow
  let changed = service.reportedFocus(in: tree.app)
  #expect(changed.window == tree.otherWindow)
  #expect(changed.control == nil)
}

@Test(arguments: ["type_text", "paste", "press_key"],
  ["MultiWebView", "MultiWebView - messenger:messenger-chat:default"])
func keyboardFindsFocusedWebViewWithoutApplicationFocusLinks(_ action: String, description: String) throws {
  let tree = WebViewFocusFixture()
  tree.values[tree.view]?[kAXDescriptionAttribute] = description
  try tree.validate(action)
  try tree.validate(action)
  #expect(tree.focus.control.map { CFEqual($0, tree.view) } == true)
  tree.values[tree.view]?[kAXFocusedAttribute] = false
  #expect(throws: HelperError.self) { try tree.validate(action) }
}

@Test(arguments: [true, false])
func typingKeepsTheEditorReportedThroughAFocusedWebView(appReportsView: Bool) throws {
  let tree = WebViewFocusFixture()
  if appReportsView {
    tree.values[tree.app] = [kAXFocusedUIElementAttribute: tree.view]
    tree.values[tree.view]?[kAXFocusedAttribute] = nil
  }
  tree.values[tree.view]?[kAXChildrenAttribute] = [tree.field]
  tree.values[tree.view]?[kAXFocusedUIElementAttribute] = tree.field
  tree.values[tree.field]?[kAXSubroleAttribute] = nil
  tree.values[tree.field]?[kAXFocusedAttribute] = nil

  var posted = ""
  try tree.validate("type_text")
  try KeyboardService.deliverText("你好🙂", validate: { try tree.validate("type_text") },
    post: { posted.append($0) })
  #expect(posted == "你好🙂")
  tree.values[tree.view]?[kAXFocusedUIElementAttribute] = nil
  #expect(throws: HelperError.self) { try tree.validate("type_text") }
}

@Test func keyboardAcceptsTheWindowOfAReportedWebArea() throws {
  let tree = WebViewFocusFixture()
  tree.values[tree.app] = [kAXFocusedUIElementAttribute: tree.view]
  tree.values[tree.view] = [kAXRoleAttribute: "AXWebArea", kAXWindowAttribute: tree.window]
  try tree.validate("paste")
}

@Test(arguments: ["type_text", "paste", "press_key"], [false, true])
func keyboardChecksTheEditorInsideAReportedWebView(_ action: String, nested: Bool) throws {
  let tree = WebViewFocusFixture()
  tree.values[tree.app] = [kAXFocusedWindowAttribute: tree.window, kAXFocusedUIElementAttribute: tree.view]
  let container = nested ? AXUIElementCreateApplication(106) : tree.view
  if nested {
    tree.values[tree.view]?[kAXChildrenAttribute] = [container]
    tree.values[tree.view]?[kAXFocusedUIElementAttribute] = container
    tree.values[container] = [kAXRoleAttribute: "AXWebArea", kAXFocusedUIElementAttribute: tree.field]
  }
  tree.values[container]?[kAXChildrenAttribute] = [tree.field]
  #expect(throws: HelperError.self) { try tree.validate(action) }
  tree.values[tree.field]?[kAXSubroleAttribute] = nil
  try tree.validate(action)
  #expect(tree.focus.control.map { CFEqual($0, tree.field) } == true)
}

@Test(arguments: ["otherFocusedWindow", "otherControlWindow", "noFocus", "disabled",
  "ordinaryGroup", "secureChild", "unrelatedReportedControl"])
func keyboardRejectsUnprovenWebViewTargets(_ scenario: String) {
  let tree = WebViewFocusFixture()
  switch scenario {
  case "otherFocusedWindow":
    tree.values[tree.app] = [kAXFocusedWindowAttribute: tree.otherWindow]
  case "otherControlWindow":
    tree.values[tree.app] = [kAXFocusedWindowAttribute: tree.window, kAXFocusedUIElementAttribute: tree.view]
    tree.values[tree.view]?[kAXWindowAttribute] = tree.otherWindow
  case "noFocus":
    tree.values[tree.view]?[kAXFocusedAttribute] = false
  case "disabled":
    tree.values[tree.view]?[kAXEnabledAttribute] = false
  case "ordinaryGroup":
    tree.values[tree.view]?[kAXDescriptionAttribute] = "Toolbar"
  case "secureChild":
    tree.values[tree.view]?[kAXChildrenAttribute] = [tree.field]
  default:
    tree.values[tree.app] = [kAXFocusedUIElementAttribute: tree.field]
  }
  #expect(throws: HelperError.self) { try tree.validate("type_text") }
}

@Test func textSelectionUsesUTF16AndRejectsAmbiguity() throws {
  #expect(
    try AccessibilityService.uniqueTextRange(text: "a🙂你好b", selection: "你好")
      == NSRange(location: 3, length: 2))
  #expect(throws: (any Error).self) {
    try AccessibilityService.uniqueTextRange(text: "你好你好", selection: "你好")
  }
  #expect(throws: (any Error).self) {
    try AccessibilityService.uniqueTextRange(text: "aaa", selection: "aa")
  }
  #expect(throws: (any Error).self) {
    try AccessibilityService.uniqueTextRange(text: "a", selection: "b")
  }
}

@Test func imageOnlyProtocolSkipsAX() throws {
  let command = try ProtocolRequest(
    id: "image", command: "observe_capture",
    params: ProtocolParameters(
      bundleID: "com.example.App", windowID: 42, output: "/tmp/image.png",
      includeAccessibility: false)
  ).helperCommand()
  #expect(
    command
      == .observeCapture(
        bundleID: "com.example.App", windowID: 42, maxElements: 200, output: "/tmp/image.png",
        includeAccessibility: false))
}

@Test func backgroundTextReplacementPreservesUnicodeAndUsesCurrentSelection() throws {
  #expect(try AccessibilityService.replacingSelection(text: "a🙂中文z", range: CFRange(location: 3, length: 2), value: "新文本") == "a🙂新文本z")
  #expect(try AccessibilityService.replacingSelection(text: "你好", range: CFRange(location: 2, length: 0), value: "🙂") == "你好🙂")
  #expect(try AccessibilityService.replacingSelection(text: "hello", range: CFRange(location: 1, length: 3), value: "") == "ho")
  for range in [CFRange(location: -1, length: 0), CFRange(location: 1, length: 1),
    CFRange(location: 10, length: 0), CFRange(location: 0, length: Int.max)] {
    #expect(throws: (any Error).self) {
      try AccessibilityService.replacingSelection(text: "🙂", range: range, value: "x")
    }
  }
  let command = try ProtocolRequest(id: "insert", command: "act",
    params: ProtocolParameters(bundleID: "com.example.App", windowID: 42,
      elementID: "e_text", action: "insert_text", value: "你好🙂")).helperCommand()
  #expect(command == .act(bundleID: "com.example.App", windowID: 42, elementID: "e_text", action: .insertText, value: "你好🙂"))
}
