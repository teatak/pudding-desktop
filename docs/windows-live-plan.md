# 小布 Live 在 Windows 上的能力缺口与接入计划

Windows x64 和 ARM64 当前都无法发起小布 Live 通话。Gemini 和 OpenAI 的协议代码已包含在两种构建中，主要缺口是本机收音、播放、人声检测和权限处理。**建议先验证外放下的双向通话和真人插话，再开放入口。普通听写和原音可以独立排期。**

调研基线为 Desktop `ac1fdcc`、[Core `6cf1ae09`](https://github.com/teatak/pudding-core/tree/6cf1ae090d3ccf859840807926c2d1300474c667)，对照 [macOS 现有语音能力](voice-migration-plan.md)。以下结论来自源码、构建依赖检查和模拟桌面验证。Windows 实机音频与视频质量尚未验证。

## 为什么只显示通话按钮还打不通

| 检查位置 | 当前行为 | Windows 上的影响 |
| --- | --- | --- |
| [前端能力判断](../web/src/lib/clientCapabilities.tsx) | `useCanCall()` 要求本机桌面环境且平台名以 `Mac` 开头 | 通话入口、通话设置、形象配音和 Live 诊断设置均隐藏 |
| [拨号流程](../web/src/state/assistantLiveStore.ts) 与 [桌面权限](../electron/desktop-permissions.cjs) | 拨号先请求麦克风权限。现有请求方法在非 macOS 平台抛错 | 即使绕过入口，界面也会在联网前报连接失败 |
| [Core 接口](https://github.com/teatak/pudding-core/blob/6cf1ae090d3ccf859840807926c2d1300474c667/internal/api/assistant_live.go) | `liveAllowed` 同时检查 macOS、语音服务和本地桌面请求来源 | 查询通话配置、刷新模型、试听、拨号、控制和视频接口均受限，返回 403 `live_unavailable` |
| [Windows 语音服务](https://github.com/teatak/pudding-core/blob/6cf1ae090d3ccf859840807926c2d1300474c667/internal/daemon/audio_windows.go) | `newVoiceRuntime` 没有创建语音服务和模型安装器 | `/settings/audio/runtime?profile=live` 返回 `unsupported`。只补模型文件也无法收音 |

在 Mac 上用 `go list -deps` 按 Windows 打包参数检查了 `amd64` 和 `arm64` 的源码选择。两个目标均未选入 PortAudio 或 Sherpa，回声消除和降噪只包含占位实现。

另用模拟的 `Win32` 桌面环境直接调用拨号流程。`gemini-live-1`、`gemini-4-live`、`gpt-live-1.2` 均在麦克风权限请求处失败，HTTP 请求数为零。该检查只覆盖本地调用顺序，未请求真实模型。

## 功能对照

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

## 建议的接入方式

保留 Mac 现有音频实现。Windows 优先试验由 Electron 操作设备、Core 管理通话的方案。两家服务商共用同一条本地音频路径。

```text
麦克风 → Electron 采集与回声消除、降噪 → Core 人声检测与插话保护 → Live
扬声器 ← Electron 播放                 ← Core 播放队列与打断控制 ← Live
```

- **设备与权限**。Core 继续管理麦克风归属、静音和通话生命周期。Electron 只为当前本机通话打开设备，报告切换和失败。参考 [Electron 媒体权限接口](https://www.electronjs.org/docs/latest/api/system-preferences#systempreferencesgetmediaaccessstatusmediatype-windows-macos) 区分权限拒绝和设备不可用，给出 Windows 隐私设置指引。
- **音频质量**。先验证 Chromium 回声消除能否覆盖实际的扬声器播放路径。如果浏览器已处理麦克风信号，诊断文件需标明采集位置。若外放回声仍触发插话，再评估 Windows 原生回声消除。保留接通提示音，静音段维持协议需要的音频节奏。
- **功能开放**。分别判断 Live、普通听写和原音是否可用。Live 就绪时可以独立开放。Core 保留本机桌面来源检查、已有工具审批和凭据管理，远程客户端不能打开或控制设备。
- **实时画面**。Windows 可用 [Electron 的窗口和显示器列表](https://www.electronjs.org/docs/latest/api/desktop-capturer#desktopcapturergetsourcesoptions) 复用现有选择菜单。Gemini 沿用 JPEG 抽帧，GPT-Live 沿用 [WebRTC 视频协商](../web/src/lib/liveRTC.ts)。按模型和本机编解码能力开放视频，视频不可用时保留语音。一次只共享一路，不采集系统声音，不把连续画面写入聊天。

## 实施顺序与验收

| 阶段 | 交付范围 | 验收重点 |
| --- | --- | --- |
| P0 | 双向音频、权限、VAD、回声消除与降噪 | 空模型目录只提示下载 Silero。接通提示音结束后立即和半秒后分别说“你好”，首字完整。外放连续讲故事时，小布的声音不应出现在用户字幕里，真人说“停一下”能打断 |
| P1 | 通话入口、模型和声音设置、设备切换、工具、记录与诊断 | 试听不打开麦克风。切换蓝牙耳机不断线，保留手动静音。审批未通过不执行。挂断释放设备，文字小布能接上通话内容 |
| P2 | 摄像头、屏幕共享、单次拍照和截屏 | 能选择、取消、切换和停止共享。挂断或断线立即停止，重连不自动恢复共享。单次图片出现在本次通话卡片中，文字小布可按引用读图 |
| P3 | 普通语音转写和原音 | 单独接入本地语音识别。保留启动提示音，安静时不误发“嗯”，转写和原音附件分别符合原有行为 |

**验证范围**　Windows x64 与 ARM64 分别记录构建结果和实机结果，注明系统版本、音频设备、模型和视频协商结果。两款 Gemini Live 和 GPT-Live 分别覆盖外放、耳机、工具和挂断。Mac 回归原有 Live、听写和原音。

现有 [Windows 桌面冒烟测试](../electron/smoke/windows-mvp.cjs) 和 [Core 测试](https://github.com/teatak/pudding-core/blob/6cf1ae090d3ccf859840807926c2d1300474c667/internal/daemon/audio_windows_test.go) 覆盖语音不可用的现状。实施时分别验证 Live 已可用和普通输入尚未启用两种状态，保留对未支持功能的检查。
