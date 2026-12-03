import Foundation
import Testing

@testable import PuddingComputerUseHelper

@Test func secureValuesAreAlwaysRedacted() {
  #expect(ValueSanitizer.string("secret", secure: true) == nil)
  #expect(ValueSanitizer.isTruncated("secret", secure: true) == false)
}

@Test func ordinaryValuesAreBounded() {
  #expect(ValueSanitizer.string("abcdef", secure: false, limit: 3) == "abc")
  #expect(ValueSanitizer.isTruncated("abcdef", secure: false, limit: 3))
  #expect(ValueSanitizer.isTruncated("abc", secure: false, limit: 3) == false)
}

@Test func valuesAreBoundedByUTF8BytesWithoutSplittingCharacters() {
  #expect(ValueSanitizer.bounded("你好a", limit: 6) == "你好")
  #expect(ValueSanitizer.bounded("你好a", limit: 7) == "你好a")
}

@Test(arguments: [String(repeating: "x", count: 500), String(repeating: "🙂中文", count: 100)])
func actionReadbackMustNotAcceptAMatchingDisplayPrefix(_ expected: String) {
  let staleValue = expected + "old suffix"
  #expect(ValueSanitizer.string(staleValue, secure: false, limit: expected.utf8.count) == expected)
  #expect(!ValueSanitizer.matchesCompleteValue(staleValue, expected: expected))
  #expect(ValueSanitizer.matchesCompleteValue(expected, expected: expected))
}

@Test func actionReadbackPreservesNumericValuesAndRejectsUnreadableValues() {
  #expect(ValueSanitizer.matchesCompleteValue(NSNumber(value: 42), expected: "42"))
  #expect(ValueSanitizer.matchesCompleteValue("", expected: ""))
  #expect(!ValueSanitizer.matchesCompleteValue(nil, expected: ""))
  #expect(!ValueSanitizer.matchesCompleteValue(["not", "a", "value"], expected: ""))
}

@Test func setValueOnlyAdvertisesAndWritesNativeStrings() throws {
  let values: [Any] = ["", "old text", NSString(string: "旧值🙂")]
  for current in values {
    #expect(AXStringValuePolicy.supportsWrite(value: current, settable: true))
    var writes: [String] = []
    try AXStringValuePolicy.write("新值🙂", currentValue: current, settable: true) {
      writes.append($0)
    }
    #expect(writes == ["新值🙂"])
  }
}

@Test func setValueRecognizesWebEditorPaddingAndKeepsTheRawDraft() {
  for text in ["后台测试草稿123", " 第一行\n第二行🙂 ", "甲\u{200B}乙", ""] {
    for marker in ["\u{200B}", "\u{FEFF}"] {
      let raw = marker + "\n\n" + text + marker + "\n"
      #expect(AXStringValuePolicy.verifiedReadback(raw, expected: text, webTextControl: true) == raw)
      #expect(AXStringValuePolicy.verifiedReadback(raw, expected: text, webTextControl: false) == nil)
    }
    #expect(AXStringValuePolicy.verifiedReadback(text, expected: text, webTextControl: false) == text)
  }
}

@Test func setValueRejectsIncompleteOrChangedWebDrafts() {
  let longText = String(repeating: "草稿🙂", count: 180)
  let mismatches = [
    (longText + "旧后缀", longText), ("输入输入", "输入"), ("甲乙", "甲\n乙"),
    ("甲\u{200B}乙", "甲乙"), ("草稿", " 草稿 "), ("草稿", "草稿\n"),
    ("🙂", "🙂\u{FEFF}"), ("草稿", ""), ("", "\n"),
  ]
  for (body, expected) in mismatches {
    #expect(AXStringValuePolicy.verifiedReadback("\u{200B}\n" + body + "\u{200B}\n",
      expected: expected, webTextControl: true) == nil)
  }
  #expect(AXStringValuePolicy.verifiedReadback("草稿\n", expected: "草稿", webTextControl: true) == nil)
  #expect(AXStringValuePolicy.verifiedReadback(nil, expected: "", webTextControl: true) == nil)
  #expect(AXStringValuePolicy.verifiedReadback(NSNumber(value: 1), expected: "1", webTextControl: true) == nil)
}

@Test func setValueDistinguishesARequestedEdgeNewlineFromAnEditorSeparator() {
  func wrapped(_ body: String) -> String { "\u{200B}\n\n" + body + "\u{200B}\n" }
  let requested = "\n草稿\n"
  for previous in [wrapped(""), wrapped("原文")] {
    #expect(AXStringValuePolicy.verifiedReadback(wrapped(requested), expected: requested,
      webTextControl: true, previousValue: previous) == wrapped(requested))
    #expect(AXStringValuePolicy.verifiedReadback(wrapped("草稿\n"), expected: requested,
      webTextControl: true, previousValue: previous) == nil)
  }
}

@Test func setValueRejectsNumericBooleanAndUnreadableValuesBeforeDispatch() {
  let cases: [(value: Any?, settable: Bool)] = [
    (NSNumber(value: 42), true), (NSNumber(value: true), true), (["text"], true),
    (nil, true), ("read only", false),
  ]
  for (current, settable) in cases {
    #expect(!AXStringValuePolicy.supportsWrite(value: current, settable: settable))
    var writes = 0
    do {
      try AXStringValuePolicy.write("42", currentValue: current, settable: settable) { _ in
        writes += 1
      }
      Issue.record("unsupported AXValue types must be rejected before mutation")
    } catch {
      let detail = errorDetail(for: error)
      #expect(detail.code == "computer_element_not_actionable")
      #expect(detail.outcome == .notStarted)
      #expect(!detail.retryable)
    }
    #expect(writes == 0)
  }
  // Numeric display text must not satisfy string-only write verification.
  #expect(AXStringValuePolicy.string(NSNumber(value: 42)) == nil)
  #expect(AXStringValuePolicy.string("42") == "42")
}
