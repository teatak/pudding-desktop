# Microsoft Store 自动送审

在 `pudding-desktop` 使用 Node.js 24。目标固定为 Pudding `9P0T8NV49C51`，
包身份 `Teatak.Pudding`。调用 Microsoft 的 AppX/MSIX submission API，不使用 MSI/EXE 提交接口。
构建、Mac 公开发布和 Store 送审彼此独立；微软审核时间不由本脚本控制。

## 一次性账户配置

1. 在 Partner Center → 设置 → 账户设置 → 租户，关联自己管理的 Microsoft Entra 租户。
   创建租户和登录由账户所有者完成。Partner Center 文档说明此处创建租户无额外费用；
   实际注册向导可能另有地区、主体和付款资料核验，不要把组织税号直接解释成个人身份证，
   也不需要为脚本擅自购买订阅或修改商店开发者主体。
2. 在用户管理添加 Microsoft Entra 应用，显示名建议 `Pudding Release`，赋予 **Manager** 角色。
   这是发布账户权限，应由所有者确认。该角色可能覆盖账户内其他应用；脚本的固定产品 ID
   不等于服务端权限隔离。若创建表单要求 Reply URL，可使用 `https://localhost/pudding-release`；
   本脚本使用 client credentials，不运行交互回调。
3. 记录 Tenant ID、Client ID；创建并保存客户端密钥的 **Value**，不是 Secret ID。
   新密钥仅显示一次，由所有者处理；不要贴进聊天、仓库或命令行参数。
4. 在 Mac 终端执行：

   ```sh
   make desktop-store-configure
   ```

   输入两个 ID 和隐藏输入的密钥。ID 写入被忽略的 `dist/store-config.json`；密钥保存在
   macOS Keychain 服务 `pudding-store-release` 下，account 为 Client ID，不写入 JSON 或 argv。
   轮换时重新运行该命令。到期日期按创建密钥时的设置管理；脚本不自动延长或扩大权限。
   若两个 ID 已正确保存，执行 `make desktop-store-configure STORE_ARGS=--use-config`，只输入密钥。

5. 只读验证：

   ```sh
   make desktop-release-run RELEASE_ARGS=store-check
   ```

   输出账户是否可读、已发布提交 ID、现有草稿 ID、商店语言。不会创建草稿或提交审核。
   读取成功不证明写权限或当前应用的全部 API 兼容性，首次草稿仍需真实验证。

CI 使用 `--config /secure/path/store-config.json` 指定只含 `tenantId` / `clientId` 的 JSON，
通过 CI secret store 注入 `PUDDING_STORE_CLIENT_SECRET`。不要在 shell 命令或日志里打印密钥。
使用过的 access token、上传 SAS URL 不保存在本地回执或日志中。

## 每次发版

先完成构建及本版必要的升级专项。`BUILD_RESULT` 指向原始 `build-result.json`，必须包含同一
Desktop/Core 提交、同一稳定版本的 x64 与 ARM64 成功结果；脚本重新核对来源、文件名、大小和
SHA-256，不重新打包。版本必须高于商店当前所有已发布包，不能用当前线上版本试送审。

准备本地发布说明，例如 `dist/store-notes.json`：

```json
{
  "en-us": "Release notes for this version.",
  "zh-cn": "本次版本的更新说明。"
}
```

键必须与 `store-check` 输出的商店现有语言完全一致，每种语言 1–1500 字符。保存原有 listing、
截图、价格、市场、年龄分级及其他设置，只替换双架构包和更新说明。

```sh
# 上传并准备草稿；尚不送审。Immediate 表示审核通过后自动发布。
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json \
  RELEASE_ARGS='store-prepare --notes dist/store-notes.json --publish-mode Immediate'

# 明确送审该草稿
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=store-submit

# 查询一次审核/发布状态，不重复提交、不启动后台轮询
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=store-status
```

没有指定 `--publish-mode` 时默认为 `Manual`：审核通过后等待发布，不能把它报告为已经上架。
需要审核通过自动上架时，从首次准备就明确指定 `Immediate`；续跑不能静默更改发布政策。
命令不跳过真实 Store 安装/升级验收；专项范围按 [发布约定](releasing.md#pre-release-assessment)。
`CommitStarted` / `Certification` 只表示提交/审核中，只有 `Published` 表示微软端发布完成，
各地区用户实际可见仍可能有传播延迟。

带原候选 `BUILD_RESULT` 查询到 `Published` 后，脚本会自动清理该次发布在 PVE 的两份安装包和构建临时文件。
漏查的上一版会在下次准备商店草稿时补清。清理失败可用 `make clean` 重试，详见 [PVE 发版后清理](desktop-build.md#pve-发版后清理)。

首次 Store 写操作前，以及送审前，都会核对本地候选包的大小与 SHA-256。
商店包由构建机直接上传微软。
保留本地 `build-result.json`、安装包及 `store/` 回执，以便校验和续传。
Store 失败不会让已通过的 Mac 重建或阻塞经批准的 Mac 发布。

## 中断恢复与人工改动

- 已有人工或其他工具创建的 pending submission 时停止，不覆盖、不删除。
- API 创建的草稿只通过 API 修改，不同时在 Partner Center 编辑；否则微软可能使草稿无法通过
  API 继续提交。状态可以在后台查看，编辑则需由所有者另行处理。
- 候选回执旁的 `store/submission.json` 保存固定来源、说明、发布政策、草稿 ID 和上传哈希。
  保留整个 job 目录；不要手改回执或重新生成构建来替代续传。
- 上传失败后，重跑同一个 `store-prepare`。默认复用已记录说明和政策，可省略 `--notes`。
  ZIP 按固定顺序生成，Azure 分块上传校验 Content-MD5、按块恢复，并验证完成后的大小/摘要标记。
- 创建草稿请求结果不明时，不自动再 POST。先用 `store-status` 和 Partner Center 只读核实草稿
  属于本轮，再执行 `store-prepare --recover-created <submission-id>`；脚本仍核对保存的基线。
  不属于本轮时不要使用恢复参数，也不要擅自删除草稿。
- 送审请求结果不明时，先执行 `store-status`。已经审核中/发布的提交只读取状态。
  若确认仍是 `PendingCommit`，或确定 `CommitFailed` 可重试，再显式使用
  `store-submit --retry-commit`。脚本不会对状态不明的创建/送审自动重发。
- 原始基线、远端内容、本地来源、哈希、发布政策或备注被改动时停止，避免覆盖人工修改。
- 微软可能重算只读的 `pricing.isAdvancedPricingModel`。比较时仅排除该能力标志，仍严格核对
  免费/付费价格、地区价格、试用设置等可写字段；不会为了通过校验更改定价。
- `store-status --submission <id>` 可查询指定提交；没有 ID/回执时查询当前草稿或最新已发布提交。
  失败/取消状态返回非零并保留脱敏的错误及警告，便于在终端或 CI 中发现。

## 支持范围与验收边界

API 要求已经在 Partner Center 完成首次提交和年龄评级。强制更新、商店管理消耗型附加项等
特性存在 API 限制；本脚本还会拒绝活动中的渐进发布、未知旧包架构。Pricing Version 2 等
不兼容元数据若导致 API 拒绝，应停止并人工处理，不自动改价格或删设置以通过校验。

2026-10-22：本地模拟覆盖草稿准备、凭据刷新、断线恢复、重复提交保护、人工改动保护、
双架构包替换及 ZIP 真实解包。另补充并发恢复锁保护；相关发布回归 66 项通过。

同日已完成真实账户配置和只读联调：`Pudding Release` 应用获得 Manager 角色，两个 ID 保存于
被忽略的本地配置，客户端密钥由所有者保存到 macOS Keychain。`store-check` 成功完成认证，
核对 `9P0T8NV49C51` / `Teatak.Pudding` 的发布者身份并读取 `zh-cn`、`en-us` 资料；无待提交草稿。
`store-status` 确认提交 `1152921505702199263` 为 `Published`，无错误。微软返回一条
`SalesUnsupportedWarning`，提示 sales 促销资源已不再受 API 支持，应在后台查看/编辑。

2026-10-24：0.8.0 已完成真实草稿创建、元数据写回核对、双架构 ZIP 上传校验及提交，
提交 ID `1152921505702220233`，复查状态 `CommitStarted`，无错误。发布政策为 `Immediate`，
等待微软处理及认证，当前状态不代表已上架。微软会重算只读的 `pricing.isAdvancedPricingModel`，
比较时仅排除该标志；实际价格、地区、试用及其他设置仍保留并严格核对。相关回归 28 项通过。
`SalesUnsupportedWarning` 仍为提示，未删除促销或定价字段。Windows 真实 Store 跨版本升级
由所有者明确决定本轮跳过；API 送审成功不能替代该项验收。

参考微软文档：

- [创建租户并关联 Partner Center](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/create-new-azure-ad-tenant)
- [管理 API 应用](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/manage-azure-ad-applications-in-partner-center)
- [Submission API 前置条件与限制](https://learn.microsoft.com/en-us/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services)
- [提交数据与状态](https://learn.microsoft.com/en-us/windows/uwp/monetize/manage-app-submissions)
