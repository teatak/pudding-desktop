import Foundation

enum WindowResolver {
  struct Resolution: Equatable {
    let index: Int
    let usesCaptureFrame: Bool
  }

  enum DialogMatch {
    case notApplicable
    case matched(Int)
    case rejected
  }

  static func resolveIndex(
    requestedWindowID: UInt32,
    targetWindow: CapturableWindowSnapshot?,
    candidates: [ApplicationWindowSnapshot]
  ) -> Int? {
    resolve(requestedWindowID: requestedWindowID, targetWindow: targetWindow, candidates: candidates)?.index
  }

  static func resolve(
    requestedWindowID: UInt32,
    targetWindow: CapturableWindowSnapshot?,
    candidates: [ApplicationWindowSnapshot],
    dialogMatch: () -> DialogMatch = { .notApplicable }
  ) -> Resolution? {
    let directMatches = candidates.filter { $0.windowID == requestedWindowID }
    if !directMatches.isEmpty {
      return directMatches.count == 1 ? Resolution(index: directMatches[0].index, usesCaptureFrame: false) : nil
    }
    guard let targetWindow else {
      return nil
    }

    // A verified parent relation outranks an unrelated, coincident rectangle.
    // If that relation is known but cannot be resolved uniquely, do not guess.
    switch dialogMatch() {
    case .matched(let index):
      return Resolution(index: index, usesCaptureFrame: true)
    case .rejected:
      return nil
    case .notApplicable:
      break
    }

    let frameMatches = candidates.filter { candidate in
      guard candidate.windowID == nil, let frame = candidate.frame else { return false }
      return framesMatch(frame, targetWindow.frame)
    }
    if frameMatches.count == 1 {
      return Resolution(index: frameMatches[0].index, usesCaptureFrame: false)
    }

    guard let targetTitle = targetWindow.title, !targetTitle.isEmpty else {
      return nil
    }
    let titleMatches = frameMatches.filter { candidate in
      guard let title = candidate.title, !title.isEmpty else { return false }
      return title == targetTitle
    }
    guard titleMatches.count == 1 else {
      return nil
    }
    return Resolution(index: titleMatches[0].index, usesCaptureFrame: false)
  }

  static func framesMatch(_ source: FrameSnapshot, _ target: FrameSnapshot) -> Bool {
    abs(source.x - target.x) <= 2
      && abs(source.y - target.y) <= 2
      && abs(source.width - target.width) <= 2
      && abs(source.height - target.height) <= 2
  }
}
