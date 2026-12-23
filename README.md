# <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle"> 知行 · Zhixing

**知行合一。**
**把今天的待办放进项目里，看清这周还有哪些事要做。**

知行是一款本地优先的个人任务与项目管理工具。无需注册，离线也能录入任务、排期、专注和查看周报。支持 Windows 和 Linux，界面可切换简体中文、英文和日文。

[下载与安装](docs/install.md) · [使用指南](docs/guide.md) · [隐私说明](PRIVACY.md)　|　[English](README.en.md) · [日本語](README.ja.md)

## 下载 1.0.0

打开 [v1.0.0 发布页](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0)。 **正式版安装包未签名。** 请先[核对 SHA-256 并查看升级说明](docs/install.md)。

| 系统 | 在 Assets 里选择 |
| --- | --- |
| Windows x64 | [`Zhixing_1.0.0_x64-setup.exe`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/Zhixing_1.0.0_x64-setup.exe) |
| Linux amd64 | [`zhixing_1.0.0_amd64.deb`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/zhixing_1.0.0_amd64.deb) |

Windows 缺少 WebView2 时安装程序会尝试下载。Linux 包面向 Ubuntu 24.04，实机兼容性仍待验证。升级前请备份。已启用同步时，先升级全部设备并等同步完成，再移除专注标题或清除专注记录。

在「设置 → 节假日与地区」中，可跟随系统地区或同时显示中国和日本的节假日。工作日规则单独设置。启用日本工作日之前，请将全部同步设备升级到 1.0.0。

## 从一句话开始

在知行窗口按 **Ctrl + N**，试着输入「明天下午3点开会提前一刻钟提醒」。

| 任务 | 计划 | 提醒 |
| --- | --- | --- |
| 开会 | 明天 15:00 | 明天 14:45 |

保存前可以修改识别结果，也能点「仅存原文」。开会前要准备材料？把任务拆成几步，给费时的步骤分配更高占比，再到推进图里拖动排期。

## 一周里可以怎样用

| 场景 | 在知行里 |
| --- | --- |
| 早晨安排今天 | 从「今天」和「计划中」挑出要做的事。按 **Ctrl + K** 搜索标题、备注或步骤 |
| 同时推进几个项目 | 在时间轴看项目跨度和完成进度，按截止日期高亮即将到期和已逾期的任务 |
| 安排周期性事项 | 设置重复提醒，按工作日安排任务。可导入 Excel、CSV 或 ICS 个人日历，记录调休和农历纪念日 |
| 留出一段专注时间 | 关联任务或自由计时，自定专注时长和长短休息 |
| 周末回顾 | 查看「项目周报」，展开本周完成、计划达成和计划外完成的任务 |

## 用知行筹备一场摄影展

以下五张截图使用虚构数据。点击图片可查看原图。

### 1. 安排今天

把今天要做的事放在一起。完成两件后，右侧会列出完成时间，方便接着安排下一件。

![安排今天](docs/images/today.png)

### 2. 对照日历

选中 12 月 23 日，就能看到当天的安排。下午核对路线、参加彩排，傍晚顺路还书。

![对照日历](docs/images/calendar.png)

### 3. 查看项目概览

把五个项目放在同一条时间轴上。书店沙龙有一件事逾期了，点红色提示就能找到它。

![查看项目概览](docs/images/projects.png)

### 4. 调整推进图

冬日摄影展还有一周开幕。拖动色条调整排期，拖动圆点更新进度，菱形标出截止日。

![调整推进图](docs/images/timeline.png)

### 5. 回顾这一周

本周已经完成六件事。展开摄影展，核对哪些按计划完成，哪些还需要跟进。

![回顾这一周](docs/images/report.png)

## 数据由你管理

任务保存在本机 SQLite 资料库。系统通知默认隐藏任务标题。知行不设开发者运营的任务服务器，不收集使用统计。

文件夹同步默认关闭。**本机资料、备份和同步文件没有应用层加密，同步不验证写入设备身份。** 只使用本人控制、未共享的本地目录。清理当前记录后，旧备份和同步历史仍可能保留原文。[了解备份、恢复、同步与清理](docs/data.md)

## 反馈与开发

- 发现问题或有功能建议？欢迎在 [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues) 反馈。 请用虚构数据举例。安全问题请[私下报告](SECURITY.md)。
- [版本记录与测试范围](CHANGELOG.md) · [从源码构建](docs/development.md) · [参与贡献](CONTRIBUTING.md)

[MIT 许可证](LICENSE) © 2026 杨天羿 (YANG TIANYI) · [第三方声明](THIRD_PARTY_NOTICES.txt) · [Linux 补充声明](THIRD_PARTY_LINUX.txt)
