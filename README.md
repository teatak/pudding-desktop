# Pudding Desktop

[简体中文](README.zh-CN.md)

Pudding is a desktop AI workspace for macOS and Windows. Connect a model provider or a local agent, then work on a project with a conversation, a browser and your files side by side. Studio lets you keep documents, tables and interactive widgets alongside the conversation.

[Download for macOS](https://github.com/teatak/pudding/releases/latest) · [Download for Windows](https://get.microsoft.com/installer/download/9P0T8NV49C51) · [Product website](https://pudding.teatak.com)

## What's in this repository

| Directory | Contents |
| --- | --- |
| `web/` | The React and TypeScript interface, shared by the desktop app and paired browsers |
| `electron/` | The desktop shell, native browser integration and local services |
| `native/` | macOS Computer Use helper and Windows Store update integration |
| `packaging/` and `scripts/` | Build tools, package configuration and release verification |

The agent runtime is a separate Go project. [Pudding Core](https://github.com/teatak/pudding-core) runs locally and provides the API, tools and storage. [`core.lock.json`](core.lock.json) pins the revision used to build Desktop.

## Run from source

On an Apple silicon Mac, install the Xcode command-line tools, Node.js 24 with npm 11.6.0, and the Go toolchain specified in [Core's go.mod](https://github.com/teatak/pudding-core/blob/4ef870b6ecd501e2319f8491fc161029755c4f9b/go.mod). From the repository root, run:

```sh
brew install portaudio cmake pkgconf
npm ci
npm --prefix web ci
npm run core:prepare
node scripts/core-dependency.cjs run bash scripts/prepare-abseil.sh
export PKG_CONFIG_PATH="$PWD/.core/source/dist/deps/abseil/lib/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
make desktop-dev
```

Set `PKG_CONFIG_PATH` again in each new shell. Development uses `~/.pudding-dev`, port `9679` for Core and port `5174` for Vite. To work on both projects, prepare Abseil in a sibling `../pudding-core` checkout, point `PKG_CONFIG_PATH` at its pkg-config directory, then run `make desktop-dev-local`.

To edit Pudding without refreshing the running window, quit Pudding Dev and run `make desktop-local` with the same sibling Core setup. It builds the UI and Core once, builds and signs the Computer Use helper on macOS, then starts Electron without the Vite dev server. Quit and rerun the command to pick up changes.

On Windows, use a Windows checkout with Node.js 24, Go, MinGW and Bash. Install PowerShell 7 and put `pwsh.exe` on `PATH` for the agent's shell commands. After installing the dependencies and preparing Core, run `npm run desktop:dev`. An x64 build host can produce x64 and ARM64 Store packages. Technical setup and packaging commands are in the [build guide](docs/desktop-build.md).

## Tests

Run the checks for the part you changed. With the dependencies installed:

```sh
npm run test:electron
npm --prefix web test
npm --prefix web run build
```

For the built-in browser suite, run `make desktop` and then `npm run test:browser-native` from a logged-in macOS 15 or later desktop. On Windows, `npm run smoke:windows` exercises the desktop app with a local test model after building `bin/puddingd.exe`.

[Developer documentation](docs/README.md) · [Build and test commands](scripts/README.md) · [Release guide](docs/releasing.md)

## License

Copyright 2026 teatak. Pudding Desktop and Core are licensed under the [Apache License 2.0](LICENSE). Dependencies retain their own licenses. Official packages include the application license, third-party notices and Chromium notices. Earlier releases retain the terms included with those releases.

[Third-party notices](legal/README.md) · [Trademark policy](TRADEMARKS.md)
