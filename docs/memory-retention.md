# 开发版空闲内存排查

日期：2026-10-13。环境：macOS、Electron 44.4.5、React / React DOM 19.2.7、Vite 开发模式。

## 已确认的原因与修复

真实运行中的 Pudding 在用户未操作时仍保留了 72,501 条 `PerformanceMeasure`。后台查询更新会触发 React 提交，包含隐藏的 WorkspaceLibrary 和弹窗组件；没有用户交互也会继续产生性能记录。

当前 React 开发构建的 Performance Tracks 调用 `performance.measure`，把 props 等详情序列化后保留在 Chromium User Timing 缓冲区，却没有清理。此部分内存不能仅用普通 JavaScript 堆大小判断。上游已有同类问题 [#34770](https://github.com/facebook/react/issues/34770) 和修复 [#34803](https://github.com/facebook/react/pull/34803)，本仓安装的稳定构建尚未包含清理逻辑。

`web/src/dev/reactPerformance.ts` 在桌面和远程前端的开发入口安装兼容处理：原生 measure 完成后，只清理带 React Components / Scheduler 轨道标记的记录；返回值和 PerformanceObserver 通知保留。热更新安装时清除已有记录，卸载时恢复方法。生产构建不包含这段处理。升级到包含上游修复的 React 后应移除此兼容层。

## 验证结果

隔离 Electron 窗口加载真实 WorkspaceLibrary，使用空数据模拟后台父组件更新，不连接 daemon 或真实会话。每次取样先执行 GC；进程私有内存和 GPU working set 与 JavaScript heap 分开记录。

| 阶段 | 保留的性能记录 | JS heap（MiB） | Renderer private（MiB） |
| --- | ---: | ---: | ---: |
| 预热后 | 234 | 24.97 | 82.22 |
| 未修复，更新 500 次 | 4,268 | 25.70 | 91.33 |
| 安装清理后 | 0 | 25.67 | 88.49 |
| 再更新 500 次 | 0 | 25.78 | 87.05 |
| 再更新累计 1,000 次 | 0 | 25.81 | 88.94 |
| 再更新累计 1,500 次 | 0 | 25.81 | 87.77 |

DOM 始终为 28 个节点。三轮显示、更新、隐藏后，GPU working set 为 73.03 / 73.16 / 73.17 MiB。该空数据夹具未复现 GPU 持续增长。

单测覆盖原生返回值、observer 通知、普通应用记录、mark 参数重载、原生错误和清理恢复。主前端与远程前端生产构建通过，产物中未包含兼容层；仍有已有的大 chunk 提示。

```sh
node --experimental-strip-types --test web/test/react-performance.test.ts
npm --prefix web run build
web/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron electron/smoke/memory-retention-smoke.cjs
```

冒烟脚本输出临时目录位置，包含 `results.json`。未修复阶段的断言用于确认当前 React 确实保留记录；升级 React 后应重新评估兼容层和该对照阶段。

## 结论边界

初始真实进程的 renderer physical footprint 约 752 MiB，历史峰值 2.3 GiB；GPU 当前约 93 MiB，历史峰值 1 GiB。修改和开发页面重载后的取样为 renderer 约 473 MiB、GPU 约 94 MiB。重载、GC 和调试工具也会改变内存，不能把这个差值全部归因于修复。

本次确认并修复的是开发版性能记录的无界保留。真实堆快照没有显示大量脱离文档的 DOM；当前证据不足以把截图中的全部 4.21 GB 或历史 GPU 峰值都归因于这一问题，也没有复现独立的 GPU 泄漏。隔离回归覆盖后台更新和简单显示切换，不代表大型文档、媒体或浏览器内容的所有场景。
