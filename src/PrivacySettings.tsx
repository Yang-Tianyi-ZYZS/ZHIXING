import { useState } from "react";
import { tr } from "./locale";
import { clearNoteDrafts } from "./lib/noteDraft";
import { EmptyTrashDialog } from "./EmptyTrash";
import type { Timer } from "./Focus";
import { Modal } from "./ui";

export function PrivacySettings({ workspace, focus, hideTitles, updateTitles, updated }: {
  workspace: string;
  focus: Timer;
  hideTitles: boolean;
  updateTitles: (hide: boolean) => Promise<boolean>;
  updated: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [dialog, open] = useState<"drafts" | "focus">();
  const [status, report] = useState("");

  function clearDrafts() {
    const result = clearNoteDrafts();
    report(result === "done" ? "本机遗留草稿已清理。" : result === "busy"
      ? "已清理遗留草稿，正在编辑或保存的草稿已保留。"
      : "部分草稿未能清理，请检查本机存储权限。");
    open(undefined);
  }

  return (
    <section className="privacy-settings" aria-labelledby="privacy-heading">
      <h2 id="privacy-heading">{tr("隐私与本机数据")}</h2>
      <p>{tr("知行在本机处理任务，不收集使用统计。资料库、备份和备注草稿未由知行加密，请保护好系统账户。")}</p>
      <p>{tr("只有启用文件夹同步后，知行才会向所选目录写入同步文件。云盘客户端可能将文件上传到云端。")}</p>
      <div className="between">
        <label htmlFor="hide-notification-titles">{tr("在系统通知中隐藏任务标题")}</label>
        <input className="switch" type="checkbox" role="switch" id="hide-notification-titles"
          aria-describedby="title-privacy-help" checked={hideTitles} disabled={saving}
          onChange={e => {
            setSaving(true);
            void updateTitles(e.currentTarget.checked).finally(() => setSaving(false));
          }} />
      </div>
      <p id="title-privacy-help">
        {tr("默认隐藏，仅影响本机后续通知。关闭后，锁屏、通知中心或共享屏幕可能显示任务标题。")}
      </p>
      <div className="privacy-tools">
        <button className="btn small" onClick={() => open("focus")}>{tr("管理专注记录")}</button>
        <button className="btn small" onClick={() => open("drafts")}>{tr("清理本机遗留草稿")}</button>
      </div>
      {status && <p role="status">{tr(status)}</p>}
      {dialog === "focus" && <EmptyTrashDialog workspace={workspace} focus={focus} focusOnly
        close={() => open(undefined)} cleared={() => {
          report("专注记录已更新。");
          open(undefined);
          updated();
        }} />}
      {dialog === "drafts" && <Modal title={tr("清理本机遗留草稿")} close={() => open(undefined)}>
        <p>{tr("将删除本机所有工作区未保存的备注草稿，正在编辑或保存的除外。已保存的备注不受影响。")}</p>
        <p>{tr("草稿无法从备份恢复。请先保存需要的内容。")}</p>
        <div className="actions">
          <button className="btn" onClick={() => open(undefined)}>{tr("取消")}</button>
          <button className="btn destructive" onClick={clearDrafts}>{tr("确认清理")}</button>
        </div>
      </Modal>}
    </section>
  );
}
