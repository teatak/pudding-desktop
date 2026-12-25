# Pudding Desktop

[English](README.md)

Pudding 是适用于 macOS 和 Windows 的 AI 桌面工作区。接入模型服务或本地 Agent 后，可以一边对话，一边浏览网页、查看和修改项目文件。Studio 可以把文档、表格和交互小组件放在同一个工作区。

[下载 macOS 版](https://github.com/teatak/pudding/releases/latest) · [下载 Windows 版](https://get.microsoft.com/installer/download/9P0T8NV49C51) · [产品官网](https://pudding.teatak.com)

## 仓库内容

| 目录 | 内容 |
| --- | --- |
| `web/` | 桌面端和已配对浏览器共用的 React 和 TypeScript 界面 |
| `electron/` | 桌面外壳、内置浏览器和本地服务 |
| `native/` | macOS Computer Use 辅助程序和 Windows 商店更新组件 |
| `packaging/`、`scripts/` | 构建工具、打包配置和发布校验 |

Agent 后端是独立的 Go 项目。[Pudding Core](https://github.com/teatak/pudding-core) 在本机运行，提供 API、工具和数据存储。Desktop 构建使用的 Core 提交记录在 [`core.lock.json`](core.lock.json)。

## 从源码启动

在 Apple 芯片 Mac 上安装 Xcode 命令行工具、Node.js 24、npm 11.6.0，以及 [Core 的 go.mod](https://github.com/teatak/pudding-core/blob/4ef870b6ecd501e2319f8491fc161029755c4f9b/go.mod) 指定的 Go 工具链。在仓库根目录运行以下命令。

```sh
brew install portaudio cmake pkgconf
npm ci
npm --prefix web ci
npm run core:prepare
node scripts/core-dependency.cjs run bash scripts/prepare-abseil.sh
export PKG_CONFIG_PATH="$PWD/.core/source/dist/deps/abseil/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
make desktop-dev
```

每次新开终端都要设置 `PKG_CONFIG_PATH`。开发数据默认放在 `~/.pudding-dev`，Core 使用端口 `9679`，Vite 使用端口 `5174`。跨仓联调时，在同级 `../pudding-core` 准备 Abseil，把 `PKG_CONFIG_PATH` 指向该副本的 pkg-config 目录，再运行 `make desktop-dev-local`。

用 Pudding 修改自身代码时，想让窗口保持不刷新，可以沿用上面的同级 Core 配置，退出 Pudding Dev 后运行 `make desktop-local`。它会构建一次界面和 Core，在 macOS 上还会构建并签名 Computer Use 助手，然后启动 Electron，不开启 Vite 开发服务器。想看最新改动时，退出后重新运行这条命令即可。

在 Windows 上使用独立的源码目录，准备 Node.js 24、Go、MinGW 和 Bash。Agent 执行终端命令还需要 PowerShell 7，确保 `PATH` 能找到 `pwsh.exe`。安装依赖并准备 Core 后，运行 `npm run desktop:dev`。一台 x64 Windows 主机可以生成 x64 和 ARM64 两种商店包。环境配置和打包命令见[构建指南](docs/desktop-build.md)。

## 测试

安装依赖后，按改动范围选择检查。

```sh
npm run test:electron
npm --prefix web test
npm --prefix web run build
```

内置浏览器测试需要已登录桌面的 macOS 15 或更高版本。先运行 `make desktop`，再运行 `npm run test:browser-native`。Windows 上先构建 `bin/puddingd.exe`，再运行 `npm run smoke:windows`，用本地测试模型检查桌面主流程。

[开发文档](docs/README.md) · [构建与测试命令](scripts/README.md) · [发布指南](docs/releasing.md)

## 许可证

版权所有 © 2026 teatak。Pudding Desktop 和 Core 均采用 [Apache License 2.0](LICENSE)。第三方依赖沿用各自的许可。正式安装包随附本应用许可证、第三方声明和 Chromium 声明。历史版本继续适用其随附许可。

[第三方许可声明](legal/README.md) · [商标使用说明](TRADEMARKS.md)
