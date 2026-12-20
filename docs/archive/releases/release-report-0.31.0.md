# Pudding 0.31.0

This release follows 0.30.0 and includes Desktop changes through `290df323` and Core `6cf1ae09`. The database remains at schema version 80.

## Release Notes

### Talk to your assistant on Mac

- Add a Gemini or OpenAI API profile in Settings → Models, then open the assistant and choose Voice Call. Choose a Live model separately from the one you use for text chat. Calls and voice previews can incur API charges.
- Preview voices and save a voice for each provider with your assistant's look. Restoring a favorite look brings back its voices too.
- During a call you can ask the assistant to use tools, hear task results and revisit the call in chat with a summary or transcript excerpt. On first use, only the speech detector is needed for calls.
- Choose when to share your camera, a window or a display with a supported model. The selected provider receives the shared images. Muting the microphone leaves sharing on. Stop sharing or end the call to stop sending images.

### Find conversations by model

- Search by model alias, display name or original model ID. When you rename a model, its new name also appears in the conversation list and widgets.
- See the selected model before sending the first message in a new draft. Claude version numbers retain their decimal points.

### Keep your place in a conversation

- On wide screens, browser and app previews float beside the conversation so they leave the text and input area in place.
- Selecting text near the right edge keeps the action label on one line.

## Verification

- The changed Web suites passed 383 tests, including simulated calls, permission prompts, media cleanup, model discovery and search. No paid provider call was made during this release check.
- Apple Silicon Electron checks covered the assistant workspace, text selection, preview layout and the startup protocol guard.
- A disposable 0.30.0 database retained its original note and assistant settings. The new voice, favorite, history and call record survived a restart, a rollback and a second upgrade. All five integrity checks passed.
- The build receipt and platform validation logs record checks on the final packages.
