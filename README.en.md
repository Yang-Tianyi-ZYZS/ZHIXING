<h1 align="center">
  <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle">
  Zhixing · 知行
</h1>

<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong> · <a href="README.ja.md">日本語</a></p>

<p align="center">
  <strong>Plan your day across projects and track the week’s progress on a timeline.</strong><br>
  Free and open source · No account required · Works offline · Tasks saved locally
</p>

<p align="center">
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.1/Zhixing_1.0.1_x64-setup.exe">Download for Windows (x64 .exe)</a></strong>
  &nbsp; · &nbsp;
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.1/zhixing_1.0.1_amd64.deb">Download for Linux (amd64 .deb)</a></strong><br>
  Installers are unsigned. <a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.1/SHA256SUMS.txt">Check the SHA-256 digest</a> before installing.
</p>

![Zhixing’s Today view with tasks from several projects, progress bars, a focus timer and completed tasks](docs/images/en/today.png)

<p align="center">Today brings tasks from several projects together. All screenshots use sample data.</p>

<p align="center"><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.1">Release notes</a> · <a href="PRIVACY.md">Privacy</a> · <a href="SECURITY.md">Security</a></p>

## Installation and upgrades

[Zhixing 1.0.1](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.1) supports English, Simplified Chinese and Japanese.

Checksums alone cannot establish publisher identity. Windows may display an unknown publisher warning. Zhixing does not check for updates online. The Windows installer does not download components. If WebView2 is missing, install the runtime offline first. The Linux build targets Ubuntu 24.04. Testing on physical hardware is pending.

Back up before upgrading. If you sync across devices, upgrade all of them to 1.0.0 or later and let sync finish before removing focus titles or clearing focus history.

Holiday calendars can follow your system region or show Chinese and Japanese holidays together. Upgrade every synced device to 1.0.0 or later before using Japanese workday recurrence.

## What’s new in 1.0.1

- Choose **Add to Today** in **Important**, **Planned**, **All tasks** or any project list without changing the task’s schedule.
- Use **Jump to Today** to skip missed occurrences of a recurring task. The repeat schedule stays intact and skipped dates don’t count as completions.
- Each project remembers whether you last used **List** or **Timeline**. By default, the timeline fits the earliest planned start through the latest deadline.
- Right-click an empty spot on the timeline and choose **New task** to add steps, schedule them and set their weights before saving.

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

[Build instructions (Chinese)](docs/development.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt) · [Linux notices](THIRD_PARTY_LINUX.txt)
