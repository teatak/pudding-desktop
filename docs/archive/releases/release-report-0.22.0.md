# Pudding 0.22.0

Based on 0.21.1 with Core pinned to `24ee4d0b`. SQLite schema v73 stores per-turn token usage. Existing session totals carry over, and the migration recovers an identifiable last Antigravity turn. Targeted checks covered Antigravity form answers and reopening, cancellation and chat fallback, completion notifications, older model profiles, model settings, and a 65-round tool turn.

## Release Notes

### Antigravity

- Answer questions in the conversation using single-choice, multiple-choice, and free-text fields. Reopen an unanswered question from the transcript while it is still active.
- Continue answering questions delivered as chat text, including after restarting Pudding.
- Expand a short error message to see the original diagnostic when Antigravity runs out of output retries.

### Models and interface

- Model turns can continue using tools until they finish. Model settings no longer include a fixed tool-round limit, and older profiles can still be edited.
- Completion notifications show the assistant's latest reply.
- The context panel shows the last finished turn’s reported use for API models, Antigravity, and Codex. Codex totals include multiple calls in a turn after resuming a conversation. The panel also shows local agents’ reported context occupancy and the number of usage reports.
- Refined the seasonal composer artwork, model picker icons, and spacing in new conversations.
