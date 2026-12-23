import { useEffect, useState } from "react";
import { trashPreview, emptyTrash, type FocusTreatment, type TrashPreview } from "./api";
import type { Timer } from "./Focus";
import { clearNoteDrafts } from "./lib/noteDraft";
import { tr } from "./locale";
import { I, Modal } from "./ui";

export function EmptyTrashDialog({workspace, focus, focusOnly = false, close, cleared}: {
  workspace: string; focus: Timer; focusOnly?: boolean; close: () => void; cleared: (warning?: string) => void;
}) {
  const [mode, change] = useState<FocusTreatment>(focusOnly ? "anonymous" : "keep");
  const [preview, setPreview] = useState<TrashPreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, reload] = useState(0);
  useEffect(() => {
    let current = true;
    setError("");
    trashPreview().then((v) => {
      if (current) setPreview(v);
    }).catch((e) => {
      if (current) setError(tr(String(e)));
    });
    return () => { current = false; };
  }, [attempt]);

  const affected = mode === "anonymous" ? preview?.namedFocus : preview?.focus;
  const hasLocal = !!focus.session || !!focus.pendingCount || focus.invalidStorage;
  const enabled = preview && (focusOnly ? !!affected || hasLocal : !!preview.tasks || !!preview.projects);
  async function confirm() {
    if (!preview || !enabled || busy) return;
    setBusy(true);
    try {
      const commit = async () => {
        if (focusOnly && !affected) {
          // A pending write may have landed after the local-only preview.
          if ((await trashPreview()).token !== preview.token)
            throw "回收站或专注记录已变化，请刷新后重新确认。";
        } else {
          await emptyTrash(preview.token, mode, focusOnly);
        }
      };
      if (mode === "keep") await commit();
      else await focus.clearHistory(commit, mode === "anonymous");
    } catch (e) {
      // A concurrent change needs a fresh preview and an explicit second choice.
      setPreview(undefined);
      setError(tr(String(e)));
      setBusy(false);
      return;
    }
    const clean = focusOnly || clearNoteDrafts({ workspace, taskIds: preview.taskIds }) === "done";
    cleared(clean ? undefined : tr("回收站已清空。部分本机草稿仍保留，请稍后在设置中清理。"));
  }
  return (
    <Modal title={tr(focusOnly ? "管理专注记录" : "清空回收站？")} className="privacy-dialog"
      close={() => { if (!busy) close(); }}>
      {preview && (
        <>
          {!focusOnly && <>
            <p>{tr("将清除整个回收站和这些任务在本机的未保存备注草稿。草稿不在备份中。")}</p>
            <div className="bin-counts">
              <span><I name="FolderKanban" />{tr("项目")}<b>{preview.projects}</b></span>
              <span><I name="List" />{tr("任务")}<b>{preview.tasks}</b></span>
            </div>
          </>}
          <fieldset className="privacy-choices" disabled={busy}>
            <legend>{tr("当前资料库的全部专注记录")} · {preview.focus}</legend>
            <small>{tr("专注记录单独保存任务标题，其他项目和已删除任务也可能在内。")}</small>
            {!focusOnly && <label className="syncconfirm">
              <input type="radio" name="history" checked={mode === "keep"} onChange={() => change("keep")} />
              {tr("保留专注记录和标题")}
            </label>}
            <label className="syncconfirm">
              <input type="radio" name="history" checked={mode === "anonymous"} onChange={() => change("anonymous")} />
              {tr("移除全部专注标题，保留时间和时长")} · {preview.namedFocus}
            </label>
            <label className="syncconfirm">
              <input type="radio" name="history" checked={mode === "clear"} onChange={() => change("clear")} />
              {tr("清除全部专注记录")}
            </label>
            {mode !== "keep" && hasLocal && <small>{tr(mode === "anonymous"
              ? "本机计时和待保存记录也会移除标题。"
              : "本机计时会结束，未保存的专注记录也会丢弃。")}</small>}
          </fieldset>
          {focusOnly && !enabled && <small role="status">{tr(mode === "anonymous"
            ? "没有可移除的专注标题。" : "没有可处理的专注记录。")}</small>}
          <small>{tr("修改资料库前会自动备份。操作会同步，已有备份和同步历史仍可能保留原文。")}</small>
          {mode !== "keep" && <small className="synctip">
            {tr("请先将所有设备升级到 1.0.0-rc.2 或更高版本。未从其他设备接收的记录不在本次处理范围内。")}
          </small>}
        </>
      )}
      {error ? <p role="alert" className="danger">{error}</p> : !preview && <p role="status">{tr("正在核对资料库…")}</p>}
      <div className="actions">
        <button className="btn" onClick={close} disabled={busy}>{tr("取消")}</button>
        {error ? (
          <button className="btn" onClick={() => reload(attempt + 1)}>{tr("重新核对")}</button>
        ) : (
          <button className="btn destructive" onClick={confirm}
            disabled={busy || !enabled}>
            {tr(busy ? "处理中…" : !focusOnly ? "确认清空" : mode === "anonymous" ? "确认移除标题" : "确认清除")}
          </button>
        )}
      </div>
    </Modal>
  );
}
