# 从源码构建知行

[首页](../README.md) · [贡献说明](../CONTRIBUTING.md) · [桌面 CI](../.github/workflows/ci.yml)

知行使用 Tauri 2、Rust、SQLite、React 和 TypeScript。将包含 `package.json`、`src-tauri` 和 `.github` 的目录作为仓库根目录。准备 Node.js 24、npm、Rust 和对应平台的 [Tauri 2 开发环境](https://v2.tauri.app/start/prerequisites/)。锁定版本见工作流与两份依赖锁文件。

## 先隔离测试资料

在同一终端会话中同时设置 `ZHIXING_PROFILE` 和 `ZHIXING_DATA_DIR`。后者应指向专用测试目录。不要连接日常使用的同步目录。

Windows PowerShell 7

```powershell
$env:ZHIXING_PROFILE = "test"
$env:ZHIXING_DATA_DIR = Join-Path $env:TEMP ("zhixing-test-" + [guid]::NewGuid().ToString("N"))
```

Linux Bash

```sh
export ZHIXING_PROFILE=test
export ZHIXING_DATA_DIR="$(mktemp -d)"
```

## 验证与调试

Linux 用户先安装下文的系统开发依赖。然后在仓库根目录执行以下命令。

```sh
npm ci
npm test
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib -- --test-threads=1
```

使用 `npm run tauri -- dev` 打开桌面开发窗口。程序支持 `--help` 和 `--version`。同一桌面会话下，同一数据目录会复用已有实例。Linux 需要可用的会话 D-Bus。请勿在不同会话同时编辑同一个资料库。

## Windows x64 打包

准备 C/C++ 构建工具和 WebView2。在 PowerShell 7 执行以下脚本。

```powershell
./scripts/build-m0.ps1
```

默认输出目录为 `%LOCALAPPDATA%\Zhixing-build\target\release\bundle\nsis`。若已指定 `CARGO_TARGET_DIR`，则使用指定目录。

## Linux amd64 打包

Debian 或 Ubuntu 的系统依赖和打包命令如下。

```sh
sudo apt install build-essential pkg-config libssl-dev libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev patchelf xdg-utils zenity fontconfig
TAURI_LINUX_AYATANA_APPINDICATOR=1 npm run tauri -- build --bundles deb -- --locked
```

默认输出目录为 `src-tauri/target/release/bundle/deb`。CI 中还会在虚拟桌面上打开解包后的 Linux 程序，快速录入一条测试任务，并检查它是否写入独立的 SQLite 资料库。

## 验证范围

[桌面 CI](../.github/workflows/ci.yml) 配置了 Windows 和 Ubuntu 两个构建目标。工作流生成临时测试产物，不会自动创建 GitHub Release。本次 RC.2 的本地验证记录和未覆盖场景见 [版本记录](../CHANGELOG.md)。
