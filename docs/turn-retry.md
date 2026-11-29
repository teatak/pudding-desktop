# 失败轮次重试

用时保持独立标题行。下面的重试次数和“重试本轮”合为一行。历史折叠只收之前的错误，最新错误始终留在外面，以同样的 24px 行高接替“等待模型”，避免失败时高度收缩。每次错误为“图标、请求失败（状态码）、耗时、展开箭头”，没有编号或重复的轮次标题；错误行默认折叠，展开该行才显示完整错误与复制按钮。尚未重试时直接显示错误行和重试按钮，不套额外的“错误详情”。本次已输出的正文保持可见。

“重试本轮”仅限最新失败轮次且会话空闲。运行、成功、中止和已有后续输入的轮次不显示入口。

重试历史和每条错误均复用工具的折叠组件，统一图标、文字、箭头、悬停及行距；不增加按钮底色或列表缩进。

- 沿用原用户气泡和列表位置，不发送“继续”或重复的 user message。
- core 创建关联前次失败的新 attempt，原终态不可变；取消仍使用会话取消入口。
- 使用会话当前模型配置，从 canonical 历史（含已完成工具、提问回答、部分输出）继续；重试机制不重放工具。
- 历次尝试折叠为“已重试 N 次”，刷新和分页仍保留原气泡与完整历史。
- 双击由 mutation cache 和后端幂等键双重去重。HTTP 回包不写运行状态，迟到 SSE 不覆盖新 attempt。

## 本地联调

`core.lock.json` 已锁定包含重试端点的 Core 提交。默认使用受管理的固定版本：

```bash
make desktop-dev
npm --prefix web test
npm --prefix web run build
web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron electron/smoke/retry-turn-smoke.cjs
```

smoke 使用源码 Electron、独立 Vite/API fixture、临时数据和随机端口，不操作真实会话。
需要联调尚未提交的 Core 改动时使用 `make desktop-dev-local`；发布始终使用锁定提交。协议详见 core 的 `docs/contracts-checklist.md`。
