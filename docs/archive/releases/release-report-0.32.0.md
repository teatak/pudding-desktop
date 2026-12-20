# Pudding 0.32.0

This release follows 0.31.0 and includes Desktop changes through `c084ed39` and Core `5b7479fa`. The database schema is unchanged.

## Release Notes

### Talk to your assistant on Windows

- Add a Gemini or OpenAI API profile in Settings → Models and choose Voice Call in the assistant. You can preview voices before calling. Your provider may charge for previews and calls.
- Switch your default Windows microphone during a call and keep your mute setting. In regular chats, you can dictate text or send a voice message.
- With a supported model, turn on your camera or share a window or display. The selected provider receives the images you share. Muting the microphone keeps video on. Stop sharing or hang up to stop sending images.

### Choose a tool model for OpenAI Live

- On Mac and Windows, pick the model for tool requests separately from the model you talk to. The available reasoning levels follow the tool model you choose.

## Verification

- 110 Web tests covered the call interface, simulated Windows audio, microphone permissions, voice settings and translations.
- On Apple Silicon, the assistant workspace smoke check, the Electron startup guard and 43 desktop permission, bridge and development tests passed.
- The build receipt records platform acceptance. Physical audio and video devices and calls to a live provider are left for post-release verification. Windows ARM64 is cross-compiled on x64.
