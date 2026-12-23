# 安装与升级 · 1.0.0-rc.2

[首页](../README.md) · [第一次用知行](guide.md) · [隐私说明](../PRIVACY.md)

## 选择安装包

打开 [v1.0.0-rc.2 发布页](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0-rc.2)。 展开 **Assets**，选择对应系统的安装包和 [`SHA256SUMS.txt`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/SHA256SUMS.txt)。`Source code` 用于自己编译。直接安装只需一个对应平台的安装包。

| 系统 | 文件 | 测试范围 |
| --- | --- | --- |
| Windows x64 | [`Zhixing_1.0.0-rc.2_x64-setup.exe`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/Zhixing_1.0.0-rc.2_x64-setup.exe) | Windows 桌面程序，支持简体中文、英文和日文安装向导 |
| Linux x86-64 | [`zhixing_1.0.0-rc.2_amd64.deb`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/zhixing_1.0.0-rc.2_amd64.deb) | 已验证 Debian 12 隔离桌面，Ubuntu 24.04 实机待测 |

本版未提供 macOS、手机或 ARM 安装包。**这是未签名的候选测试版。** 建议先使用测试资料。请勿关闭系统安全防护。

## 从旧版本升级

1. 在「设置 → 本机备份」创建并核对手动备份，另存重要资料。退出旧版，确认已退出托盘。
2. 下载、核对安装包后再安装。沿用资料库版本 7，首次打开时会增加记录专注清除状态的表。
3. 已有同步连接会继续使用并复查路径。先升级所有设备到 RC.2 或更新版本并等同步完成，然后再移除专注标题或清除专注记录。旧版无法处理这些同步协议 v4 变更。

## Windows

在下载目录打开 PowerShell，计算校验值。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Zhixing_1.0.0-rc.2_x64-setup.exe
```

预期 SHA-256 为 `b71769ed75367485f680f5883adb75fdc00a0722ab1d23631b545d9a4475a73d`。大小写不影响比较。核对后双击 EXE，选择安装语言。Windows 可能提示未知发布者。如果缺少 WebView2，安装程序会尝试从微软下载运行时。

## Linux

在下载目录打开终端，先计算校验值。

```sh
sha256sum zhixing_1.0.0-rc.2_amd64.deb
```

预期 SHA-256 为 `fc4200b60dd0b3ef778d00cf71126f7484da322c0eb4107be82a0aee1ad52b15`。核对后安装。

```sh
sudo apt install ./zhixing_1.0.0-rc.2_amd64.deb
```

在应用菜单打开知行，或以普通用户运行 `zhixing`。Debian 包管理器显示的版本为 `1.0.0~rc.2`。建议安装中日韩字体。桌面需要支持通知和托盘。托盘不可见时可以再次启动应用来显示主窗口。

## 如果校验值不相同

不要运行该文件。检查版本、文件名和来源，从可信发布页重新获取。SHA-256 只帮助判断文件内容是否一致，无法单独证明发布者身份。

[第一次创建任务](guide.md) · [备份、同步与恢复](data.md) · [已验证和待验证的场景](../CHANGELOG.md)
