# <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle"> Zhixing · 知行

**Plan your day, track a project and review your week on your own computer.**

Zhixing is an offline-first desktop task manager for Windows and Linux. No account is required. The interface is available in English, Simplified Chinese and Japanese.

[简体中文](README.md) · **English** · [日本語](README.ja.md)　|　[Privacy](PRIVACY.md) · [Security](SECURITY.md)

## Download 1.0.0-rc.2

Open the [v1.0.0-rc.2 release](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0-rc.2). Under **Assets**, choose your installer and [`SHA256SUMS.txt`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/SHA256SUMS.txt).

| Platform | Installer |
| --- | --- |
| Windows x64 | [`Zhixing_1.0.0-rc.2_x64-setup.exe`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/Zhixing_1.0.0-rc.2_x64-setup.exe) |
| Linux amd64 | [`zhixing_1.0.0-rc.2_amd64.deb`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/zhixing_1.0.0-rc.2_amd64.deb) |

This is an unsigned release candidate. Compare the SHA-256 digest with the published checksum before running the installer. Checksums alone cannot establish publisher identity. Windows may display an unknown publisher warning and may need to download WebView2. The Linux package was tested in an isolated Debian 12 desktop. Testing on Ubuntu hardware is pending.

Back up before upgrading. If you sync across devices, upgrade all of them to RC.2 or later and let sync finish before removing focus titles or clearing focus history.

## Try it

1. Press **Ctrl + N** in Zhixing to add a task. Choose the project, schedule and reminder separately. For Chinese input, try `明天下午3点开会提前一刻钟提醒` to schedule a meeting for tomorrow at 15:00 with a reminder at 14:45.
2. Split the task into steps. Use **Edit weights** to give a longer step more weight. Drag a task on the **Timeline** to change its schedule.
3. Open **Project overview** to see deadlines and progress. Expand a project in **Weekly report** to review planned and unplanned work.

![Project overview with sample deadlines and progress in the Chinese interface](docs/images/projects.png)

You can also import personal calendars from XLSX, CSV or ICS, focus on a task with a timer, or press **Ctrl + K** to find text in tasks, notes and steps.

## Your data

System notifications hide titles by default. Find the setting in **Settings → Privacy and local data**. Local SQLite data, backups and sync files are not encrypted by Zhixing. Folder sync is off by default and does not authenticate writers. Use a private folder you control. Anyone with write access can affect tasks on connected devices. Old backups and sync files can retain deleted text.

Send feedback in [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues). Use synthetic examples and [report security issues privately](SECURITY.md).

[Build instructions (Chinese)](docs/development.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt) · [Linux notices](THIRD_PARTY_LINUX.txt)
