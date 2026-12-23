# Mac 统一构建与发布入口

在 Mac 固定当前已提交的 desktop HEAD 和 `core.lock.json`，本机构建 macOS，
通过严格主机密钥验证的 SSH 调用 Windows VM，构建 x64 / ARM64。
`desktop-release-run prepare` 构建并验证各平台候选，安装包和回执只保存在本地；
`publish` 才公开发布 Mac。Windows 商店使用独立的 `store-prepare` / `store-submit` 命令送审；微软审核仍异步进行。
原有 `desktop-build-*` 保持仅构建、不上传的行为。统一构建入口先执行隔离的数据库迁移/回退检查，通过后才启动各平台。构建通过不代表已完成安装升级专项或获准发布。

## 配置一次

Mac 正式发布需要本机的 Developer ID 证书、公证凭据和 WebAuthn 描述文件。[WebAuthn 签名配置](browser-webauthn.md#签名配置)

Windows 构建主机需要可登录的交互桌面、Node.js 24、npm 11.6.0、与 Core 匹配的 Go、PowerShell 7 和 Bash。x64 目标使用本机 GCC，ARM64 交叉编译使用 LLVM-MinGW。为两种目标准备各自的工作目录和依赖。为 SSH 配置密钥，并在主机控制台核对主机指纹。

在 Mac 的 `dist/windows-vm.json` 保存连接配置。以下路径和主机名均为示例。

```json
{
  "host": "builder@windows-build",
  "identityFile": "~/.ssh/build_ed25519",
  "knownHostsFile": "~/.ssh/windows_build_known_hosts",
  "powershell": "C:/dev/tools/pwsh/pwsh.exe",
  "environmentScript": "C:/dev/Enter-PuddingDev.ps1",
  "buildRoot": "C:/dev/pudding-builds"
}
```

## PVE 单机构建

一台 x64 Windows 虚拟机可以构建 x64 和 ARM64 的商店包。Mac 上的配置可持久保存在 `~/.config/pudding/windows-build.json`，每次通过 `--config` 引用。开始构建前，保持 Windows 构建用户已登录桌面。

`Enter-PuddingDev.ps1 -Arch x64|arm64` 用于设置当前进程的编译器、目标和缓存。x64 包在构建机上运行主机测试、包校验和隔离的图形冒烟。ARM64 包在同一台主机上交叉构建并检查目标架构。ARM64 的原生运行验收需要 ARM64 设备。

### 内外网自动切换

在 `~/.ssh/config` 里把 `windows-build` 作为统一别名，SSH 和 SFTP 便可共用同一份构建配置。

1. 在 Windows 控制台核对 Ed25519 公钥，为两个入口配置同一 `HostKeyAlias` 和可信公钥。
2. 用 `Match originalhost windows-build exec ...` 调用本机探测脚本。只有探测到的内网主机公钥与预先核对的公钥匹配时，才选用内网地址。
3. 在外面或内网探测失败时选用自己的远程入口。两个入口都设为 `StrictHostKeyChecking yes`。用 `ssh -G windows-build` 检查选中的主机与端口。

## 命令

发布相关 Make 入口会优先使用当前 Node.js 24，否则查找本机 Homebrew 安装的 Node 24，
并将同一工具链传给依赖目标及子进程；不安装运行时、不修改全局 shell 配置。
非标准安装路径可设置环境变量 `PUDDING_RELEASE_NODE=/absolute/path/to/node`；显式指定版本不符时直接报错。
直接调用脚本仍需自行选择 Node.js 24。先提交并推送版本、Core 锁定和发布说明。
不会将脏工作区或忽略文件打包进源码。两个平台都不上传到 `teatak/pudding-desktop` 的 Release。
Mac 公开发布使用现有 `gh` 登录；Windows 送审使用已有 Store 凭据。

```sh
# 查看来源/架构/渠道；不连接 VM、构建、上传
make desktop-release-run RELEASE_ARGS='prepare --config dist/windows-vm.json --plan'

# 常规：构建两平台，自动验收并在本地保存产物和报告
make desktop-release-run RELEASE_ARGS='prepare --config dist/windows-vm.json'

# 中断/失败后：重连原任务，复用通过的阶段，只重试失败阶段及依赖它的后续阶段
make desktop-release-run RELEASE_ARGS='prepare --resume /absolute/path/to/build-result.json --config dist/windows-vm.json'

# 仅 Mac，仍构建双架构并使用原有签名、公证配置
make desktop-release-run RELEASE_ARGS='prepare --platform mac'

# 只读本地状态并核对成功产物；不连接 GitHub
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=status
```

正式/预览由已提交版本号确定。Windows 只接受稳定版本 `x.y.z`，输出双架构 Store APPX；
beta 用 `prepare --platform mac`。不支持覆盖版本号，已发布版本不能替换附件。
仍可使用 `desktop-build-all`、`desktop-build-mac`、`desktop-build-windows` 仅构建、不上传；
单架构诊断用 `desktop-build-windows BUILD_ARGS='--arch x64 --config ...'`，不是完整商店候选。

续跑要求原 Desktop/Core 提交、协调脚本和工具链不变，且工作区干净；Mac 核对 Node/npm、Go、Xcode，Windows 另核对实际架构的 Node/npm、Go、CGO 编译器和环境入口脚本。
代码或工具链修复后应创建新候选；不能拼接不同源码的成功结果。新的构建会保存
`build-state.json`；旧版回执仍支持状态查询及发布，但没有该状态文件时不能续跑。

## 隔离、验收和输出

- 原始 Mac/Windows 开发目录不切换、不重置。源码经 git bundle 进入每轮新目录；两架构依赖分开。
- core 来自 desktop 的隔离 `.core/source`，严格匹配锁定提交，不使用 sibling 开发 core。
- 每次 Mac 构建使用独立 Go 缓存，避免 CGO/pkg-config 缓存引用已移动或卸载的旧构建目录。
- 所有平台之前先在候选专属 Core checkout 执行 `go test -tags=sqlite_fts5 -count=1 -json ./internal/store/sqlitestore`。
  检查历史 schema、数据保留、迁移失败/重试、备份保留和回退；必须实际运行关键回归，不能将“零测试通过”当成验收。
  只使用临时数据；失败时不安装平台依赖、不打包、不签名公证。
  `upgrade-check/` 保存测试日志、固定来源和结果；同候选续跑核对证据后复用。
- Mac 将依赖、Core/Electron/Web 测试、Web 编译、各架构 runtime、签名/公证、合并和整包校验分别保存检查点。
  签名产物先存 `dist/release-parts/<arch>/`，两架构通过后合并；保留 App 元数据，核对每个更新索引的版本、文件大小和 SHA-512，继续运行原有完整包校验。
  Intel 包校验会以 Node 模式运行包内 Electron 的 Widget 编译探针；在 Apple Silicon 上使用 Rosetta，
  系统可能提示 Intel App 后续兼容性变化。这不是打开聊天窗口，不访问正式用户数据。
- Windows 每架构执行依赖安装、Electron/Web 测试、类型检查、原有打包与资源校验、
  `windows-packaged-smoke.cjs`（临时数据、独立端口，不注册 OAuth、不安装或卸载正式版）。
  Electron 测试保留 npm 前置步骤，按文件串行执行，避免 ARM64 VM 中 x64 仿真下的并发负载触及 Widget 的产品编译超时；不跳过测试、不放宽产品超时。
- Store 产物是未签名的提交 APPX；GUI smoke 测的是包内 unpacked 程序，
  **不代表 Store 安装身份、旧版本升级或微软认证通过**。这些仍是发布前的独立验收。
  安装身份、升级专项按相关改动触发；不要求每次重跑已经通过、且未受本版改动影响的完整矩阵。
- Mac 与 Windows 并行；Windows x64、ARM64 依次运行并分别保存结果。x64 失败仍继续 ARM64。
  平台完成即更新本地回执，不等另一平台；任一构建失败总命令非零。
  没有静默重试或跳过失败测试，重新执行续跑命令才会重试失败构建。
- 本机 `dist/builds/<job>/build-result.json` 是总结果；Windows 文件在
  `windows/artifacts/<arch>/`，Mac 在 `mac/artifacts/`。取回后逐个核对预期文件名、来源、大小、SHA-256。
- `build-state.json` 记录每个单元和工作目录；`acceptance-summary.md` 自动汇总状态、源码及验收边界。
  工作目录和日志位于 `attempts/<unit>/<attempt>/`，同一失败工作目录继续使用，不删除重建整个单元。
  Mac 的 `mac/stages.json`、Windows 的 `output/stages-<arch>.json` 记录阶段依赖、执行次数和输出摘要。
  每次复用都核对登记输出；缺失或变化时重跑该阶段及其依赖者。依赖安装记录锁文件和关键程序，
  runtime / 安装包记录完整目录摘要。失败日志按执行次数保存，旧失败回执也保留。
- 每个 Windows 尝试内的 `windows-job.json` 记录远端 job 和一次性任务名。SSH 断开后续跑
  会重连原任务；已完成时仅取回并核对结果。任务最多运行两小时，完成后自动注销。
- Mac 构建在独立后台进程中运行；协调命令退出后可能继续，续跑会连接原 worker。
  不要同时开启新候选代替续跑，也不要在 worker 运行中清理目录或更改工具链。
- 同一候选只允许一个协调进程；启动结果不明、任务被手动移除且没有回执时停止自动恢复。
  按 `windows-job.json` / `worker.json` 查明进程与输出后处理，不手改成功状态或哈希。
  若恰在获取锁时退出，可能留下 `build.lock.acquiring` 空目录；先确认没有相关命令运行，
  再只移除报错目录下的这个空目录并续跑。正常竞争只需等另一条命令结束后重试。
- 候选安装包、`build-result.json` 和来源／哈希保存在本地，不创建私有 Release 草稿；
  Mac 发布直接上传公开 `teatak/pudding`，Windows 直接上传微软商店。历史私有归档不自动删除。
  迁移、真实升级和商店身份专项证据仍引用对应发布报告。
- 构建目录和日志保留供诊断，可能较大。完成发布及所需备份前保留最终安装包和回执；
  不要将 `dist/` 视为长期备份，也不要清理仍在使用的候选。

### 清理本机构建

```sh
make clean-preview             # 仅用本地回执预览，不连接 PVE，也不修改文件
make clean                     # 保留最新成功版，清理中间产物，归拢旧记录，重试已上架版本的 PVE 清理
make desktop-build-mac CLEAN_AFTER_BUILD=0  # 本次构建完成后不自动清理
```

`desktop-build-all/mac/windows` 以及 `desktop-release-run RELEASE_ARGS=prepare` 成功后默认自动执行。
构建失败、`--plan`、发布或状态查询不会触发本地安装包清理。`CLEAN_AFTER_BUILD=0` 可禁用本次构建后的自动清理。
清理异常会告警，已成功的构建仍算成功。手动 `make clean` 遇到错误返回非零。

Mac 本机按平台和发布渠道**各保留版本号最高的一版双架构成功包**。例如 Mac 先出新版时，
旧 Mac 安装包可以清理，仍在使用的 Windows 包继续保留。预览版也不会挤掉稳定版。
失败、未完成和单架构诊断构建不能替代成功版。某组没有成功版时，该组不淘汰旧候选。
如果同一候选只通过了部分平台，续建仍需校验已通过的安装包，等各平台都有更新的成功版后再清理。
所有已结束且无占用的候选（包括保留版本、失败尝试）都会清理独立源码/依赖副本、编译缓存、
重复 App、Git bundle 和升级检查临时目录；日志、回执及最终文件不在中间产物清单内。
未完成、缺少结束回执或仍有进程占用的候选不动；后续重试已清理的失败构建需要重新生成中间产物。
清理前与执行前核对保留安装包 SHA-256，并确认保留回执没有变化。

旧版本仅删除与回执版本精确匹配的安装包，
混放的其他版本安装包及非安装包 ZIP 不按扩展名删除。轻量的验收日志、
发布/送审回执继续保留。Store 尚未确认 `Published` 或 `Canceled` 的候选额外保留 Windows
安装包及送审 ZIP；用原候选的 `store-status` 查询会刷新本地状态，下次清理再判断。
可淘汰的旧候选及已有同版本成功结果的全失败候选，在清理后将剩余记录整体归拢到
`dist/build-history/<version>/<candidate>/`，保持目录结构和文件内容；不会覆盖已有历史目录。
正在送审或状态不明的候选仍留在原位。历史目录用于查阅证据，不作为续建入口；已成功候选的
发布和送审仍使用 `dist/builds/` 下的安装包与回执。各平台最新成功版留在原位。
清理持有候选、归档和送审互斥锁，拿到锁后再次检查回执和后台 worker；每项删除前重新检查打开的
文件及进程引用（包括 macOS 临时路径别名），归拢前再次检查；发现占用就停止处理该目录。Windows 启动意图必须有
身份匹配的终态回执，不能仅凭经过两小时判断任务已退出。无回执、软链接或身份变化的目录不删除；
记录写入 `dist/cleanup-records/`。

历史任务因连接中断永久缺失终态回执时，只有人工确认任务已经结束后，才可针对**明确的候选目录名**
执行一次 `make clean CLEAN_ARGS="--confirm-finished <id1>,<id2>"`（可追加 `--dry-run` 预览）。
该确认会写入本次清理记录，不改写原构建结果、不持久化放宽规则，也不能与 `--auto` 联用；
活进程、文件占用及互斥锁检查仍执行。

升级验收产生的临时数据目录会自动登记来源和目标版本。其他独立临时工作区需显式登记，
**列出其中包含的全部版本**，不能把混有新安装包的目录只登记为旧版本：

```sh
make clean-register-temp TEMP_DIR=/private/tmp/pudding-test-ABC123 TEMP_VERSIONS=0.11.1,0.11.2
```

只允许登记系统临时目录的直接子目录，并记录目录身份、版本及所属进程；任一版本仍在保留范围内、
所属进程仍在运行或目录正在被使用时都不删除。不扫描 `pudding-*`，未登记目录不自动接管。
macOS/Linux 下用户主目录内的应用数据不接受登记，即使通过 `TMPDIR` 将其伪装为临时根目录也不清理。
登记信息在 `dist/cleanup-temporary/`。临时工作区退出保留范围且闲置后才会整体清理。

不会触碰正式应用的更新缓存（包括 ShipIt）、已安装应用、用户数据、当前开发依赖、
`bin/`、`web/contracts/` 或构建配置。全局 npm/Go/Electron 缓存不随每次构建清空，避免反复下载和编译。

### PVE 发版后清理

带原候选 `BUILD_RESULT` 的商店命令确认本次提交为 `Published` 时，自动清理 PVE 上对应的 x64 和 ARM64 任务。
通常由 `store-status` 触发。若送审后没再查询，下次新建商店草稿时也会根据微软确认的上一版提交 ID 补清。
Mac 发布、Windows 送审中、失败或取消都不会清理该版本的 PVE 包。没有后台轮询。

脚本使用 `dist/windows-vm.json` 连接构建机。使用自定义配置时，通过环境变量 `WINDOWS_VM_CONFIG` 指定同一文件。
脚本先核对两个任务的主机、路径、构建请求、结果回执和安装包哈希，并检查任务和进程是否仍在运行。
仅删除这两个任务的 AppX、独立源码与依赖副本、临时文件和 Git bundle，保留日志、回执及共享工具链。
成功后记录在 `store/windows-cleanup.json`。清理失败不改变上架结果，原 Windows 包和回执留在本机供重试。
再次查询该候选状态或运行 `make clean` 都能重试。后者只依据已有上架回执，不请求微软商店。

## 失败后重跑范围

| 失败位置 | 续跑行为 |
| --- | --- |
| 数据库升级前置检查 | 只重跑该检查；通过前不启动平台工作 |
| Core / Electron / Web 测试 | 复用已完成的依赖和其他测试，重跑失败测试组及后续相关阶段 |
| Mac 某架构签名或公证 | 复用另一架构已经完成的签名包；重跑失败架构的打包/签名/公证阶段 |
| Mac 整包校验 | 保留签名、公证结果，只重跑校验；产物损坏时重新生成受影响阶段 |
| Windows 成包校验或 GUI 冒烟 | 同一 VM job 和 checkout 续跑，复用 APPX，只重跑失败检查 |
| 取回 / 公开上传 / Store 上传 | 重连或续传已有产物，不回到编译和签名 |

同一阶段内部尚未拆成事务：例如单架构签名/公证中途失败，会重跑该架构的打包阶段。
源码、工具链变更必须新建候选，不能跨提交拼接产物。新检查点不会追认旧候选的阶段状态。
真实安装升级和包内 daemon 的平台专项仍在成包之后执行；前置的是可提前发现问题的存储迁移回归。

2026-10-24 验证：当前锁定 Core 的 211 项存储测试在临时副本约 18 秒完成，再次调用复用结果；
提交前扩大复核范围，构建/签名配置/发布/商店相关回归 134 项全部通过；Windows VM x64 / ARM64 均通过阶段恢复测试和脚本语法检查。
另使用已验收 0.8.0 双架构产物实测合并，更新摘要、`codesign --verify --deep --strict` 和 `stapler validate` 均通过。
此处耗时为本机单次实测，不承诺完整构建耗时；未为本次流程修改重新签名、公证或发布 0.8.0。

## 使用候选包发布

构建完成后，使用日志打印的回执。按改动影响完成必要的升级/迁移专项并确认发布后：

```sh
# 本地候选核对 → 创建/恢复公开 Draft → 核对完整附件 → 正式发布 Mac
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=publish

# 若只想准备公开 Draft，使用 draft
make desktop-release-run BUILD_RESULT=/absolute/path/to/build-result.json RELEASE_ARGS=draft
```

网络中断后重跑同一命令。只核对来源与哈希、续传缺失或未完成的文件，不重复测试、签名、公证。
`prepare` 不创建公开 Draft，也不发布。`publish` 保留原有来源、标签、发布说明和附件校验。
Mac 通过后，即使 Windows 还在构建或失败，也可用该回执发布 Mac；Windows 修复后才能送审。
构建失败使用相同 `prepare --resume ...` 续跑；公开上传失败复用原回执续传，不重建已通过的安装包。

原有 `desktop-publish`（仅公开 Draft）、`desktop-release-status`、`desktop-release-finalize`
继续兼容旧回执。需要升级专项时使用 `desktop-update-test BUILD_RESULT=...`，
旧版 App 必须使用临时副本；详见 [升级验收](releasing.md#local-package-tests)。

正式版通常一起构建：同版本、同 Desktop/core 提交；通过验收的平台独立发布。
Mac 不等 Windows 商店审核通过。GitHub 工具只校验 Mac 的 9 个产物，不代表 Windows 已送审或上架。
Windows 双架构 APPX 单独上传 Microsoft Store，由商店签名、分发和更新；不再构建或发布
NSIS、Windows blockmap、`latest.yml` / `beta.yml`。`--windows-format` 已删除。
Store 首次账号配置、凭据保存、上传/送审及恢复见 [Microsoft Store API](windows-store-api.md)。
`publish` 不会自动送审 Windows；送审时明确选择审核后自动发布或手动发布。
仅在用户明确要求同步上线时再安排共同发布窗口，商店传播不保证各地区同一秒可见。

Logo、宣传图和商店截图默认沿用，只有用户明确要求才制作或替换；日常发版不重拍截图，
不重跑图标浅深色/多缩放验收。打包时仍自动检查图标资源完整性。专项验收范围见
[发布约定](releasing.md#pre-release-assessment)。
