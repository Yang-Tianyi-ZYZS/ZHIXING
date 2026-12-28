# 知行 · 隐私说明

适用于 Windows 和 Linux 桌面版 1.1.0。更新于 2026 年 12 月 28 日。

## 地区设置

知行在本机读取操作系统的显示语言、地区、时间格式、周起始日与时区，用于本地化显示和安排提醒。不通过 GPS、IP 地址或网络服务推断所在地。这些设置不作为任务字段同步。资料库及其备份可能包含时区名称。任务中明确选择的工作日规则会随任务同步。

## 默认留在本机的数据

知行无需注册。任务识别、搜索、日历、提醒、项目统计和专注计时均在本机运行。应用没有开发者运营的数据服务器、广告、使用统计或自动崩溃上报功能。开发者不会通过知行主动收集你的任务内容。

任务、备注、项目、回收站、自定义日历、专注记录和提醒保存在本机 SQLite 资料库。Windows 默认目录为 `%LOCALAPPDATA%\Zhixing`，Linux 为 `$XDG_DATA_HOME/zhixing` 或 `~/.local/share/zhixing`。设备偏好和资料库指向文件也在该目录。启用同步时，资料库还会保存同步路径、随机标识、冲突记录和待发送的更改。

窗口使用的内嵌浏览器另行保存未提交的备注、计时状态、待保存的专注记录、背景图片和部分偏好。这些内容不包含在 SQLite 备份中。知行没有对本机数据、备份和导出文件增加应用层加密。请使用独立的系统账户、锁屏和磁盘加密。Linux 新建的应用数据目录和文件分别限制为仅所有者可访问的 0700 和 0600 或更严权限。既有自定义根目录、云盘共享策略和其他备份由你管理。

## 由你决定的对外可见范围

任务栏角标和 Windows 托盘提示可显示今天到期的未完成任务数，仅显示数量。

- 默认仅本机使用。建立、加入或更换同步目录前，知行展示本机和目录初始数据的数量，要求确认。初始数量不包含之后的变更。升级前已启用的同步会按原设置继续，路径检查不通过时停止收发。
- 仅选择本人控制的、未共享的本地专用文件夹。Windows 不接受网络共享、映射网络盘或经链接、联接重定向的路径。Linux 检查符号链接和已知网络挂载，无法识别所有第三方文件系统。程序无法判断云端是否共享，亦无法验证写入设备身份。
- 同步文件含项目及简介、任务、备注、子步骤、日程、今天的选择、回收站、专注标题与时间、设备随机标识及删除标记。自定义日历、草稿和背景图不进入任务同步。同步文件为明文。能读取目录的人可以看到内容，有写权限的人可能使其他设备自动应用更改或删除。摘要校验用于发现数据不一致。请勿把该功能用于不受信任的目录。
- OneDrive 等外部客户端可能按各自的设置上传目录，云端保留及共享取决于相应服务。暂停或断开不会清除历史文件、其他设备上的副本或云端版本。选择从云盘导入或向云盘导出也可能触发传输。
- 系统提醒默认隐藏任务标题。可在「设置 → 隐私与本机数据」更改。关闭隐藏后，标题可能出现在锁屏、通知中心或投屏画面。设置仅影响该设备后续发送的通知。过往通知由系统管理。
- 知行不联网检查更新。Windows 安装程序只检查本机 WebView2 运行时，缺少时提示先离线安装。系统组件可能独立进行更新、安全检查或诊断。参见 [WebView2 数据和隐私](https://learn.microsoft.com/zh-cn/microsoft-edge/webview2/concepts/data-privacy) 和 [微软隐私声明](https://privacy.microsoft.com/zh-cn/privacystatement)。Linux 的运行库与系统软件更新由发行版和系统设置管理。

## 查阅、清理和恢复

1. 可在应用中查看、更改或删除任务，在日历管理中导出自定义日历，在设置中备份或恢复资料库。恢复会新建本机资料库，保留原库，不自动沿用旧同步身份。
2. 清空回收站时，可选择保留全部专注历史、移除全部专注标题或清除全部专注记录。专注历史独立记录标题，无法可靠按旧任务逐条关联。也可在「隐私与本机数据 → 管理专注记录」单独操作。移除标题后仍保留记录标识、时间、时长和完成状态，仍可能反映你的活动习惯。清除后保留防止旧记录再次出现所需的标识。
3. 请先让所有设备升级到 1.0.0 或更新版本并同步完成。操作涉及当前资料库，已接入同步的设备会接收变更。尚未收到的其他设备记录不在本次范围内。清理不会改写已有备份、不可变同步历史或已经排队的旧批次。若不希望原文继续传出，请先断开同步，清理各端后从处理好的单一资料库在新空目录重新建立同步。
4. 「清理本机遗留草稿」会删除该应用存储区各资料库的未保存备注，跳过正在编辑或保存的草稿。草稿无法从备份恢复。自动备份按本机设置的天数保留，新安装默认 7 天（含今天）。可随时关闭自动清理，关闭后仍会继续备份。首次清理已有自动备份、重新启用或缩短期限时需确认。每日备份校验成功后，仅清理当前资料库超期的每日、每周及操作前备份。手动、升级前、恢复前和旧版备份会保留。清空和恢复等操作前的备份仍可能含原文。
5. 卸载或清空回收站不能保证彻底擦除数据。如需清理所有副本，请先确认备份需求，断开同步并完全退出，再分别检查资料库、备份、内嵌浏览器数据、导出文件、同步目录及其云端回收站和历史版本。反馈问题时请隐藏姓名、任务标题、路径等信息，避免提交原始资料库。

---

# Zhixing privacy notice

Windows and Linux · Version 1.1.0 · 28 December 2026

Zhixing reads OS language, region, clock format, week start and time zone on your device. It does not use GPS or IP geolocation. Device settings stay local. The database and its backups may contain your time zone name. Workday rules saved on tasks sync with the tasks.

Zhixing requires no account. It processes tasks on your device and includes no developer-operated data service, ads, usage analytics or automatic crash reporting. Tasks, notes, projects, reminders, trash, calendars and focus history reside in SQLite under the paths above. The embedded browser separately stores drafts, timers, pending sessions, backgrounds and preferences. These are outside SQLite backups. Local data, exports and backups have no additional app-level encryption. Protect your OS account and disk.

Folder sync is optional. Existing connections continue subject to local path checks. Use only an unshared local folder you control. Review the initial counts before connecting. **Sync files are plaintext.** They include project descriptions, task details, notes, schedules, trash, focus titles and times, random IDs and deletion markers. Local calendars, drafts and backgrounds stay out of task sync. Readers can see content. Writers can affect other devices, including deletions. Checksums do not authenticate writers. Cloud clients may upload selected files under their own policies. Disconnecting leaves history and copies in place.

System notifications hide task titles by default. Changing this on a device affects future alerts only. Zhixing does not check for updates online. The Windows installer requires a local WebView2 runtime and will prompt you to install it offline if missing. OS components may update or send diagnostics independently. See [WebView2 privacy](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/data-privacy).

The taskbar badge and Windows tray tooltip can show the number of unfinished tasks due today. New installations keep seven calendar days of automatic backups by default. After a successful daily backup, only expired daily, weekly and pre-operation copies of the current workspace are removed. Existing users confirm cleanup before it starts. Turning off cleanup leaves automatic backups running. Re-enabling cleanup or shortening the retention period requires confirmation. Manual, pre-upgrade, pre-restore and legacy copies are kept.

Use Settings to back up, restore, clear inactive local drafts or manage focus history. Emptying trash lets you keep focus history, strip all focus titles or clear all sessions in this workspace. Removing titles retains IDs, times, durations and completion state. Deletion retains IDs to prevent replay. Upgrade and sync all devices before using these actions. Unseen sessions, old queued batches, backups, historical files and cloud versions may still contain text. To prevent old queued content from leaving the device, disconnect before cleanup and start in a new empty folder with one cleaned library. Restoring creates a separate local copy. Uninstalling is not secure erasure. Check all copies before sharing a device or reporting an issue.

---

# 知行 プライバシーについて

知行は、端末上でシステムの言語、地域、時刻形式、週の開始日とタイムゾーンを参照します。GPS や IP アドレスで位置を推定しません。端末設定は同期しません。データベースとバックアップにはタイムゾーン名が含まれる場合があります。タスクごとの営業日ルールはタスクと一緒に同期されます。

Windows・Linux 1.1.0 · 2026 年 12 月 28 日

登録は不要です。タスクは端末内で処理され、開発者によるデータ収集サーバー、広告、利用状況の解析やクラッシュの自動報告はありません。タスク、メモ、予定、ごみ箱、カレンダー、集中記録は上記の場所の SQLite に保存されます。下書き、タイマー、保存待ちの記録、背景画像や一部の設定は内蔵ブラウザーに保存され、SQLite のバックアップには含まれません。アプリ独自の暗号化はありません。端末のアカウントやディスクを保護してください。

フォルダー同期は任意です。既存の接続はパスの確認後に継続します。自分だけが利用できるローカルフォルダーを選び、接続前に初期件数を確認してください。**同期ファイルは平文です。** プロジェクトの概要、タスクの詳細、メモ、予定、ごみ箱、集中時のタイトルや時刻、ランダムな識別子、削除情報が含まれます。個人カレンダー、下書き、背景画像は同期されません。閲覧権限があれば内容を読めます。書き込み権限があると他の端末のデータを変更・削除できる場合があります。チェックサムでは書き込み元を認証できません。外部のクラウドサービスがファイルをアップロードする場合があります。同期を解除しても履歴やコピーは残ります。

システム通知では、初期設定でタスク名を非表示にします。変更はこの端末の今後の通知に適用されます。知行はオンラインで更新を確認しません。Windows 版のインストーラーは端末の WebView2 ランタイムを確認し、見つからない場合はオフラインでのインストールを案内します。OS による更新や診断情報の送信については [WebView2 のプライバシー](https://learn.microsoft.com/ja-jp/microsoft-edge/webview2/concepts/data-privacy) をご覧ください。

タスクバーと Windows のトレイには、本日期限の未完了タスクの件数が表示される場合があります。新規インストール時は当日を含む 7 日分の自動バックアップを保管します。毎日のバックアップが検証された後、現在のライブラリの保存期間を過ぎた日次、週次、操作前のコピーだけを削除します。自動削除をオフにしてもバックアップは継続します。既存のバックアップの初回整理、自動削除の再開、保存期間の短縮には確認が必要です。手動、アップグレード前、復元前、旧形式のバックアップは残ります。

設定からバックアップ、復元、未使用の下書きの削除、集中記録の管理ができます。ごみ箱を空にする際、現在のライブラリの集中記録を残す、全タイトルを消す、全記録を削除する、のいずれかを選べます。タイトルを消しても識別子、日時、時間、完了状態は残ります。削除後は再登録を防ぐため識別子を保持します。すべての端末を更新し同期してから操作してください。未受信の記録、送信待ちの旧データ、バックアップ、履歴、クラウドの旧版には原文が残る場合があります。送信を防ぐには先に同期を解除し、整理した一つのライブラリから新しい空のフォルダーで再開してください。復元時は別のライブラリが作成されます。アンインストールだけで完全に消去されるとは限りません。端末の譲渡や不具合の報告前に各コピーを確認してください。
