# Voice Input Architecture

> 普通会话支持语音转写和原音消息。macOS 桌面端的小布另外支持 Gemini Live 实时通话。

## 普通语音输入

```text
mic capture -> WebRTC AEC/NS -> VAD -> ASR -> engine.Submit
```

保留:

- PortAudio 麦克风采集。
- Sherpa ONNX SenseVoice + Silero VAD。
- WebRTC AEC/NS capture processing。
- session-scoped input binding。
- ASR 音频保存与原音消息模式。
- 普通输入的播放仍限于路由提示音。

不包含:

- TTS、speaker output owner、assistant delta 朗读。
- playback queue、sentence splitter、barge-in。
- Edge TTS、macOS `say` 或其他语音合成 provider。
- 声纹识别、meeting、diarization、KWS。

## 小布实时通话（macOS）

在「设置 → 模型」添加 Gemini 的 Google API 配置。首次点击小布右上角的「语音通话」即可选择配置、模型、思考强度和声音。以后从小布名称旁的「… → 通话设置」修改。

- 支持 `gemini-live-1` 和 `gemini-4-live`。在形象编辑器里可从 [AI Studio 常用分类](https://aistudio.google.com/live?model=gemini-4-live) 的 10 组 70 个声音中按性别和使用场景筛选、搜索和试听。收藏、恢复形象时一并保留所选声音。
- 通话默认跟随形象。旧形象没有绑定声音时，按推荐形象匹配，无法匹配则用默认小布的声音。通话设置里手动指定的音色优先，通话时显示随音量变化的声球。改回「跟随形象」即可恢复小布形象和配音。
- 两款模型的思考强度都可选「快速、低、中、高」。新用户和未设置过强度的老用户默认用「中」。设置在下次接通时生效。小布可能先简短回应，再给出完整答案，期间仍可以插话。
- 试听始终用快速模式，音频按 Google 配置、模型、声音和语言缓存在本机。通话和生成试听音频可能产生 Google API 费用。
- 通话独占麦克风，复用 PortAudio 和 WebRTC 回声消除、降噪。设备上缺少 Silero VAD 时，拨号会提示下载该模型，无需安装语音转写模型。试听声音不使用麦克风。
- 本地检测到说话时连同开头一小段音频一起发送给 Google。没检测到人声时持续发送静音帧，让 Live 正常判断一句话是否结束。手动静音仍会暂停上传。Pudding 不保存通话录音。
- 每通电话里，小布首次开口后的半秒只上传静音，防止扬声器回声打断回答。随后最多 1.5 秒内，如果小布还在播放，会要求插话的起始音量稍高些。识别到插话后立即恢复正常灵敏度。接通提示音不触发这项保护。
- 可以说「小布，挂了吧」或明确道别。小布请求挂断后会停止收音，播完告别语再结束通话。安静一段时间不会触发挂断。也可以随时点击挂断按钮。
- 切换音频设备时尝试重开音频流，保留通话。检测到麦克风名称变化时先静音，用户取消静音后继续。
- 接通时把称呼、交流偏好、近期对话、上次通话小结和任务概况发给 Google，方便小布接着聊。
- 挂断后把摘要和双方字幕留在小布聊天里，摘要生成失败时展示字幕摘录。通话字幕来自 Live，独立于普通转写。
- 时间、天气、记忆搜索、会话和任务查询可以直接调用当前会话的 Core 工具。网页和作品查询取决于已加载的插件、连接和访问范围。拍照或截图默认留在聊天，要求小布看图时才把对应单张图片随工具结果发给 Google。
- 修改数据、多步分析和派工由小布当前文字模型处理。通话中会把对应的结果摘要发给 Google，空闲时播报。审批和表单仍在原界面操作。挂断后交办的任务继续执行，结果留在聊天。

## 架构原则

- 麦克风等硬件资源归 daemon。
- 业务 turn 归 engine;ASR 结果必须走 `engine.Submit`。
- 后端没有 focus / active session 概念。
- 音频 API 显式带 `sessionID`。
- canonical messages 只由 engine/store 写入。
- 切换前端 selected session 不改变 input owner。

## API 契约

| Method | Path | 用途 |
| --- | --- | --- |
| `GET` | `/sessions/{id}/audio/bindings` | 查看输入 owner 快照 |
| `POST` | `/sessions/{id}/audio/input` | 绑定或释放语音输入 |
| `GET` | `/settings/audio/runtime?profile=live` | 检查通话所需的 Silero VAD |
| `POST` | `/settings/audio/runtime/install?profile=live` | 只下载通话所需的 VAD |
| `POST` | `/settings/audio/runtime/cancel?profile=live` | 取消通话模型下载，不取消普通语音输入的下载 |
| `GET` | `/assistant/live` | 查询可用的 Google 配置和声音分组 |
| `POST` | `/assistant/live` | 发起通话并接收通话状态 |
| `POST` | `/assistant/live/control` | 静音、取消静音、打断或挂断 |
| `POST` | `/assistant/live/preview` | 试听指定模型和声音 |

绑定请求:

```json
{ "enabled": true, "mode": "transcribe" }
```

`mode` 可选 `transcribe` 或 `raw`。删除 session 时自动释放其 input owner。

原音模式复用现有录音和断句。转写文字用于会话回显，支持原音时模型只收到录音。转写模式下，即使开启保存录音，也只发送文字。

- OpenAI 直连的 GPT-6.3 Astra 使用 [Responses 音频输入](https://developers.openai.com/api/docs/guides/audio-understanding)。新预设已启用，已保存的模型可在设置中勾选「音频」。
- Codex 当前使用 [ChatGPT 套餐授权](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)。这条通道只支持文字、图片和文件，所以录音继续使用转写。

## 模式切换与失败恢复

模型不支持原音时，已有会话及新对话各自按实际输入 owner 判断是否需要切换转写。同一次不兼容状态只自动尝试一次；失败保留“重试转写”“关闭语音”入口，音量变化或组件重新挂载不触发连续重发。

输入 owner／模式以 Core 快照及 `audio.bindings` 事件为准。自动切换及重试前重新核对 owner，请求完成后重新读取绑定；不使用旧 POST 回包或乐观回滚恢复绑定。新对话关闭失败时仍展示实际录音状态，离开空白新对话时删除临时语音会话，由 Core 释放资源。验收范围见 M02。

## 配置与运行资产

配置文件是 `<home>/config/audio.yaml`,当前包含:

- PortAudio driver。
- Sherpa ASR 与 Silero VAD。
- WebRTC AEC/NS。

模型只从 `<home>/runtime/models` 加载:

- `asr/model.int8.onnx`
- `asr/tokens.txt`
- `vad/silero_vad.onnx`

缺少模型时，前端会提示用户确认下载。普通听写和原音输入继续使用默认下载流程，检查全部三个文件。小布通话只检查 `vad/silero_vad.onnx`，关闭本地转写也能使用。

## 验证

- `GOCACHE=/tmp/pudding-go-cache go test ./...`
- `npm run build` (在 `web/` 目录)
- 真机验证麦克风权限、input binding、VAD/ASR 与 `engine.Submit` 链路。
