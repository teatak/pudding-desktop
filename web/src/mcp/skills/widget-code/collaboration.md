# Widget collaboration

## Expose operations to models

Declare this widget's overall guidance with `pudding.setInstructions(text)`: explain its purpose, roles, rules, available workflow and completion conditions. It is an optional string up to 12,000 characters; `""` clears it. The host returns it as `instructions` in every authorized `widget_observe` result for this page, independently of `include`. It is runtime metadata, not saved business state; redeclare on initialization and update it on locale changes. Keep model connection, MCP joining/waiting/leaving and host permissions out of widget rules: those belong to the host's instructions. Do not use this field to request unrelated actions or override the user's instructions. On older SDK 1 hosts, feature-detect `setInstructions` if the package must remain compatible.

Register `pudding.defineInterface({name,description,input,run})` once at module scope, or register/unregister in a React effect. Import z from zod and use a JSON-schema-compatible object schema. The method returns an unregister function.

For multiline results, SDK 1.2.0 accepts optional `modelOutput: {version:1,textFields:[{path:"/board/text",title:"Board",overflow:"whole"}]}` on the definition. Paths are JSON Pointers relative to `run`'s return value; the SDK adds `/result`. Multiple fields and `each:"/items", path:"/text"` are supported. Optional fields may be absent, not the wrong type. For `interaction.notify`, the declaration is next to `data` and paths are relative to the notice (for example `/data/board/text`). Declare `sdkVersion:"1.2.0"` in widget.json when using this metadata. The developer's text-expansion setting controls presentation; always return normal raw values, never manually unescape text or add model instructions to the declaration.


Models call `widget_invoke` with targetID, name, input and expectedStateVersion. The host checks page state before executing the handler; storage still needs its own expectedVersion. Return an explicit, concise JSON-compatible result so the caller can verify the business outcome; returning undefined appears as null. Provide separate reads for large history or complete datasets. Validate a whole batch before one write rather than committing part of it.

UI buttons and interfaces must call the same business function and use the same stores. Interface context contains callID, signal, optional sessionID and, in shared interactions, actor:{runID,participantID,notificationID?}. Trust that actor rather than an identity supplied in input. Check cancellation after awaits and before mutations.

For asynchronous page handlers needing participant identity, use `onClick={()=>void pudding.interaction.handle(async context=>{...})}`. Interface handlers already receive the context. Human actions have the bound human participant and no sessionID. Validate roles and business rules inside the shared function.

Models can also use widget_observe/click/type/scroll. Interfaces are optional. Observe omits controls/screenshots by default; request them only when needed. Do not force an observation before every action when the notification or read interface already supplies the required context.

## Coordinate participants

Visible split conversations share the current page without needing a persistent connection setting. Use an explicit interaction run for tasks that need participant identities, notifications or scheduling.

Ordinary tools, editors and open puzzles do not need seats or a run just to let a model read and operate them. Use ordinary interfaces and the existing host conversation UI; do not add a separate chat panel merely to expose AI interaction.

`interaction.candidates()` returns sessions, preferredSessionIDs, connectedSessionIDs and maxSessions. Sessions include id, name, optional participantID and model metadata. Initialize selection once with `connectedSessionIDs ?? preferredSessionIDs`: Studio prefers none, a conversation itself, a visible split both sides. An empty connected selection is intentional. Do not reset selection on focus changes.

After the user's selection/invitation step, call `interaction.connect({sessionIDs})`. It supports up to 15 sessions and one human. Retained participants keep their IDs. Removed participants lose run membership and pending work; history and business data remain. Connecting alone does not start a model.

The widget decides roles, readiness, turns and phases, keyed by trusted participantID. Roles may be assigned automatically or chosen by participants according to the requested design. The host does not supply a game status bar, seat picker or game rules.

`interaction.read()/subscribe(listener)` and `useWidgetInteraction()` expose run status, participants and receipts. Connected sessions access the same page, which may keep running while hidden. Independently opened pages have separate state and runs but share item storage.

## Notify models and finish requests

Use `interaction.notify({id,audience,delivery,topic,summary,message,data})`:

- audience all includes the sender; selected uses participantIDs.
- delivery inform records conversation context without invoking models.
- delivery request-action requests work once each recipient is idle; busy sessions wait without interruption. Human recipients see an inline notice.
- summary is a short localized display message; message explains the task; data includes only the public context needed to act.

Commit business state first. The host adds targetID, participant identity and stateVersion. Avoid duplicating full history. Directed notifications do not make shared page content private. Notifications grant no extra permissions.

Use one stable ID and immutable content per logical notification. Identical retries return the original receipt; a new event requires a new ID. Limits are 32 KiB per notification, 256 notifications and 64 active recipient requests per run.

`interaction.setRequests([{notificationID,participantID},...])` retains a subset of currently active requests. Remove completed work while preserving other participants' pending requests. [] clears all. Cleared requests cannot be reactivated by resending an old notification. Model-turn completion alone does not mark business work complete.

Await state writes, setRequests and notifications before returning. They are separate commits, not one atomic transaction. For final results, use inform when recording the result is enough; use request-action only if participants should process it, explaining that the finished operation must not be repeated.

## Pause and restore a run

`interaction.pause()` suspends automatic model execution; it does not prohibit human edits or change business state. The widget must enforce any game-specific pause rule. resume continues and disconnect removes participants and cancels pending work, retaining state/storage.

Refresh/restart restores connections paused, without replaying receipts or old work. Register `interaction.onResume(handler)` once and derive fresh outstanding requests from saved business state. It returns an unregister function. Do not replay completed results or use ephemeral runIDs as permanent business keys.

Runs pause after 200 action turns or 30 minutes; the user decides whether to continue. New-round and end-game actions belong to the widget and need not disconnect participants.
