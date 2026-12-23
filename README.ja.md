# <img src="src-tauri/icons/128x128.png" alt="" width="42" height="42" align="absmiddle"> 知行 · Zhixing

**今日の予定からプロジェクトの進み具合、一週間の振り返りまで。**

知行は Windows と Linux で使える個人向けのタスク管理アプリです。アカウント登録は不要で、オフラインでも使えます。表示言語は日本語、簡体字中国語、英語から選べます。

[简体中文](README.md) · [English](README.en.md) · **日本語**　|　[プライバシー](PRIVACY.md) · [セキュリティ](SECURITY.md)

## 1.0.0-rc.2 のダウンロード

[v1.0.0-rc.2 のリリースページ](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/tag/v1.0.0-rc.2)を開きます。 **Assets** から、お使いの環境に合うファイルと [`SHA256SUMS.txt`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/SHA256SUMS.txt) を選んでください。

| 環境 | インストーラー |
| --- | --- |
| Windows x64 | [`Zhixing_1.0.0-rc.2_x64-setup.exe`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/Zhixing_1.0.0-rc.2_x64-setup.exe) |
| Linux amd64 | [`zhixing_1.0.0-rc.2_amd64.deb`](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/releases/download/v1.0.0-rc.2/zhixing_1.0.0-rc.2_amd64.deb) |

今回は署名のないリリース候補版です。実行前に SHA-256 を照合してください。ハッシュ値だけでは発行元を確認できません。Windows では発行元が不明と表示される場合があります。WebView2 がない場合、インストーラーがダウンロードを試みます。Linux 版は Debian 12 の仮想環境で動作を確認しました。Ubuntu 実機での確認はこれからです。

更新前にバックアップを取ってください。複数の端末を同期している場合、集中記録のタイトル削除や記録の消去は、すべての端末を RC.2 以降に更新し、同期が完了してから行ってください。

## 使い始めるには

1. アプリ内で **Ctrl + N** を押してタスクを追加します。予定とリマインダーは別々に設定できます。**Ctrl + K** でタスクやメモ、ステップを検索できます。
2. 作業をいくつかのステップに分け、「配分を調整」で作業量に合わせて進捗の割合を決めます。「進捗チャート」ではドラッグで日程を変更できます。
3. 「プロジェクト概要」で期限が近いタスクを確認します。「プロジェクト週報」で各プロジェクトを開くと、予定していた作業と予定外に完了した作業を振り返れます。

![プロジェクト概要で期限と進捗を確認する画面。中国語表示のサンプルデータです。](docs/images/projects.png)

「集中」でタスクを選んでタイマーを使えます。個人のカレンダーには Excel、CSV、ICS ファイルを読み込めます。

## データの扱い

初期設定ではシステム通知にタスク名を表示しません。「設定 → プライバシーとローカルデータ」で変更できます。知行はローカルのデータベース、バックアップ、同期ファイルを暗号化しません。フォルダー同期は初期設定でオフです。書き込み元の端末を認証しないため、ご本人だけがアクセスできる専用フォルダーをお使いください。過去のバックアップや同期ファイルには削除した内容が残る場合があります。

ご意見や不具合は [Issues](https://github.com/Yang-Tianyi-ZYZS/ZHIXING/issues) へお寄せください。 実際の個人データは添付せず、[セキュリティ上の問題は非公開でご報告ください](SECURITY.md)。

[ビルド手順（中国語）](docs/development.md) · [MIT ライセンス](LICENSE) · [第三者ライセンス](THIRD_PARTY_NOTICES.txt) · [Linux 補足](THIRD_PARTY_LINUX.txt)
