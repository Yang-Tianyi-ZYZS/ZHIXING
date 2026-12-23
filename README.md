# <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle"> 知行 · Zhixing

**知行合一。**
**把今天的待办放进项目里，看清这周还有哪些事要做。**

知行是一款本地优先的个人任务与项目管理工具。无需注册，离线也能录入任务、排期、专注和查看周报。支持 Windows 和 Linux，界面可切换简体中文、英文和日文。

[下载与安装](docs/install.md) · [使用指南](docs/guide.md) · [隐私说明](PRIVACY.md)　|　[English](README.en.md) · [日本語](README.ja.md)

## 从一句话开始

在知行窗口按 **Ctrl + N**，试着输入「明天下午3点开会提前一刻钟提醒」。

| 任务 | 计划 | 提醒 |
| --- | --- | --- |
| 开会 | 明天 15:00 | 明天 14:45 |

保存前可以修改识别结果，也能点「仅存原文」。开会前要准备材料？把任务拆成几步，给费时的步骤分配更高占比，再到推进图里拖动排期。

![项目概览示例。四个项目按时间轴排列，三个任务即将到期，一个任务已逾期。](docs/images/projects.png)

*项目概览使用示例数据。点「即将到期」查看具体任务，点项目打开推进图。*

## 一周里可以怎样用

| 场景 | 在知行里 |
| --- | --- |
| 早晨安排今天 | 从「今天」和「计划中」挑出要做的事。按 **Ctrl + K** 搜索标题、备注或步骤 |
| 同时推进几个项目 | 在时间轴看项目跨度和完成进度，按截止日期高亮即将到期和已逾期的任务 |
| 安排周期性事项 | 设置重复提醒，按工作日安排任务。可导入 Excel、CSV 或 ICS 个人日历，记录调休和农历纪念日 |
| 留出一段专注时间 | 关联任务或自由计时，自定专注时长和长短休息 |
| 周末回顾 | 查看「项目周报」，展开本周完成、计划达成和计划外完成的任务 |

## 下载 1.0.0-rc.2

打开 [v1.0.0-rc.2 发布页](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0-rc.2)。 **这是候选测试版，安装包未签名。** 请先[核对 SHA-256 并查看升级说明](docs/install.md)。

| 系统 | 在 Assets 里选择 |
| --- | --- |
| Windows x64 | [`Zhixing_1.0.0-rc.2_x64-setup.exe`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/Zhixing_1.0.0-rc.2_x64-setup.exe) |
| Linux amd64 | [`zhixing_1.0.0-rc.2_amd64.deb`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/zhixing_1.0.0-rc.2_amd64.deb) |

Windows 缺少 WebView2 时安装程序会尝试下载。Linux 包已在 Debian 12 隔离环境验证，Ubuntu 24.04 实机待测。升级前请备份。已启用同步时，先升级全部设备并等同步完成，再移除专注标题或清除专注记录。

## 数据由你管理

任务保存在本机 SQLite 资料库。系统通知默认隐藏任务标题。知行不设开发者运营的任务服务器，不收集使用统计。

文件夹同步默认关闭。**本机资料、备份和同步文件没有应用层加密，同步不验证写入设备身份。** 只使用本人控制、未共享的本地目录。清理当前记录后，旧备份和同步历史仍可能保留原文。[了解备份、恢复、同步与清理](docs/data.md)

## 反馈与开发

- 发现问题或有功能建议？欢迎在 [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues) 反馈。 请用虚构数据举例。安全问题请[私下报告](SECURITY.md)。
- [版本记录与测试范围](CHANGELOG.md) · [从源码构建](docs/development.md) · [参与贡献](CONTRIBUTING.md)

[MIT 许可证](LICENSE) © 2026 杨天羿 (YANG TIANYI) · [第三方声明](THIRD_PARTY_NOTICES.txt) · [Linux 补充声明](THIRD_PARTY_LINUX.txt)
