import { useEffect, useState } from "react";
import * as api from "./api";
import { tr } from "./locale";
import { BackupRow } from "./Recovery";
import { Modal } from "./ui";

const scope = "每日备份成功后，自动删除当前资料库超期的每日、每周和操作前备份。手动、升级前、恢复前和旧版备份不自动删除。";

export function BackupRetention() {
  const [saved, setSaved] = useState<api.BackupRetentionPolicy | null>();
  const [draft, edit] = useState("");
  const [confirming, confirm] = useState(false);
  const [busy, saving] = useState(false);
  const [error, fail] = useState("");
  const [notice, notify] = useState(false);
  useEffect(() => {
    let active = true;
    void api.getBackupRetention().then(policy => {
      if (!active) return;
      setSaved(policy);
      edit(String(policy?.days ?? 7));
    }).catch(e => { if (active) fail(String(e)); });
    return () => { active = false; };
  }, []);

  const days = Number(draft);
  const valid = /^\d+$/.test(draft) && days >= 1 && days <= 3650;
  const canSave = saved !== undefined && valid && (!saved?.enabled || days !== saved.days);
  async function apply(confirmed: boolean, enabled = true) {
    const period = enabled ? days : saved?.days;
    if (busy || period === undefined || (enabled ? !canSave : !saved?.enabled)) return;
    if (enabled && !confirmed && (!saved?.enabled || days < saved.days)) {
      confirm(true);
      return;
    }
    confirm(false);
    saving(true);
    fail("");
    try {
      const next = await api.setBackupRetention(period, enabled, confirmed);
      setSaved(next);
      edit(String(next.days));
      notify(next.enabled);
    } catch (e) { fail(String(e)); }
    finally { saving(false); }
  }
  return <>
    <form className="between backup-retention" onSubmit={e => { e.preventDefault(); void apply(false); }}>
      <label htmlFor="backup-days">{tr("自动备份保留天数（含今天）")}</label>
      <div className="flex">
        {notice && <small role="status">{tr("保留天数已保存")}</small>}
        <input type="number" id="backup-days" min="1" max="3650" step="1" required
          disabled={busy || saved === undefined} value={draft} aria-describedby="backup-help"
          onChange={e => { edit(e.target.value); notify(false); fail(""); }} />
        <button className="btn small" type="submit" disabled={busy || !canSave}>
          {tr(busy ? "处理中…" : saved === undefined || saved?.enabled ? "保存" : "启用清理")}
        </button>
        {saved?.enabled && <button className="btn small" type="button" disabled={busy}
          onClick={() => void apply(false, false)}>{tr("关闭自动清理")}</button>}
      </div>
    </form>
    {error && <p role="alert" className="danger">{tr(error)}</p>}
    {saved !== undefined && !valid && <p role="alert" className="danger">{tr("请输入 1 到 3650 之间的整数。")}</p>}
    {saved === null && <p>{tr("检测到已有自动备份。确认启用前，不会按天清理。")}</p>}
    <p id="backup-help" role="status">{tr(saved?.enabled === false
      ? "已关闭自动清理。自动备份仍会继续，已有备份不会被自动删除。"
      : scope)}</p>
    {confirming && <Modal title={tr("确认自动清理")} close={() => confirm(false)}>
      <p>{tr("本机将只保留最近 {days} 天的自动备份（含今天）。清理后无法撤销。").replace("{days}", String(days))}</p>
      <p>{tr(scope)}</p>
      <div className="actions">
        <button className="btn" onClick={() => confirm(false)}>{tr("取消")}</button>
        <button className="btn primary" onClick={() => void apply(true)}>{tr("确认保存")}</button>
      </div>
    </Modal>}
  </>;
}

// Opening Settings should not have to inspect every SQLite snapshot.
export function BackupHistory({ revision, disabled, select }: {
  revision: number;
  disabled: boolean;
  select: (source: api.BackupInfo) => void;
}) {
  const [open, expand] = useState(false);
  const [backups, list] = useState<api.BackupInfo[]>();
  const [manualOnly, filter] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    if (!open) return;
    let active = true;
    fail("");
    list(undefined);
    void api.listBackups().then(items => { if (active) list(items); })
      .catch(e => { if (active) fail(String(e)); });
    return () => { active = false; };
  }, [open, revision]);

  return <details className="backup-history" onToggle={e => expand(e.currentTarget.open)}>
    <summary>{tr("备份列表")}{open && backups && <small> · {backups.length}</small>}</summary>
    {open && (error ? <p role="alert" className="danger">{tr(error)}</p>
      : !backups ? <p role="status">{tr("处理中…")}</p>
      : !backups.length ? <p>{tr("没有找到本机备份。")}</p>
      : <>
        <div className="seg recovery-filter">
          <button className={!manualOnly ? "current" : ""} aria-pressed={!manualOnly}
            onClick={() => filter(false)}>{tr("全部备份")}</button>
          <button className={manualOnly ? "current" : ""} aria-pressed={manualOnly}
            onClick={() => filter(true)}>{tr("手动备份")}</button>
        </div>
        {manualOnly && !backups.some(b => b.kind === "manual") && <p>{tr("暂无手动备份。")}</p>}
        {backups.filter(b => !manualOnly || b.kind === "manual").map(b => (
          <BackupRow key={b.path} source={b} disabled={disabled} select={() => select(b)} />
        ))}
      </>)}
  </details>;
}
