import { useState, type ReactNode } from "react";
import type { TaskRow } from "./api";
import { tr } from "./locale";
import { Badge, I, Modal } from "./ui";
import { VirtualList } from "./VirtualList";
import "./completed.css";

type Props = {
  rows: TaskRow[];
  searching: boolean;
  renderTask: (task: TaskRow) => ReactNode;
  move: (items: TaskRow[]) => Promise<void>;
};

// Selection survives scrolling and sorting, but never follows a reopened task.
const keyOf = (t: TaskRow) => JSON.stringify([t.id, t.listId, t.completedAt]);

export function CompletedTasks({ rows, searching, renderTask, move }: Props) {
  const [picked, pick] = useState<Set<string>>();
  const [batch, confirm] = useState<TaskRow[]>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const selected = picked ? rows.filter(t => picked.has(keyOf(t))) : [];
  const all = selected.length === rows.length;
  function ask(items?: TaskRow[]) {
    if (busy) return;
    fail("");
    confirm(items);
  }
  async function submit() {
    if (!batch?.length || busy) return;
    wait(true);
    try {
      await move(batch);
      pick(undefined);
      confirm(undefined);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return <>
    <div className="completed-tools between">
      <div className="flex">
        {picked ? <>
          <label className="flex">
            <input type="checkbox" checked={all}
              ref={el => { if (el) el.indeterminate = !all && selected.length > 0; }}
              onChange={() => pick(new Set(all ? [] : rows.map(keyOf)))} />
            {tr(searching ? "全选搜索结果" : "全选")}
          </label>
          <small role="status">{tr("已选")} {selected.length} / {rows.length}</small>
        </> : <><b>{tr(searching ? "搜索结果" : "已完成")}</b><Badge>{rows.length}</Badge></>}
      </div>
      <div className="flex">
        <button className="btn small" onClick={() => pick(picked ? undefined : new Set())}>
          {tr(picked ? "取消" : "批量选择")}
        </button>
        {(picked || !searching) && <button className="btn small danger" disabled={!!picked && !selected.length}
          onClick={() => ask(picked ? selected : rows)}>
          <I name="Trash2" size={15} />{tr(picked ? "移至回收站" : "清除全部")}
        </button>}
      </div>
    </div>
    <VirtualList items={rows} renderItem={t => {
      if (!picked) return renderTask(t);
      const key = keyOf(t);
      const checked = picked.has(key);
      return <label className={"taskline completed-choice" + (checked ? " picked" : "")}>
        <input type="checkbox" checked={checked} onChange={() => {
          const next = new Set(picked);
          if (checked) next.delete(key);
          else next.add(key);
          pick(next);
        }} />
        <span className="tasktext">
          <b>{t.title}</b>
          {t.listName && <span className="taskmeta">{t.listName}</span>}
        </span>
      </label>;
    }} />
    {batch && <Modal title={tr("清除已完成任务")} close={() => ask()}>
      <p>{tr("将 {count} 项已完成任务移至回收站？").replace("{count}", String(batch.length))}</p>
      <ul className="completed-preview">
        {batch.slice(0, 5).map(t => <li key={t.id}>{t.title}</li>)}
        {batch.length > 5 && <li>…</li>}
      </ul>
      <p>{tr("可从回收站恢复。已开启同步时，其他设备也会收到此更改。")}</p>
      {error && <p className="danger" role="alert">{tr(error)}</p>}
      <div className="actions">
        <button className="btn" disabled={busy} onClick={() => ask()}>{tr("取消")}</button>
        <button className="btn danger" disabled={busy || !!error} onClick={() => void submit()}>
          {tr(busy ? "处理中…" : "移至回收站")}
        </button>
      </div>
    </Modal>}
  </>;
}
