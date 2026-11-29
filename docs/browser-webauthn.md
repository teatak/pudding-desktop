# 内置浏览器 WebAuthn

Pudding 的受管 WebView 和网页弹窗沿用 Chromium 的
`navigator.credentials.create()` / `navigator.credentials.get()`。macOS 签名版本启用
Electron 44.4.5 的 Touch ID / Secure Enclave 认证器。密钥由系统保存，不进入密码库、
Core、模型上下文或日志；宿主只负责原生账号选择及自动化等待。

这是本机凭据，不同步 iCloud，也不会读取 Safari/Chrome 已有通行密钥。
用户通常需先用网站支持的其他方式登录，再在网站安全设置中为 Pudding 注册一枚凭据。
需要支持 Touch ID 的 Mac；Windows Hello、USB 安全密钥、手机扫码及 iCloud 平台
通行密钥没有纳入本次验收。

## 签名配置

正式打包从 `PUDDING_MAC_IDENTITY` 的 Developer ID 名称提取 Team ID；使用证书
指纹选择 identity 时，另设匹配的 `PUDDING_MAC_TEAM_ID`。打包生成主进程 entitlement：

```
<TEAM_ID>.com.teatak.pudding.webauthn
```

正式构建同时需要匹配的 **Developer ID 描述文件**，默认读取本机
`~/.config/pudding/signing/release.provisionprofile`；也可显式指定绝对路径：

```bash
export PUDDING_MAC_WEBAUTHN_PROFILE='/absolute/path/PuddingRelease.provisionprofile'
```

构建在编译前校验平台、有效期、Team ID、应用及钥匙串授权，以及所选证书指纹是否在
描述文件中。设备受限的开发描述文件不能用于正式发布。校验后的描述文件保存为本次
构建快照；打包会替换 bundle 内可能残留的旧描述文件。签名身份和描述文件摘要属于
构建检查点身份，变更后需创建新构建候选，不能复用旧签名产物。

助手进程沿用原来的基础 entitlement，不获此钥匙串分组。运行时读取当前可执行文件的
真实签名 entitlement，匹配应用 ID 后才调用 `app.configureWebAuthn`；缺少权限时平台
认证器保持关闭。启动日志 `browser WebAuthn` 返回 `enabled` 与不可用原因，不记录凭据。

普通开发启动仍为 ad-hoc 签名，无法验收真实 Touch ID。如需在开发实例验证：

```bash
PUDDING_DEV_WEBAUTHN_IDENTITY='Apple Development: Your Name (PERSON_ID)' \
PUDDING_MAC_TEAM_ID='ABCDEFGHIJ' \
PUDDING_DEV_WEBAUTHN_PROFILE='/absolute/path/PuddingDev.provisionprofile' \
  npm run desktop:dev
```

此入口会签名开发 Electron bundle，并使用独立的
`<TEAM_ID>.com.teatak.pudding.dev.webauthn`；不会访问正式版分组。
必须使用匹配签名证书的 **macOS** 描述文件：应用 ID 为 `com.teatak.pudding.dev`
（或允许它的通配 ID），并授权上述 keychain access group。开发描述文件还需包含
当前 Mac；在 Xcode 登录开发者账号，为该 Bundle ID 开启自动签名及 Keychain Sharing
即可生成。`Apple Development` 证书名称末尾是个人 ID，必须另填实际 Team ID。
Developer ID 证书也可使用，但必须配套 Developer ID 描述文件。

`keychain-access-groups` 是受限 entitlement。只有证书、没有匹配描述文件时，即使
`codesign --verify` 成功，macOS 仍会在启动前以 `No matching profile found` 终止应用。
开发入口在修改签名前检查描述文件的有效期、平台、团队、应用及钥匙串授权，将其嵌入
主应用，并对齐 bundle ID 和签名 entitlement。正式打包同样需要匹配的描述文件，
不能将生成 entitlement 视作已完成硬件验收。
证书可访问性、系统钥匙串权限和硬件能力仍需真机确认。
不要通过清理 `persist:pudding-default` 所在的整个 userData 目录测试重启；Electron
保存在该目录的 metadata secret 是凭据可用性的组成部分。

也可将本机签名选择保存在仓库根目录 `.pudding-dev.local.json`（已被 Git 忽略）：

```json
{
  "webAuthnIdentity": "Apple Development: Your Name (PERSON_ID)",
  "macTeamID": "ABCDEFGHIJ",
  "webAuthnProfile": "/absolute/path/PuddingDev.provisionprofile"
}
```

随后直接运行 `make desktop-dev-local` 或 `npm run desktop:dev` 即会沿用签名。
显式环境变量优先；`PUDDING_DEV_WEBAUTHN_IDENTITY=''` 可临时使用原来的 ad-hoc 开发启动。
缺少描述文件时会明确报错，不会自动降级为已启用 Touch ID。

## 账号选择与等待

`select-webauthn-account` 只接受已注册的受管 tab/popup。独立、隔离的本地窗口显示
RP ID、发起页面 origin 和账号，支持当前 8 种界面语言。网页文本仅以文本显示；
回传账号必须属于 Electron 提供的候选项。关闭、导航、frame 移除、渲染进程退出及
已跟踪请求的 AbortSignal/超时均结束选择，回调仅执行一次，迟到响应不生效。

顶层页面及弹窗的 preload 只报告不透明请求 ID 和开始/结束状态，不转发 WebAuthn
参数或签名结果。普通 `create/get` 等待期间，浏览器工具返回
`browser_authentication_required`、HTTP 409、`retryable:false`；用户完成或取消后再
观察页面。挂起的旧动作不能恢复发送新输入，不能自动重放注册或登录。

`mediation: conditional` 的空闲请求不阻塞页面；进入原生账号选择后才暂停自动化。
这些页面状态通知仅用于协调，不构成认证授权，实际认证仍由 Chromium 和系统完成。
子 frame 通过现有 CDP 连接在文档开始时安装仅报告生命周期的脚本；跨进程 iframe
使用独立调试会话，初始化完成后才恢复执行。保持 `sandbox:true`、
`nodeIntegrationInSubFrames:false`，不向子 frame 开放 Node 或凭据桥接。
每个执行上下文独立跟踪请求；兄弟 frame 不能清除彼此的认证状态。iframe 的认证会
暂停整个受管页面的自动化输入；AbortSignal、请求结束、文档销毁和 iframe 移除均清理
等待状态。账号选择窗绑定到原生发起 frame 的当前请求，取消时关闭且不会重放旧输入。

## 验证

```bash
node --test electron/test/browser-webauthn.test.cjs
PUDDING_SMOKE_SCENARIO=browser-webauthn npm --prefix web run smoke:electron-browser
```

原生 smoke 使用隔离 WebView、本地 RP 和仅测试启用的 CDP 虚拟认证器：验证注册、
刷新后使用同一可发现凭据登录、真实账号选择窗口、challenge/origin/RP hash/用户验证标记和签名，
以及认证中的输入拦截、AbortSignal 取消和恢复。另覆盖真实跨进程 iframe 中注册、
账号选择窗取消和 iframe 移除后的恢复，并检查子 frame 没有 Node 能力。
虚拟认证器不证明硬件 Touch ID 或
钥匙串签名权限可用。

2026-11-09：用户已在开发版内置浏览器完成 Google 通行密钥创建、批准及真实
Touch ID 登录。同日，使用正式应用 ID、Developer ID 签名和匹配描述文件的隔离
Electron 副本通过严格签名校验；真实 WebView 的平台认证器检测及 Touch ID 能力
检测均返回可用。该检查没有注册或使用真实凭据，也未构建、公证或安装正式发布包。
正式版仍需安装包上的人工注册／登录验收，不能用开发版或能力检测结果替代。

发布前需在正确签名的应用人工验证：网站注册→登录→取消→多账号选择→关闭／刷新
页面→重启应用再次登录，并确认开发版与正式版隔离。真实指纹必须由本人完成；
本次自动验收未替代此步骤。

接口依据：[Electron 44.4.5 app](https://github.com/electron/electron/blob/v44.4.5/docs/api/app.md#appconfigurewebauthnoptions-macos)、
[账号选择事件](https://github.com/electron/electron/blob/v44.4.5/docs/api/session.md#event-select-webauthn-account)。
