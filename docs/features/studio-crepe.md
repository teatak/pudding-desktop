# Studio Page：Milkdown Crepe

Studio Page 与项目 Markdown 使用同一个按需加载的 Milkdown Crepe 编辑器，`@milkdown/crepe` 和 `@milkdown/kit` 固定为 **7.22.3**。DOCX 编辑器已移除；当前原生内容范围见 M08。早期选型依据见 [Markdown 编辑器与 AI 局部编辑设计](../markdown-editor-and-ai-editing-design.md)。

## 项目 Markdown 文件

项目 `.md` / `.markdown` 默认直接编辑文件内容，文件名只显示在标签栏；保留 Monaco 源码切换、保存按钮及 Cmd/Ctrl+S。`MarkdownEditor` 和 Studio 的 `CrepeMarkdownEditor` 进入相同的实现。编辑器运行时块 ID 不写入项目文件，不创建 Studio 条目或额外结构化存储。

宿主继续通过 Core 项目文件 API 读写原始 Markdown，保存携带基准 revision。原生文件监听与模型文件工具执行后的 SSE 事件刷新当前文件；无本地草稿时更新编辑器，有未保存内容时保留草稿并显示重新加载／覆盖操作。模型仍调用文件读取、补丁及写入工具，此路径没有接入 Studio 的范围租约和流式编辑动画。只有文件工具执行结束才刷新文件，流式工具参数不会反复触发解析。

选区引用使用文件原文行列坐标；未保存、保存中或存在外部冲突时，提示先保存或解决冲突，避免把仅存在于编辑器草稿中的坐标发送给文件工具。引用和保存都先读取同步快照，避免即时编辑后仍使用上一帧草稿。

项目回归：`PUDDING_SMOKE_SCENARIO=project-markdown npm --prefix web run smoke:electron-workspace`。覆盖原文保真、保存和撤销、选区引用、相对图片／链接、源码切换、文件标签切换、原子文件替换及未保存冲突保护。

2026-10-19 验证：Web 全量 862 项测试、TypeScript 检查及 desktop／remote 构建通过；隔离的真实 Core + Electron 项目回归 6 项检查通过。使用临时文件模拟外部写入，不调用真实模型。

## 数据与编辑契约

Page 编辑区只包含 **正文块**，不再注入独立名称节点。一级标题与其他块共享选区、格式、拖动、撤销和稳定块 ID。每次接受文档事务后同步发布正文快照，保存、引用与卸载先刷新快照，不依赖 Milkdown 的延迟 `markdownUpdated` 通知。

名称由 Core 在保存正文的同一事务中更新：优先首个顶层一级标题，否则取首段可见文字摘要（40 个 Unicode 码点）；名称最多 200 UTF-8 字节。没有可见文字时使用创建时的本地化未命名占位。手动编辑、AI 提交、撤销和恢复历史均遵循同一规则，流式视觉预览不触发重命名写入。

文件菜单的“重命名”将名称固定为独立元数据，即使新名称恰好与自动名称相同也会固定；“名称跟随内容”恢复自动命名。外部重命名不改变编辑器正文、选区或撤销历史。Markdown 导出原样输出正文，纯文本与打印也不额外拼接名称。

纯文本导出直接复用 Milkdown 所用的 remark／GFM 解析器，不创建编辑器或 DOM；保留代码、链接目标、图片描述、列表层级、任务状态、表格列及 frontmatter 值。HTML 作为字面文本输出，不加载资源。旧 Tiptap 编辑器及依赖已移除，编辑范围类型由共享的 `MarkdownEditor` 契约定义。

Core v46 迁移只新增命名策略：名称与内容提取结果完全相同的旧笔记启用跟随，已知未命名空页也启用；其他名称保留独立状态。正文、块 ID、哈希、版本、时间戳及历史快照不改写。

`markdownSource.ts` 使用 Milkdown 原生 schema、parser 和 serializer，并按顶层块保留原始源码。未修改块保留 CRLF、空行、frontmatter、链接定义、HTML 和未知语法；HTML 与不能表示的结构显示为可编辑的字面源码，不作为 HTML 执行。修改过的块由原生 serializer 输出，因而不承诺保留该块全部手工排版。代码内容和标准 Markdown 图片的 alt/title 有独立回归覆盖。

块身份在复制、拆分和拖动后保持唯一；外部更新保留未变化的节点、选区及本地撤销历史。Crepe 为代码块、表格等追加的匿名末尾空段落不写入正文，用户开始输入后才成为实际内容。选区映射使用当前完整 Markdown，包括重复文本、Unicode、跨块结尾标记与原有尾空白；Core 的 UTF-8 字节范围在现有边界中转换。

AI 编辑继续使用 Core 的文档编辑操作和范围租约。受保护正文范围会拦截输入、粘贴、格式修改、拖动和撤销；非重叠修改及受信任的外部更新仍按原契约处理。CodeMirror 在接受代码修改前执行同一范围检查，避免内外编辑器短暂分歧。命名策略只增加可选元数据，不改变正文及块操作协议。

流式打字使用同一安全 Markdown 渲染器绘制当前编辑片段已经显示的前缀，标题在输入过程中就按标题排版；只有文字变化时才重绘，不解析整篇笔记。预览不写入正文或撤销历史，空内容保留一行，首个标题与提交后的正文共享顶部间距。

定位和擦除原文时，光标按实际首行文字定位，并换算页面缩放；窗口尺寸变化通过 ResizeObserver 重新对齐。光标和会话徽标不随原文淡出；徽标在光标下方，含内边距最多 80px，超长名称单行省略，绝对定位不改变段落行高。

行内代码粘贴按实际选区保留代码标记：完整、部分及反向代码选区中的 HTML／Markdown／反引号作为字面内容插入，混合普通文字的选区仍按 Markdown 处理；空光标保留代码跨度原有的非 inclusive 边界。图片覆盖代码选区时插入字面的图片 Markdown。详见 B21 修复与当前验证。图片上传完成后，光标位于全部插入内容之后，继续输入保留图片及当前格式；围栏代码同步内层 CodeMirror 光标，后台上传不抢占其他文档焦点。上传期间内容变化或目标关闭仍取消插入，见 B22。

## 界面与宿主接入

- 使用 Crepe 的选区工具栏、块菜单、列表、任务、表格、链接和 CodeMirror 代码块，并接入 Pudding 主题、文案、引用动作和页面控件。
- 图片通过现有上传和资源解析回调保存、显示。使用标准图片 schema；未启用会将 alt 用作比例值的 Crepe ImageBlock。
- Tab／Shift-Tab 处理正文缩进、列表层级和表格导航；代码块中 Go／Make 使用制表符，其他语言使用两个空格。组合输入期间不抢占键盘事件。
- 查找直接遍历文档模型，支持跨文字格式与未挂载的长代码行，不拼接不同段落或表格单元格。导航只更新高亮和滚动，不修改正文、选区或焦点。
- 打印从文档模型生成静态内容，包含完整代码、任务复选框、解析后嵌入的图片和 Mermaid。原始 HTML 保持字面文本。
- 每个 Page 拥有独立实例和挂载节点。固定版本的列表 NodeView 会在挂载后的动画帧恢复旧选区，`listSelection.ts` 只拦截该 NodeView 过期的纯选区事务；普通输入与任务勾选继续走真实视图。
- 初始化失败后的卸载立即移除对应挂载节点。若 Milkdown 在原生视图创建后拒绝初始化，适配器清理已创建的视图，避免固定版本的 `OnCreate` 销毁重试循环；新的 Page 实例可独立重试。

## 代码与回归入口

| 入口 | 职责 |
| --- | --- |
| [`CrepeMarkdownEditor.tsx`](../../web/src/components/markdown/CrepeMarkdownEditor.tsx)、[`StudioMarkdownEditor.tsx`](../../web/src/components/markdown/crepe/StudioMarkdownEditor.tsx) | 按 Page 加载、生命周期、页面控件和错误显示 |
| [`studioEditor.ts`](../../web/src/components/markdown/crepe/studioEditor.ts) | Crepe 配置、同步快照、外部更新、剪贴板、资源和打印 |
| [`markdownSource.ts`](../../web/src/components/markdown/crepe/markdownSource.ts) | 源码保真、选区映射与块身份 |
| [`editOperations.ts`](../../web/src/components/markdown/crepe/editOperations.ts)、[`codeMirror.ts`](../../web/src/components/markdown/crepe/codeMirror.ts) | AI 范围保护、高亮与代码事务 |
| [`find.ts`](../../web/src/components/markdown/crepe/find.ts)、[`keyboard.ts`](../../web/src/components/markdown/crepe/keyboard.ts) | 模型查找和键盘行为 |
| [`crepe-studio-editor.test.ts`](../../web/test/crepe-studio-editor.test.ts)、[`crepe-editor-smoke.cjs`](../../electron/smoke/crepe-editor-smoke.cjs) | 完整 Builder 集成与真实 Chromium 交互 |
| [`markdown-dom-selection.test.ts`](../../web/test/markdown-dom-selection.test.ts)、[`page-text-files.test.ts`](../../web/test/page-text-files.test.ts) | Crepe DOM 选区到原文映射，以及 Markdown／TXT 导入导出与文件菜单 |

在仓库根目录执行依赖准备、全量单测、TypeScript 与两种 Web 产物构建：

```sh
npm run core:prepare
npm --prefix web test
npm --prefix web run build
```

只跑 Crepe 单测时，在 `web/` 目录执行：

```sh
node --experimental-strip-types --test test/crepe-*.test.ts
```

真实 Chromium 编辑器回归使用内存文档；完整工作区场景使用临时数据目录与真实 Core，须先准备锁定版本的 `bin/puddingd`（或设置 `PUDDING_DAEMON_BIN`）。Electron 需要可用的图形会话；Linux 无桌面环境可通过 Xvfb 运行。

```sh
npm --prefix web run smoke:crepe-editor
PUDDING_SMOKE_SCENARIO=page-content-names npm --prefix web run smoke:electron-workspace
PUDDING_SMOKE_SCENARIO=studio-editor-idle npm --prefix web run smoke:electron-workspace
PUDDING_SMOKE_SCENARIO=studio-page-controls npm --prefix web run smoke:electron-workspace
PUDDING_SMOKE_SCENARIO=document-leases npm --prefix web run smoke:electron-workspace
```

## 本次验证记录（2026-10-17）

| 验证 | 已确认结果 |
| --- | --- |
| Web 全量测试 | 112 个测试文件，0 失败；Crepe 集成新增打印、并行创建／立即销毁、后期初始化失败清理及尾空白粘贴回归后，集成与源码映射测试完整复跑通过 |
| TypeScript 与生产构建 | 通过；desktop 和 remote 产物均生成成功 |
| 真实 Core + Electron：`studio-editor-idle` | 5 项检查通过；长文、选中正文和 AI 完成后的三个 3.2 秒观察窗口均为 0 次解析、0 次编辑器状态更新；AI 编辑轮询、完成高亮消失及延迟加载的冲突差异视图仍正常 |
| 真实 Core + Electron：`studio-page-controls` | 9 项检查通过，进程正常退出 |
| 真实 Chromium：`smoke:crepe-editor` | 13 项检查通过，进程正常退出；覆盖工具栏／块菜单、列表键盘、Page 切换、代码缩进与范围锁、剪贴板／拖动、资源图片、离屏代码查找与完整打印；无 renderer 错误 |
| 真实 Core + Electron：`document-leases` | 2 项检查通过，进程正常退出；范围锁阻止原生输入，人类并发编辑合并保存，模型工具调用获取／提交租约，完成撤销保留人类修改，取消后解锁；无 renderer 错误 |

空闲测量只描述上述固定场景和观察窗口；跨平台输入法、触屏与完整发布验收不由 JSDOM 单测替代。

## Persistent Page block identities

Studio loads stable source identities from Core's optional structured snapshot and sends mapped `blockHints` on debounced saves. Hints use UTF-8 source ranges; ProseMirror continues to use its own positions. Same-body save acknowledgements update attributes without replacing text, moving selection or adding undo items. Copy/split assign unique IDs, while moves retain identities. Source serialization preserves imported syntax and line endings; IDs never enter Markdown exports. AI block reservations resolve to the existing source-range decorations, so cursor animation, cancellation and protection of unrelated edits share the same path. Project Markdown shares editing but keeps runtime-only identities and ordinary file persistence.
