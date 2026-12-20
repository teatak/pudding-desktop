# 小布 Live 在 Windows 上的能力缺口与接入计划

**P0 至 P2 已接入 Windows 桌面端。** 普通会话可以听写和发送原音。小布 Live 支持语音通话、切换麦克风、摄像头和屏幕共享。实体摄像头、外放回声消除和蓝牙耳机切换留待真机验收。

## P2 通话中的画面

- 接通后手动开启摄像头，或从[共享菜单](../electron/live-screen.cjs)选择窗口或显示器。取消选择时保留原来的画面。一次只共享一路视频，不采集系统声音。挂断或断线即停止共享，重连后需要重新开启。
- Windows 麦克风与视频分别连接。Gemini 使用 JPEG 抽帧。GPT-Live 按模型和本机 H.264 能力协商 WebRTC，视频协商不成功时可退回语音通话。
- 单次拍照和截屏沿用 Core 的工具权限和附件流程。Windows 的[拍照请求](../electron/desktop-camera.cjs)使用已认证的本机桌面连接，独立打开一条视频轨，拍完只释放这条轨道。连续共享的画面不写入聊天。单次图片归入当次通话卡片，后续文字对话可以按引用读取。

### P2 已验证范围

在 PVE 的 Windows 11 x64 上使用 Electron 44.4.5、虚拟麦克风和摄像头、真实 Silero 和本地模拟的服务商接口。自动选择测试窗口或显示器，未向云端发送画面。

| 场景 | 结果 |
| --- | --- |
| `gemini-live-1` | 摄像头和窗口均收到 JPEG 帧。取消选屏保留摄像头。共享期间可以拍照、截屏、停止和重开。挂断后按同一张卡片的引用读回 1280 × 720 照片和 1280 × 800 截屏 |
| `gemini-4-live` | 共享摄像头和显示器，断线时释放视频轨，重连后保持关闭，重新开启后收到新帧 |
| `gpt-live-1.2` | 本机 WebRTC 对端成功解码摄像头和窗口的 H.264 画面。另一次模拟视频协商失败，语音仍可接通 |

四次通话结束后，采集的 12 条音视频轨均已释放。Windows x64 和 ARM64 的 Core 均编译通过，ARM64 未实机运行。以上检查不代表云端模型的画面识别效果。

## P1 通话中的设备切换和诊断

- Live 跟随 Windows 默认麦克风。更换默认输入或拔掉麦克风时，保留通话连接、播放队列和手动静音状态。无关的设备变化不会重开麦克风。如果新设备暂时不可用，短暂重试。原麦克风已断开且重试仍失败时，结束通话并提示检查设备。普通听写和原音在麦克风断开时仍停录。
- [桌面音频桥](../web/src/lib/liveDesktopAudio.ts) 在新旧音频之间发送 `input_changed`，不发送设备名或 ID。Core 清掉上一个输入的预缓冲和人声检测状态。联调时请同时使用本阶段的 Desktop 和 Core。
- 诊断录音默认关闭。在「设置 → 高级 → 开发者」开启后，从下一次通话开始按通话保存到 `diagnostics/live`。静音时不录麦克风，排查后请关闭并删除录音。Windows 的回声消除和降噪在 Electron 内进行，Core 接收的信号已处理过。

| Windows 诊断文件 | 采样率 | 排查用途 |
| --- | --- | --- |
| `electron-mic.wav` | 24 kHz | 检查 Electron 送来的麦克风声音是否仍有回声 |
| `pre-vad.wav` | 16 kHz | 检查人声检测前的语音是否完整 |
| `sent.wav` | 16 kHz | 对照经过人声检测、静音处理和预缓冲后交给 Live 接口的音频 |
| `playback.wav` | 24 kHz | 对照 Core 送去播放的提示音和回复 |

### P1 已验证范围

在 PVE 的 Windows 11 x64 上，使用 Electron、合成中文音频和真实 Silero，服务商 WebSocket 由本地模拟。试听可播放且未打开麦克风。`gemini-live-1`、`gemini-4-live` 和 `gpt-live-1.2` 各验证一次静音时更换默认输入、一次解除静音后拔掉输入。三次通话均保持原连接，换麦后能继续收音。挂断释放所有音轨，保存三条通话记录，每次产生四个有效的诊断文件。

Windows 和 Mac 的自动化测试覆盖工具范围、交办等待审批、通话记录和聊天上下文。Windows ARM64 通过交叉编译。设备变化由测试程序模拟，未使用实体蓝牙设备或真实云端通话。

## P0 已验证范围

- Windows x64 的 PVE 虚拟机使用 Electron 虚拟麦克风、合成中文语音和真实 Silero 模型。空目录首次安装只下载 VAD。提示音正常送到播放端，静音时持续传输静音帧，解除静音后能检测到人声，结束后释放设备。
- 在 Core 音频入口分别模拟提示音结束后立即开口和 500 毫秒后开口。两次都保留了开头 640 毫秒的语音。该检查不衡量云端识别率。
- 普通会话在 Windows x64 虚拟机通过现有安装器下载 SenseVoice、词表和 Silero。用同一支虚拟麦克风从听写切换到原音，模拟提交端先收到文字，再收到带转写的 WAV。停录、重新开启、断开释放通过。此项不验证云端模型识别率。
- Windows x64 和 ARM64 使用同一份 Sherpa ONNX 发行包中各自架构配套的推理库。构建时校验架构和文件哈希。ARM64 仅做交叉编译及运行库校验。模型协议使用自动化测试，未在虚拟机向云端发送通话。
- 麦克风权限由 [Electron 页面收音](../web/src/lib/liveDesktopAudio.ts) 触发。权限被拒绝时提示打开 Windows 麦克风隐私设置。仅本机桌面可以打开音频通道，Live 和普通会话共用 Core 的麦克风占用检查。

## P0 前的调研基线

以下两表记录 Desktop `ac1fdcc`、[Core `6cf1ae09`](https://github.com/teatak/pudding-core/tree/6cf1ae090d3ccf859840807926c2d1300474c667) 当时的行为，对照 [macOS 语音能力](voice-migration-plan.md)。

| 检查位置 | 当前行为 | Windows 上的影响 |
| --- | --- | --- |
| [前端能力判断](../web/src/lib/clientCapabilities.tsx) | `useCanCall()` 要求本机桌面环境且平台名以 `Mac` 开头 | 通话入口、通话设置、形象配音和 Live 诊断设置均隐藏 |
| [拨号流程](../web/src/state/assistantLiveStore.ts) 与 [桌面权限](../electron/desktop-permissions.cjs) | 拨号先请求麦克风权限。现有请求方法在非 macOS 平台抛错 | 即使绕过入口，界面也会在联网前报连接失败 |
| [Core 接口](https://github.com/teatak/pudding-core/blob/6cf1ae090d3ccf859840807926c2d1300474c667/internal/api/assistant_live.go) | `liveAllowed` 同时检查 macOS、语音服务和本地桌面请求来源 | 查询通话配置、刷新模型、试听、拨号、控制和视频接口均受限，返回 403 `live_unavailable` |
| [Windows 语音服务](https://github.com/teatak/pudding-core/blob/6cf1ae090d3ccf859840807926c2d1300474c667/internal/daemon/audio_windows.go) | `newVoiceRuntime` 没有创建语音服务和模型安装器 | `/settings/audio/runtime?profile=live` 返回 `unsupported`。只补模型文件也无法收音 |

在 Mac 上用 `go list -deps` 按 Windows 打包参数检查了 `amd64` 和 `arm64` 的源码选择。两个目标均未选入 PortAudio 或 Sherpa，回声消除和降噪只包含占位实现。

另用模拟的 `Win32` 桌面环境直接调用拨号流程。`gemini-live-1`、`gemini-4-live`、`gpt-live-1.2` 均在麦克风权限请求处失败，HTTP 请求数为零。该检查只覆盖本地调用顺序，未请求真实模型。

### 功能对照

“可复用”表示已有共用代码，仍需接通 Windows 音频后联调。

| 功能 | Windows 现状 | 需要补齐或验证的部分 |
| --- | --- | --- |
| 麦克风、扬声器、蓝牙设备 | 缺少双向音频驱动 | 采集、播放、切换默认设备、断开后的恢复和释放 |
| 回声消除、降噪、插话 | 原生音频处理只接入了 Mac。Core 已有首句保护、能量门、播放降音和回声判断 | 验证外放时能抑制回声并保留真人插话，避免重复降噪 |
| 本地人声检测（VAD） | 已有 Silero 下载规则，缺少 Windows 推理实现和安装器 | 接入检测器，沿用 `profile=live`，无需安装普通语音转写模型 |
| 模型、思考强度、声音 | 模型发现、缓存、试听、按形象配音和手动选声可复用 | 配置和试听独立于麦克风授权，保留已有选择。首次使用仍由用户选模型 |
| 通话控制和记录 | 静音、停播、主动挂断、字幕、摘要、图片引用、记忆可复用 | 验证重连、收起、切换会话和挂断后的记录完整性。历史卡片按消息内容展示 |
| 实时摄像头 | [前端已有视频采集](../web/src/lib/liveVideo.ts) | 验证相机权限、设备占用和停止共享后的释放 |
| 实时共享屏幕 | [共享处理器](../electron/live-screen.cjs) 仅在 [Mac 启动时](../electron/main.cjs) 注册 | 让用户明确选择窗口或显示器，取消时不发送画面，语音继续 |
| 单次拍照、截屏、读图 | Windows [拍照实现为空](https://github.com/teatak/pudding-core/blob/6cf1ae090d3ccf859840807926c2d1300474c667/internal/desktopcamera/camera_other.go)，[桌面截屏](https://github.com/teatak/pudding-core/blob/6cf1ae090d3ccf859840807926c2d1300474c667/internal/desktopscreen/screen.go) 已有 Windows 实现 | 单独补拍照工具。截屏和读图复用原工具、审批及附件引用，只在需要看图时发送图片 |
| 工具和 Chat 小布委托 | 工具筛选、权限审批、交办和结果回传可复用 | 验证直接查询、浏览器任务、等待审批以及后台执行期间拍照和截屏 |
| 本机 App 操作 | [Computer Use 桥接](../electron/computer-use-bridge-server.cjs) 仅在 Mac 启动 | 独立规划。能共享窗口不代表能操作窗口，只向模型提供实际可用的工具 |
| 诊断录音 | 已有诊断文件和设置逻辑 | 核对麦克风、处理后、实际发送、播放四路音频的含义。默认关闭，开启时显示录音状态 |

## 接入方式

保留 Mac 现有音频实现。Windows 由 Electron 操作设备，Core 管理通话。双方用 24 kHz 单声道 PCM16，每 20 毫秒交换一帧。Core 将收音重采样到 16 kHz，复用现有的首句保护、能量门、插话判断和接通提示音。

```text
麦克风 → Electron 采集与回声消除、降噪 → Core 人声检测与插话保护 → Live
扬声器 ← Electron 播放                 ← Core 播放队列与打断控制 ← Live
```

- **设备与权限**。Core 管理麦克风归属、静音和通话生命周期。Electron 按本机用户操作打开设备。断开后释放麦克风。参考 [Electron 媒体权限接口](https://www.electronjs.org/docs/latest/api/system-preferences#systempreferencesgetmediaaccessstatusmediatype-windows-macos) 区分权限拒绝和设备不可用，给出 Windows 隐私设置指引。
- **普通对话**。识别器就绪后播放 120 毫秒提示音，再留出 80 毫秒余音时间，之后才向 Core 提交收音，避免提示音进入语音预缓冲。切换听写和原音复用已打开的设备。回声消除与降噪由 Electron 处理，因此 Windows 高级设置保留切句参数，隐藏 Mac 专用的音频处理选项。
- **音频质量**。先验证 Chromium 回声消除能否覆盖实际的扬声器播放路径。如果浏览器已处理麦克风信号，诊断文件需标明采集位置。若外放回声仍触发插话，再评估 Windows 原生回声消除。保留接通提示音，静音段维持协议需要的音频节奏。
- **功能开放**。分别判断 Live、普通听写和原音是否可用。Live 就绪时可以独立开放。Core 保留本机桌面来源检查、已有工具审批和凭据管理，远程客户端不能打开或控制设备。
- **实时画面**。Windows 可用 [Electron 的窗口和显示器列表](https://www.electronjs.org/docs/latest/api/desktop-capturer#desktopcapturergetsourcesoptions) 复用现有选择菜单。Gemini 沿用 JPEG 抽帧，GPT-Live 沿用 [WebRTC 视频协商](../web/src/lib/liveRTC.ts)。按模型和本机编解码能力开放视频，视频不可用时保留语音。一次只共享一路，不采集系统声音，不把连续画面写入聊天。

## 实施顺序与验收

| 阶段 | 交付范围 | 验收重点 |
| --- | --- | --- |
| P0 | 双向音频、权限、VAD、回声消除与降噪 | 空模型目录只提示下载 Silero。接通提示音结束后立即和半秒后分别说“你好”，首字完整。外放连续讲故事时，小布的声音不应出现在用户字幕里，真人说“停一下”能打断 |
| P0 | 普通语音转写和原音 | 首次使用按需安装识别模型。保留启动提示音，安静时不误发“嗯”。听写默认只提交文字，原音携带 WAV 和转写 |
| P1 | 通话入口、模型和声音设置、设备切换、工具、记录与诊断 | 试听不打开麦克风。切换蓝牙耳机不断线，保留手动静音。审批未通过不执行。挂断释放设备，文字小布能接上通话内容 |
| P2 | 摄像头、屏幕共享、单次拍照和截屏 | 能选择、取消、切换和停止共享。挂断或断线立即停止，重连不自动恢复共享。单次图片出现在本次通话卡片中，文字小布可按引用读图 |

**验证范围**　Windows x64 与 ARM64 分别记录构建结果和实机结果，注明系统版本、音频设备、模型和视频协商结果。两款 Gemini Live 和 GPT-Live 分别覆盖外放、耳机、工具和挂断。Mac 回归原有 Live、听写和原音。

[桌面通话测试](../web/test/assistant-chat.test.ts) 覆盖 Windows 拨号、授权失败、静音和挂断。[普通语音测试](../web/test/voice-runtime.test.ts) 检查提示音和余音不会进入听写。Core 的 `internal/daemon/audio_windows_test.go` 验证两套模型需求、会话归属、采样率及断开释放。
