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
