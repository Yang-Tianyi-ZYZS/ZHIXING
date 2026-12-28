<h1 align="center">
  <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle">
  知行 · Zhixing
</h1>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a> · <a href="README.ja.md">日本語</a></p>

<p align="center">
  <strong>把各个项目的待办放进「今天」，在时间轴上看清这周的进度。</strong><br>
  免费使用 · 源码可用 · 无需注册 · 离线可用 · 数据保存在本机
</p>

<p align="center">
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/Zhixing_1.1.0_x64-setup.exe">下载 Windows 版 (x64 .exe)</a></strong>
  &nbsp; · &nbsp;
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/zhixing_1.1.0_amd64.deb">下载 Linux 版 (amd64 .deb)</a></strong><br>
  安装包未签名。运行前请<a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/SHA256SUMS.txt">核对 SHA-256</a>。
</p>

![知行的「今天」视图，汇总各项目的待办、进度、专注计时和已完成事项](docs/images/today.png)

<p align="center">「今天」汇总了摄影展、书店沙龙等项目的任务。示例数据均为虚构。</p>

<p align="center"><a href="docs/install.md">安装与升级</a> · <a href="docs/guide.md">使用指南</a> · <a href="PRIVACY.md">隐私说明</a></p>

## 安装与升级

[查看 1.1.0 发布说明](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.1.0) · 界面支持简体中文、英语和日语。

知行不联网检查更新。Windows 安装程序不会下载组件，缺少 WebView2 时请先离线安装运行时。Linux 包面向 Ubuntu 24.04，实机兼容性仍待验证。

升级前，在「设置 → 本机备份」点「立即备份」，核对备份后从托盘退出。**使用项目简介或自定义工作日前，请先将所有同步设备升级到 1.1.0。** 等各端同步完成后再清理专注记录。

> **节假日与调休信息仅供参考。** 知行不会自动联网更新应用或内置日历，收录的节假日、调休和补班日期可能有遗漏或偏差。安排工作前，请核对当地政府发布的最新官方日历和所在单位的通知，确认实际工作日和上下班时间。

## 1.1.0 新功能

- 任务栏角标显示今天到期且未完成的任务数。在「已完成」中可逐项勾选或全选，确认后移至回收站。
- 点项目名称右侧的「项目简介」可展开或收起说明。推进图移除了底部的当前任务栏，为时间轴留出更多空间。
- 在「设置 → 日历与时间格式 → 节假日」独立选择中国、日本、美国和法国的日历。新增的美国联邦节假日和法国本土全国公共假日覆盖 2025–2030 年。
- 工作日重复可选周一至周五，或从一周七天中自由组合。已有任务沿用原规则。深色模式下的配色预览也会随之切换。
- 本机备份列表支持折叠，自动备份保留期可设为 1–3650 天，新安装默认 7 天。关闭自动清理后仍会继续备份。
- 「网盘文件夹同步」说明了本机完整保存和自动双向同步的要求。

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

### 1. 对照日历

选中 12 月 23 日，就能看到当天的安排。下午核对路线、参加彩排，傍晚顺路还书。

![对照日历](docs/images/calendar.png)

### 2. 查看项目概览

把五个项目放在同一条时间轴上。书店沙龙有一件事逾期了，点红色提示就能找到它。

![查看项目概览](docs/images/projects.png)

### 3. 调整推进图

冬日摄影展还有一周开幕。拖动色条调整排期，拖动圆点更新进度，菱形标出截止日。

![调整推进图](docs/images/timeline.png)

### 4. 回顾这一周

本周已经完成六件事。展开摄影展，核对哪些按计划完成，哪些还需要跟进。

![回顾这一周](docs/images/report.png)

## 数据由你管理

任务保存在本机 SQLite 资料库。系统通知默认隐藏任务标题。知行不设开发者运营的任务服务器，不收集使用统计。

文件夹同步默认关闭。**本机资料、备份和同步文件没有应用层加密，同步不验证写入设备身份。** 只使用本人控制、未共享的本地目录。清理当前记录后，旧备份和同步历史仍可能保留原文。[了解备份、恢复、同步与清理](docs/data.md)

## 反馈与开发

- 发现问题或有功能建议？欢迎在 [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues) 反馈。 请用虚构数据举例。安全问题请[私下报告](SECURITY.md)。
- [版本记录与测试范围](CHANGELOG.md) · [从源码构建](docs/development.md) · [参与贡献](CONTRIBUTING.md)

## 许可与项目立场

知行支持开源社区，拥护人类文明共同进步，反对极端机构垄断公共知识和 AI 研究资源。

知行 1.1.0 的原创代码和文档采用 [MITNC-1.1（No Capture）](LICENSE)。对于使用公开作品训练模型的机构，许可第 2 条关注两类行为。一类是限制公众使用模型开展研究，却对内部团队放宽同类限制。另一类是只向少数特定用户提供前沿模型能力。具体的授权范围和例外以许可原文为准。

MITNC-1.1 属于源码可用许可，不符合 [OSI 的开源定义](https://opensource.org/osd)。已发布的 [v1.0.1](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/blob/v1.0.1/LICENSE) 仍适用 MIT 许可。第三方组件保留各自的许可证。

© 2026 杨天羿 (YANG TIANYI) · [第三方声明](THIRD_PARTY_NOTICES.txt) · [Linux 补充声明](THIRD_PARTY_LINUX.txt)
