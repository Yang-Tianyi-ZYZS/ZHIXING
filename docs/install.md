# 安装与升级 · 1.1.0

[首页](../README.md) · [第一次用知行](guide.md) · [隐私说明](../PRIVACY.md)

## 选择安装包

打开 [v1.1.0 发布页](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.1.0)。展开 **Assets**，选择对应系统的安装包和 [`SHA256SUMS.txt`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/SHA256SUMS.txt)。`Source code` 用于自己编译。直接安装只需一个对应平台的安装包。

| 系统 | 文件 | 测试范围 |
| --- | --- | --- |
| Windows x64 | [`Zhixing_1.1.0_x64-setup.exe`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/Zhixing_1.1.0_x64-setup.exe) | Windows 桌面程序，支持简体中文、英文和日文安装向导 |
| Linux x86-64 | [`zhixing_1.1.0_amd64.deb`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/zhixing_1.1.0_amd64.deb) | 面向 Ubuntu 24.04，实机兼容性待验证 |

本版未提供 macOS、手机或 ARM 安装包。**正式版安装包未签名。**请勿关闭系统安全防护。

## 从旧版本升级

1. 在「设置 → 本机备份」创建并核对手动备份，另存重要资料。退出旧版，确认已退出托盘。
2. 知行不联网检查更新。请从发布页手动下载安装包，核对后再安装。1.1.0 沿用资料库版本 7，首次打开时按需增加项目简介字段。
3. 已有同步连接会继续使用并复查路径。**请先将所有同步设备升级到 1.1.0，再使用项目简介和自定义工作日。** 旧版可能无法接收包含这些内容的同步批次。等各端同步完成后再移除专注标题或清除专注记录。

## Windows

在下载目录打开 PowerShell，计算校验值。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Zhixing_1.1.0_x64-setup.exe
```

请与同一发布页 SHA256SUMS.txt 中对应文件的值逐位比较。大小写不影响比较。核对后双击 EXE，选择安装语言。Windows 可能提示未知发布者。安装程序只检查本机的 Microsoft Edge WebView2 运行时，不会下载组件。如果提示缺少运行时，请先离线安装该组件，再重新运行知行安装程序。

## Linux

在下载目录打开终端，先计算校验值。

```sh
sha256sum zhixing_1.1.0_amd64.deb
```

请与同一发布页 SHA256SUMS.txt 中对应文件的值逐位比较。核对后安装。

```sh
sudo apt install ./zhixing_1.1.0_amd64.deb
```

在应用菜单打开知行，或以普通用户运行 `zhixing`。Debian 包管理器显示的版本为 `1.1.0`。建议安装中日韩字体。桌面需要支持通知和托盘。托盘不可见时可以再次启动应用来显示主窗口。

## 如果校验值不相同

不要运行该文件。检查版本、文件名和来源，从可信发布页重新获取。SHA-256 只帮助判断文件内容是否一致，无法单独证明发布者身份。

[第一次创建任务](guide.md) · [备份、同步与恢复](data.md) · [已验证和待验证的场景](../CHANGELOG.md)
