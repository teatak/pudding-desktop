# 附件与多模态输入

> 截图与参考图规则更新：2026-11-06。跨仓说明：`internal/` 属于 core，`web/` 属于 desktop。
> 原实施计划保留历史。

## 当前行为

- 附件上传／读取显式绑定会话，canonical `message.parts` 保存附件身份；pending、队列和最终消息按同一输入对账。
- 上传失败保留文件／长文本粘贴内容及顺序，卡片提供重试与移除；上传中或失败时阻止发送，避免只发送成功部分。重试使用原上传目标和选项，迟到回包不能复活已移除卡片；草稿仍在内存中，不跨刷新／重启保留。见 M02 B10 验收。
- Composer 支持选择、粘贴、拖拽和纯附件提交；排队输入可进入编辑状态，修改正文及附件后保存；保存期间新增的附件与引用继续保留，队列项离队后也可从保留的编辑草稿明确发送为新消息或丢弃。见 [Composer](../web/src/components/Composer.tsx) 与 [ComposerQueue](../web/src/components/ComposerQueue.tsx)。
- 常规会话附件落在 `<home>/attachments/sessions/{sessionID}/blobs/`；草稿临时附件使用 `<home>/temp/attachments/`。解析、归属、复制与衍生图逻辑由 [core attachment service](https://github.com/teatak/pudding-core/blob/main/internal/attachment/attachment.go) 统一处理。
- 图片原图用于预览／下载，模型图片使用独立衍生图。普通浏览器截图长边最多 1536 像素、总面积最多 120 万像素；显式 `builtin_media_read` 回看最多 2048 像素。OpenAI Chat/Responses、Google、Anthropic adapter 支持图片输入。
- 浏览器自动截图及 `builtin_media_read` 指定 `purpose=observation` 的临时读图共用预算：图片估算 token 最多占窗口 10%、不超过 32K，同时图片 base64 编码体积不超过 16 MiB。平时只追加；超预算时批量清至约半额，至少保留最新一张；单张超限明确失败。冷却／Compact 已改写历史时通常一并清至最近三张，预算更紧时可更少。清理位置持久化，历史回放、同轮工具循环和重启使用同一规则。原图保留，模型可按附件 key 回看。
- `builtin_media_read` 默认 `purpose=reference`，设计稿、样例及长期对照图不占截图额度，也不随截图一起淘汰。没有用途参数的旧读取同样按参考图处理；某张截图需要长期对照时，也可用 `purpose=reference` 重新读取。参考图没有单独的过期轮数或数量上限，仍受整段 Compact 压缩影响，原图始终可回读。用户上传的图片不参与截图淘汰。规则见 [Core 上下文工作集](https://github.com/teatak/pudding-core/blob/main/docs/context-working-set.md)。
- [context builder](https://github.com/teatak/pudding-core/blob/main/internal/contextbuilder/builder.go) 已按模型 `capabilities.audio` 生成音频 part；OpenAI Chat/Responses 与 Google adapter 已有音频序列化。不宣称所有 provider／格式都支持，也不再将音频链路整体列为未实现。
- 文本/PDF 等未内联内容提供附件元信息与工具访问路径；元信息不等于模型已读取文件正文。
- 删除会话及其子会话时，先停止并等待运行中的工具，再删除数据库记录与各自的普通附件目录（含 `.model` 派生图）；归档会话继续保留附件。克隆附件为独立副本，删除源会话不会删除克隆副本。
- 附件清理失败会返回错误并记录日志；启动及每小时维护会按包含归档会话的数据库生命周期记录回收孤立目录。上传和克隆的附件写入与回收互斥，删除期间尚未完成的上传不能重新创建已删除会话的附件。共享草稿临时区不在该回收范围内。实现见 [session cleanup](https://github.com/teatak/pudding-core/blob/main/internal/attachment/session_cleanup.go)。

## 契约与验证入口

API、parts 与幂等定义见 [core 契约对照](https://github.com/teatak/pudding-core/blob/main/docs/contracts-checklist.md)。导出到临时区及模型读取边界见 [Agent 工具契约](https://github.com/teatak/pudding-core/blob/main/docs/agent-tool-contracts.md)。

相关回归位于 core 的 `internal/attachment`、`internal/contextbuilder`、`internal/provider`、`internal/api`、`internal/store`，以及 desktop 的队列／Composer 测试。本次已验证会话删除、归档保留、延迟上传、失败重试及符号链接边界。
