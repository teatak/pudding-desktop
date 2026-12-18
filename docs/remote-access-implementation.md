# 远程访问实施报告 / Remote access implementation report

2026-10-06 · 来源分支 `codex/lan-direct-http` · 尚未发布 / Not released.

本次实现按用户要求采用免证书局域网 HTTP 直连与自部署 relay 中继，两入口可同时启用。手机使用共享浏览器页面；会话、附件、审批和设备授权仍由电脑上的 core 维护。桌面执行端支持 macOS 和 Windows。

The first implementation provides certificate-free LAN HTTP access and a self-hosted relay, independently or together. Phones use a shared browser build. The computer's core remains the authority for conversations, attachments, approvals and device grants. The desktop host supports macOS and Windows.

## 仓库与交付 / Repositories and deliverables

| 仓库 / Repository | 实现 / Implementation |
| --- | --- |
| pudding-core | 稳定桌面 ID、五分钟一次性授权码、前置授权、绑定入口与 origin 的 30 天授权、撤销、迁移和生成契约。Stable desktop identity, one-use authorization codes, desktop pre-authorization, bound grants, revocation and migrations. [Initial PR](https://github.com/teatak/pudding-core/pull/18), [direct authorization PR](https://github.com/teatak/pudding-core/pull/19) |
| pudding-desktop | 共享 HTTP 局域网／HTTPS 中继网关、出站 WSS、双入口设置、本机加密凭据、二维码及共享会话浏览器入口。Shared gateway, outbound tunnel, entry settings, encrypted credentials, QR pairing and browser conversations. |
| pudding-relay | 独立 Go 服务、有界反向隧道、中英文 admin、摘要登记与撤销、Docker／Compose。Standalone Go relay, bounded streams, bilingual admin, digest registry and Docker. [Implementation PR](https://github.com/teatak/pudding-relay/pull/1), [setup guide PR](https://github.com/teatak/pudding-relay/pull/2) |

先前 HTTPS 基线的 [core.lock.json](../core.lock.json) 锁定 `d1ca5c81a78f2ee728b932009ad9e3b97c146038`（protocol 14、schema 31），契约生成文件不提交。relay 已验证修订为 `59614678d7bcee80280cfc28a4e2fcfe8c5d5ed8`。先合入 core，再合入依赖它的 desktop；relay 使用协议 v1 和匹配的浏览器产物。

The prior HTTPS baseline pins the core revision above and regenerates contracts without committing generated files. Merge core before its dependent desktop change. Relay uses tunnel protocol v1 and matching browser assets.

## 先前 HTTPS 版本已执行验证 / Prior HTTPS implementation checks

| 范围 / Scope | 结果 / Result |
| --- | --- |
| Core | macOS 全量 Go 测试、schema 发布契约和专项 race 通过；Windows x64 SQLite／API 测试及 daemon 构建通过。Migration preservation, rollback, restart and concurrent one-use claims passed. |
| Web | macOS、Windows 各 312 项测试通过；桌面和浏览器两个入口的 TypeScript／Vite 构建通过。312 tests and both builds passed on each OS. |
| Electron | macOS 最新 374／374 通过；Windows 初版全量 364 通过、9 项平台 skip，最新网关／策略／存储专项 23／23 通过。Full macOS suite and actual Windows suite/focused checks passed. |
| macOS 真实界面 / Source UI | 当前源码 Electron、真实 preload/core、375px 浏览器入口 10 项通过，包括设置、配对确认、加密凭据、新会话、流式历史、长粘贴附件、搜索、问题答复、生产资源和退出撤销。10 checks passed using the source Electron application and a 375px browser viewport. |
| Windows 真实界面 / Source UI | 同一最终脚本 10 项全部通过，包含严格 375px、DPAPI、配对确认、已有项目绑定、流式历史、长粘贴、搜索、问答、生产资源、附件隔离及退出撤销；renderer/CSP 错误均为空。The same final script passed all 10 checks on Windows, with no renderer or CSP errors. |
| 三仓联调 / Three-repository integration | macOS 与 Windows 最新真实 core／relay／Node 网关均通过：受信任 HTTPS/WSS、两入口配对、附件与隔离响应头、编码冒号问题答复及幂等重试、SSE/cancel/续传、撤销、relay 故障后 LAN 可用，进程正常退出。Both OSes passed the latest integration, including encoded question IDs, one canonical answer after retries and attachment isolation headers. |
| Relay／Docker | format、vet、race、构建通过；实际 Docker 构建、非 root 运行、登记持久化和重启通过。标准心跳的自动 Pong 与静默连接超时通过。Build, race checks, Docker persistence and heartbeat behavior passed. |

Windows 验证在 VMware Windows 11 ARM64 的 x64 工具链与真实桌面会话执行，包含实际 DPAPI 跨进程重启解密，不只做交叉编译。两平台最终界面脚本提交为 `7f49131`：等待控件与异步选项就绪，每次 renderer 加载后统一设定 CSS 视口，避免依赖系统 DPI 取整。测试使用临时 home、用户配置目录、端口和证书；不连接已安装发布版，也不修改系统证书信任、防火墙或 OAuth 注册。

Windows checks run inside the VMware Windows 11 VM with x64 tooling and an interactive desktop, including actual DPAPI persistence across processes. Both OSes ran the final GUI script at `7f49131`, waiting for controls/options and setting the CSS viewport after each renderer load. Tests isolate their homes, profiles, ports and TLS certificates; they do not use the installed release or alter system trust, firewall settings or OAuth registrations.

问答测试在一次真实 mock turn 完成后，仅向临时 canonical 数据库种入过期问题，随后使用真实 API 读取、答复与重复请求，并检查只保留一条答案。它验证协议和恢复路径，没有声称测试真实模型主动调用工具的完整链路。375px Electron 浏览器视口也不等同于 iOS／Android 真机。

Question tests seed an expired question only in a disposable canonical database after a real mock turn, then read, answer and retry through the real API with one canonical answer. This validates transport and recovery, not a live model's complete tool invocation. A 375px Electron viewport is not an iOS/Android device test.

## 联调中修复的问题 / Defects fixed during integration

- 网关设备授权 SSE 监听关闭时，仅 abort fetch 不能保证响应 reader 退出：显式取消 reader，真实三仓进程可正常退出。Canceling the authorization watch reader resolves the reproduced shutdown hang.
- 合法取消后的迟到隧道帧曾关闭整条连接：退役流的有界迟到帧不再影响其他流，保留活动流顺序检查。Late frames from retired streams no longer close unrelated streams.
- 网关曾遗漏附件的 CSP／nosniff：真实 active HTML 修复前能执行标记脚本，修复后保留 core sandbox、脚本不执行且仍能下载。Attachment isolation headers now survive forwarding; the browser regression proves scripts are blocked while downloads work.
- relay 曾拒绝 `%3A` 问答 ID：保留合法转义路径，真实 GET／POST 和重复答复通过；编码分隔符、双重编码及目录穿越仍拒绝。Encoded canonical question IDs now work while dangerous paths remain rejected.

## 发布前未完成 / Remaining release checks

1. 公网服务器与蜂窝网络：家庭 NAT 后的电脑、真实手机发送／流式／取消／附件与断线恢复。A public relay and cellular access from a real phone to a computer behind NAT.
2. iOS Safari、Android Chrome：键盘、触摸、文件选择、下载和后台恢复。Real-device browser interactions.
3. 真实模型问题与审批交互、系统权限等待及工具执行边界。Live provider questions/approvals and native permission behavior.
4. 并发 SSE、慢速客户端及附件混合负载的容量报告。Capacity measurements for concurrent streams, slow clients and attachments.
5. 正式桌面版本、匹配资源包与 relay 镜像发布。本次没有部署公网服务或发布版本。Release the desktop, matching browser assets and relay image; no public service or product release was performed here.

使用说明：[简体中文](remote-access.zh-CN.md) / [English](remote-access.md)。产品范围：[设计文档](remote-access-and-relay-design.md)。

## LAN HTTP 差异 / LAN HTTP change

2026-10-06：本轮 core 锁定 `d70e4677f21a1e004b6e56e7a6f8bf082983e0f9`，protocol 14／schema 31 不变。局域网配置仅保留 IPv4／端口，删除访问域名、证书、私钥配置；中继维持 HTTPS／WSS。HTTP cookie 保留 HttpOnly／SameSite，不加 Secure。真实非 loopback HTTP 页面已证明 `isSecureContext=false`、`crypto.randomUUID` 与异步 Clipboard API 缺失，`crypto.getRandomValues` 与浏览器复制命令可用。对话重试复用既有 ID helper，消息／工具／代码复制共用支持 HTTP 的复制 helper；未开放 Studio／原生能力。macOS Web 315／315 通过，TypeScript 与桌面／远程双构建通过；真实非 loopback HTTP Source GUI 14 项通过，包含实际复制、cancel、失败历史重试渲染、桌面撤销后重配对、生产资源与 active HTML 隔离，renderer／CSP 错误均为空。CookieJar 实测证明旧同名 Secure cookie 阻止 HTTP 覆盖；cookie 名现包含 mode，两入口同 host 也保持独立。最新版 Electron 全量 375／375、真实 LAN HTTP＋relay HTTPS／WSS 三仓联调通过；Windows Node 专项 45／45 与 core 专项通过。此阶段的 Windows 完整 GUI、真实手机与公网尚待验收；Windows 后续结果见下方共享 UI 记录。

This change pins core `d70e4677f21a1e004b6e56e7a6f8bf082983e0f9`; protocol 14 and schema 31 remain unchanged. LAN configuration now contains only a local IPv4 address and port. Relay remains HTTPS/WSS. Non-loopback HTTP is not a secure context: the UUID and async clipboard APIs are unavailable, while browser randomness and the copy command work. Retry and transcript copy share the existing business components. macOS passed 315 Web tests, both builds and all 14 real non-loopback HTTP GUI checks, including copy, cancellation, failed-history retry rendering, desktop revoke/re-pair and production attachment isolation. CookieJar tests proved Secure-name collisions and independent mode-specific cookies. The latest Electron suite passed 375 checks, real mixed LAN HTTP/relay HTTPS integration passed, and Windows passed 45 Node focused checks plus the core focused suite. At this stage, Windows HTTP GUI, real-phone and public-network acceptance were pending; see the shared-UI section below for the later Windows result.

## 二维码前置授权差异 / QR pre-authorization change

当前用户流程简化为：电脑阅读范围并“生成授权二维码”即预先授权；手机扫码点“连接”，不输入名称、无后续批准、无 poll。设备名称自动使用本地化通用名称，core.createdAt 用于区分，桌面保留设备列表与“取消配对”，取消仍不取消任务。当前 core 锁定 `a75bf2b356cebb2047434fb39d73c22cd2c1118a`，Core protocol 15／schema 32，浏览器 `/remote/config` protocol 2；隧道 wire protocol 1 不变。旧 approve／deny／poll 路径和 UI 均删除，不保留兼容层。本轮 macOS 真实非 loopback HTTP 375px Source GUI 14 项通过；明确只发一次兑换 POST，没有设备名输入、批准 IPC 或轮询，兑换后 canonical 授权码列表为空，取消设备／重新配对及退出通过。Web 专项 13／13，当前 workspace 全量 320／320 与双构建通过；全量含并行任务测试，不将其代码纳入本 PR。父任务新 direct-code 三仓联调、Electron 375／375、Windows Node 45／45 与 Go schema32／迁移均通过。此阶段的新流程 Windows 完整 GUI、真实手机及公网尚待验收；Windows 后续结果见下方共享 UI 记录，先前表格仅代表历史流程。

Generating the desktop authorization QR now grants access in advance. The phone only taps Connect; it does not enter a name, wait for approval or poll. Device entries use a generic localized name and canonical pairing time. Cancel pairing revokes access without cancelling tasks. Core API protocol 15/schema 32 and browser protocol 2 apply; tunnel wire protocol remains 1. The old approval/poll flow is removed. The new flow passed 14 real non-loopback HTTP GUI checks at 375px, 13 focused Web tests and both builds. The current workspace passed all 320 tests, including separate concurrent work not included in this PR. Direct-code integration across all three repositories, 375 Electron tests, 45 Windows Node focused checks and Windows schema32/migration checks passed. At this stage, Windows GUI for this flow, real phones and public networks were pending; see the shared-UI section below for the later Windows result.


## 共用 Desktop / Browser UI / Shared Desktop and browser UI

2026-10-06：浏览器入口已改为配对、cookie 鉴权与连接恢复层，鉴权成功后挂载同一个 App、SessionRail、ChatPane、DraftConversation 和 Conversation。删除了 Remote 独立会话栏、新建弹窗和聊天布局。桌面原生运行时按能力挂载；浏览器不读取 provider 配置，而使用安全模型目录。新建会话沿用共享草稿、已有项目导航和首条发送流程，明确拒绝时保留草稿和已创建的 canonical 会话，不发未授权 DELETE。

The browser entry now handles pairing, cookie authentication and recovery, then mounts the same App, SessionRail, ChatPane, DraftConversation and Conversation. Its duplicate rail, new-session dialog and chat layout are removed. Native runtimes mount only on desktop; browser model selection uses safe metadata. Shared drafts support existing projects and first-message creation. Explicitly rejected remote submissions preserve the draft and canonical session without unauthorized deletion.

子会话用明确 ID 读取，不能以根会话列表缺项判定失效；每次进入未列出的子会话重新确认资源，404 后不得继续渲染旧缓存。SSE 同步已有详情与列表缓存的标题。浏览器保留可见子任务订阅；根会话列表每 10 秒刷新，不额外为所有后台根会话建立流。配对失效清理草稿、附件预览和实时 overlay。

Child sessions are resolved by explicit ID and revalidated on entry, even when absent from the root rail. A confirmed 404 discards cached presentation. SSE updates existing detail and list caches consistently. Visible child subscriptions are retained; remote root lists refresh every ten seconds without subscribing to every background root. Authentication expiry clears drafts, preview URLs and realtime overlays.

共享 UI 初次联调（含工作区并行任务，合并候选结果见文末） / Initial shared-UI validation, including concurrent workspace changes; see final candidate results below:

- macOS 与 Windows 各通过 Web 339/339、桌面与远程双构建。Both operating systems passed 339/339 Web tests and both builds.
- macOS 真实非 loopback HTTP 浏览器 22/22：共享组件、375/1440px、草稿与 DOM 保留、项目首条发送、搜索、标题同步、子会话、已缓存子会话被删除、授权/撤销、附件、取消、问答及生产 CSP。Real browser checks passed, including child cache deletion and production assets.
- macOS 223 条、Windows 244 条业务请求均符合原远程白名单；配对前业务请求、越权请求、renderer errors、CSP errors 均为空。All 223 macOS and 244 Windows audited business requests matched the existing allowlist; neither run reported pre-pairing business requests or renderer/CSP errors.
- 桌面导航 7/7 及独立模型选择真实 GUI 回归通过。Desktop navigation 7/7 and model-picker GUI regression passed.
- Windows 共享 UI 真实界面检查 22/22 通过，含局域网 HTTP、宽窄视口、子会话删除、取消、重新配对、生产资源、附件隔离和退出。Windows passed all 22 shared-UI checks, including LAN HTTP, both viewport sizes, child deletion, cancellation, re-pairing, production assets, attachment isolation and logout.
- 375/1440px 为 Electron Chromium 的 CSS 视口；两平台均非真实触摸设备，`pointer: coarse` 为 false。iOS/Android 真机和公网蜂窝网络仍未验证。These CSS viewports are exercised in Electron Chromium, not on touch devices; real phones and public cellular access remain unverified.

报告保存在被 Git 忽略的 `dist/unified-remote-ui-20261006/`。测试含当前工作区的并行改动；验收快照仅供隔离 VM 测试，不是产品合并提交。Reports are under the ignored directory above. Validation includes concurrent workspace changes; temporary VM snapshot commits must not be merged as product commits.

## 整条功能栏的接口评估 / Full navigation capability assessment

以下为此前的五入口评估记录；本轮实现和验收状态见文末“共享功能补齐”。

The following records the earlier five-entry assessment. Current implementation and validation are in “Shared functionality” below.

| 入口 / Entry | 建议开放 / Proposed browser operations | 必须先处理 / Prerequisites |
| --- | --- | --- |
| 会话 / Conversations | 当前聊天能力；后续补重命名、归档等管理。Current chat features; then rename/archive management. | PATCH 字段白名单，保留明确 session scope。Explicit allowed fields and session scope. |
| 画布 / Studio | 文档、表格的浏览、编辑、历史、附件和导出；Widget 另补浏览器运行时。Document/table viewing, editing, revisions, assets and export; add a browser Widget runtime. | Studio REST 按 item 归属开放，复用 revision 冲突校验；AI 选模改用安全目录，图片用 cookie，下载改浏览器保存。Widget 当前依赖 Electron 编译、webview 和自定义协议，不能只显示入口。Item-scoped routes, safe model metadata, cookie assets and browser downloads; Widget compilation and sandbox execution require additional work. |
| 定时任务 / Scheduled tasks | 查看、创建、编辑、暂停、删除、手动运行、执行记录。List/create/edit/pause/delete/run and inspect runs. | 开放精确 CRUD/runs 路径，保留 revision/requestID；浏览器离线后任务继续在电脑执行。适配安全模型目录和 HTTP ID helper。Exact routes, existing revision/idempotency, safe model catalog and HTTP-compatible IDs. |
| 项目 / Projects | 已有项目和项目会话；已授权目录内的文件操作再独立接入。Existing projects/conversations; separately expose file operations inside authorized roots. | 不允许以通用 PATCH 修改 rootDirs/approvalMode；新增目录授权和 Git 写操作单独设计。Do not expose arbitrary root/approval changes through generic PATCH; directory authorization and Git writes need explicit policy. |
| 应用 / Apps | 应用目录、已安装状态、连接状态和安全的使用入口。Catalog, installed/connection metadata and safe usage. | 先做脱敏 DTO；原详情含 token/password，MCP 配置含原始 env/headers。插件安装、凭据写入、OAuth 和电脑进程启动分别评估。Redact metadata before exposure; installation, credentials, OAuth and process launch are separate operations. |

实施时拆开“页面可见、业务读写、原生能力”，不能把 `configuration` 或 `workspace` 整体置为 true。应用外部目录须明确可信来源及 CSP；不能为加载目录任意放开外连。底部全局设置、密钥读取和桌面更新不包含在这次五入口范围内。

Separate navigation visibility, business operations and native capabilities instead of enabling the broad configuration/workspace flags. Define trusted app-catalog access and CSP explicitly. Global settings, secret retrieval and desktop updates are outside the five-entry scope.

配对按设备授权，网关新开放的功能也适用于已配对设备。开放新功能时应同步更新配对说明。本次升级保留有效的设备配对和未过期的授权码。

Grants apply to devices. New operations allowed by the gateway are also available to paired devices. Update the pairing instructions when adding an operation. This upgrade preserves valid device pairings and unexpired pairing codes.

在普通会话的模型选择器中，已配对的浏览器可以使用这台电脑上的 Codex 和所有已启用的 ACP Agent（含 Antigravity）。手机和桌面都可以在 Codex 列表顶部查看或切换当前账号，选择对这台电脑和所有配对设备生效。新增登录和解除授权在桌面端完成。

Paired browsers can select Codex and all enabled ACP agents, including Antigravity, in regular conversations. The Codex model list shows the current account and lets either client select an existing authorized account for this computer and all paired devices. Adding or signing out of accounts takes place on the desktop.

通用 ACP 沿用设备配对授权和原到期时间。`GET /remote/models` 返回已启用的通用 ACP Agent 的标识和显示名。浏览器按需通过 `GET /api/remote/models/acp` 和 `GET /api/remote/quota/acp` 查询模型和可用额度。电脑端根据已启用的本地配置启动 Agent。

ACP uses the existing device pairing and expiry date. `GET /remote/models` lists only the IDs and display names of enabled generic ACP agents. Paired browsers request models and available quotas on demand through `GET /api/remote/models/acp` and `GET /api/remote/quota/acp`. The desktop launches agents using enabled local profiles.

接口落点（均为 daemon 路径；浏览器经 `/d/{desktopID}/api` 转发）如下。这里只记录评估结果，没有修改网关白名单。

The assessed API surface below uses daemon paths; browsers forward through `/d/{desktopID}/api`. This is an inventory, not a gateway permission change.

| 入口 / Entry | 已有接口 / Existing interfaces | 开放方式 / Exposure boundary |
| --- | --- | --- |
| 会话 / Conversations | `PATCH /sessions/{id}`; `POST /sessions/{id}/archive` | 仅允许明确的管理字段与动作；不因重命名开放整个 PATCH。Allow named fields/actions instead of unrestricted PATCH. |
| 画布 / Studio | `/studio/items`, `/studio/items/{id}`；后者的 `content`、`revisions`、`operations`、`assets` 子路径 / its subpaths | 精确区分读取、内容写入和资源管理；item 创建也包含 Widget，需校验类型。Separate reads, content writes and resource management; validate item types, including Widget creation. |
| 定时任务 / Scheduled tasks | `GET/POST /scheduled-tasks`; `GET/PATCH/DELETE /scheduled-tasks/{id}`; `GET/POST /scheduled-tasks/{id}/runs` | 沿用 revision/requestID，模型信息不走 `/providers`。Retain revision/requestID and use safe model metadata. |
| 项目 / Projects | 已开放 `GET /projects`、`GET /projects/{id}`；CRUD/merge 已有但未转发。Read routes are already allowed; CRUD/merge exist but are not forwarded. | 项目元数据、主机目录授权、文件读写、Git 操作分别界定。Define metadata, host-directory authorization, file access and Git operations separately. |
| 应用 / Apps | `/plugins`, `/plugin-connections`, `/plugin-connections/{id}`, `/plugins/{id}/mcp-config` | 连接列表已有安全摘要；详情和 MCP 配置不能直接开放，需去掉 token/password/env/headers 中的秘密。Connection lists have safe summaries; redact secrets from detail/configuration responses before exposure. |

后续验收应覆盖：五入口实际页面及返回导航、宽窄视口、HTTP 下创建/编辑/下载、各项拒绝权限、旧配对授权升级，以及每个平台的真实界面回归。入口只在对应页面和授权范围可用时开放。

Acceptance must cover all five working pages and back navigation, wide/narrow layouts, creation/editing/downloads over HTTP, denied operations, existing-grant upgrades and real UI regression on each desktop platform. Enable each entry together with its usable page and authorized operations.

关键依据 / Key references: [gateway allowlist](../electron/remote-access-policy.cjs), [shared capability definitions](../web/src/lib/clientCapabilities.tsx), [Studio client](../web/src/studio/client.ts), [Widget runtime](../web/src/studio/WidgetGuest.tsx). Core audit references: `internal/plugin/types.go` connection detail includes secrets; `internal/api/server.go` route registration; `internal/api/project_files.go` canonical root/path constraints. This assessment made no gateway or core permission changes.


## 设置页优化与合并验收 / Settings refinement and merge verification

设置页将每种入口的开关、连接状态、地址和配对按钮合并到同一卡片；中继配置提供 Docker 部署指南、`/admin` 登记、桌面 ID 复制和凭据接入三步说明。局域网地址默认取当前可用 IPv4、优先私有地址，保留用户已保存的选择；不自动变更已有入口的 origin。未保存时不能生成配对码，放弃修改恢复 canonical 设置。授权二维码集中在弹窗，可复制链接、取消授权码；已配对设备继续可见并可撤销。远程访问使用独立的电脑／设备图标，中英文同步更新。

Each connection card now combines its toggle, canonical status, URL and pairing action. Relay setup explains Docker deployment, `/admin` registration, Desktop ID copying and credential entry. LAN defaults to an available IPv4, preferring private addresses, while retaining explicit saved selections and existing origins. Unsaved changes disable pairing; discard restores canonical settings. A dialog shows the QR, link and code cancellation. Paired browsers remain visible and revocable. The remote-access icon and Chinese/English copy are updated.

只读会话标题原来是 32px 高、24px 行高的普通 span，文本顶端没有垂直居中。现在与可编辑标题一样由 flex 居中内层文本；真实 375/1440px 视口检查文本行中心，不用像素偏移补偿。

The read-only session title previously placed a 24px line at the top of a 32px span. It now centers the inner text with flex, matching the editable title. Real 375/1440px checks compare the text line center to the toolbar center.

合并候选排除了独立的问答通知 WIP；此前工作区的 339 项测试不能代替候选验收。旧候选的 Windows GUI 总 180s 截止曾在取消成功、失败历史 fixture 已写入后耗尽；该轮不算完整通过。现完整场景增加设置交互与截图，并将总预算改为 360s，单项就绪条件仍保持 20s，真实点击、canonical 状态和请求权限断言均保留。

The merge candidate excludes unrelated question-notification WIP, so the earlier 339-test workspace is not used as its acceptance evidence. An earlier Windows GUI run exhausted its global 180s budget after cancellation had succeeded and the failed-history fixture was seeded; that run was incomplete. The complete scenario now includes settings interactions/screenshots and has a 360s global budget, retaining 20s per-condition deadlines and actual-click, canonical-state and request-authorization assertions.


最终结果 / Final results (product change `b6ab26e`, GUI harness `08876ba`):

| 检查 / Check | macOS | Windows VM x64 |
| --- | --- | --- |
| Web | 331/331 | 331 项断言通过；初次命令报告 Widget 文件退出失败，隔离复验 2/2。331 assertions passed; initial command reported a Widget file-exit failure, followed by 2/2 isolated passes. |
| Electron | 377/377 | 368 passed, 9 platform skips |
| Desktop + Remote build | Passed | Passed |
| Source + production GUI | 24/24 | 24/24 |
| Renderer / CSP / disallowed requests | Empty | Empty |
| 375/1440px title line centering | Passed | Passed |

Windows 的 Widget 文件退出问题已记录于 [Windows 构建指南](desktop-build.md)；保留首次失败和复验日志，不将首次全量命令记为成功。截图辅助另修正了对所有有限动画 `finished` Promise 的无界等待：先聚焦待截图窗口，再检查当前弹窗可见性，避免被遮挡窗口的动画时间线阻塞正常流程及失败报告。修正后的同一脚本在两平台均完成 24 项。

The Windows Widget file-exit issue is already documented in the VM guide; the initial failure and isolated rerun logs are retained, and the initial full command is not reported as successful. Screenshot capture no longer waits indefinitely for every finite animation's `finished` promise. It focuses the target window and checks dialog visibility, so a covered window cannot block the normal capture or failure reporting. The same corrected script completed all 24 checks on both platforms.

本地证据 / Local evidence: `dist/remote-settings-20261006/macos-verified/result.json`, `dist/remote-settings-20261006/windows/gui/result.json`, corresponding screenshots and test/build logs. Secret scan (907 tracked files) and `git diff --check` passed. The final documentation and removal of unused checkbox labels do not change runtime behavior.

配套 [core PR #19](https://github.com/teatak/pudding-core/pull/19) 与 [relay 引导 PR #2](https://github.com/teatak/pudding-relay/pull/2) 已合入各自 main；桌面锁定的 `a75bf2b` 已包含于 core main。本轮未发布安装包、部署公网服务或扩展其余四个导航入口的远程权限。

Core PR #19 and relay guide PR #2 are merged into their main branches; pinned core `a75bf2b` is contained in core main. This work does not publish installers, deploy a public relay or expand remote permissions for the other four navigation entries.


## 共享功能补齐 / Shared functionality (2026-10-06)

本轮候选锁定 core `1571c7bacc4aa7f9e2dd7b9e75329d0ef0f2011e`：API protocol 16，schema 32 不变；浏览器 protocol 3，隧道 wire protocol 1 不变。core `/remote/models` 返回模型能力、品牌、协议和允许的推理枚举，剔除 endpoint、headers、密钥和任意 provider options。Desktop 与 Remote 同一目录适配模型选择；只在浏览器内保留公开模型配置。

This candidate pins core above: API protocol 16, unchanged schema 32, browser protocol 3 and unchanged tunnel wire protocol 1. Safe model metadata contains capabilities and allowed reasoning defaults without provider endpoints, credentials, headers or arbitrary options. Both entries use the same model-selection components.

五入口、共享 URL 搜索字段及右侧工作区已开放，按操作隔离原生能力。协作卡片使用共同的 child workspace 标签，不再另行导航根会话；已完成子任务不额外持有 SSE，当前显示的子会话自己续传。文档／表格与文件保存仍由 core 权威接口和 revision 冲突检查负责。普通 HTTP 使用现有 ID／复制工具；图片走 cookie，导出走浏览器下载。应用只返回公开介绍和连接摘要，不读取配置。Widget 提供已保存源码查看，原生编译／运行、Git 写操作、系统终端、根目录管理和全局设置保持桌面能力。完整矩阵见中英文使用说明。

All five entries, shared URL fields and the right workspace are available with operation-level native boundaries. Child clicks open a shared workspace tab, preserving the parent. Completed children consume no extra SSE connections. Document/table/file writes retain canonical core revision checks. HTTP paths share existing ID/copy helpers, cookie images and browser downloads. Apps expose summaries only. Widget source is readable; native runtime, Git mutations, system terminal, root management and global settings remain desktop operations.

授权扩大前先撤销旧 canonical 设备与未用配对码，再保存浏览器协议版本，监听仅在此步骤完成后开启。此过程只执行一次，之后保存设置保留版本和加密中继凭据。授权二维码说明同步中文、繁中和英文。过期／退出清理 Studio 自动保存定时器、草稿、附件与实时 overlay；没有新增后端 focus、全局 submit 或 WebSocket 业务路径。

Old canonical device grants and unused codes are revoked before listeners open and the browser policy version is persisted. Subsequent settings writes preserve both policy version and encrypted relay credentials. QR scope text is localized. Expiry/sign-out clears Studio autosave timers, drafts, attachments and live overlays. No backend focus or global submit/event path was added.

2026-10-07 最终验收（本轮代码尚未发布）：

| 检查 / Check | macOS | Windows VM（x64 运行于 Windows 11 ARM64） |
| --- | --- | --- |
| Core | 全量 `make test` 通过 / full suite passed | 锁定版本构建及 Remote API 专项通过 / locked build and remote API tests passed |
| Web | 341/341 | 341/341 |
| Electron | 381/381；授权／存储专项 33/33 | 372 passed，9 平台跳过 / platform skips |
| Desktop / Remote build | 双构建通过 / both passed | 双构建通过 / both passed |
| 非 loopback HTTP GUI | 29/29 | 29/29 |
| 原生桌面导航 / Native navigation | 7/7 | Remote 场景含 Windows 原生 Settings 与 preload / included in Remote acceptance |
| 审计业务请求 / Audited requests | 474 | 523 |

两平台均无配对前业务请求、越权请求、renderer errors 或 CSP errors；所有操作均记录可信原生鼠标按下和坐标映射。覆盖 375/1440px、顶部三个导航按钮左移、模型 PATCH 的 canonical 保存、39 个已完成子任务无额外 SSE、协作右侧子会话、任务创建/编辑/立即执行、文档/表格保存、授权目录文件编辑、取消/重试、问答、附件、撤销重配对、生产资源、HTML 隔离及退出。LAN HTTP＋真实 relay HTTPS/WSS 联调另验证安全模型目录、字段受限 PATCH 和 Studio 写入穿过中继。

Both platforms reported zero pre-pairing or unauthorized business requests and zero renderer/CSP errors. Trusted native presses and coordinate mapping are audited. Coverage includes responsive navigation, canonical model writes, 39 completed children without extra streams, child workspace, task creation/editing/manual execution, document/table/file writes, cancellation/retry, questions, attachments, revoke/re-pair, production assets, active-HTML isolation and sign-out. Real LAN/relay integration also verifies safe models, scoped PATCH and Studio writes over WSS.

Windows 初次启动未产生完整报告，不计通过；随后界面验收发现测试重复 focus 会关闭已打开菜单，动画状态在被覆盖窗口也可能不结束。测试改为保持已有焦点、检查实际按钮命中几何和可信 pointerdown；不重复点击、不放宽业务断言或安全策略。最终完整运行退出码 0。Windows 退出阶段有一次被拒绝的 IPC 状态读取日志，保留 trusted-renderer 校验。原始仓库与用户已运行应用不参与测试。

The initial Windows launch was incomplete. Later failed attempts exposed test focus/animation assumptions: repeated focus dismisses open menus, and covered-window animation state can stall. Acceptance now preserves focus and audits stable hit geometry/trusted pointerdown without retrying actions or weakening business/security assertions. The final complete run exited 0. A teardown IPC status read was rejected by the existing trusted-renderer guard; that guard remains intact. Original repositories and user applications are preserved.

结果保存在 Git 忽略的 `dist/remote-workspace-20261006/`，含两平台报告、截图及构建／测试日志。Desktop PR #9 依赖 core [PR #20](https://github.com/teatak/pudding-core/pull/20)，尚未合并 main。Widget 原生运行、Git 写操作、配置管理仍为桌面能力；真机 iPhone、公网蜂窝和容量测量未验收。

Evidence is under the ignored directory above. Desktop PR #9 depends on core PR #20; neither is merged to main. Native Widget runtime, Git mutations and configuration management remain desktop operations. Real iPhone, public cellular and load acceptance remain pending.


### 浏览器导航边距微调 / Browser navigation inset (2026-10-07)

按用户最新要求保留“侧栏、后退、前进”顺序，浏览器左侧留白从 16px 缩至 8px；仅调整 Remote 样式，桌面布局保持原有规则。Web 341/341、双构建与 Mac 375/1440px 导航专项通过，实测侧栏开合、前进/后退及标题避让。专项报告：`dist/remote-nav-tweak-20261007/`。本次未重复 Windows GUI；此前两平台完整验收结果见上表。

The browser retains sidebar/back/forward order and reduces its left inset from 16px to 8px. Desktop styles are unchanged. All 341 Web tests, both builds and focused Mac navigation acceptance at 375/1440px passed, including real sidebar/history actions and title clearance. Windows GUI was not repeated for this CSS-only adjustment; prior complete results remain recorded above.


### Windows / Remote 导航中心线 / Navigation centre line (2026-10-07)

Windows 顶部导航调整为“侧栏、后退、前进”。Windows 和 Remote 都按功能图标栏宽度、导航按钮宽度计算左侧留白，使侧栏图标与下方五个功能图标共用中心线；不改变 macOS 原生布局。Remote 的上一条 8px 固定边距由这一计算规则替代。

Windows navigation now uses sidebar/back/forward order. Windows and Remote derive the leading inset from the activity rail and control widths, aligning the sidebar glyph with all five activity icons. Native macOS layout is unchanged. This calculated rule supersedes the browser's earlier fixed 8px inset.

验证：Mac Web 341/341 与双构建、Remote 导航专项 15/15 通过；真实 Windows VM 的锁定 core 构建、双界面构建、shell 专项和原生 windows-chrome GUI 7/7 通过。GUI 包含小于 0.5px 的中心误差断言、浅/深色、五个页面及设置、侧栏开合、前进后退、五个原生菜单、工作区与 caption 安全区域；没有把模拟 Windows CSS 当作 Windows 运行结果。报告与截图保存在 `dist/nav-centre-20261007/`。

Validation: Mac passed 341 Web tests, both builds and 15 focused Remote checks. The Windows VM passed the locked core build, both UI builds, shell test and all seven native windows-chrome checks. Native acceptance includes sub-0.5px centre alignment, light/dark themes, shared pages/settings, sidebar/history actions, real native menus, workspace/caption safety. Evidence is under the ignored directory above.


## 中继网页透传 / Desktop-owned browser UI through Relay

2026-10-07：删除 Relay 的 Pudding 静态资源服务、镜像网页副本、资源挂载参数及依赖桌面构建的发版路径。全部 `/d/{desktopID}/*` 请求经原有鉴权隧道进入桌面网关；局域网与中继使用该电脑随安装包提供的同一份网页。不同电脑各自提供自己的界面版本，更新网页无需重启或升级中继。Relay 仍提供自己的 admin；电脑离线时网页与接口返回 503。Desktop 的 `/index.html` 入口补齐 base 替换，构建清单保留用于 Desktop 安装包校验，中继不再依赖该清单。浏览器 API 3、授权策略 3、隧道协议 v1 均不变。

Relay no longer serves or packages Pudding browser assets, accepts asset mounts, or depends on a desktop build when releasing. All `/d/{desktopID}/*` requests use the existing authenticated tunnel and desktop gateway. Both LAN and Relay use that desktop's bundled browser UI; different desktops serve their own versions and desktop UI updates require no relay restart or upgrade. Relay retains its admin page. Offline desktops return 503 for pages and APIs. Desktop also substitutes the base for `/index.html`; the build manifest remains for Desktop package verification, with no Relay dependency. Browser API 3, authorization policy 3 and tunnel v1 are unchanged.

验证 / Validation:

- macOS：Relay 格式、vet、race tests 和 Go 构建通过；Web 349/349、Electron 382/382、Remote 专项 14/14，以及桌面／浏览器双构建通过。Relay formatting, vet, race tests and build passed, along with all reported Web/Electron tests and both builds.
- 多电脑网页、分块脚本、HEAD、404、缓存／CSP 原样转发、同一隧道下网页更新和离线行为回归通过。Regression checks cover per-desktop pages, chunked scripts, HEAD, 404, cache/CSP forwarding, same-tunnel UI updates and offline behavior.
- 使用锁定 core `1571c7bacc4aa7f9e2dd7b9e75329d0ef0f2011e` 的真实 LAN HTTP＋中继 HTTPS/WSS 联调通过，覆盖生产网页逐字节一致、只更新电脑 HTML、配对、模型与 Studio、附件、SSE／取消／续传、补答、撤销及中继故障后直连。Real transport integration passed using the pinned core, including exact production asset bytes, desktop-only HTML updates, pairing, business operations, streaming, revocation and LAN independence.
- 安装与版本脚本 6/6、真实 Docker 安装／网页透传／重新安装／upgrade 数据保留四组检查通过；Linux amd64/arm64 镜像独立构建通过，不需要桌面资源。All six script tests, four real container-install checks and both Linux image builds passed without a desktop build dependency.

本次保留本地构建，未发布新 Docker Hub 镜像或版本 tag；Windows 真机与公网蜂窝网络未在本轮重新验收。The build remains local: no new Docker Hub image or release tag was published. Windows and public cellular access were not revalidated in this revision.
