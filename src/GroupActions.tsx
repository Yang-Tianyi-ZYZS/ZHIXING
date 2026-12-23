import { tr } from "./locale";
import { useState } from "react";
import type { ListItem, TaskRow, RemovedList } from "./api";
import { I, Modal } from "./ui";

export function ListActions({ act }: { act: (op: "editlist" | "archive" | "deletegroup") => void }) {
  return (
    <>
      <button onClick={() => act("editlist")}>
        <I name="Palette" size={16} />
        {tr("编辑名称与颜色")}
      </button>
      <button onClick={() => act("archive")}>
        <I name="Archive" size={16} />
        {tr("归档项目")}
      </button>
      <button className="danger" onClick={() => act("deletegroup")}>
        <I name="Trash2" size={16} />
        {tr("删除项目")}
      </button>
    </>
  );
}

export function RemoveGroup({
  list,
  rows,
  close,
  remove,
}: {
  list: ListItem;
  rows: TaskRow[];
  close: () => void;
  remove: (trash: boolean, expected: number) => Promise<void>;
}) {
  const [trash, pick] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const count = rows.length,
    done = rows.filter((t) => t.completed).length;
  return (
    <Modal
      title={tr("删除项目？")}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="group-identity">
        <span style={{ color: list.color }}>
          <I name={list.isProject ? "FolderKanban" : "List"} size={24} />
        </span>
        <div>
          <b>{list.name}</b>
          <small>
            {count ? count + tr(" 项任务，含 ") + done + tr(" 项已完成") : tr("这里还没有任务")}
          </small>
        </div>
      </div>
      {count > 0 && (
        <div className="choices">
          <label>
            <input type="radio" name="disposition" checked={!trash} onChange={() => pick(false)} />
            <div>
              <b>{tr("保留任务，移出项目")}</b>
              <small>{tr("排期、进度和提醒保持不变。")}</small>
            </div>
          </label>
          <label>
            <input type="radio" name="disposition" checked={trash} onChange={() => pick(true)} />
            <div>
              <b>
                {tr("连同")} {count} {tr("项任务移至回收站")}
              </b>
              <small>{tr("暂停这些任务的提醒，可整组恢复。")}</small>
            </div>
          </label>
        </div>
      )}
      <p>{tr("可在回收站恢复项目。启用同步后，删除和恢复也会同步到其他电脑。")}</p>
      {error && <small className="danger">{error}</small>}
      <div className="actions">
        <button className="btn" disabled={busy} onClick={close}>
          {tr("取消")}
        </button>
        <button
          className="btn destructive"
          disabled={busy}
          onClick={async () => {
            wait(true);
            try {
              await remove(trash && count > 0, count);
            } catch (e) {
              fail(tr(String(e)));
              wait(false);
            }
          }}
        >
          {tr("删除项目")}
        </button>
      </div>
    </Modal>
  );
}

export function GroupTrash({
  groups,
  restore,
}: {
  groups: RemovedList[];
  restore: (id: string) => void;
}) {
  return (
    <div className="grouptrash">
      <div className="sectionhead">{tr("项目")}</div>
      {groups.map((g) => (
        <div className="between" key={g.id}>
          <div className="group-identity">
            <span style={{ color: g.color }}>
              <I name={g.isProject ? "FolderKanban" : "List"} size={21} />
            </span>
            <div>
              <b>{g.name}</b>
              <small>
                {g.trashed
                  ? tr("一并恢复 ") + g.trashed + tr(" 项任务")
                  : g.retained
                    ? tr("移回 ") + g.retained + tr(" 项任务")
                    : tr("仅恢复项目")}
              </small>
            </div>
          </div>
          <button className="btn small" onClick={() => restore(g.id)}>
            <I name="ArchiveRestore" size={15} />
            {tr("恢复项目")}
          </button>
        </div>
      ))}
    </div>
  );
}
