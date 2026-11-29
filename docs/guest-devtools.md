# 小组件与内置浏览器 DevTools

## 根因与修复

Electron 44.4.5 实测：小组件 `pudding-widget` session 的 `webRequest.onBeforeRequest` 默认拒绝请求，也拦截了 Electron 在同一 session 加载的 DevTools 前端：

```text
devtools://devtools/bundled/devtools_app.html?... ERR_BLOCKED_BY_CLIENT
```

因此 renderer `webview.openDevTools()`、main `guest.openDevTools()` 和右键 `inspectElement()` 都无法显示窗口。`undefined` 是 void 方法的正常返回值，不表示成功或失败。应观察 `devtools-opened` / `isDevToolsOpened()` 和 Electron 日志。

修复在 `electron/widget-webview.cjs`：在原有唯一的请求过滤器中放行 `devtools://` 内置资源，保留 HTTP/HTTPS 等原有策略。不要另注册一个过滤器覆盖安全策略。除了前端脚本，还需要 `devtools://theme/` 样式；CSS 图标请求可能没有 `details.webContents`，不能仅按其类型放行。

```js
widgetSession.webRequest.onBeforeRequest((details, callback) => {
  if (details.url.startsWith('devtools://')) {
    callback({ cancel: false });
    return;
  }
  // 继续执行已有小组件请求策略。
});
```

无需关闭 `sandbox`、`contextIsolation` 或启用 Node。主窗口与 guest 是不同调试目标，主 DevTools 的 Console 上下文列表不负责列出 guest。

内置浏览器 `persist:pudding-default` 没有同样的默认拒绝请求过滤器，因此不需要复制小组件的协议例外；它需要修复的是快捷键目标。

## 本地源码调试

在「设置 → 高级 → 开发者」开启「小组件本地调试」，Studio 侧栏会出现「调试小组件」。此开关保存在本机，与预览版目录开关独立。

选择包含 `widget.json` 的源码目录，或包含 `source/widget.json` 的 Hub 小组件目录。Desktop 为该目录创建独立开发副本，监听保存，合并短时间内的多次修改，并复用现有草稿、编译和启用接口更新页面。删除文件也会同步。该流程不写入 Hub 发布包、注册表或公开版本号，不修改已安装原版。

编译失败会在开发页显示可展开的诊断，上一次成功的运行页面继续保留。修复并保存后自动重试。切换源码版本会重载开发页：同一副本的 storage 保留，按版本隔离的 state 和 React 临时状态可能重置。其他已打开页面继续使用各自选定的版本。

关闭开发标签、停止调试或关闭设置开关都会停止监听。副本和数据保留；再次选择同一目录继续使用原副本。目录移动后按新的目录身份处理。恢复默认设置会关闭本地调试。

测试入口：`node --test electron/test/widget-development.test.cjs`、Web 的 `test/widget-development-sync.test.ts`，以及隔离的 `PUDDING_SMOKE_SCENARIO=widget-development npm --prefix web run smoke:electron-workspace`。原生场景使用临时目录和真实 Core，不连接模型，覆盖设置、文件监听、失败保留画面、修复、删除文件、storage 保留、关闭和重新打开。

## 使用入口

重启开发版 Electron 后：

| 入口 | 行为 |
| --- | --- |
| 在小组件或浏览器网页上右键 → 检查元素 | 打开该 guest 的独立 DevTools 并定位元素 |
| guest 内按 macOS `⌘⌥I`、Windows/Linux `Ctrl+Shift+I`，或 `F12` | 打开当前 guest DevTools |
| 查看 → 小组件开发者工具，`CmdOrCtrl+Alt+Shift+I` | 打开小组件 DevTools |
| 查看 → 浏览器开发者工具，`CmdOrCtrl+Alt+Shift+B` | 打开内置浏览器 DevTools |
| 查看 → 切换开发者工具 | 保持打开主应用 DevTools |

上述菜单和快捷键只在非打包开发版启用。专用菜单优先选中聚焦的匹配 guest；只有一个时直接打开；存在多个时弹出标题和 WebContents ID 选择列表。右键检查始终能精确选择目标。

## 主进程实现

实现见 `electron/guest-devtools.cjs` 和 `electron/main.cjs`。在 `app.whenReady()` 后通过 session 对象身份、宿主及类型筛选，不依赖 URL 唯一：

```js
const targetSession = session.fromPartition('pudding-widget');
const guests = webContents.getAllWebContents().filter(contents =>
  !contents.isDestroyed() &&
  contents.getType() === 'webview' &&
  contents.hostWebContents === mainWindow.webContents &&
  contents.session === targetSession
);
// 从 guests 中由焦点或用户选择一个 guest：
guest.openDevTools({ mode: 'detach', activate: true });
```

也可在宿主 `did-attach-webview` 中直接持有 guest；自动打开时等 guest 的 `dom-ready`。Renderer 只应在 webview `dom-ready` 后调用 `webview.openDevTools()`；其公开接口没有 options 参数，`mode` 等选项属于 main 的 `WebContents.openDevTools()`。

需要自定义 DevTools 窗口时，可新建 `BrowserWindow`，将尚未导航的 `toolsWindow.webContents` 传给 `guest.setDevToolsWebContents()`，再调用 `guest.openDevTools({ mode: 'detach' })`。应自行管理该窗口销毁；本项目修复请求过滤后不需要此替代方案。

## Chrome 远程调试

把参数传给实际 Electron 进程，例如已有 daemon 和 Vite 时（先退出旧 Electron 实例）：

```sh
PUDDING_DEV_URL=http://127.0.0.1:5174 \
npm --prefix web run desktop:dev -- --remote-debugging-port=9222
```

正常的 `npm run desktop:dev` 根目录启动器不转发任意 Electron 参数。若要通过它启动，可在 main 的 `ready` 事件之前临时加入：

```js
if (!app.isPackaged) {
  app.commandLine.appendSwitch('remote-debugging-port', '9222');
}
```

Chrome 打开 `chrome://inspect/#devices`，在 Configure 中添加 `127.0.0.1:9222`，再点击 URL 为 `pudding-widget://runtime/` 或目标网页的 Inspect。`http://127.0.0.1:9222/json/list` 可检查目标是否已创建；多个小组件用 target ID 区分。端口仅用于本机开发，不对外暴露。此端口调试 Chromium 页面；Electron main 的 Node 调试使用另一套 `--inspect` 参数。

内置浏览器自动化使用 `webContents.debugger`；Electron 文档说明打开 DevTools 可能使其 detach。`BrowserHost` 已在 detach 时清理连接状态并在后续操作重新连接。调试时避免同时运行依赖 CDP 的浏览器自动化任务。

## 回归

```sh
node --test electron/test/widget-webview.test.cjs electron/test/guest-devtools.test.cjs
web/node_modules/.bin/electron electron/smoke/guest-devtools.cjs
```

独立 smoke 使用临时 userData，不依赖 daemon：验证小组件／浏览器的 main 调用、关闭重开、右键检查、小组件 renderer 调用、DevTools 内部资源请求，以及 Chrome 调试端口中的小组件 target。测试结束自动退出。

参考：[webview 方法与 dom-ready](https://www.electronjs.org/docs/latest/api/webview-tag#methods)、[WebContents DevTools](https://www.electronjs.org/docs/latest/api/web-contents#contentsopendevtoolsoptions)、[启动参数](https://www.electronjs.org/docs/latest/api/command-line-switches)、[Debugger detach](https://www.electronjs.org/docs/latest/api/debugger)。
