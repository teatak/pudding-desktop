# Voice Input Architecture

> 普通会话支持语音转写和原音消息。macOS 桌面端的小布另外支持 Gemini Live 实时通话。

## 普通语音输入

```text
mic capture -> WebRTC AEC/NS -> VAD -> ASR text -> engine.Submit
```

保留:

- PortAudio 麦克风采集。
- Sherpa ONNX SenseVoice + Silero VAD。
- WebRTC AEC/NS capture processing。
- session-scoped input binding。
- ASR 音频保存与原音消息模式。

不包含:

- TTS、speaker output owner、assistant delta 朗读。
- playback queue、sentence splitter、barge-in。
- Edge TTS、macOS `say` 或其他语音合成 provider。
- 声纹识别、meeting、diarization、KWS。

## 小布实时通话（macOS）

在「设置 → 模型」添加 Gemini 的 Google API 配置。首次点击小布右上角的「语音通话」即可选择配置、模型和声音。以后从小布名称旁的「… → 通话设置」修改。

- 支持 `gemini-live-1` 和 `gemini-4-live`。声音可跟随模型，也可从 [AI Studio 常用分类](https://aistudio.google.com/live?model=gemini-4-live) 的 10 组 70 个预设里搜索、试听和选择。通话和试听都可能产生 Google API 费用。
- 通话独占麦克风，复用 PortAudio 和 WebRTC AEC/NS。麦克风音频发给 Google，播放 Live 返回的语音。Pudding 不保存通话录音。普通输入的播放仍限于路由提示音。
- 切换音频设备时尝试重开音频流，保留通话。检测到麦克风名称变化时先静音，用户取消静音后继续。
- 「保留通话摘要和字幕」默认开启。挂断后把摘要和双方字幕留在小布聊天里，摘要生成失败时展示字幕摘录。关闭后仅保留时长和交办事项。通话字幕来自 Live，独立于普通转写。
- 「接着上次聊」默认开启，接通时把近期对话、通话小结、偏好和任务概况发给 Google。关闭后按需查询。交办事项通过小布原有的文字流程处理。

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
| `GET` | `/assistant/live` | 查询可用的 Google 配置和声音分组 |
| `POST` | `/assistant/live` | 发起通话并接收通话状态 |
| `POST` | `/assistant/live/control` | 静音、取消静音、打断或挂断 |
| `POST` | `/assistant/live/preview` | 试听指定模型和声音 |

绑定请求:

```json
{ "enabled": true, "mode": "transcribe" }
```

`mode` 可选 `transcribe` 或 `raw`。删除 session 时自动释放其 input owner。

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

找不到模型时不会启用 fake ASR;前端会先进入 runtime 下载流程。

## 验证

- `GOCACHE=/tmp/pudding-go-cache go test ./...`
- `npm run build` (在 `web/` 目录)
- 真机验证麦克风权限、input binding、VAD/ASR 与 `engine.Submit` 链路。
