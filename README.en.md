<h1 align="center">
  <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle">
  Zhixing · 知行
</h1>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong> · <a href="README.ja.md">日本語</a></p>

<p align="center">
  <strong>Plan your day across projects and track the week’s progress on a timeline.</strong><br>
  Free to use · Source available · No account required · Works offline · Tasks saved locally
</p>

<p align="center">
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/Zhixing_1.1.0_x64-setup.exe">Download for Windows (x64 .exe)</a></strong>
  &nbsp; · &nbsp;
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/zhixing_1.1.0_amd64.deb">Download for Linux (amd64 .deb)</a></strong><br>
  Installers are unsigned. <a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.1.0/SHA256SUMS.txt">Check the SHA-256 digest</a> before installing.
</p>

![Zhixing’s Today view with tasks from several projects, progress bars, a focus timer and completed tasks](docs/images/en/today.png)

<p align="center">Today brings tasks from several projects together. All screenshots use sample data.</p>

<p align="center"><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.1.0">Release notes</a> · <a href="PRIVACY.md">Privacy</a> · <a href="SECURITY.md">Security</a></p>

## Installation and upgrades

[Zhixing 1.1.0](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.1.0) supports English, Simplified Chinese and Japanese.

Checksums alone cannot establish publisher identity. Windows may display an unknown publisher warning. Zhixing does not check for updates online. The Windows installer does not download components. If WebView2 is missing, install the runtime offline first. The Linux build targets Ubuntu 24.04. Testing on physical hardware is pending.

Create and verify a local backup before upgrading, then quit Zhixing from the system tray. **Upgrade every synced device to 1.1.0 before using project descriptions or custom workdays.** Let sync finish before clearing focus history.

> **Check holiday dates before scheduling work.** Zhixing does not automatically update the app or its built-in calendars over the internet. Holidays, observed dates and make-up workdays may be missing or incorrect. Check the latest official calendar for your region and your employer’s notices to confirm your working days and hours.

## What’s new in 1.1.0

- The taskbar badge counts unfinished tasks due today. Select some or all completed tasks and confirm to move them to the trash.
- Expand project descriptions next to the project name. The timeline now has more room for tasks.
- Choose calendars for China, Japan, the US and France independently. US federal holidays and nationwide public holidays in metropolitan France cover 2025–2030.
- Repeat tasks Monday to Friday or on any combination of weekdays and weekends. Existing schedules stay unchanged. Color previews follow dark mode.
- Collapse the local backup list and keep automatic backups for 1–3650 days. New installations default to seven days. You can turn off cleanup while keeping automatic backups running.
- Cloud folder sync now explains how to keep full local copies and enable automatic two-way sync.

## Try it

1. Press **Ctrl + N** in Zhixing to add a task. Choose the project, schedule and reminder separately. For Chinese input, try `明天下午3点开会提前一刻钟提醒` to schedule a meeting for tomorrow at 15:00 with a reminder at 14:45.
2. Split the task into steps. Use **Edit weights** to give a longer step more weight. Drag a task on the **Timeline** to change its schedule.
3. Open **Project overview** to see deadlines and progress. Expand a project in **Weekly report** to review planned and unplanned work.

You can also import personal calendars from XLSX, CSV or ICS, focus on a task with a timer, or press **Ctrl + K** to find text in tasks, notes and steps.

## A week in Zhixing

### 1. Check the calendar

Select December 23 to see the day’s tasks alongside the monthly schedule.

![December calendar with the tasks for December 23 on the right](docs/images/en/calendar.png)

### 2. Compare projects

Compare five project schedules and spot the overdue task in Bookshop Talk.

![Project overview with five timelines, progress percentages and deadline alerts](docs/images/en/projects.png)

### 3. Adjust the timeline

Drag a bar to reschedule a task or move the progress handle. Diamonds mark deadlines.

![Winter Photo Show timeline with the exhibit labels 75% proofread](docs/images/en/timeline.png)

### 4. Review the week

Expand the exhibition to compare planned work with completed tasks.

![Weekly report showing 6 of 17 planned tasks completed, with Winter Photo Show expanded](docs/images/en/report.png)

## Your data

System notifications hide titles by default. Find the setting in **Settings → Privacy and local data**. Local SQLite data, backups and sync files are not encrypted by Zhixing. Folder sync is off by default and does not authenticate writers. Use a private folder you control. Anyone with write access can affect tasks on connected devices. Old backups and sync files can retain deleted text.

Send feedback in [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues). Use synthetic examples and [report security issues privately](SECURITY.md).

## License and project values

Zhixing supports the open source community, champions the shared progress of human civilization, and opposes attempts by extremist organizations to monopolize public knowledge and AI research resources.

The original code and documentation in Zhixing 1.1.0 are available under [MITNC-1.1 (No Capture)](LICENSE). Section 2 defines exclusions based on conduct, including restrictions on public research that do not apply to internal teams and selective access to frontier model capabilities. See the license for the exact conditions and exceptions.

MITNC-1.1 is a source-available license and does not meet the [OSI Open Source Definition](https://opensource.org/osd). The published [v1.0.1 release](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/blob/v1.0.1/LICENSE) remains under the MIT license. Third-party components retain their own licenses.

[Build instructions (Chinese)](docs/development.md) · [Third-party notices](THIRD_PARTY_NOTICES.txt) · [Linux notices](THIRD_PARTY_LINUX.txt)
