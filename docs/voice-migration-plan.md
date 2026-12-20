# Voice Input Architecture

> macOS 和 Windows 桌面端已接入普通会话的语音转写、原音消息，以及小布的 Gemini Live 和 GPT-Live 语音通话、摄像头和屏幕共享。Windows 的验证范围和后续安排见 [小布 Live 的 Windows 接入计划](windows-live-plan.md)。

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
- macOS 的语音转文字和原音共用 Live 的 120 毫秒轻提示音。麦克风在播放开始 200 毫秒后启动，后续以静音保持无线设备预热，避免提示音进入识别和原音附件。

不包含:

- TTS、speaker output owner、assistant delta 朗读。
- playback queue、sentence splitter、barge-in。
- Edge TTS、macOS `say` 或其他语音合成 provider。
- 声纹识别、meeting、diarization、KWS。

## 小布实时通话（macOS）

在「设置 → 模型」添加 Gemini 或 OpenAI 官方 API 配置。首次点击小布右上角的「语音通话」，有多个配置时先选择一个，再手动选择语音模型。即使只有一个模型，也需要自己选。以后从小布名称旁的「… → 通话设置」修改。小布按服务商分别记住上次保存或接通的选择。

- 通话设置按服务商配置单独缓存兼容的 Live 模型。打开时先显示上次的列表，缓存到期后在后台更新，也可以点语音模型旁的刷新按钮。首次获取失败时仍可选择内置的 `gemini-live-1`、`gemini-4-live` 或 `gpt-live-1.2`。刷新不会替换当前选择，也不会修改普通聊天的模型列表。
- Gemini 可按性别和使用场景筛选 [AI Studio 常用分类](https://aistudio.google.com/live?model=gemini-4-live) 的声音。可选声音和思考强度取决于[模型能力](https://aistudio.google.com/docs/live-api/capabilities#model-comparison)。支持调节时默认用「中」，不支持时隐藏思考选项。
- GPT-Live 可按性别和音色母语筛选[声音](https://developers.openai.com/api/docs/guides/live-conversations#voice-options)。「工具模型」默认用 GPT-6 Luna，也可以单独切换。OpenAI 通过 [Responses 委托](https://developers.openai.com/api/docs/guides/live-delegation?delegation-mode=responses)让所选模型选择工具、处理返回结果。列表由 Pudding 内置，实际可用性取决于 OpenAI 账号。Pudding 检查权限并执行工具，复杂任务交给小布当前的文字模型。
- 「工具思考强度」只影响工具模型，默认用「中」。支持「关闭」的模型关闭思考后仍可调用工具。若切换到要求思考的模型，原来选的「关闭」会改为「中」。
- 同时配置两个服务商后，可以在形象编辑器里分别选声和试听。收藏、恢复形象时一并保留各自的声音。没有设置 OpenAI 音色的旧形象默认使用与原音色性别相符的 Tanyang 或 Bailin。
- 通话默认跟随形象。旧形象没有绑定声音时，按推荐形象匹配，无法匹配则用默认小布的声音。通话设置里手动指定的音色优先，通话时显示随音量变化的声球。改回「跟随形象」即可恢复小布形象和配音。
- 试听只生成固定的问候语，Gemini 试听使用模型支持的最快模式，OpenAI 试听不调用工具模型。音频按服务商配置、模型、声音和语言缓存在本机。通话、首次试听、工具模型和文字模型处理任务可能分别产生 API 费用。
- 通话独占麦克风，复用 PortAudio 和 WebRTC 回声消除、降噪。设备上缺少 Silero VAD 时，拨号会提示下载该模型，无需安装语音转写模型。试听声音不使用麦克风。
- 支持视频的模型接通后可点「摄像头」或「共享屏幕」，在窗口和显示器中选择。一次只共享一路画面，不采集系统声音。预览居中放在通话按钮上方。收起通话后仍在共享，可在通话条停止。静音只关麦克风，挂断或断线会停止共享，重连后需手动开启。
- [Gemini Live](https://ai.google.dev/gemini-api/docs/live-guide#send-video) 通过现有语音连接每秒最多发送一张 JPEG。[GPT-Live](https://developers.openai.com/api/docs/guides/voice-webrtc#share-video) 接通时协商 WebRTC 音频和单向 H.264 视频，只有开始共享才启用视频源。麦克风采集、回声消除、扬声器播放、工具授权和 API 密钥由 Core 管理。无法建立 WebRTC 时回退到原来的纯语音连接。
- 实时画面会发送给当前服务商，可能额外计费。停止共享会停止发送新画面，已发的内容仍可能留在本次通话上下文中。小布不保存视频帧。明确要求拍照或截屏时，仍通过原有工具和权限流程生成通话附件。
- 接通提示音响起前，先用本地生成的 160 毫秒静音预热人声检测。接通前的麦克风声音不会上传。恢复收音时也会重新预热。
- 「设置 → 高级 → 切句 VAD」由通话、语音输入和原音共用，默认预缓冲 640 毫秒、能量门槛 0.01、最短语音 96 毫秒。通话在每次拨号时读取，语音输入和原音在重启后生效。旧版这三项均为原默认值（500 毫秒、0.01、300 毫秒）时采用新默认值，调过其中任何一项则保留整组。
- 每段确认是人声后，连同预缓冲中的句首一起发给所选通话服务商。开场问候较轻时，最多放大到原来的 4 倍。小布播放期间不放大。
- 没检测到人声时持续发送静音帧，让 Live 正常判断一句话是否结束。手动静音仍会暂停上传。Pudding 默认不保存通话录音。
- 排查回声时，可在「设置 → 高级 → 开发者」开启「保存小布通话诊断录音」，从下次通话起生效。点击「打开录音目录」可查看本机数据目录下的 `diagnostics/live`。每次通话单独存放麦克风原声 `mic.wav`、回声消除和降噪后的人声检测输入 `processed.wav`、实际播放音频 `playback.wav` 和发送给 Live 的音频 `sent.wav`。前三轨按通话时间记录，最后一轨包含预缓冲，长度可能不同。静音期间不录麦克风。文件不进入聊天附件，排查结束后请关闭开关并手动删除录音。
- 小布停顿时，本地仍按麦克风的采集节奏给回声消除器补等长静音，保持扬声器和麦克风两路声音的时间对齐。
- 每通电话里，小布首次开口后的半秒只上传静音，防止扬声器回声打断回答。随后最多 1.5 秒内，如果小布还在播放，插话的起始音量需达到能量门槛。识别到插话后立即恢复正常灵敏度。接通提示音不触发这项保护。
- 每轮小布说话时，检测到可能的插话会对比麦克风原声和最近的播放声音，过滤相似的回声。处理后的麦克风音量持续升高时，暂时降低小布的播放音量，再平滑恢复。不会修改系统音量。
- 可以说「小布，挂了吧」或明确道别。小布请求挂断后会停止收音，播完告别语再结束通话。安静一段时间不会触发挂断。也可以随时点击挂断按钮。
- 切换音频设备时通话保持连接。新麦克风就绪后自动继续收音。如果切换前已手动静音，切换后仍保持静音。
- 拨号时用当前界面语言提示 Live 识别和回复，通话中仍可切换语言。选择自动检测时，使用当时解析出的实际语言。接通时把称呼、交流偏好、近期对话和任务概况发给所选通话服务商，方便小布接着聊。
- Live 和文字聊天共用小布的会话记录。挂断后发出第一条文字消息时，文字模型会收到通话摘要、近期原文，以及按拍摄顺序排列的照片和截屏引用。需要看图时才读取对应的附件。折叠卡片不影响模型读取记录。
- 在各自的上下文范围内，最近两次有内容的通话按说话顺序提供双方字幕原文，每通最多 4,000 字。超长通话保留末尾原话并附摘要，较早的通话使用摘要。无字幕的旧记录沿用已有摘要、摘录或交办事项。
- 接通后显示通话卡片，每轮对话结束后更新字幕。照片和截屏在卡片内显示为可放大的缩略图。挂断后补上时长，Gemini 会生成摘要，生成失败时使用字幕摘录。GPT-Live 直接使用字幕摘录。通话字幕来自 Live，独立于普通转写。
- Gemini Live 和 GPT-Live 共享当前会话允许的 Core 工具，可以查询时间、天气、记忆、会话和任务。网页和作品查询取决于已加载的插件、连接和访问范围。拍照或截图默认留在聊天，要求小布看图时才把对应单张图片随工具结果发给所选通话服务商。
- 小布按用户的目的分工。问「一加一等于几」或「屏幕上写着什么」时由 Live 直接回答。要求「用计算器算一加一」或「点击这个按钮」时，Live 自动交给当前文字模型操作，无需用户指定转交。目标不清楚时先问清楚。
- 交办成功后，通话卡片显示具体任务标题。文字模型收到用户原话，必要时附上前文中的目标、操作方式和限制。指向共享画面时，还可附上页面名、按钮文字或位置等简短线索，不附视频帧。语音交办会提示文字模型在操作前核对当前界面，无法确定时询问用户。标题、背景和画面信息均不授予工具权限。
- Gemini 直接描述画面目标。GPT-Live 由语音端说出目标，转交时最多等 2.5 秒收齐本轮回复。用户插话会取消尚未提交的请求。没等到完整回复时，仍转交用户原话，省略可能识别错误的画面描述。普通工具和挂断不等字幕。
- 修改数据、多步分析和派工由小布当前文字模型处理。通话中会把对应的结果摘要发给所选通话服务商，空闲时播报。审批和表单仍在原界面操作。挂断后交办的任务继续执行，结果留在聊天。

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
| `GET` | `/assistant/live` | 查询可用的通话服务商配置和声音分组 |
| `POST` | `/assistant/live` | 发起通话并接收通话状态 |
| `POST` | `/assistant/live/control` | 静音、取消静音、打断或挂断 |
| `POST` | `/assistant/live/frame` | 本机正在进行的 Gemini 通话接收一帧 JPEG |
| `GET` | `/assistant/live/rtc` | GPT-Live 建连时升级为本机 WebSocket，传递协商信息、语音和工具事件 |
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
