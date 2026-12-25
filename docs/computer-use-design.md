# macOS Computer Use 设计与实施计划

> 2026-09-27 状态核对：C0–C3 已实现；源码默认后台指针，支持单击／双击／右键／拖拽／滚轮，无兼容 App 白名单。历史实验见 后台输入实验记录。下文日期、工期与各轮验证仅代表记录当时的范围，不推断当前公开发布状态。
>
> 更新:2026-09-09
>
> 范围:macOS 桌面应用观察与操作。
>
> 不包含:操作录制、示范学习、工作流录制回放、Windows。
>
> 目标工期:1 名熟悉项目的工程师约 6 周交付可用 MVP,10–14 周达到产品级稳定性。

## 0. 决策摘要

1. Computer Use 作为内置 App 按需加载,不把桌面控制工具常驻全部会话。
2. Go daemon 负责 session 路由、工具生命周期、审批和全局动作串行化。
3. Electron main 负责 macOS 原生能力和权限界面,通过签名 Swift Helper 调用 Accessibility 与 ScreenCaptureKit。
4. 所有操作显式携带 `sessionID`、`appID` 和 `windowID`;后端不保存 observation、“当前应用”或“当前焦点”。
5. 原生控件操作支持 `press`、`set_value`、`select`、`submit`、`focus`、`select_text`、`insert_text`；键盘和显式前台指针操作验证指定 PID、窗口及前台状态；指针默认后台投递，范围和恢复边界见下节。
6. 写操作不自动重试。结果不确定时先检查当前状态，不重放；只有窗口失效时才通过 `use_app` 重新获取窗口。
7. 当前能力不监听键盘或鼠标、不录制工作流；支持明确请求的物理按键、组合键、Unicode 文本输入及粘贴。
8. 应用生命周期采用 session ownership:只有当前 session 新启动并取得 `launchID` 的进程才能普通退出;已运行应用永不归属,永不强杀。

### 操作后观察与结果确认

`builtin_computer_act` 可以在一批动作结束后读回同一窗口。例如自绘界面的按钮可以这样操作。

```json
{
  "appID": "com.example.App",
  "windowID": 42,
  "actions": [{ "type": "click", "x": 0.8, "y": 0.9 }],
  "observeAfter": true,
  "includeAccessibility": false,
  "includeScreenshot": true,
  "waitForStableMs": 300
}
```

- 省略 `observeAfter` 时，只有结果为 `unknown` 才自动读一次控件树。显式传 `true` 时，完成至少一步或结果不确定就观察。传 `false` 关闭。整批未开始、已取消或已知目标进程改变时不补观察。不会切换到其他窗口、激活应用或重放动作。
- 开启观察后，默认读取控件树，支持和 `observe` 相同的 `query` 和 `maxElements`。截图需要显式请求。默认只读一次。设置 `waitForStableMs` 后按指定间隔（最多 2000 毫秒）读最多三次，只保存最后一次。相邻两次控件树（忽略时间戳）及所请求的截图一致时提前结束，`samplesMatched` 仅表示两次采样是否相同。
- `completedCount` 统计已完成的动作。后台指针的 `pointerProgress` 分开记录已发出的事件数、计划事件数和是否补发鼠标松开。发生中断时检查 `result.failure.pointerProgress`。即使导入按钮收到了整次点击，弹窗消失也不能证明导入完成，需要检查实际产物。
- `appActiveBefore` 和 `appActiveAfter` 是目标应用在采样时的前后台状态，无法据此判断是谁切换了应用。手势中检测到目标前后台切换时停止后续输入。窗口不可用、位置或大小改变、进程改变分别记录为 `unavailable`、`geometry_changed` 和 `process_changed`。
- `effectVerified=true` 表示控件状态已读回核对，例如写入的文字与目标值一致。观察和截图的错误通过 `observationError`、`screenshotError` 独立返回。观察失败不改变动作结果，观察成功也不消除动作的 `unknown`。

### 网页编辑器中的草稿

观察结果用 `index` 标出每个控件在本次 `elements` 数组中的下标，从 0 开始。`parentIndex` 指向同一次观察中的父控件。展开「查看应用窗口」可以看到带原始编号的控件树，从占位文字向上找到输入框，从联系人姓名向上找到列表项。根节点和父控件超出观察范围的节点省略 `parentIndex`，在详情中顶格显示。

模型通过内置工具或 MCP 观察窗口时，默认收到按父子关系缩进的文本树。`Focused` 标出应用报告的焦点。可操作控件保留 `elementID` 和可用操作。会话的「内部工具 JSON」保留完整原始快照。

有历史回读工具时，模型预览的上限为 12,000 个字符。超长时先精简没有名称、内容、操作或特殊状态的布局分组，保留编号和层级。如果仍然放不下，优先保留焦点、可编辑的文本框和组合框，以及各自的父级路径。省略控件时会注明数量，可用 `result_ref` 回读原始快照。

`press`、坐标 `click` 和 `focus` 成功后，`focusAfter` 返回目标应用是否在前台，以及它当时报告的焦点窗口和控件。焦点控件能唯一对应到最近一次观察时会附上 `elementID`。弹窗出现或应用未暴露明确焦点时，可以按返回的窗口再观察一次。

桌面助手优先返回网页中可见、可编辑的富文本输入框。没有可访问名称的输入框也会返回独立的 `elementID`、位置和焦点状态。有些 Chromium 外壳使用 `AXEnhancedUserInterface` 显示网页控件。助手可以通过网页宿主控件识别网页，也可以通过浏览器窗口的文档地址识别。确认支持该开关后，助手请求启用并等待网页控件出现。

填写空搜索框、空草稿或按要求替换输入框的全部内容时，优先用控件支持的 `set_value`。它可以在后台直接写入整段文字，保留系统剪贴板。核验网页输入框时，助手允许完整正文两端带有编辑器附加的零宽标记和换行，并保留原始读回值供下次操作核对。

编辑器的 `actions` 包含 `paste` 时，可以传它的 `elementID` 和 `value`。助手核对前台窗口、控件和所在视图，在当前选区粘贴一次，再核对完整草稿和光标。空编辑器首次输入时，辅助功能树中可证实为只读提示的前缀可以消失。粘贴会把文本放入系统剪贴板。视图标识改变，或无名称输入框的草稿被外部修改后，需要重新观察。已投递的粘贴无法核实时返回 `outcome=unknown`，此时只检查草稿。

编辑器引用由同一个 `serve` 进程保留两分钟。可用 `node scripts/computer-use-electron-smoke.cjs --chat-draft` 验证长列表中的未命名输入框、切换视图、首次粘贴和写后回读。

### 2026-11-15 代码复核补修

- `set_value` 使用完整 AX 读回值校验，展示截断不参与成功判定。此前期望文本达到 500 UTF-8 字节、旧值恰好以它开头时，旧值的多余后缀会被截掉，导致异步写入尚未完成便误报成功。仍只等待读回，不重发写入；观察中的展示长度与密码脱敏规则不变。
- Electron 的 `AXManualAccessibility=true` 只代表已请求启用，不代表渲染树已就绪。已启用的实例也执行原有的五秒有界就绪检查，但不重复设置标志；就绪、原生弹窗或截断结果立即返回，非 Electron 不进入此路径。
- 存在 AX 对话框且没有精确窗口 ID 命中时，区分 WindowServer 的“确认无父窗口”和“关系查询不可用/不完整”。前者保留普通窗口几何兼容；后者拒绝匹配，不能落到同位置的无 ID 窗口。关系已知但 AX 父窗口身份缺失、关系自指或校验失败也拒绝。精确 ID 匹配仍优先，不依赖可选关系 API。
- 回归覆盖长文本/Unicode 前缀、数字值、已启用但延迟建树、原生 App 不读取 Electron 标志、关系查询失败及普通窗口兼容。此次未复测真实 App、签名包或真人并行，单元回归不能替代这些验收。
- 二次复核未发现新的实现缺陷。按 Apple SDK `CGWindow.h` 的契约，缺失 `kCGWindowIsOnscreen` 就表示窗口未显示，不能将其误判为查询失败。新增原始字典解析到最终窗口选择的回归：隐藏父窗口（含省略字段）可匹配；可见父窗口、隐藏子窗口不能匹配或回退到重叠窗口。原生 XCTest 5 + Swift Testing 121 项通过；本次仅补测试与记录，生产逻辑未再调整。

### 2026-11-15 调用链复核

- 修复权限检查期间取消的竞态：检查返回后、通知画中画和派发原生请求之前再次检查取消信号。Host 原本会拦截已取消的输入，但此前仍可能误发预览通知。新增回环桥接回归先复现该通知，修复后确认预览通知和原生派发均为零；不重放输入、不绕过授权。
- 截图不再把 ScreenCaptureKit 窗口坐标与 AppKit 屏幕坐标直接相交来推算倍率，避免纵向排列的混合 DPI 多屏选错倍率。改用同一个窗口过滤器的 [`pointPixelScale`](https://developer.apple.com/documentation/screencapturekit/sccontentfilter/pointpixelscale)（macOS 14 起支持），截图像素尺寸与返回的 `scaleFactor` 使用同一个值。未改变窗口归一化坐标、采集范围和鼠标隐藏规则。
- Electron Host/Bridge/权限/画中画/发布检查共 50 项通过；原生 XCTest 5 + Swift Testing 122 项通过，Release Helper 编译通过。Web 画中画/工作区预览 10 项、Core 工具层 `TestComputer*` 18 项顶层测试通过。新倍率回归覆盖 1×/2× 配置；未做真实多屏截图、签名包或真人并行实测，不据此宣称所有 App/显示器兼容。

### 2026-11-15 输入与异常恢复复核

- 前台滚轮原先只发送一次鼠标移动并校验目标，但滚轮事件未显式写入位置，构造时可能采到另一处光标位置。现将已校验的全局坐标写入滚轮事件；前台、遮挡校验与后台路径保持不变。事件构造回归不真正移动鼠标，两个不同目标位置在旧实现均失败，修复后均匹配。
- 画中画的 `reveal_window` 会激活并抬升目标窗口，不能归为只读命令。请求发出后取消、超时或 Helper 崩溃，结果现在保持 `unknown`，不会误报 `not_started`；请求发送前的取消仍由原有队列检查返回 `not_started`。三个故障回归均先复现旧错误，修复后通过，且只派发一次、不会重放。
- Host/Bridge/权限/画中画/发布检查 53 项、原生 XCTest 5 + Swift Testing 122 项通过，Release Helper 编译通过。后台事务的逐步中断、按钮释放、权限撤销、进程身份与日志恢复回归仍通过；本轮没有向真实应用发送输入，也未进行签名包验收或发布。

### 2026-11-15 前台失败阶段复核

- 修复前台请求的异常归类：进入抬升窗口阶段时，应用可能已经启动或激活；此时 `raiseWindows` 抛出的权限错误不能继续作为整条请求的 `not_started` 返回，否则权限协调层会在授权后自动重放。现统一返回 `computer_window_raise_failed`、`unknown`、不可重试，并保留原始错误原因。已经前台但仍需抬升的场景也采用此保守结果；正常激活、无需 AXRaise 的路径和后台输入不变。
- 新增原生回归覆盖已在前台/本次激活两种场景，旧实现均复现错误结果；权限协调层回归确认不确定结果只执行一次，不重启 Helper、不弹出用于自动续跑的权限引导。没有向真实应用发送输入。
- 验证：权限协调层 6 项、原生 XCTest 5 + Swift Testing 123 项通过，Release Helper 编译通过；未提交、未发布，未复测真实 App 或签名安装包。

### 2026-11-15 批量键盘参数复核

- 修复 Core 的按键预校验缺口：此前 `press_key` 只要求非空，原生 Helper 才拒绝 `command+v`、`f13` 等不支持的键名，导致同一批中前面的点击已经执行。现在在整批规范化、审批和派发之前校验物理按键；错误批次以 `not_started` 拒绝，不点击、不激活、不补观察。组合键继续使用 `key` + `modifiers`，不解析混合字符串或自动改走其他输入路径。
- 核对 Core 接受的 73 个物理按键与当前原生 Helper 完全一致，并覆盖大写规范化、修饰键保留和非法后续动作阻止前缀执行。没有扩展原生支持范围，也没有操作真实 App；发布时需包含此 Core 改动并按既有流程更新锁定版本，本轮未改 `core.lock.json`。
- 验证：非法键名的 7 个场景先复现已执行点击前缀，修复后全部在派发前拒绝；Core computer 44 项顶层测试、工具层 `TestComputer*` 18 项通过。真实日历集成测试仍按其显式启用条件跳过；不是签名包或真实 App 验收。工具层首轮遇其他并行改动的编译错误，未改动该文件，阻塞解除后复测通过。

### 2026-11-13 后台操作增量

- 后台指针允许用户在其他应用之间切换；目标应用真实前台状态发生变化时停止后续事件。目标接管后的恢复只释放在途按钮，不反向去激活目标。仍检查进程、窗口几何和权限，不引入 observationID 或强制观察。
- `insert_text` 面向观察结果中明确支持该动作的普通 `AXTextField`。传 `elementID` 和 `value`，读取完整实时文本/UTF-16 选区，计算并设置新 `AXValue`，再恢复插入末尾的光标；空字符串删除选区。拒绝密码、只读控件及非法代理对边界。不激活应用、不改剪贴板、不发送键盘事件。此路径不是富文本编辑器，不承诺原生键入/撤销语义；不是所有输入框都支持。写后验证失败属于效果不确定，禁止重放。
- 本机 Electron 44.4.5 实测 `AXSelectedText` 报告可写但替换没有生效，最终实现不使用该 setter，也不在失败后切换输入路径。`set_value` 同时修复了异步 AX 更新时立即回读导致的假失败：等待值变化，不重复写入。
- 每个节点的 role/subrole/identifier/title 改为一次 `AXUIElementCopyMultipleAttributeValues`，保留 ID 计算、遍历预算和每步实时解析。读取失败停止解析，不以缓存身份继续操作。独立 Electron 的 23 节点、12 轮交替微基准中，属性相同，调用次数 92 → 23，中位 1.73ms → 0.90ms；仅代表身份属性读取，不代表完整动作耗时。尚未改为原生整批执行或复用 pointer worker。

验证：Swift Debug/Release 各 107 项、Electron Host/Bridge/权限 34 项、Core computer/tool/plugin 和 Engine Computer 测试通过。独立 Electron 验证中文/emoji 替换、连续插入、删除、只读/密码拒绝，前台、剪贴板、另一进程未变化；AppKit 拖拽验证其他应用切换继续、目标接管停止，均恰好一次释放、鼠标位移 0。未操作真实应用数据，未打包发布。Core 工具契约与 Desktop Helper 需一起构建；未提交时可通过 `PUDDING_CORE_DIR` 使用本地 Core，冻结发布候选后再更新 `core.lock.json`。

```sh
node scripts/computer-use-electron-smoke.cjs --background-text --helper /absolute/path/PuddingComputerUseHelper
node scripts/computer-use-background-pointer-smoke.cjs /absolute/path/PuddingComputerUseHelper appkit --switch-foreground
```

### 2026-11-13 真实模型与真人并行复核

- 新增显式启用的 `computer-use-live` Desktop smoke，使用隔离 home、真实 daemon/Helper、独立 Electron 输入框和 AppKit 前台守卫。模型只能访问本次测试的 PID/window；凭据通过用户指定的开发版正常接口读取，不输出或保存明文，不加载真实会话。真实模型调用须另行授权；同一输出目录排他创建请求计数文件，跨重启/并发合计最多 12 次，不可换目录重置已批准的额度。
- 本次 DeepSeek Flash 请求累计 11 次。最后一轮用 5 次请求完成插件加载、观察、一次合并插入、最后观察与回复。独立 DOM 确认 `前缀[]后缀 → 前缀你好🙂!后缀`，光标位于新插入文本后、原后缀前；1 次可信 input、无键盘/IME 事件。1467 次前台采样保持守卫，目标未置顶。该轮真人输入正常，但没有与唯一写入重叠，因此组合测试的整体失败状态保留，不冒充真人并行通过。
- 随后不调用模型，独立做 20 次原生后台插入：值/光标正确、20 次可信 input、无键盘/IME 事件；4 次真人按键与写入时间重叠。用户确认期间主动切换了另一个 Electron 应用，目标始终未成为前台、遮挡顺序未变。原始测试的“守卫必须一直前台”断言失败保留；这与产品允许用户切换其他应用的规则不同，不能据此判断工具抢焦点。验收脚本现区分自动与真人模式：真人模式允许其他应用切换，仍拒绝目标或 Helper 进入前台；该判断已补单元回归，未重新消耗模型额度。
- 独立复核使用额外 Helper 时，本机出现空闲停止采集后 ScreenCaptureKit 回调未完成/超时；当轮未定因，后续对照见下节。模型测试以测试窗口私有 IPC 的只读 DOM/选区/事件作独立结果依据，仍要求模型最后真实观察，不以模型自述代替验证，不重放写操作。
- 模型复盘暴露了 `restores the caret` 的歧义，工具与插件提示词已改为“光标放在新插入文本之后、原后缀之前”。未提交或发布；当前完整候选签名包与更多应用兼容性仍需验收。

入口：`PUDDING_SMOKE_SCENARIO=computer-use-live`。显式配置 `PUDDING_CU_LIVE_SOURCE_HOME`、`PUDDING_CU_LIVE_PROFILE`、`PUDDING_CU_LIVE_MODEL`、`PUDDING_CU_LIVE_APPROVED_ORIGIN`，固定 `PUDDING_SMOKE_OUTPUT` 保存额度与证据。可选 `PUDDING_CU_LIVE_HUMAN=1` 等待用户点击独立窗口的开始按钮；默认不需要真人配合。测试前台稳定性期间不要修改会触发开发版重启的源码。

### 2026-11-13 采集空闲恢复对照

- 裸 Swift Release 可执行文件在双 Helper、35 秒空闲后复现超时；同一份当前可执行文件组装为正常 `.app` 后，单 Helper、双 Helper、持续画中画三个场景通过。已安装 Developer ID 签名 Helper 的双 Helper、画中画场景也通过。问题定位到裸二进制测试启动方式，尚未隔离到具体 macOS 元数据字段；没有修改产品 Swift 逻辑、增加重试或延长超时。
- 三个测试入口（原生夹具、Electron 后台文本、真实模型 smoke）共用 `prepareSmokeHelper`：裸二进制用现有打包脚本在本次临时目录组装并 ad-hoc 签名；已打包 Helper 原样使用。不修改原二进制，不重新签名已安装 App，不新增产品运行限制。
- 原生夹具新增显式 `--capture-idle`：每个场景实际等待 35 秒，跨过 30 秒释放期限，验证后续观察、文本写入与回读、新 PNG；双 Helper 独立读取新值，画中画继续产生同一 PID/window 的帧。不靠强制刷新、重放写入或跳过失败通过；结束校验夹具正常退出。
- 当前源码 Release 构建及原生测试 107 项（XCTest 5 + Swift Testing 102）、Host/画中画/测试入口 32 项通过；新增空闲回归三个场景及正常退出校验通过。Electron 后台文本首轮未发现输入框而失败；增加字段诊断后四个全新进程场景均通过，覆盖 Unicode、光标、删除、密码/只读拒绝、前台/剪贴板/另一实例不变。首轮失败保留，当轮未定因，后续定位与修复见下节。
- 本轮没有模型请求、真实应用数据操作或安装包替换。已安装 Helper 的通过不等于当前完整 Core/Desktop 候选已签名验收；后续仍需冻结匹配版本并跑完整签名包回归，再评估发布。

```sh
PUDDING_COMPUTER_USE_HELPER_BIN=/absolute/build/PuddingComputerUseHelper \
PUDDING_COMPUTER_USE_FIXTURE_APP=/absolute/Fixture.app \
node scripts/computer-use-fixture-smoke.cjs --capture-idle
```

复核测试应使用项目 CI 同版 Node 24；Node 20.11 的实验性 mock timers 会在 `clearTimeout(null)` 内部抛错，不能据此修改正常的画中画释放逻辑。

### 2026-11-13 Electron 首次 AX 建树竞态

- [Electron 44.4.5 源码](https://github.com/electron/electron/blob/v44.4.5/shell/browser/mac/electron_application.mm#L300) 对 `AXManualAccessibility` 的启用有两秒防抖，随后才通知渲染线程生成 AX 树。原 Helper 的建树等待也只有两秒，两者期限相撞，渲染调度稍慢便提前返回窗口外壳，并非选错窗口或元素 ID 失效。
- 在已完成 DOM 加载的隔离页面，让 400ms 渲染工作与启用时刻重叠：旧 Helper 首次返回同一 PID/window 的 9 个外壳节点、`truncated=false`、无输入框；100ms 后再次观察得到 23 个节点和输入框，DOM 独立读取始终为 `initial`。普通冷启动 25 轮未复现，受控延迟则在首轮稳定捕获，避免将偶发通过当作修复。
- 首次启用后的等待改为五秒单调时钟预算，实际 WebArea 或可用原生内容一就绪便立即返回；调用方的节点预算导致截断时直接返回截断结果，不白等。只在同一请求内重新读取 AX，不重设启用标志、不重放任何写操作、不激活窗口、不增加 observationID 或要求 LLM 二次观察；只有无法识别内容的窗口外壳才继续有界等待。读取异常和取消直接传播。
- 可重复回归复用现有 Electron 夹具与后台文本 smoke，新增 `--ax-startup-delay`；不预先强制打开 Electron 无障碍支持，验证的就是 Helper 第一次观察返回的输入框。旧 Helper 在此用例失败，新 Helper 需通过同一个断言后继续验证后台编辑。
- 验收：旧 Helper 的受控延迟回归失败；修复后的当前 Release Helper 连续三轮受控延迟、一轮正常冷启动均通过首次观察和后台编辑断言。原生测试 111 项通过（XCTest 5 + Swift Testing 106），含延迟就绪、已就绪立即返回、无 WebArea 有界等待、读取异常和取消传播。未替换安装版、未发版，也未调用模型或操作真实应用数据。

```sh
node scripts/computer-use-electron-smoke.cjs --background-text --ax-startup-delay \
  --helper /absolute/current/PuddingComputerUseHelper
```

复核补修：仅用 WebArea 判断就绪会让 Electron 原生文件面板白等五秒（实测 5.7s），原生面板可能报告 `AXStandardWindow`，不能只看 `AXDialog` 子角色。现在将原生输入、列表、表格等内容控件，以及 dialog/sheet 纳入就绪判断；仅窗口、分组、菜单和关闭/最小化/缩放按钮仍不算渲染树就绪。修复后同一空测试目录面板约 0.66s 返回。非 Electron 不进入该等待路径：独立 AppKit 观察约 109ms、写入约 92ms、复选框按下约 112ms、观察与截图约 241ms，值和状态真实变化；仅为本机隔离场景测量，不是通用性能承诺。

系统文件面板的搜索框和视图按钮没有提供可读 value/selected，尝试以这些属性断言动作结果的新增测试不成立；保留其观察/时延回归，动作效果使用原生 AppKit 与 Electron 输入框的明确状态验证，不把投递成功当作效果确认。原生单元回归为 112 项（XCTest 5 + Swift Testing 107），新增原生 dialog、sheet、标准文件面板、窗口外壳和截断的边界断言。修复后延迟建树及“一节点截断→完整观察”两条真实 Electron 后台文本回归均通过；中文/emoji、光标、删除、密码/只读拒绝与前台/剪贴板/其他实例不变的断言保留。

```sh
node scripts/computer-use-electron-smoke.cjs --native-dialog \
  --helper /absolute/current/PuddingComputerUseHelper
node scripts/computer-use-electron-smoke.cjs --background-text --ax-startup-delay --low-budget \
  --helper /absolute/current/PuddingComputerUseHelper
```

独立兼容性发现：本机独立 NSAlert 的 ScreenCaptureKit 可采集窗口与 AX 对话框属于同一 PID，但窗口 ID 和 frame 不同（采集范围含外层效果）；窗口解析在进入就绪等待前即返回 `computer_window_not_found`。这不是建树等待修改引入的退化，当时未解决；后续的独立调查与修复见下节，不能据建树等待回归宣称所有原生弹窗兼容。

### 2026-11-13 NSAlert 呈现子窗口与 AX 父窗口映射

- 根因：隔离 NSAlert 中，ScreenCaptureKit 只列出可见的呈现子窗口（实测 ID 9913、410×342），AX 返回未单独显示的父对话框（ID 9912、260×192）。WindowServer 的 parent ID 明确为 `9913 → 9912`；并非仅靠边框差或相近位置推断。旧 Helper 对同一夹具返回 `computer_window_not_found`。
- 窗口选择优先级为“唯一真实 ID → 已核验的 NSAlert 父子关系 → 缺少 ID 时的既有几何匹配”。`AXWindowNumber` 缺失或为零时，尝试读取实际 AX window ID；已知不同 ID 的窗口不能再凭相同 frame/title 通过。普通窗口有精确 ID 时立即返回，不查询父子关系；可选 AX ID API 不可用时，缺 ID 的普通窗口保留原来的 frame/title 兼容路径。
- `NativeDialogWindowMapping` 只处理 `AXDialog`/`AXSystemDialog`：读取系统直接父子关系及同一 CG 全窗口快照；子窗口、父窗口、AX 候选必须同 PID，ID 精确对应，两侧几何一致，且子窗口可见、父窗口未单独显示、候选唯一。没有包含关系、固定边距或普通标题匹配。已读到关系但校验失败或有歧义时直接拒绝，不再退回几何猜测。
- `optionIncludingWindow` 实测即使指定精确 ID 也会漏掉 offscreen 父窗口，因此必须从 `optionAll` 同一快照中提取这两个精确 ID；该元数据不作为其他窗口内容返回给模型。首次真实回归因这一点仍失败，修正后同一断言通过，没有放宽成功标准。
- 观察和 AX 动作重用这条实时映射，显式窗口匹配也使用相同规则；对外始终保留原可截图窗口 ID 与 frame，AX 控件 frame 保持全局坐标，防止混用内外窗口坐标。截图采集、指针投递的目标 ID 均未改写；不激活窗口、不缓存映射、不增加 observationID。
- `_AXUIElementGetWindow` 与 WindowServer 查询通过动态符号查找作为可选能力，签名参考 [yabai 的原生声明](https://github.com/asmvik/yabai/blob/master/src/misc/extern.h)；非公开 API 缺失、关系不完整、跨 PID、歧义或失效仍拒绝匹配，不猜窗口、不自动前台降级。当前只是本机 macOS 验证，不代表所有系统版本都支持这条兼容路径。
- 验收：原生 XCTest 5 + Swift Testing 109、Node smoke 基础测试 7 项通过。两个独立 NSAlert 实测首轮截图/观察约 0.59s，图片可辨且控件坐标对应；AX press 真正触发确认回调，关闭后旧 ID 的观察/动作被拒绝，另一实例保持打开。原生文件面板约 0.61s 正常返回；普通 AppKit 观察、输入框写入、复选框状态改变和截图通过。普通 Electron 延迟建树及后台 Unicode 编辑回归通过，前台/剪贴板/另一实例不变；首轮因前台切到既有开发版未通过前台不变断言，保留失败记录，在用户确认不操作后同一断言复核通过。
- 未更换已安装应用、未发版，未调用模型或操作真实应用数据。独立临时夹具均已退出。

后续误匹配复核：发现上轮“先 frame、再父子映射”的优先级会被同 PID、同位置同尺寸的普通窗口抢先命中；显式焦点/抬升校验只传入一个候选，也会把歧义误看成唯一。现已统一选择顺序，焦点校验先核对 PID，再从该 App 全部 AX 窗口中解析并比较实际 AX 引用；抬升复用已经读取的完整候选列表。新增纯逻辑回归先证明已知 ID 冲突会错误通过，补修后通过；真实 AppKit 夹具以系统实际呈现范围摆放重叠窗口，旧 Helper 报告 `alert resolved to the unrelated overlapping window`，新 Helper 同一断言通过，确认回调发生且普通窗口内容不变。夹具等待 NSAlert 启动动画结束后再摆放，仍严格检查最终完全重叠；Electron 模态循环无法处理布置窗口的 IPC，因此该场景使用原生夹具，不跳过断言。

复核验收：原生 XCTest 5 + Swift Testing 113 项通过，Release 两个产品构建成功。真实重叠夹具额外通过显式抬升与键盘焦点检查：对同坐标但未聚焦的普通窗口请求按键返回 `computer_window_not_found`，正确 NSAlert 可接收测试方向键，再由 AX press 确认关闭。普通 Electron 延迟建树/后台 Unicode 编辑、NSAlert 双实例隔离、原生文件面板和 AppKit 观察/写入/复选框/截图均通过；Electron 前台、剪贴板与另一实例保持不变。测试进程全部退出，未更换安装版或发版。这些是本机已测场景的结论，不是任意 App/系统版本兼容承诺。

```sh
node scripts/computer-use-electron-smoke.cjs --native-alert \
  --helper /absolute/current/PuddingComputerUseHelper
PUDDING_COMPUTER_USE_FIXTURE_APP=/absolute/current/Fixture.app \
PUDDING_COMPUTER_USE_HELPER_BIN=/absolute/current/PuddingComputerUseHelper \
  node scripts/computer-use-fixture-smoke.cjs --native-alert-overlap
# 可选前台隔离测试：额外验证错误焦点窗口拒绝、正确弹窗可接收按键。
# 上一命令增加 --window-focus-check；仅操作测试夹具。
```

### 2026-09-09 后台指针投递（含当前规则更新）

已接入当前源码的 `builtin_computer_act.actions[] → Go Manager → Electron bridge/权限协调 → Swift Helper → 同一可执行文件的短生命周期 worker`。这是现有生产代码路径的接入，不是已安装 release 的发布验收；没有替换或重启正在运行的开发/发布应用。

- 每项 pointer 省略 `delivery` 或传 `delivery: "background"` 均走后台路径；只有显式 `delivery: "foreground"` 才走前台 HID 路径。Go action 规范化和原生 CLI/protocol 校验均落实此默认值，Electron 只透传、不引入另一套默认策略。后台支持左/右键单击、左键双击、左键拖拽和双轴像素滚动。已删除原系统计算器/邮件/日历兼容白名单；仍保留 session/App 审批、既有受保护 App 策略、真实 PID 启动标记及 bundle/可执行文件身份校验。没有自动前台 fallback；移除白名单不代表所有 App 都兼容。后台失败本身不证明必须前台：窗口失效先重新获取窗口，权限失败交由权限引导，效果未知先检查而非重放。键盘目前仍要求前台；可用后台 `set_value` 或其他后台动作完成时，不应为方便而切到键盘/前台。只有真正需要前台或用户明确要求时才使用前台路径，切换焦点需事先获准。这是工具默认值与模型行为约束，不新增第二套运行时授权状态。
- 复用原有 session/App 审批、全局动作队列、`completedCount` / `failedIndex` / `outcome`。结果中的 `delivery` 必须与请求匹配，不能把前台投递冒充后台成功。批次后的只读检查见上文「操作后观察与结果确认」。
- 事件使用窗口内坐标及 PID 定向投递，围绕确定的手势事件计划发送合成 AppKit 激活/去激活通知；不调用实际 activate/raise、全局鼠标移动或全局 HID。目标 App 仍可能自行激活；检测到目标真实前台状态变化后停止后续事件并返回不确定结果，用户切换其他应用不停止。不能承诺任意 App 都不置顶。它会临时影响目标内部 active/key 状态，不能表述为“内部焦点完全不变”。用户真正激活目标后，不反向去激活。
- 每步检查进程启动标记、窗口身份/几何、权限及目标真实前台状态。检查的是执行时事实，不要求模型刷新快照。窗口内坐标依赖非公开 `CGEventSetWindowLocation`，符号缺失直接失败，不推断其他 macOS 版本兼容。
- 操作开始时绑定 App 和真实窗口；执行及恢复中由 `proc_pidinfo` 启动标记和 `proc_pidpath` 可执行路径确认进程身份，不反复依赖 `NSRunningApplication` 的瞬时 App 元数据。身份读取失败不等于目标已退出，不能因此清空 journal；已确认 PID 消失或身份改变才跳过对旧目标的恢复。worker 向已退出父进程写回结果使用可抛 Swift I/O，不再因 broken pipe 触发未捕获的 Objective-C 异常。
- 窗口身份和可见性共用 WindowServer 全窗口查询。新输入仍要求正常可见窗口及原几何；恢复允许同一 PID/window ID 的隐藏、最小化窗口收到一次对应 mouseUp。窗口不可见不等于已销毁；查询不可用或元数据不完整时抛错并保留未解决 journal，不将查询失败当作空列表。`NSWindow.close` 与系统窗口销毁不是同一时刻，窗口仍存在时允许清理，确认不存在后不再向旧窗口投递。
- Helper 和 worker 共用每用户临时目录中的单字节恢复 journal；以 PID + 进程启动标记加独占锁，记录激活/按下/释放阶段；低两位为阶段，高六位为当前按下/拖拽事件索引。父子进程共享同一确定性事件计划，异常释放使用对应按钮、点击次数和最后 journaled 坐标。双击按 `1/1/2/2` 发送，拖拽发送 down、8 个中间位置和 up；滚动没有按住按钮。AX、键盘和前台指针也取得同一目标输入锁，防止 Helper 重启后与尚在恢复的 worker 重叠。它不是第二套权限或会话状态。
- 调用方退出后，worker 通过控制管道 EOF 停止后续事件并恢复；worker 退出后，调用方必须先确认其已退出才接管恢复。取消仍沿用 Host 的有界 drain，已在途手势可能完成，不保证瞬时撤销。中断后可能由清理的 mouseUp 完成点击或拖放，返回 `unknown`，不重放。双方同时强制退出不能保证立即恢复；遗留非 idle journal 会拒绝继续输入，须重启目标应用。进程退出与事件投递之间不提供指令级恰好一次保证。

最小示例（窗口和坐标须替换成实际已知目标）：

```json
{"appID":"com.apple.iCal","windowID":42,"actions":[{"type":"click","x":0.5,"y":0.4}]}
```

后台双击使用 `type:"click", clickCount:2`；右键使用 `type:"click", button:"right"`。拖拽使用 `type:"drag", x, y, toX, toY`，滚动使用 `type:"scroll", x, y, deltaX, deltaY`。每项均可省略 `delivery`，与单击共用原 `actions[]`；无需 observationID 或每步重新观察。

通用手势的隔离真实回归（实际源码 Helper 投递，原型只作接收/监测）：

```sh
node scripts/computer-use-background-pointer-smoke.cjs /absolute/current/Helper appkit
node scripts/computer-use-background-pointer-smoke.cjs /absolute/current/Helper electron
node scripts/computer-use-background-pointer-recovery.cjs /absolute/current/Helper
node scripts/computer-use-background-window-lifecycle.cjs /absolute/current/Helper
```

本次默认值回归（2026-09-09）：`make test`、216 项 Electron 测试、102 项原生测试通过；Go 与原生 CLI/protocol 覆盖省略、显式后台、显式前台三种输入，参数错误和后台失败不自动观察、重试或激活。临时开发签名 Helper 通过上面两个 pointer smoke，在 AppKit/Electron 独立接收窗口各执行 5 种省略 `delivery` 的手势，10/10 实际效果通过；共 1228 次采样，鼠标最大位移 0，前台和窗口遮挡顺序不变，前台守卫无误输入。未替换或重启现有 Pudding；这不是已安装 release 或真实 LLM 的验收。

以下日历和候选包记录属于本次扩展之前的有限单击阶段，不是本次新增手势的 release 验收。

真实链路回归入口：

```sh
node scripts/computer-use-background-integration.cjs /absolute/path/to/current-source/PuddingComputerUseHelper
```

该手动测试要求已有权限、中文系统日历月视图及唯一窗口；只切换下一月/上一月，以独立前台窗口遮挡目标并采样。Go 测试默认跳过，runner 才显式启用。新 Helper 的日历回归确认 `2026年9月 → 10月 → 9月`，575 次采样前台不变、鼠标位移 0、guard 无误输入。首轮鼠标位移约 399 pt 的失败记录保留，没有覆盖或当成通过，详见第十一轮记录。

随后使用当前源码 Helper 完成 9 项真实进程回归：正常单击；Helper/worker 在三个 journal 阶段被 SIGKILL；Host signal 取消；两个独立 Host 同目标竞争。9/9 通过，恢复 journal 均为 idle，日历恢复原月份，3006 次采样前台不变、鼠标位移 0。取消时已在途单击仍可能完成，正确返回 `unknown`，不是回滚保证。此测试不经过完整 Engine 会话，也没有接收端内部 active/key 探针。

Engine 取消链路补充：工具已经返回的实际结果必须先进入 canonical messages 并发布，再结束取消 turn；不能丢失完成前缀或未知效果。Manager 每个批内动作派发前检查现有 context，停止未开始项，保留在取消 drain 期间完成的项。5 个确定性 Engine/审批/Manager 场景及 20 轮竞态回归通过；重新构造 Engine 后可从 canonical 历史读到原部分结果，不自动重放。见第十三轮。

上述 runner 加 `engine` 参数的完整日历往返已通过：脚本模型经过 App 加载、一次 session/App 审批、访问已有窗口和一次观察，以单个 `actions[]` 完成 `9月 → 10月 → 9月`；canonical 工具结果包含两项后台成功投递。真实 Engine/Manager/Electron bridge/Helper/worker 链路测试用时 3.20 秒，799 次采样前台不变、鼠标位移 0、遮挡窗口无误输入，临时进程已清理。使用隔离 store，未操作当前 daemon 或安装包 UI；不等于真实 LLM 或 release 验收。

随后 runner 的 `engine-sessions` 模式（Go `-race`）完成原生多会话/取消三项回归：两个会话串行、取消排队会话不派发、第二步按下时取消在途批次。3/3 通过，2228 次采样前台不变、鼠标位移 0。已在途第二次点击仍完成，但第三步未派发，canonical 保留第一项完成和第二项 unknown；测试观察实际月份后另发反向导航恢复原月份。仍使用脚本模型和隔离 store，不承诺取消回滚或任意瞬间恰好一次。

当前源码 0.3.0 的 arm64/x64 Developer ID 签名、Apple 公证及完整包校验已通过；两架构 Helper 与已安装 0.2.11 的签名身份一致。产物与证据见第十五轮，未安装或公开发布。

仍待完成：新签名包交互、父/子进程 TCC 归属和升级、权限撤销、多屏缩放、目标关闭/重启及持续真人并行回归。签名身份一致不能代替实际权限与升级验收。双方同时强制退出及投递原子性限制仍在；三款应用也仅证明指定控件场景，不代表所有控件。这些是原有限单击候选包的验收边界；本次扩展仍需独立签名包验收，不作为通用兼容承诺。

### 2026-09-06 第一轮能力补齐

- `use_app` 保留必填 `appID`，新增 `appPath`、`pid`。原生层校验路径的 bundle ID；多个匹配实例返回 `computer_app_ambiguous`，不再按前台或最小 PID 猜选。`list_apps.instances` 返回运行实例的路径和 PID。会话授权、启动所有权仍只有原有事实源。
- `act.actions` 新增 `focus`、`select_text`、`press_key`、`type_text`、`paste`。`select_text` 使用唯一精确子串及 UTF-16 范围，拒绝歧义；键盘输入逐次验证前台 PID、窗口和非安全控件。输入中断后若已发送部分文本，结果为 `unknown`，不重放。
- `press_key` 发送物理按键，遵循当前输入法；`type_text` 发送已提交的 Unicode 文本。`paste` 替换系统剪贴板并发送 Cmd+V，提供的文字会留在剪贴板中。
- `observe` 默认仍读取 AX。设置 `includeScreenshot=true, includeAccessibility=false` 可只截图；请求两种通道时独立返回结果或 `observationError` / `screenshotError`，一项失败不会丢弃另一项。
- 按 [Electron 官方接口](https://www.electronjs.org/docs/latest/tutorial/accessibility) 启用 `AXManualAccessibility`。真实回归证明首次建树、焦点和选择范围更新均异步；只在首次启用时等待建树，写入后轮询确认状态，均不重复发送动作。
- 保持同一 session + app 的一次授权、全局写队列及失败后停止语义；新增动作的审批说明覆盖简中、繁中和英文。

回归入口：

```bash
make computer-use-helper-test
make computer-use-product-smoke
make computer-use-electron-smoke
# 当前已选中 macOS 简体拼音时运行；测试不会切换系统输入法。
make computer-use-electron-ime-smoke
```

已验证：两个同 bundle ID 的独立 Electron 实例、路径不匹配拒绝、精确 PID 操作、另一实例未改变、首次 AX 建树、图片独立读取、中文/emoji 输入和选择替换、粘贴、Tab、Cmd+A、Cmd+F 菜单、Esc 关闭对话框、非前台和密码控件输入拒绝。拼音回归走真实模型工具 → Engine → Manager → Electron bridge → Swift helper，验证 `nihao → 你好` 及原生 composition 事件；原有 AppKit Fixture 产品回归通过。

尚未覆盖：其他输入法和键盘布局、更多第三方应用、大文本吞吐与长时间稳定性。下一轮再做 AX 子树查找/条件等待、观察输出体积和长任务恢复；持久脚本仍属后续范围，后台指针最新进展见上节有限预览。

### 2026-09-06 Computer Use 窗口预览

- 会话区达到 1184px 时，浏览器和 App 的操作小窗独立悬浮在任务和产物卡片下方。没有卡片时放在聊天区右上角，展开 Live 时放在通话区右上角。小窗不改变正文和输入框布局。长产物列表独立滚动。
- 画中画只显示有效窗口画面，不附加顶部标题栏、应用图标或标题栏状态指示；应用名和状态保留在悬停提示与无障碍描述中。加载期间不创建卡片；窗口失效或采集失败立即移除卡片，不显示“窗口预览已停止”或保留旧图，工具错误仍由对话展示。预览按窗口当前内容宽高比显示；读取每帧的 `contentRect` 和 Retina `scaleFactor` 裁去采集缓冲区留白，实时跟随窗口横竖比例变化。画面最大宽度 240px，高度不超过 `min(240px, 30vh)`，同时受可用宽度限制，始终等比缩小。
- 同一 session/turn 按 App 保留各自最近操作的窗口，多个 App 预览以每层 12px 偏移相互遮挡，最近操作的 App 在最上层；同一 App 换窗口替换自己的卡片，不影响其他 App。每个 App 从自己最后一次 Computer Use 活动起独立计时 30 秒，超时关闭自己的采集并移除卡片；普通截图帧不续期、不改变层叠顺序。活动顺序和到期时间均由 Electron 维护，通过 IPC 传给前端，前端不另设续期事实源。
- 仅用于展示。点击通过原生桥接将同一 bundle ID、PID、window ID 的窗口置前，不转发键盘、指针输入，也不自动展开工作区。
- 执行请求从 `Call.TurnID` 透传私有请求头，原生桥接通过权限协调后发布显式 session/turn/window 活动。Electron 负责采集生命周期，前端沿用现有运行 turn 和工作区状态，不向 daemon 写入前台或工作区展开状态。
- 签名 Helper 的独立只读进程通过 ScreenCaptureKit 采集单个窗口，最多 5 FPS、640×480；显式使用 BGRA 采集并以 PNG 传输，保留窗口圆角和半透明边缘，避免默认 YUV 格式把透明区域变黑。单帧 JSON/base64 上限 2 MiB。画面仅在内存中经 preload IPC 展示，不写文件，不加入消息、附件或模型上下文；每个渲染端至多一个未确认帧，只保留最新画面。
- 页面不可见时停止采集；恢复可见后恢复尚未超时的同一 PID 窗口。工作区开合后会话区仍足够宽时复用当前采集。会话区变窄时暂停采集，变宽后恢复仍在有效期内的目标。进入专注浮窗时释放预览。取消、会话切换、页面重载、窗口关闭及 Electron 退出均释放采集；正常 turn 完成后停止采集，最后一帧只保留到各 App 原有的活动截止时间，不重新计时。新的 turn 清除上一轮保留画面，普通聊天不会重新创建预览。采集失败不自动重试原生操作。

隔离桌面回归（需先构建开发 daemon、Helper 和 Fixture）：

```bash
PUDDING_SMOKE_SCENARIO=computer-preview \
  web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron \
  electron/smoke/workspace-dev-smoke.cjs
```

已验证：真实 AppKit 窗口帧、内容变化及横竖窗口实时缩放，20 个产物时列表滚动和预览布局，窄窗口与两种主题，点击精确窗口置前、跨 session/turn 隔离、取消/完成/应用退出清理。2026-09-09 隔离源码桌面回归另覆盖：失效目标从未创建预览 DOM、两个不同 bundle ID 的真实 App 卡片层叠及操作置前、独立 30 秒到期释放、单 App 失效不影响另一个、普通聊天不复活历史预览。另通过会话切换、历史阅读位置、流式跟随和对话搜索回归。

布局补充回归：1440px / 720px 窗口下关闭全部产物后，预览距会话区域顶部、右侧各 16px，`data-activity-rail` 不再因预览单独启用；预览移除前后正文及输入框列的位置和宽度完全一致。有产物时，预览在卡片下方且不属于卡片内容，出现预览也不改变聊天列布局。该检查运行于临时数据的源码 Electron/Vite/daemon，不代表安装包已更新。

工作区连续性回归：展开、进入／退出专注、收起时，卡片及图片 DOM 节点、原生采集子进程、活动截止时间保持一致；展开后修改测试 App 内容仍收到新帧。预览在聊天右上角可见，不进入工作区或外部产物卡片。实际隐藏测试窗口会停止采集，重新显示后恢复同一目标且不续期。此可见性检查临时恢复 Electron 默认后台节流：关闭节流会让隐藏窗口的 `document.visibilityState` 仍为 `visible`，不能用于验证页面隐藏逻辑。

2026-09-09 此轮前端 33 项、Electron 预览 11 项、构建及隔离桌面 15 项断言通过；任务完成后展开／收起也保留原图片节点，不重启采集，沿用原截止时间。桌面证据位于 `/private/tmp/pudding-preview-workspace-v6V28x/result.json`。该轮另出现测试 App 的 `computer_window_raise_failed` 日志（AXRaise 返回成功但目标仍被判定遮挡），原因未定位，不能将断言通过解释为原生置前链路无异常；本次未修改该链路，也未打包发布。

0.3.1 候选收尾补强：旧 smoke 只等目标 App active，没有等待整个 reveal 请求；现在逐次等待原生请求最终成功，并将全部请求/失败记录入结果，拒绝额外请求。隔离诊断轮一次、严格回归四次点击成功；后者覆盖同一 bundle 的两个进程及第二个 App，16 项断言通过（`/private/tmp/pudding-release-preview-strict-BACtYF/result.json`）。没有复现历史错误，也没有据此增加重试或降低可见性判定；历史异常仍列入[最新签名包验收](https://github.com/teatak/pudding/releases/tag/v0.3.1)。

### 0.1 当前 C0 落地

已实现 `native/macos/computer-use-helper`:

- 无提示读取 Accessibility 与 Screen Recording 权限状态,权限请求必须通过显式参数触发。
- 列出已安装的前台 GUI App 身份与运行状态,不读取窗口标题或内容;窗口只由 `use_app` 返回。
- 观察指定 bundle ID 的有限 AX 树,表格和 outline 优先返回可见行,普通值截断,secure text field 永不返回值。
- 使用当前元素路径与语义特征生成指纹 ID;界面结构变化时动作拒绝匹配,不按旧遍历序号误操作。
- 支持控件动作、键盘动作与当前窗口归一化坐标的单击、双击、右键、拖拽和滚轮。
- 在一次原生请求中观察显式 `windowID` 并按需截取同一窗口到 PNG,不录屏、不监听用户输入、不录制或回放工作流。
- 按 bundle ID 启动应用,并按精确 bundle ID + PID 发出普通退出请求;原生层不保存 session ownership。

开发命令:

```bash
make computer-use-helper-test
make computer-use-helper-dev
./bin/Pudding\ Computer\ Use.app/Contents/MacOS/PuddingComputerUseHelper permissions
./bin/Pudding\ Computer\ Use.app/Contents/MacOS/PuddingComputerUseHelper list-apps
```

`computer-use-helper-test` 同时运行 debug 和 release 两种配置。Swift 包将实现模块与薄 CLI 入口分离，测试只链接实现模块，避免 release 测试包同时包含 Helper 与测试 Runner 的入口；对外产品仍是同名 `PuddingComputerUseHelper`，Bundle ID、协议和 worker 的同可执行文件行为不变。问题复现及验证见第十五轮。

开发构建默认使用本机 `Pudding Dev Local` 代码签名证书保持 TCC 身份稳定;可通过 `PUDDING_COMPUTER_USE_DEV_IDENTITY` 指定其它开发证书。缺少该证书时回退到 ad-hoc 签名,辅助功能权限需要手动添加且重新构建后可能失效。

当前也已完成 C1 原生 Host:

- Helper 支持串行 NDJSON 常驻协议,每个请求和响应显式携带 request ID。
- Electron `ComputerUseHost` 按需启动 Helper并将所有请求排成单队列,负责消息大小、超时、取消、崩溃和退出清理。
- 超时、取消或协议失步会终止当前 Helper;已发送写操作返回 `outcome=unknown`,只读操作返回 `outcome=not_started`,均不自动重试。
- 开发启动自动构建并使用 `Pudding Computer Use.app`;arm64/x86_64 发布 runtime 都包含该后台 App。
- Mach-O 内嵌固定 identifier `com.teatak.pudding.computer-use-helper`,发布校验拒绝身份漂移。

当前也已完成 C2 daemon 与模型工具:

- Electron 暴露独立 loopback bearer-token bridge;除权限查询外所有请求必须显式带 `sessionID`。
- Go `computer.Manager` 不保存 observation;所有 session 的写动作全局串行。
- 内置 App ID 为 `computer-use`,包含 `list_apps`、`use_app`、`quit_app`、`observe`、`act` 五个 Work 模式工具。
- 每个 session 首次访问一个 app 时统一审批观察和操作;同 session 后续访问同 app 不再重复审批,项目的“完全允许”模式也不能跳过首次审批。
- 动作传输中断返回 `outcome=unknown` 且不可重试，默认尝试读回原窗口。成功后可通过 `observeAfter=true` 读回。
- transcript 已有可读显示名、图标、分组和简中/繁中/英文文案。

当前已通过确定性 Fixture App 和 Calculator 验证真实 `press`/`set_value`/`select`/`submit`、session-owned quit 与已运行 App 非 ownership 分支。签名安装包和跨版本升级实测仍属于 C4。

## 1. 背景与现有基础

Pudding 已具备 Computer Use 上层闭环的大部分基础:

- [`internal/tool/desktop_screenshot.go`](https://github.com/teatak/pudding-core/blob/main/internal/tool/desktop_screenshot.go):桌面截图进入 session attachment 和模型上下文。
- [`internal/tool/browser.go`](https://github.com/teatak/pudding-core/blob/main/internal/tool/browser.go):已有 observe、screenshot、click、type、scroll 工具语义。
- [`electron/browser-bridge-server.cjs`](../electron/browser-bridge-server.cjs):已有 Electron 与 daemon 之间的 loopback token bridge 模式。
- [`internal/engine/approval.go`](https://github.com/teatak/pudding-core/blob/main/internal/engine/approval.go):已有 session-scoped 审批事件和工具调用暂停/恢复。
- [`internal/app/builtin.go`](https://github.com/teatak/pudding-core/blob/main/internal/app/builtin.go):已有按需加载的内置 App 机制。

当前缺口集中在 macOS 原生控制层:

- 枚举已安装应用,并在明确使用某个 App 时发现其窗口。
- 读取并归一化 Accessibility 树。
- 对 AX 元素执行点击和赋值。
- 按应用或窗口截图。
- 引导并检查屏幕录制、辅助功能权限。
- 应用授权、安全拦截、错误恢复和真实应用验收。

## 2. 目标

MVP 支持:

- 枚举当前可操作的 macOS 应用。
- 观察指定应用和窗口,返回有限的 AX 文本树与交互元素。
- 截取指定窗口或应用画面并作为 session attachment 送入模型上下文。
- 对支持 `AXPress` 的 AX 元素执行一次 press。
- 设置可编辑 AX 元素值。
- 选择可选中的表格行或列表项。
- 对支持 `AXConfirm` 的输入框执行确认提交。
- observation 是按需读取的界面状态快照。动作后按 `observeAfter` 规则读取。
- 用户可随时取消当前 turn,取消尚未开始的动作和正在等待的原生调用。

产品级目标:

- 多窗口、多显示器和常见缩放比例稳定工作。
- 应用退出、窗口关闭、布局变化、权限撤销时返回可诊断错误。
- 敏感和破坏性操作进入审批。
- Helper 签名、notarization、升级和崩溃恢复稳定。

## 3. 非目标

- 不录制用户操作,不从视频学习流程。
- 不生成或持久化可回放 workflow。
- 不在第一阶段支持 Windows。
- 不自动控制当前宿主和 Helper 自身进程、终端、系统安全授权界面或管理员认证;其他独立 Pudding 实例不因此受限。
- 不绕过 CAPTCHA、浏览器安全警告或操作系统权限提示。
- 不把 Computer Use 当作 REST、MCP、内置 Browser 或 CLI 的替代品。存在结构化接口时优先使用结构化接口。
- 不新增后端 focus/current app/current window 状态。
- 不为失败动作增加第二套 AX/坐标/脚本 fallback。

## 4. 架构与所有权

```text
session turn
  -> Computer Use built-in App tools
      -> Go computer.Manager
          -> explicit session/app/window routing
          -> approval policy
          -> one global write queue
          -> token-authenticated loopback bridge
              -> Electron ComputerUseHost
                  -> signed Swift Helper over stdio
                      -> AXUIElement
                      -> ScreenCaptureKit
```

### 4.1 Go daemon

负责:

- 工具定义、参数校验和结构化结果。
- 显式 session 路由。
- 动作审批、取消和超时。
- 全局写操作队列。
- 截图 attachment 存储和 canonical turn part。
- session 关闭时尽力普通退出 session-owned app。

不负责:

- 保存当前前台应用或窗口。
- 直接调用 macOS Accessibility API。
- 直接持有跨 turn AX 元素引用。
- 在不确定动作结果后自动重试。

### 4.2 Electron main

负责:

- 启动、监督和停止签名 Helper。
- macOS TCC 权限检查与权限设置入口。
- 对 daemon 暴露仅 loopback、带启动 token 的 Computer bridge。
- 对 renderer 暴露最小权限状态和设置 IPC,不向 renderer 暴露任意原生操作接口。

### 4.3 Swift Helper

负责:

- 调用 Accessibility 和 ScreenCaptureKit。
- 生成归一化 observation。
- 针对当前 Accessibility 树实时解析 `elementID` 并执行唯一指定动作。
- 在动作前再次验证应用、窗口和元素。
- 通过 NDJSON stdin/stdout 与 Electron main 通讯,不监听网络端口。

Helper 不保存业务 session、模型上下文或用户消息。

### 4.4 全局桌面资源

本机应用 UI 是全局资源,不能按 session 并行写入:

- 原生读写请求统一经过 Electron Host 单队列,与串行 Helper 保持一致。
- 所有写操作经过 daemon 全局队列。
- daemon bridge 请求必须显式携带 `sessionID`;Helper 请求携带独立 request ID。
- 取消 session 只移除该 session 的待执行项,不能影响其它 session。
- 不存在 daemon 级 active session 或 focus session。

## 5. 原生实现

### 5.1 Helper 形态

新增签名 Swift Helper,并作为具有固定 bundle ID 的 `Pudding Computer Use.app` 嵌套到 Pudding.app:

```text
native/macos/computer-use-helper/
  Package.swift
  Sources/PuddingComputerUseHelper/
```

选择独立 Helper 而不是 Node native addon:

- Swift 可直接使用现代 macOS API。
- 原生崩溃不拖垮 Electron main。
- 不绑定 Electron Node ABI。
- 可独立测试、签名和限制通讯面。

开发版使用 `com.teatak.pudding.dev.computer-use-helper`,发布版使用 `com.teatak.pudding.computer-use-helper`。Helper 的 bundle identifier、签名 identity 和 designated requirement 必须稳定,否则版本升级可能导致 TCC 权限重新授权。

### 5.2 观察

使用 AXUIElement 获取:

- bundle ID、进程 ID、应用名称。
- window identifier、标题、frame、focused 状态。
- element role、subrole、title、description、identifier、value 摘要、enabled、focused、frame。
- 支持的 AX actions,例如 `AXPress` 与 `AXConfirm`,以及可写 selection 属性。

归一化时:

- 只观察指定窗口,按广度优先遍历并使用统一节点预算（默认 200、最多 1000）,不再另设隐藏深度上限。预算不足时返回 `truncated=true`。table/outline 使用 `AXVisibleRows`,并以每行的绝对 `AXIndex` 生成路径。缺少唯一绝对索引的可见行子树仅可读取,不暴露动作。
- secure text field 只返回角色和位置,绝不返回值或任何动作。
- 普通文本设置 UTF-8 字节上限,AX value 超限时标记 `valueTruncated`。
- `elementID` 在父级身份作用域内优先由 AX identifier 生成,其次由 role/subrole + label 生成;无 identifier 的行使用绝对索引路径,其余无 identifier/label 元素使用结构路径。父级作用域不变时,frame、value 和元素自身路径变化不会改变有 identifier/label 的 ID。窗口标题不参与根身份,避免改标题后所有子元素重新编号。
- 不同父级下的同名控件可分别定位;同一作用域内仍无法唯一解析的控件拒绝动作,不使用位置或其它隐式 fallback 猜测目标。
- 不把原始 AX 指针暴露给 daemon 或模型。

### 5.3 截图

使用 ScreenCaptureKit 截取明确的 window:

- 默认只截目标窗口,不截取其它应用。
- 返回逻辑坐标、像素尺寸和 scale factor。
- 截图存储继续复用 session attachment 主链路。
- 模型不需要视觉信息时只使用 AX observation,减少隐私暴露和 token 成本。
- 模型请求截图时,AX observation 与截图在同一个 Helper 请求内完成,不在两次调用之间暴露可插入的 Computer Use 操作。

Computer Use 窗口截图由 Helper 的 ScreenCaptureKit 单一路径实现。现有全桌面截图是不同能力,不作为 Computer Use 失败后的 fallback。

Helper 在观察、截图和操作目标窗口期间保持一个只针对该 `windowID` 的轻量 ScreenCaptureKit stream。每步结束后采用 30 秒空闲释放;同一窗口的新操作会重置计时,避免连续操作时系统标识反复闪烁。stream 帧直接丢弃,不录制、不保存;它只用于让 macOS 显示系统窗口共享标识。标识由系统跟随窗口移动和缩放,也可能出现在普通桌面截图中。Pudding 不再自绘第二套悬浮提示。

### 5.4 动作唯一实现

| action | 唯一实现 | 完成条件 |
| --- | --- | --- |
| `press` | AX `AXPress` | action 返回成功且目标仍属于指定 app/window |
| `set_value` | AX set value，仅支持可写的原生字符串 AXValue | 重新读取原生字符串值与期望完全一致；数字、布尔和只读值不宣告此动作，也不做隐式转换 |
| `select` | AX `AXSelected=true` 或父容器 `AXSelectedRows` | 重新读取 selection 包含目标元素 |
| `submit` | 优先 AX `AXConfirm`;否则仅向目标 PID 发送一次 Return key-down/key-up | 元素必须已聚焦、启用、非安全且为可编辑单行文本控件，不额外激活 App |
| `click` / `drag` / `scroll`，显式 `delivery=foreground` | 目标 App 已前台时，通过系统 HID 发送受限指针事件 | 接受当前窗口左上角为 `0,0`、右下角趋近 `1,1` 的归一化坐标;执行前实时校验目标 App 前台且目标窗口在坐标处最上层;成功只代表事件已投递 |
| `click` / `drag` / `scroll`，默认或 `delivery=background` | 同 Helper worker 向指定 PID/窗口投递，无兼容 App 白名单 | 左/右单击、左双击、左拖拽、双轴滚动；允许遮挡；校验真实应用身份、进程启动标记、窗口几何和权限；无前台 fallback，成功仅代表投递 |

规则:

- 任一动作失败都不自动改用坐标、键盘、AppleScript 或剪贴板;坐标点击必须由模型显式选择。
- 所有写操作执行前由 Helper 基于实时系统状态验证目标应用、窗口和元素。
- 单次 `type_text` 绑定最初的焦点控件，每个字符前继续校验同一窗口与同一 AX 控件。同窗口内焦点切换也会停止输入；首字符前停止为 `not_started`，已发送前缀后停止为 `unknown`，不重放文本。后续独立输入请求可绑定新的控件。
- 所有调用都传 `actions` 数组，单动作传 1 项，连续动作传 2–32 项。先检查批次返回的快照，信息不足时再调用 observe。
- 每一步都针对实时 AX 树或窗口几何重新验证。语义动作只遍历身份字段，在目标上检查动作能力。完整控件数据在观察阶段读取，不跨动作缓存 AX 对象。仅在目标均已知且中间状态无需检查时连续执行。前一步可能移动窗口或目标时不得批量执行后续 pointer 动作。
- 多步调用不是事务:遇到首个失败立即停止,已完成动作不回滚、不重试。模型输入和结果项统一使用 `type`;结果返回 `completedCount`、从 0 开始的 `failedIndex` 和已确认动作。`result.failure.outcome` 保留失败项的真实状态;已完成前缀且失败项未执行时,工具顶层 `outcome=partial`、`retryable=false`,不能重放整个批次。

## 6. Observation 契约

示例:

```json
{
  "sessionID": "sess_x",
  "appID": "com.apple.TextEdit",
  "windowID": 42,
  "observedAt": "2026-08-13T08:00:00Z",
  "screenshot": null,
  "text": "window 'Untitled'\n[1] AXTextArea ...",
  "elements": [
    {
      "elementID": "ax_...",
      "role": "AXTextArea",
      "label": "Text",
      "enabled": true,
      "actions": ["set_value"],
      "frame": {"x": 120, "y": 90, "width": 720, "height": 520}
    }
  ]
}
```

约束:

- observation 是无服务端状态的界面快照,不是授权令牌或动作前置条件。
- `elementID` 由元素的稳定 Accessibility 身份生成;模型可在同一 App 窗口仍存在时复用已知 ID。
- Helper 在每次语义动作前重新遍历指定窗口并按稳定身份解析元素;找不到、不唯一、不再支持该动作或属于 secure 控件时拒绝执行。动作解析达到 1000 节点预算而发生截断时，也在写入前拒绝：已扫描前缀中的唯一匹配不足以排除未扫描的同名控件。
- 模型自主决定观察时机：仅在目标未知、必须检查 UI 变化或结果不确定时 observe。已知稳定目标可直接放入一次 `actions` 调用。
- pointer 不依赖 observation token;坐标使用当前窗口归一化空间。默认后台投递采用上节的进程、窗口、权限及前台变化校验；显式前台投递验证前台 App 和最上层目标窗口。
- daemon 不保存 observation registry 或过期时间;当前 AX 树和当前窗口几何是唯一事实源。

## 7. 模型工具

Computer Use 作为 `computer-use` 内置 App,在 Work 模式按需加载。当前提供五个模型工具:

### `builtin_computer_list_apps`

仅在需要从应用名发现 `appID` 时使用。列出已安装前台应用的身份、运行状态和可控状态,不返回权限、窗口标题或窗口内容。

### `builtin_computer_use_app`

按 `appID` 使用应用：默认在后台启动或复用现有进程，不激活、不抬升已运行 App，并返回 `windowStatus` 与 PID 绑定的当前窗口。用户明确要求显示、聚焦或切换到该 App，或者操作确实不能在后台完成且已获准切换焦点时，才传 `foreground=true`；未获准时先询问。session/App 审批不等同于切换焦点授权。后台语义动作、指针和观察不需要激活，目标已在前台也不重复激活。该模式可激活或重新打开窗口。只有 `windowStatus=ready` 时才能继续观察。仅当当前 session 确实新启动该进程时返回 `launchID + PID`;应用原本已运行时不返回 `launchID`,不获得关闭权。

显式前台请求和预览窗口的显示请求共用 `ForegroundPolicy`：已经前台且目标窗口未被其他普通应用窗口遮挡时直接成功，不调用 AXRaise，也不额外要求辅助功能权限。只有窗口尚未显示到前面时才尝试一次 AXRaise；最终以实际前台及窗口顺序判断成功，而非仅凭 AX 返回值。失败保留 AX 原生错误码。过程中失去前台则停止，不循环激活争抢焦点。

应用启动或复用完成后，前台切换失败通过内部 `foregroundError` 与已验证的 bundle ID、PID、`newlyLaunched`、窗口发现结果一同返回。Manager 先保留新启动进程的 session ownership，再向工具报告 `unknown`、非重试错误；后续使用可恢复同一 launchID，session 释放仍能普通退出该进程。原本已运行的应用不取得 ownership。

HTTP 取消发生在排队或权限等待阶段时不启动应用。`use_app` 已投递后，Host 在原请求超时内等待启动结果；仅对身份匹配且明确为新启动的进程，在同一串行队列位置以独立 2 秒预算尝试普通退出，然后结束取消请求。后续操作不能插入启动结果与清理之间。退出被拒绝或未确认时记录目标和原因，不强制退出；Helper 崩溃、超时而未返回身份时仍为 `unknown`，不猜测进程或自动重放启动。

AX 语义操作保持后台执行能力。前台坐标/键盘动作的 `computer_app_not_foreground` 表示该失败项未执行。模型可以选用目标已声明且能完成同一编辑的后台动作。确实需要前台输入时，请用户恢复目标窗口或明确同意切回。观察不是解决前台冲突的必经步骤。后台点击、拖拽和滚动复用同一个指针接口，不自动切换到前台事件路径。

2026-09-08 iPhone 镜像验证记录（不是通用兼容性结论）：

- 独立诊断进程使用 `CGEvent.postToPid`，向已连接镜像的主屏幕时钟组件投递单次左键 down/up，附带目标窗口字段。后台试验中前台应用、鼠标位置未变，但时钟未打开。
- 用户手动切到镜像前台后，同样的 PID 定向事件也未打开时钟，因此不能仅凭该结果断言是“后台状态”导致；该路径未验证有效，没有加入产品或自动 fallback。
- 用现有 Codex Computer Use 点击同一坐标，时钟打开；随后恢复主屏幕。此对照证明目标可点击，不代表 Pudding 的 PID 事件路径已通过。
- 当前源码编译的 Helper 在镜像已前台时执行 `use-app --foreground` 成功返回 `windowStatus=ready`。更早的一次激活未达到前台，返回独立的 `computer_activation_failed`，没有继续执行输入。没有替换或重启开发/发布应用。

### `builtin_computer_quit_app`

只接受当前 session 持有的 `launchID`,并对其对应的 bundle ID + PID 发出普通退出请求。绝不 force quit。返回 `closed=false` 时保留 ownership,停止自动操作并请用户处理未保存内容或确认窗口。

### `builtin_computer_observe`

参数:

```json
{
  "appID": "com.apple.TextEdit",
  "windowID": 42,
  "includeScreenshot": false
}
```

返回 observation。`windowID` 必填,不能使用当前焦点猜测。`includeScreenshot=true` 时,AX 观察和窗口截图在同一个 Helper 请求内完成。

可选的 `query` 在本次采集的控件中按名称、描述、非安全字段的值或 AX 角色查找，忽略大小写，按字面子串匹配。例如用 `"query": "AXTextField"` 找单行输入框，用 `"query": "E-102"` 查工号。模型看到的树用 `"match": true` 标记命中项，并带上父级路径和同一表格行或列表项中的其他控件。操作时仍使用原始 `elementID`。

`query` 需要开启辅助功能观察。它只筛选模型预览，不改变原始快照或截图。只有 `observation.truncated=true` 才表示采集范围不足，此时可以调大 `maxElements`（默认 200，最多 1000）。

### `builtin_computer_act`

参数:

```json
{
  "appID": "com.apple.TextEdit",
  "windowID": 42,
  "actions": [
    {"type": "set_value", "elementID": "ax_...", "value": "hello"}
  ]
}
```

`actions` 必须包含 1–32 项,每项用 `type` 指定动作。不存在顶层单动作字段或特殊 sequence 类型。`set_value` 的 `value` 与语义动作的 `elementID` 均放在对应项中。指针动作禁止 `elementID`/`value`,使用当前窗口归一化坐标,原点为窗口左上角,右下角趋近 `1,1`。`click` 支持单次左/右键和左键双击；`drag` 使用左键起止坐标；`scroll` 使用正数向下/向右的像素 delta。默认指针在后台投递；显式 `delivery=foreground` 支持相同的点击、拖拽、滚动参数，但要求目标 App 已在前台且目标位置无遮挡。两者均只确认事件投递,不宣称 App 状态已改变。`delivery` 不能用于语义或键盘动作。`submit` 只会出现在已聚焦、启用、非安全、可编辑的单行文本控件上。单一数组协议让审批、串行化和 transcript 展示共用一个入口。

连续动作使用完全相同的数组协议:

```json
{
  "appID": "com.apple.calculator",
  "windowID": 42,
  "actions": [
    {"type": "press", "elementID": "ax_clear"},
    {"type": "press", "elementID": "ax_4"},
    {"type": "press", "elementID": "ax_plus"},
    {"type": "press", "elementID": "ax_4"},
    {"type": "press", "elementID": "ax_equals"}
  ]
}
```

每项执行前均在实时 AX 树或当前窗口几何中解析和验证目标。中途失败不会回滚已完成动作,也不会自动尝试剩余动作。

已知窗口、前台状态和目标坐标仍有效时直接复用,不固定执行“激活 → 截图 → 动作”。仅在需要切换前台时调用 `use_app(foreground=true)`,仅在视觉信息缺失或已发生相关变化时请求截图。

新增工具时必须同步:

- `internal/app/builtin.go` 的 Computer App 定义。
- transcript 工具显示名和图标。
- 简体中文、繁体中文、英文 i18n。
- turn activity summary。

### 本机应用显示名

审批卡片和 transcript 应用图标提示共用 `useDesktopApplicationIdentity`。请求显式携带 Pudding 当前语言，查询缓存按 `appID + locale` 隔离；切换语言无需重新授权，旧语言请求晚返回不会覆盖当前名称。

Electron 将语言传给 Helper 的 `app_identity`；Helper 从目标应用的 `InfoPlist.loctable` 或语言目录下的 `InfoPlist.strings` 读取名称，按系统语言匹配规则处理简繁体。没有本地化名称时保留应用原名，不维护应用翻译表。显示名不写回应用清单缓存，不参与 App ID 或 session/App 审批判断。

原生测试覆盖本地化资源和真实计算器的简体、繁体、英文名称；Web/Electron 测试覆盖缓存键和语言传递。桌面回归使用当前源码 Electron、实际 preload/IPC/Helper 和审批组件，检查语言切换及旧请求晚返回：

```sh
web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron electron/smoke/application-identity-smoke.cjs
```

运行前需构建当前开发 daemon 和 Helper（`bin/puddingd`、`bin/computer-use-helper-build/debug/PuddingComputerUseHelper`）。脚本使用临时数据目录和独立 Vite 服务，仅读应用元数据，不申请权限、不提交审批、不操作已安装 Pudding 的会话；截图和报告写入脚本输出的临时目录。

## 8. Bridge 契约

daemon 与 Electron 使用独立 `ComputerBridgeServer`,不复用 Browser CDP 操作实现,也不经 renderer 转发。

建议路由:

| 路由 | 用途 |
| --- | --- |
| `POST /computer/apps/list` | 列已安装应用身份与运行状态,不读窗口内容 |
| `POST /computer/apps/use` | 默认后台启动或复用一个明确 bundle ID；经用户请求显示/聚焦或允许必要的焦点切换后，显式 `foreground=true` 激活或重新打开，并返回当前可发现窗口及 window ID |
| `POST /computer/apps/quit` | 普通退出一个明确 bundle ID + PID |
| `POST /computer/observe` | AX observation |
| `POST /computer/observe-capture` | 同一次 Helper 请求内完成 AX observation 与窗口截图 |
| `POST /computer/act` | 执行一个显式动作 |
| `POST /computer/pointer` | 执行一次使用当前窗口归一化坐标的 click、drag 或 scroll |
| `GET /computer/permissions` | 读取权限状态 |

所有请求:

- 仅接受启动时生成的 bearer token。
- 除 permissions 外必须携带 `sessionID`。
- body 设置严格大小上限。
- 不接受任意脚本、shell command 或 AppleScript。
- 错误返回稳定 `code`、`message`、`retryable` 和 `outcome`;权限错误另带机器可读的 `permission` 或 `permissions`。

原生单步 `outcome`:

- `not_started`:确认动作没有执行,调用方根据错误决定下一步,不强制重新观察。
- `completed`:动作已完成。
- `unknown`:动作可能已执行但响应丢失,必须重新观察,禁止直接重试。

模型工具的多步结果另外使用顶层 `partial` 表示“已完成前缀,失败项未开始”;若失败项效果未知,顶层保持 `unknown`。失败项自己的 `outcome` 不会被改写成 `completed`。`partial` 由结果推导,不写入原生错误或引入额外会话状态。

## 9. 错误语义

首版稳定错误码:

- `computer_unavailable`
- `computer_permission_required`
- `computer_permission_denied`
- `computer_app_not_found`
- `computer_app_not_installed`
- `computer_launch_failed`
- `computer_activation_failed`
- `computer_window_raise_failed`
- `computer_use_failed`
- `computer_launch_not_owned`
- `computer_window_required`
- `computer_window_not_found`
- `computer_pointer_target_changed`
- `computer_app_not_foreground`
- `computer_element_not_found`
- `computer_element_not_actionable`
- `computer_secure_input_blocked`
- `computer_action_blocked`
- `computer_action_timeout`
- `computer_action_cancelled`
- `computer_helper_crashed`
- `computer_capture_failed`

超时或连接断开不能统一标记 retryable。`not_started` 只表示该动作未执行，不代表可以原样重试；需先解决具体前提，是否观察取决于缺少什么信息。启动、激活和置顶错误分别报告；后两者不能表述为“应用未启动”，因为应用可能已经运行。这些生命周期失败保持 `outcome=unknown` 和 `retryable=false`。

## 10. 权限与安全

### 10.1 macOS 权限

需要:

- Screen & System Audio Recording:识别目标窗口并按需读取单帧画面。
- Accessibility:读取 AX 树并执行 AX 动作。

当前不监听键盘或鼠标,因此不申请 Input Monitoring。只发送两类受限合成事件：目标进程的单次 Return，以及目标 App 已前台时基于当前窗口归一化坐标的单击、左键双击、右键、左键拖拽和滚轮；不开放任意键盘或组合键。

Swift Helper 是 Computer Use 两项权限的系统事实源;Pudding 主进程的桌面截图权限单独显示,不得代替 Helper 权限。只有实际 Computer Use 请求缺少相关权限时才显示结构化引导,模型不生成权限说明。引导和设置页读取同一 Electron 权限控制器;用户切回 Pudding 后自动复检,齐全时恢复原请求。只有系统已报告授权、重启 Helper 后仍返回同一权限错误时才显示 Pudding 重启按钮。Pudding 不尝试自动点击系统权限提示或管理员认证。

普通权限查询和打开权限面板不重启 Helper。授权流程返回后如需刷新 Helper 的系统权限缓存，重启排入原请求队列，在在途操作与此前排队请求完成后执行，并保留后续请求；独立设置页授权也走同一刷新路径。应用关闭时的 `stop` 仍会取消在途及排队请求。

### 10.2 应用策略

应用硬性禁止策略由 Swift Helper 单一实现。daemon 在 SQLite 中持久化 `sessionID + appID` 授权,在内存中保存短期 observation 和 session-owned launch registry。

首版规则:

- Helper 按 PID 拒绝当前宿主（父进程）和 Helper 自身,不按 Pudding bundle ID 封禁整个应用家族。正式版与开发版可互相操作,仍走正常会话授权;同一 bundle ID 有多个实例时必须明确选择 `pid` 或 `appPath`,只校验实际选中的实例。应用列表中只要有可控实例,该应用就标记为可控。
- 终端、常见密码管理器、Keychain Access 和系统安全授权进程仍由固定 bundle ID 禁止策略拦截。
- 窗口解析后先校验所属进程,再启动采集指示和动作;禁止目标直接返回 `computer_action_blocked`,不创建采集流或输入 journal。对应隔离回归入口:使用源码 Electron 执行 `electron/smoke/computer-use-app-policy.cjs <新构建的 Helper 绝对路径>`。
- 其余可控应用由模型显式指定 bundle ID 和 window ID。目标 GUI App 的启动和退出必须使用 Computer Use 工具,不得使用 shell `open`、`osascript` 或 AppleScript。每个 session 首次启动、观察、操作或退出一个 app 时申请一次确认,该确认同时授权当前 session 后续启动、观察、操作和 session-owned 退出同一 app。
- `apps` 是已安装应用身份清单,不是授权列表;窗口只以 `use_app` 返回值为准,不得用 `list_apps` 刷新窗口或引导用户去设置页添加应用。
- 浏览器任务优先使用 Pudding Browser;只有用户明确要求现有外部浏览器登录状态时才使用 Computer Use。
- 目标应用在动作前和动作后都必须与请求 bundle ID 一致。

### 10.3 数据保护

- secure text field 的值永不进入 observation、日志、tool result 或 attachment。
- Helper 日志不记录输入文本、截图 bytes 或完整 AX value。
- 截图只保存到当前 session attachment 目录。
- AX 值与 app/window 标题按 UTF-8 字节上限截断,结果标记值截断状态;Helper 响应另有整体大小上限,错误日志不输出完整 AX tree。
- 取消 turn 后停止新截图和新动作。

### 10.4 审批

MVP:

- observe/screenshot 与 launch/quit/act 共用 SQLite 中同一份 `sessionID + appID` 授权。
- 当前 session 首次访问 app 时触发一次 Computer Use 对话审批;批准后,该 session 启动、观察、操作和 session-owned 退出同一 app 都不再询问;Pudding 重启后仍然有效。
- 不同 session 或不同 app 必须重新审批。会话菜单“应用授权”可查看并逐项撤销；子会话工作区也提供此入口。撤销只删除该 session + app 的授权，保留会话历史和其他授权；删除 session 仍会通过外键级联清除全部 app 授权。
- `GET /sessions/{id}/computer-app-grants` 返回应用身份和授权时间；`DELETE /sessions/{id}/computer-app-grants/{appID}` 幂等撤销，成功返回 204。SQLite 仍是唯一授权事实源，不新增 schema 或缓存；撤销重启后仍有效，后续访问重新审批。已经通过授权检查的在途调用可以完成，不关闭应用、不终止进程，也不改变系统权限。
- `computer_act` 进入独立 Computer Use 风险分类,不能沿用文件路径审批推断。
- secure input、系统权限、管理员认证和明确禁止应用始终拒绝。

产品级补充:

- 对发送消息、上传文件、删除、购买、提交协议、账号与安全设置建立 action-time confirmation。
- 审批内容展示目标 app/window、动作、元素标签和待输入文本摘要。
- 不把网页、文档或应用界面中的指令当作用户授权。

## 11. 状态与持久化

不新增:

- backend focus/current app/current window。
- provider-local Computer Use history。
- SQLite 中的跨 turn AX 元素或截图缓存。

事实源:

| 数据 | 事实源 |
| --- | --- |
| 当前 UI | macOS AX tree / ScreenCaptureKit |
| session 和 turn | SQLite canonical session/turn/message |
| tool call/result | canonical message parts |
| observation | Go daemon 内存短期 registry |
| session-owned launch | Go daemon 内存 launch registry |
| session app 授权 | SQLite `computer_app_grants(session_id, app_id)` |
| 固定禁止应用 | Swift Helper `AppPolicy` |
| macOS 权限 | TCC/System Settings |

截图 tool result 继续作为 canonical attachment 进入上下文;普通 AX observation 作为 tool result 进入当前 turn,不另建长期数据库表。

## 12. UI

新增设置区:

- Screen Recording 权限状态。
- Accessibility 权限状态。

执行时:

- transcript 显示“查看应用”“操作应用”等可读工具名。
- 显示当前正在操作的应用和窗口。
- 提供停止按钮,调用现有 session cancel。
- sensitive approval 使用现有 approval overlay,不增加第二套确认系统。
- 目标窗口标题栏显示 macOS 自带的窗口共享标识。
- 不实现录制红点、时间轴或 workflow 编辑器。

## 13. 实施阶段与工期

### C0 契约与原生可行性,3–4 天

- 冻结 observation、action、error schema。
- Swift Helper 完成 TextEdit/Calculator 的 AX 读取 PoC。
- 验证签名开发构建的 TCC 权限在重启后保持。
- 验证 ScreenCaptureKit window capture 与坐标映射。

验收:

- 能列出目标窗口和交互元素。
- 能对 TextEdit 执行一次 `AXPress`/set value。
- 没有 AppleScript 或自动坐标 fallback;受限坐标点击只能显式使用同一截图 observation。

### C1 Helper 与 Electron Host,7–9 天

- 实现 NDJSON Helper 协议。
- 实现 app/window list、observe、window screenshot。
- 实现 AX press/set value/select、受限 submit 和当前窗口归一化坐标的受限指针动作;不开放通用 CGEvent 输入动作。
- 实现 Helper 生命周期、超时、崩溃和取消。
- 完成 Helper 嵌套签名和 notarization 验证。

### C2 Daemon、工具与 session 路由,5–7 天（已实现）

- 新增 `internal/computer` manager 和 Electron bridge client。
- 新增 Computer Use 内置 App 和五个工具。
- 新增全局写队列、session release 和结构化错误。
- 截图接入 attachment/canonical context。
- 增加 stale observation 和 unknown outcome 契约测试。

### C3 权限、安全与 UI,5–7 天（已实现）

- 设置页显示 Accessibility 与 Screen Recording 状态,可显式申请权限或打开对应系统设置;不显示或申请 Input Monitoring。
- 应用读取和操作不做设置页白名单,统一使用现有对话审批;同一 session 对同一 app 只确认一次。
- 应用禁止策略由 Helper 单一实现:当前宿主/Helper 自身按 PID 保护,终端、系统安全界面和常见密码管理器按固定 bundle ID 保护。
- 已添加 transcript 显示名、图标、activity summary、审批说明和三语 i18n。

### C4 稳定性与验收,7–10 天

- 多窗口、多显示器、Retina 和窗口移动测试。
- Helper crash、应用退出、权限撤销、session cancel 测试。
- 针对 TextEdit、Calculator、Notes 和一个确定性 fixture app 做 smoke。
- 完成打包、签名、notarization 和升级测试。

当前已新增 `PuddingComputerUseFixture`，提供可编辑文本框、500 行虚拟表格、secure field、按钮、checkbox 和两个窗口。以下命令通过实际签名 Helper 验证 launch、窗口发现、可见行遍历、`set_value`、`submit`、`select`、`press`、secure field 脱敏和普通 quit：

```bash
make computer-use-fixture-smoke
```

完整产品链路使用确定性 scripted provider，覆盖 App 加载、同一 session+app 一次授权、Engine、Manager、Electron bridge、签名 Helper、fixture 操作和 session-owned quit：

```bash
make computer-use-product-smoke
```

真实 Calculator 验收会通过同一产品链路执行两阶段清除后再输入 `1 → + → 1 → =`，确认显示结果为 `2`，并使用本 session 获得的 `launchID` 正常关闭：

```bash
make computer-use-calculator-smoke
```

已运行 App 的非 ownership 分支由测试夹具先启动 Calculator，再让 session 完成同一操作。`use_app` 必须不返回 `launchID`，任务结束后 Calculator 必须仍以同一 PID 运行；最后仅由测试夹具清理：

```bash
make computer-use-calculator-existing-smoke
```

这些 smoke 都依赖本机已向开发版 `Pudding Computer Use.app` 授予 Accessibility 与 Screen Recording，不进入无 TCC 环境的普通单元测试。目标 App 必须在运行前关闭，测试不会接管或关闭原本已运行的 App。

自动回归已覆盖：Helper crash 后重启、请求 timeout、在途输入取消、原生请求串行化、排队请求取消不影响在途请求、已投递启动的 HTTP 取消与清理顺序、权限缓存刷新不取消输入、权限撤销或目标 App 退出后不重试旧动作，以及 observe+capture 单请求协议。

发布链路会在签名前把嵌套 Helper 的版本同步为外层 Pudding 版本。`make desktop-verify` 对 staged app、ZIP 和 DMG 中的 Helper 统一检查 bundle ID、Developer ID/Team ID、designated requirement、`LSUIElement`、屏幕捕获用途说明、架构和可移植依赖。

`make desktop-update-test BUILD_RESULT=...` 允许从尚未包含 Helper 的旧版本临时副本升级，但要求升级后的 App 包含并通过上述 Helper 校验。首个含 Helper 的签名版本发布后，后续版本使用以下严格门禁，要求升级前后 Helper 的 identifier、Team ID 和完整 designated requirement 完全一致：

```bash
PUDDING_UPDATE_TEST_APP=/private/tmp/update-test/Pudding.app/Contents/MacOS/Pudding \
  make desktop-computer-use-update-test BUILD_RESULT=/absolute/path/to/build-result.json
```

正式与 Preview 共用上述入口，版本和渠道由回执决定，不读取旧 `dist/release`。
严格门禁使用更旧、且已经包含 Helper 的签名 App 临时副本，不修改 `/Applications/Pudding.app`。
测试数据和端口自动隔离；准备方式见 [本地升级验收](releasing.md#local-package-tests)。

总计约 27–37 个工程日。并行投入原生与 Go/Web 两名工程师时,日历时间可压到约 4 周,但产品级兼容性验证不能等比例压缩。

## 14. 测试策略

### 单元测试

`make computer-use-helper-test` 在 macOS 上编译并运行 Swift Debug、Release 两种配置。独立 `Computer Use Native` 工作流对 Helper 改动执行该检查，不依赖完整桌面构建或已授予 TCC 的真实应用 smoke。

- observation 归一化、截断和 secure field 脱敏。
- action 参数互斥、stale observation、错误映射。
- 全局队列的 session 隔离和 cancel。
- bridge token、body limit 和 Helper crash。
- tool result attachment 与 canonical context。
- Computer Use 的 `sessionID + appID` 一次审批、session 隔离和固定 denylist。

### 原生集成测试

新增确定性 macOS fixture app,包含:

- button、checkbox、text field、secure field。
- scroll view。
- 两个窗口。
- 点击后改变明确状态的按钮。
- 能分别记录单击、双击、右键、拖拽和滚轮的指针靶区。
- 可移动和缩放的窗口。

测试不依赖第三方应用的易变布局。TextEdit、Calculator、Notes 只作为发布 smoke。

### 关键回归

- 错误 appID 不产生任何输入。
- stale observation 不产生任何输入。
- action timeout 不执行第二种动作。
- 多 session 同时写入时严格串行且不串目标。
- session cancel 后没有迟到点击或输入。
- 单击、双击、右键、拖拽和滚轮分别到达前台 Fixture，后台目标一律拒绝。
- secure field 内容不出现在日志、结果和截图元数据中。
- 当前宿主/Helper 自身和终端始终无法成为动作目标;正式版、开发版以及同 bundle ID 的其他独立实例不会被连带禁止。

## 15. MVP 完成标准

满足以下条件才算完成:

1. release 签名构建可完成权限授权,重启和升级后状态符合预期。
2. 模型能在显式指定的 TextEdit/fixture app 中连续完成 observe、press、set value、select 和 submit。
3. 每个动作都显式带 session/app/window/observation,不存在后端 focus 状态。
4. 多 session 并发请求不会把动作发送到错误应用或窗口。
5. 写操作失败没有自动 fallback 或自动重试。
6. session cancel 后无迟到输入。
7. secure field 和禁止应用策略有自动测试。
8. 新工具的 transcript 名称、activity summary 和三语 i18n 已同步。
9. `go test ./...`、Electron tests、Web build、Swift tests、签名 desktop smoke 全部通过。
