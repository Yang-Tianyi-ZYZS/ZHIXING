# <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle"> Zhixing · 知行

**Plan your day, track a project and review your week on your own computer.**

Zhixing is an offline-first desktop task manager for Windows and Linux. No account is required. The interface is available in English, Simplified Chinese and Japanese.

[简体中文](README.md) · **English** · [日本語](README.ja.md)　|　[Privacy](PRIVACY.md) · [Security](SECURITY.md)

## Download 1.0.0

Open the [v1.0.0 release](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0). Under **Assets**, choose your installer and [`SHA256SUMS.txt`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/SHA256SUMS.txt).

| Platform | Installer |
| --- | --- |
| Windows x64 | [`Zhixing_1.0.0_x64-setup.exe`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/Zhixing_1.0.0_x64-setup.exe) |
| Linux amd64 | [`zhixing_1.0.0_amd64.deb`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/zhixing_1.0.0_amd64.deb) |

The 1.0.0 installers are unsigned. Compare the SHA-256 digest with the published checksum before running the installer. Checksums alone cannot establish publisher identity. Windows may display an unknown publisher warning and may need to download WebView2. The Linux build targets Ubuntu 24.04. Testing on physical hardware is pending.

Back up before upgrading. If you sync across devices, upgrade all of them to 1.0.0 or later and let sync finish before removing focus titles or clearing focus history.

Holiday calendars can follow your system region or show Chinese and Japanese holidays together. Upgrade every synced device to 1.0.0 before using Japanese workday recurrence.

## Try it

1. Press **Ctrl + N** in Zhixing to add a task. Choose the project, schedule and reminder separately. For Chinese input, try `明天下午3点开会提前一刻钟提醒` to schedule a meeting for tomorrow at 15:00 with a reminder at 14:45.
2. Split the task into steps. Use **Edit weights** to give a longer step more weight. Drag a task on the **Timeline** to change its schedule.
3. Open **Project overview** to see deadlines and progress. Expand a project in **Weekly report** to review planned and unplanned work.

You can also import personal calendars from XLSX, CSV or ICS, focus on a task with a timer, or press **Ctrl + K** to find text in tasks, notes and steps.

## A week in Zhixing

Five screenshots from the Chinese interface with sample data.

### 1. Plan the day

See today’s tasks alongside completion times and the focus timer.

![Plan the day](docs/images/today.png)

### 2. Check the calendar

Select a date to see the day’s tasks and reminders next to the monthly plan.

![Check the calendar](docs/images/calendar.png)

### 3. Compare projects

Compare five schedules and open the overdue item for the bookshop event.

![Compare projects](docs/images/projects.png)

### 4. Adjust the timeline

Drag a bar to reschedule a task or move the progress handle. Diamonds mark deadlines.

![Adjust the timeline](docs/images/timeline.png)

### 5. Review the week

Expand the exhibition to compare planned work with completed tasks.

![Review the week](docs/images/report.png)

## Your data

System notifications hide titles by default. Find the setting in **Settings → Privacy and local data**. Local SQLite data, backups and sync files are not encrypted by Zhixing. Folder sync is off by default and does not authenticate writers. Use a private folder you control. Anyone with write access can affect tasks on connected devices. Old backups and sync files can retain deleted text.

Send feedback in [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues). Use synthetic examples and [report security issues privately](SECURITY.md).

[Build instructions (Chinese)](docs/development.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt) · [Linux notices](THIRD_PARTY_LINUX.txt)
