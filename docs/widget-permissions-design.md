# 小组件运行时授权

作者用法统一见 Hub [SDK 中文参考](https://github.com/teatak/pudding-hub/blob/main/docs/widget-sdk.zh-CN.md)／[English](https://github.com/teatak/pudding-hub/blob/main/docs/widget-sdk.md)。本文保留 Desktop 的授权实现与验证依据。

日期：2026-10-26。范围：剪贴板写入与系统通知，其余能力保留现有机制。

## 产品规则

- 首次复制时询问，只有“拒绝”和“允许”。决定按小组件实例持久保存，关闭重开和应用重启后保留。
- 已安装组件没有默认授权，从“未询问”开始；不修改已有数据、草稿或连接。
- 右上角“⋯ → 权限”提供“写入剪贴板”开关。关闭即撤销；重新开启立即恢复资格。开关表达是否允许，不再重复显示“已允许／未允许”。
- 只开放写入，禁止程序读取剪贴板，不提供读取权限开关。用户主动向输入框粘贴仍属于明确输入。
- 系统通知独立授权，在“⋯ → 权限”中单独开关。授权后，仍在运行的小组件切到后台可以发送；关闭、重载或撤销时关闭该实例的未结束通知。已有剪贴板决定保留，系统通知从“未询问”开始。
- 授权使用宿主 App 内弹窗，复用 ConfirmationDialog 的焦点、主题和关闭行为；只有“拒绝／允许”。关闭或 Esc 按拒绝处理，小组件和 LLM 的页面交互接口不能自行批准。
- 首次拒绝安静关闭。已拒绝时再次点击复制，使用与错误条相同位置和紧凑样式的中性横条：“需要剪贴板权限 · 管理权限 · ×”；点击管理直接打开开关窗口。横条不悬浮遮住内容，可关闭，5 秒后消失。
- 提示依据主进程接收到的近期鼠标／键盘输入，一次输入只使用一次；没有新输入的后台重试不提示。读取拒绝仍不开放，用户可以随时在权限窗口重新允许写入。
- 不重载 guest、不停止音乐、不影响分屏共享、账号切换、五子棋参与者和通知。

## 本次不增加授权的能力

连接器读取继续使用现有插件连接、账号绑定和声明操作范围。外部写入保留现有逐次确认；文件导入导出使用系统选择／保存对话框；本地存储和播放音乐不询问。会话列表、棋手选择、通知和外部图片策略本次不改造。

未来若增加剪贴板读取、持续目录访问、摄像头／麦克风／屏幕采集、关闭页面后的后台模型调用或直接联网，再分别评估能力及授权范围。这些未来能力不预建开关，也不在本次申请。

## 当前项目与接入方式

改造前 `electron/widget-webview.cjs` 对 request/check 两类原生权限全部拒绝。小组件共用 `pudding-widget` partition 和运行地址，不能按 partition 或 URL 全局开放写入。

本次原生权限由 Desktop 主进程管理，按可信宿主登记的 itemID 查决定，按 webContents 校验调用实例。持久文件放在当前 Pudding home 的 config 中，与小组件 state/storage 分开；小组件不能编辑该记录。只存权限决定，不存账号、业务数据或剪贴板内容。Core、Hub manifest 及生成契约无需变更。

| 位置 | 责任 |
| --- | --- |
| `electron/widget-permissions.cjs` | 读取／原子保存决定、登记 guest、合并首次申请、检查生命周期、撤销 |
| `electron/main.cjs`、`preload.cjs` | 可信宿主登记与管理 IPC、复制执行及三语反馈 |
| `electron/widget-permission-prompts.cjs`、`web/src/studio/WidgetPermissionPromptDialog.tsx` | 主进程排队及校验响应归属，宿主 App 内授权弹窗；关闭、隐藏、导航后取消等待 |
| `electron/widget-webview.cjs` | request/check 同步检查具体 guest；仅允许已授权写入，读取及其他原生权限继续拒绝 |
| `electron/widget-preload.cjs` | 在作者脚本前接入旧式复制事件，避免绕过授权；固定只写接口，不暴露 Electron clipboard 对象 |
| `electron/widget-sdk.cjs` | 提供通用 `pudding.clipboard.writeText(text)`，不依赖业务小组件 |
| `electron/widget-notifications.cjs` | 通知内容边界校验、原生投递与回执、来源标识、节流、替换、撤销关闭 |
| `web/src/studio/WidgetNotificationEvents.tsx` | 点击通知回到原会话挂载或 Studio 实例，不创建另一个运行页面 |
| `web/src/studio/WidgetGuest.tsx` | 运行前由宿主登记身份，更新可见状态；关闭／导航后失效 |
| `web/src/studio/WidgetPermissionsDialog.tsx`、`StudioPane.tsx` | 独立权限弹窗和右上角菜单入口，状态开关及失败反馈 |

## 决定和执行

`prompt` 表示没有记录，`granted` 表示允许，`denied` 表示拒绝或撤销。相同 item 的页面共享决定，副本是新 item，不继承；重装新 item 也不会继承旧 ID 的授权。

首次调用可见且有效的 guest 时，由主进程将申请发送给所属的可信宿主窗口，显示 App 内弹窗。订阅时重放待处理申请，多个组件的申请依次显示；响应必须匹配窗口和当前请求 ID，过期响应无效。相同 item 的并发申请合并，保存成功后才继续；保存失败不得临时放行。隐藏、关闭、导航或撤销期间不得执行迟到复制；授权等待不占用普通 Widget 网络请求超时。收到拒绝后不自动重试。

权限管理读取实时主进程状态，修改成功才更新开关；失败就地展示。小组件不能通过 RPC 自设允许。读取始终禁止，授权只影响当前 item 的写入，不扩散到其他组件或浏览器。

## 剪贴板边界

产品权限名为 `clipboard.write`。Electron 回调使用 `clipboard-sanitized-write`，与 Web Permissions API 的 `clipboard-write` 名称不同。两类 handler 必须共用实例检查，`clipboard-read` 及同步程序读取继续拒绝。参考 [Electron Session 权限接口](https://www.electronjs.org/docs/latest/api/session#sessetpermissionrequesthandlerhandler)。

标准 SDK 的 `writeText` 通过受控 preload IPC 完成授权和文本写入。已有 `navigator.clipboard.writeText` 使用原生权限检查。Gmail 当前的 `execCommand('copy')` 也必须实际验证：未授权时在隔离 preload 中拦截复制默认动作，并在宿主完成授权后复制当时选中的文本；不能仅覆盖作者世界的 JS 函数。复制事件不得成为读取系统剪贴板的通道。

真实 Electron 验证发现，`document.open()` 会清除隔离世界的复制监听。宿主因此在作者代码运行前锁定作者世界的 `Document.prototype.open/write/writeln`，禁止替换整份文档；宿主自己的初始化仍在隔离世界完成。既有 CSP 禁止子框架，原生宿主禁止新窗口。正常 React 渲染、DOM 更新不受影响。回归覆盖直接替换文档和尝试从子框架获取原始方法两条路径。

新组件使用 `await pudding.clipboard.writeText(text)`，成功后再提示已复制；拒绝返回 `permission_denied: clipboard.write`。该接口仅支持文本，单次上限 256 KiB，不提供读取方法。

首次复制不能因浏览器用户激活状态在弹窗等待中耗尽而失败。首次拒绝按正常取消处理，不显示错误通知或红色运行错误栏。SDK Promise 仍返回拒绝结果；运行时只过滤剪贴板写入拒绝，焦点丢失、保存失败和其他实际异常仍照常报告。旧式同步 API 无法表达异步授权结果；新组件使用 Promise 接口获得准确结果。

保持 sandbox、contextIsolation 和现有网络限制，不为复制开放任意 IPC、Node 或文件权限。持续保存的写权限仍受有效页面和可见性约束。

## 系统通知

产品权限名为 `notifications.show`，与 `clipboard.write` 独立保存。权限弹窗只在组件可见时申请；已授权的后台实例允许发送。未授权的后台发送返回 `permission_required`，不跨页面强行弹窗。拒绝返回结构化结果，不触发运行错误栏；用户再次操作时沿用顶部中性权限提示条。

系统通知的公开方法、输入限制、返回码、能力检测和完整用例统一维护在 [Hub 系统通知参考](https://github.com/teatak/pudding-hub/blob/main/docs/widget-sdk.zh-CN.md#系统通知)／[English](https://github.com/teatak/pudding-hub/blob/main/docs/widget-sdk.md#system-notifications)。

Desktop 通过隔离 preload 把请求交给主进程，按可信 guest 查找 item、会话和授权；不接受脚本自行指定来源。原生通知添加来源名称，投递回执与对象引用由 widget-notifications 模块持有。相同 tag 的替换、节流、关闭／重载撤销和待投递取消均在主进程执行。点击回到原有挂载，系统通知不会触发模型调度。

错误栏提供关闭按钮，收起本条错误并继续使用组件；组件不重载。不同的新错误仍会出现，详情展开、滚动和复制保持可用。

## 验收

- 单测：允许／拒绝持久化、保存失败不放行、并发申请、跨 item 隔离、撤销与关闭取消、只写权限映射。
- 真实 Electron：SDK、异步浏览器 API、`execCommand` 和复制事件；读取始终拒绝；首次允许、拒绝、重开、撤销及重新开启。
- UI：右上角入口，简中／繁中／英文，明暗主题，切换焦点不重载；错误短且不撑坏布局。
- 使用临时 home 和独立实例保护正在运行的 desktop-dev-local；剪贴板验证前保存用户内容，完成后恢复。
- 不为本次改动运行无关模型对局或发送邮件；五子棋通知和插件执行链不修改。

## 本次验证结果

- 类型检查及构建通过，相关 Electron 单测 46 项、Web 回归 10 项通过，覆盖授权窗口归属、排队与取消、拒绝静默、用户操作提示、错误栏关闭及新错误恢复显示。
- 隔离的源码 Electron 实例通过 11 项流程检查，验证 SDK／浏览器异步／旧式复制、程序读取拒绝、允许与拒绝持久化、撤销与重新允许、跨实例隔离、文档替换拦截、刷新后保留授权；另验证首次浏览器复制授权后继续完成、权限横条位置、SDK 和浏览器复制按钮被拦后的恢复链路。
- 权限管理界面验证简中、繁中、英文与明暗主题；操作前后保持同一 guest。自动化实际点击 App 内授权按钮，实际写入系统剪贴板并在结束后恢复原内容。
- 不改 Core、Hub manifest 或生成契约，不影响正在运行的 desktop-dev-local。

系统通知新增验证：相关 Electron 单测 60 项、Web 回归 10 项通过，类型检查及构建通过。源码 Electron 的 5 项系统通知流程收到真实系统投递回执，覆盖独立授权、后台发送、点击返回、节流与撤销，并验证三语明暗界面；11 项剪贴板流程回归通过。单测另覆盖旧记录保留、关闭与待投递取消、内容校验、tag 隔离和原生失败结果。
