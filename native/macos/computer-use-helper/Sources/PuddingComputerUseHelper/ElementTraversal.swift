// One node budget for both observation and action resolution; no hidden depth cutoff.
enum ElementTraversal {
  static func isElectronTreeReady(
    truncated: Bool, nodes: [(role: String?, subrole: String?)], hasWebHost: Bool = false
  ) -> Bool {
    // Native panels/sheets have no renderer tree, even when owned by Electron.
    // Open/save panels can also be AXStandardWindow; their native content is
    // already usable. Window chrome alone must not end the renderer wait.
    truncated || nodes.contains {
      $0.role == "AXWebArea" || $0.role == "AXSheet"
        || $0.subrole == "AXDialog" || $0.subrole == "AXSystemDialog"
        || (!hasWebHost && ["AXTextField", "AXTextArea", "AXOutline", "AXTable", "AXCheckBox",
            "AXRadioButton", "AXSlider", "AXComboBox", "AXPopUpButton"].contains($0.role ?? ""))
    }
  }

  // Electron debounces AXManualAccessibility for two seconds before the
  // renderer starts publishing its tree. Leave a bounded readiness budget
  // beyond that debounce; stop immediately when the actual tree is available.
  static func collectUntilReady<Snapshot>(
    initial: Snapshot? = nil,
    collect: () throws -> Snapshot,
    isReady: (Snapshot) -> Bool,
    now: () -> ContinuousClock.Instant = { ContinuousClock.now },
    wait: () async throws -> Void = { try await Task.sleep(for: .milliseconds(50)) }
  ) async throws -> Snapshot {
    let deadline = now().advanced(by: .seconds(5))
    var snapshot = try initial ?? collect()
    while !isReady(snapshot), now() < deadline {
      try await wait()
      snapshot = try collect()
    }
    return snapshot
  }

  static func walk<Node>(root: Node, limit: Int, visit: (Node) throws -> [Node]) rethrows -> Bool {
    precondition(limit > 0)
    var queue = [root]
    var cursor = 0
    var truncated = false
    while cursor < queue.count {
      let children = try visit(queue[cursor])
      cursor += 1
      let remaining = limit - queue.count
      if children.count > remaining { truncated = true }
      queue.append(contentsOf: children.prefix(remaining))
    }
    return truncated
  }
}
