<h1 align="center">
  <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle">
  知行 · Zhixing
</h1>

<p align="center"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a> · <strong>日本語</strong></p>

<p align="center">
  <strong>プロジェクトごとのタスクを「今日」にまとめ、今週の進み具合をひと目で確認。</strong><br>
  無料・オープンソース · 登録不要 · オフライン対応 · データは端末に保存
</p>

<p align="center">
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/Zhixing_1.0.0_x64-setup.exe">Windows 版をダウンロード (x64 .exe)</a></strong>
  &nbsp; · &nbsp;
  <strong><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/zhixing_1.0.0_amd64.deb">Linux 版をダウンロード (amd64 .deb)</a></strong><br>
  インストーラーは未署名です。実行前に<a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0/SHA256SUMS.txt">SHA-256 を照合</a>してください。
</p>

![「今日」の画面に複数のプロジェクトのタスク、進捗、集中タイマー、完了したタスクを表示](docs/images/ja/today.png)

<p align="center">「今日」には複数のプロジェクトのタスクが並びます。画面例にはすべて架空のデータを使っています。</p>

<p align="center"><a href="https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0">リリースノート</a> · <a href="PRIVACY.md">プライバシー</a> · <a href="SECURITY.md">セキュリティ</a></p>

## インストールと更新

[知行 1.0.0](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0) は日本語、簡体字中国語、英語に対応しています。

ハッシュ値だけでは発行元を確認できません。Windows では発行元が不明と表示される場合があります。WebView2 がない場合、インストーラーがダウンロードを試みます。Linux 版は Ubuntu 24.04 向けです。実機での動作は未確認です。

更新前にバックアップを取ってください。複数の端末を同期している場合、集中記録のタイトル削除や記録の消去は、すべての端末を 1.0.0 以降に更新し、同期が完了してから行ってください。

祝日はシステムの地域に合わせるほか、日本と中国の両方を表示できます。日本の営業日で繰り返す場合は、同期するすべての端末を先に 1.0.0 に更新してください。

## 使い始めるには

1. アプリ内で **Ctrl + N** を押してタスクを追加します。予定とリマインダーは別々に設定できます。**Ctrl + K** でタスクやメモ、ステップを検索できます。
2. 作業をいくつかのステップに分け、「配分を調整」で作業量に合わせて進捗の割合を決めます。「進捗チャート」ではドラッグで日程を変更できます。
3. 「プロジェクト概要」で期限が近いタスクを確認します。「プロジェクト週報」で各プロジェクトを開くと、予定していた作業と予定外に完了した作業を振り返れます。

「集中」でタスクを選んでタイマーを使えます。個人のカレンダーには Excel、CSV、ICS ファイルを読み込めます。

## 知行で過ごす一週間

### 1. カレンダー

月表示で 12 月 23 日を選ぶと、右側にその日のタスクが表示されます。

![12 月のカレンダーと 23 日のタスク一覧](docs/images/ja/calendar.png)

### 2. プロジェクト概要

5 つのプロジェクトの予定を見比べると、「書店トーク」に期限切れのタスクが 1 件あるとわかります。

![プロジェクトごとの期間、進捗率、期限の警告を一覧表示](docs/images/ja/projects.png)

### 3. スケジュール調整

バーをドラッグして日程を調整します。ひし形は期限を示します。

![「冬の写真展」の進捗チャート。「キャプションを校正」の進捗率は 75%](docs/images/ja/timeline.png)

### 4. 週の振り返り

写真展の項目を開いて、今週の計画と実績を見比べます。

![予定した 17 件のうち 6 件が完了したプロジェクト週報。「冬の写真展」の内訳を表示](docs/images/ja/report.png)

## データの扱い

初期設定ではシステム通知にタスク名を表示しません。「設定 → プライバシーとローカルデータ」で変更できます。知行はローカルのデータベース、バックアップ、同期ファイルを暗号化しません。フォルダー同期は初期設定でオフです。書き込み元の端末を認証しないため、ご本人だけがアクセスできる専用フォルダーをお使いください。過去のバックアップや同期ファイルには削除した内容が残る場合があります。

ご意見や不具合は [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues) へお寄せください。 実際の個人データは添付せず、[セキュリティ上の問題は非公開でご報告ください](SECURITY.md)。

[ビルド手順（中国語）](docs/development.md) · [MIT ライセンス](LICENSE) · [第三者ライセンス](THIRD_PARTY_NOTICES.txt) · [Linux 補足](THIRD_PARTY_LINUX.txt)
