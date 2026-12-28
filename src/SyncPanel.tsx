import { hour12 } from "./lib/regional";
import { tr } from "./locale";
import { repeatLabel } from "./lib/dates";
import { useState } from "react";
import { I, Modal } from "./ui";
import * as api from "./api";
import { connectAfterReview } from "./lib/syncApproval";
import { acceptStatus, reloadStatus, scanFailed, useSyncStatus } from "./lib/syncStatus";
export { useSyncNotice } from "./lib/syncStatus";

const fields: Record<string, string> = {
  title: "标题",
  notes: "备注",
  description: "描述",
  name: "名称",
  progress: "完成进度",
  color: "颜色",
  archived: "归档状态",
  deleted: "删除状态",
  schedule: "排期与提醒",
  importance: "重要程度",
  location: "所属项目",
  weight: "步骤占比",
  stepProgress: "步骤进度",
  stepPlan: "步骤排期",
  icon: "项目模式",
  today: "加入今天",
  done: "步骤状态",
};
const projectIntro = (item: api.SyncConflict) => item.field === "description" && item.key.startsWith("a/");
const fieldName = (item: api.SyncConflict) => tr(projectIntro(item) ? "项目简介" : fields[item.field] || "");
const short = (id: string) => id.slice(0, 8).toUpperCase();
const counts = (lists: number, tasks: number, focus: number) =>
  `${tr("项目")} ${lists} · ${tr("任务")} ${tasks} · ${tr("专注记录")} ${focus}`;
const time = (at: string) =>
  new Date(at).toLocaleString(document.documentElement.lang, {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: hour12(),
  });
function valueOf(k: string, v: unknown, lists: api.ListItem[]) {
  if (k === "location" && Array.isArray(v))
    return v[0] === "inbox" ? tr("无项目") : lists.find((l) => l.id === v[0])?.name || tr("已删除项目");
  if ((k === "progress" || k === "stepProgress") && Array.isArray(v)) return v[0] + "%";
  if ((k === "schedule" || k === "stepPlan") && Array.isArray(v)) {
    const [start, end, from, until, due, at, alert, advance, rule] = v;
    return (
      [
        !rule && start && tr("计划 ") + [start, from, end && tr("至 ") + end, until].filter(Boolean).join(" "),
        !rule && due && tr("截止 ") + [due, at].filter(Boolean).join(" "),
        alert &&
          tr("提醒 ") +
            alert.replace("T", " ") +
            (!rule && advance >= 0 ? tr("（提前 ") + advance + tr(" 分钟）") : ""),
        rule && repeatLabel({ repeatRule: rule, dueDate: due, planStart: start, remindAt: alert }),
      ]
        .filter(Boolean)
        .join("\n") || tr("无排期")
    );
  }
  if (k === "weight") return v ? String(v) + "%" : tr("自动");
  if (k === "importance") return [tr("低"), tr("普通"), tr("重要")][Number(v)];
  if (k === "icon") return tr("项目");
  if (k === "archived") return v ? tr("已归档") : tr("未归档");
  if (k === "deleted") return v ? tr("已删除") : tr("保留");
  if (k === "done" || k === "today") return v ? tr("是") : tr("否");
  return String(v ?? "") || tr("（空白）");
}
function Resolution({
  item,
  lists,
  device,
  save,
  close,
  busy,
  error,
}: {
  item: api.SyncConflict;
  lists: api.ListItem[];
  device: string;
  save: (choice: number, text?: string) => void;
  close: () => void;
  busy: boolean;
  error: string;
}) {
  const [pick, choose] = useState<number>(),
    [merged, edit] = useState("");
  const canEdit = ["title", "notes", "name", "description"].includes(item.field);
  const limit = item.field === "name" ? 80 : item.field === "title" ? 300 : 0;
  const count = limit ? Array.from(merged.trim()).length : 0;
  const tooLong = pick === -1 && projectIntro(item) && merged.length > 2000;
  const invalid = pick === -1 && limit > 0 &&
    (!count || count > limit || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(merged));
  return (
    <Modal title={tr("选择要保留的") + (fieldName(item) || tr("版本"))} close={close}>
      <b>{item.title}</b>
      <div className="choices">
        {item.choices.map((v, i) => (
          <label key={v.device}>
            <input type="radio" name="version" checked={pick === i} onChange={() => choose(i)} />
            <div>
              <small>
                {v.device === device ? tr("本机") : tr("设备 ") + short(v.device)}　·　{time(v.at)}
              </small>
              <div className="variant">{valueOf(item.field, v.value, lists)}</div>
            </div>
          </label>
        ))}
        {canEdit && (
          <label>
            <input
              type="radio"
              name="version"
              checked={pick === -1}
              onChange={() => {
                choose(-1);
                const values = item.choices.map((v) => String(v.value ?? ""));
                edit(limit ? values.map((v) => v.replace(/\s+/g, " ").trim()).join(" / ") : values.join("\n"));
              }}
            />
            <div>{tr("手动合并")}</div>
          </label>
        )}
      </div>
      {pick === -1 && (limit ? (
        <div className="sync-title">
          <input
            className="syncinput"
            type="text"
            aria-label={tr("合并内容")}
            aria-invalid={invalid}
            aria-describedby="sync-title-limit"
            value={merged}
            onChange={(e) => edit(e.target.value)}
          />
          <small className={invalid ? "danger" : ""} id="sync-title-limit">
            {count} / {limit}　{tr(limit === 80 ? "仅限单行，长度为 1–80 个字符。" : "仅限单行，长度为 1–300 个字符。")}
          </small>
        </div>
      ) : (
        <textarea
          className="syncinput"
          aria-label={tr("合并内容")}
          value={merged}
          rows={5}
          onChange={(e) => edit(e.target.value)}
        />
      ))}
      {tooLong && <small role="alert" className="danger">{tr("项目简介最多 2000 个字符。")}</small>}
      {error && <small className="danger">{error}</small>}
      <div className="actions">
        <button className="btn" disabled={busy} onClick={close}>
          {tr("稍后处理")}
        </button>
        <button
          className="btn primary"
          disabled={busy || pick === undefined || invalid || tooLong}
          onClick={() => save(Math.max(0, pick ?? 0), pick === -1 ? (limit ? merged.trim() : merged) : undefined)}
        >
          {tr("保留并同步")}
        </button>
      </div>
    </Modal>
  );
}

export function SyncPanel({ lists, updated }: { lists: api.ListItem[]; updated: () => void }) {
  const { status: s, readFailed, scanError } = useSyncStatus();
  const [open, show] = useState(false),
    [disconnect, confirmDisconnect] = useState<api.SyncStatus>(),
    [path, change] = useState(""),
    [preview, review] = useState<api.FolderPreview>();
  const [error, fail] = useState(""),
    [busy, wait] = useState(false),
    [conflict, view] = useState<api.SyncConflict>(),
    [ok, checked] = useState(false),
    [last, scanned] = useState("");
  const problem = readFailed ? "同步状态读取失败，将自动重试。" : scanError || s?.problem;
  const linked = !!s?.library;
  const mismatched = linked && preview && preview.library !== s?.library;
  const join = !!preview?.library && !linked;
  const connection = connectAfterReview(preview, ok, s);
  function heading() {
    if (readFailed || scanError) return tr("等待重试");
    if (!s) return tr("正在检查同步状态");
    if (s.paused) return tr("已暂停");
    if (s.problem) return tr("等待重试");
    if (s.conflicts.length) return tr("有冲突");
    if (s.pending) return tr("待写入 ") + s.pending + tr(" 批");
    return linked ? tr("自动同步") : tr("仅本机");
  }
  const folder = (v: string) => {
    change(v);
    review(undefined);
    fail("");
    checked(false);
  };
  function close() {
    if (!busy) {
      show(false);
      confirmDisconnect(undefined);
      view(undefined);
      fail("");
    }
  }
  async function work(fn: () => Promise<void>, isScan = false) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      if (isScan) scanFailed(e);
      else fail(tr(String(e)));
      void reloadStatus();
    } finally {
      wait(false);
    }
  }
  function action(
    name: Parameters<typeof api.syncAction>[0],
    args?: Omit<Parameters<typeof api.syncAction>[1], "workspaceId" | "device">,
  ) {
    const source = name === "disconnect" ? disconnect : s;
    if (!source) return;
    void work(async () => {
      // A failed commit may mean that the reviewed snapshot is stale.
      if (name === "connect") {
        review(undefined);
        checked(false);
      }
      const next = await api.syncAction(name, { ...args, device: source.device, workspaceId: source.workspaceId });
      acceptStatus(next);
      show(false);
      confirmDisconnect(undefined);
      view(undefined);
      if (name === "connect" || name === "disconnect") {
        updated();
        scanned("");
      }
      if (name === "scan" && !next.problem) scanned(time(new Date().toISOString()));
    }, name === "scan");
  }
  const pick = () =>
    void work(async () => {
      const selected = await api.chooseFolder();
      if (!selected) return;
      folder(selected);
      review(await api.inspectFolder(selected));
    });
  const begin = () => {
    folder(s?.path || "");
    show(true);
  };
  return (
    <section id="cloud-folder-sync" className="syncsection">
      <div className="between">
        <h2>{tr("网盘文件夹同步")}</h2>
        <span
          className={
            "syncbadge " +
            (problem || s?.conflicts.length ? "warn" : linked && !s?.paused ? "active" : "")
          }
        >
          <i />
          {heading()}
        </span>
      </div>
      <small id="sync-folder-help" className="synctip sync-folder-help">
        {tr("请选择由网盘客户端自动双向同步的文件夹，并在本机保留所有文件。")}
        <br />
        {tr("例如，可将 OneDrive 文件夹设为「始终保留在此设备上」，或使用 Google Drive 的镜像模式。")}
      </small>
      <div className="syncbox">
        <div className="syncrow">
          <div className="cloudmark">
            <I name="Cloud" size={25} />
          </div>
          <div className="syncname">
            <b>{linked ? tr("同步文件夹") : tr("在另一台电脑上接着做")}</b>
            <small>
              {linked ? s?.path : tr("使用专用文件夹同步项目、任务和专注记录。")}
            </small>
          </div>
          <button className={"btn " + (!linked ? "primary" : "")} disabled={!s || busy} onClick={begin}
            aria-describedby="sync-folder-help">
            <I name="FolderOpen" size={16} />
            {linked ? tr("更换路径") : tr("选择文件夹")}
          </button>
        </div>
        <small className="sync-privacy">
          <I name="Eye" size={16} />
          {tr("同步文件以明文保存。旧批次可能保留已删除内容，断开同步不会清除这些文件。")}
        </small>
        {problem && <div role="alert" className="syncwarning">{tr(problem)}</div>}
        {linked && s && (
          <>
            <small className="synctip">{tr("超过 32 MiB 的同步批次会分片传输。请将所有设备升级到知行 0.6.0 或更高版本。")}</small>
            <div className="syncstats">
              <div>
                <small>
                  {tr("资料库")}　{short(s.library)}
                </small>
                {tr("本机")} {short(s.device)} {tr("· 另有")} {s.peers} {tr("台")}
              </div>
              <div>
                <small>{tr("写入本机文件夹")}</small>
                {s.sent ? time(s.sent) : tr("等待写入")}
              </div>
              <div>
                <small>{tr("收到其他设备变更")}</small>
                {s.received ? time(s.received) : tr("暂无")}
              </div>
            </div>
            {s.conflicts.map((c) => (
              <button
                className="conflictrow"
                key={c.token}
                onClick={() => {
                  fail("");
                  view(c);
                }}
              >
                <I name="TriangleAlert" size={17} />
                <span className="clip">
                  {c.title} · {fieldName(c) || tr("内容")}
                  {tr("有多个版本")}
                </span>
                {tr("处理")}
                <I name="ChevronRight" size={14} />
              </button>
            ))}
            <div className="between synccontrols">
              <small>
                {s.paused
                  ? tr("暂停期间仅在本机保存，恢复后继续收发。")
                  : (last ? tr("已扫描 ") + last + " · " : "") + tr("请在网盘客户端查看上传进度。")}
              </small>
              <div className="flex">
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => { fail(""); confirmDisconnect(s); }}
                >
                  {tr("断开同步")}
                </button>
                <button
                  className="btn small"
                  disabled={busy}
                  onClick={() => action(s.paused ? "resume" : "pause")}
                >
                  <I name={s.paused ? "Play" : "Pause"} size={14} />
                  {s.paused ? tr("恢复同步") : tr("暂停")}
                </button>
                {!s.paused && (
                  <button disabled={busy} className="btn primary small" onClick={() => action("scan")}>
                    <I name="RefreshCw" size={14} />
                    {busy ? tr("处理中…") : tr("立即同步")}
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
      {!open && !conflict && !disconnect && error && <small className="danger">{error}</small>}
      {disconnect && (
        <Modal title={tr("断开本机同步？")} close={close}>
          <div className="syncpreview">
            <b>{tr("资料库 ")}{short(disconnect.library)}</b>
            <small>{disconnect.path}</small>
          </div>
          <p>{tr("本机会先备份，再停止收发并移除同步身份。不会删除本机资料、同步文件夹或其他设备上的数据。")}</p>
          <p>{tr("未发送的修改只会留在本机。若要保留各版本，请先处理冲突。")}</p>
          <small className="synctip">{tr("仅想暂时停用时，请选择暂停同步。")}</small>
          {error && <small role="alert" className="danger">{error}</small>}
          <div className="actions">
            <button className="btn" disabled={busy} onClick={close}>{tr("取消")}</button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() => action("disconnect", { library: disconnect.library })}
            >
              {busy ? tr("处理中…") : tr("确认断开")}
            </button>
          </div>
        </Modal>
      )}
      {open && (
        <Modal title={linked ? tr("更换同步路径") : tr("选择同步文件夹")} close={close} className="sync-confirm-dialog">
          <p>
            {linked
              ? tr("请选择同一个资料库的新位置。确认后恢复自动同步。")
              : tr("在第一台电脑上，请在网盘同步目录中选择一个空文件夹。其他电脑请等文件全部下载到本机后，再选择同一个文件夹。")}
          </p>
          <small className="synctip">{tr("仅使用本机磁盘上未共享的私人文件夹。请勿粘贴他人提供的路径。")}</small>
          <div className="flex">
            <input
              aria-label={tr("同步文件夹路径")}
              className="syncinput"
              value={path}
              placeholder={tr("选择文件夹，或粘贴完整路径")}
              onChange={(e) => folder(e.target.value)}
              disabled={busy}
            />
            <button className="btn" onClick={pick} disabled={busy}>
              <I name="FolderOpen" size={16} />
              {tr("浏览")}
            </button>
          </div>
          {preview && !mismatched && (
            <div className="syncpreview">
              <b>
                {preview.library
                  ? tr("资料库 ") + short(preview.library)
                  : tr("空文件夹 · 新建同步资料库")}
              </b>
              <small>{preview.path}</small>
              <small>{tr("本机")}　{counts(preview.localLists, preview.localTasks, preview.localFocus)}</small>
              {preview.library && <small>{tr("目录初始数据")}　{counts(preview.lists, preview.tasks, preview.focus)}</small>}
              {join && <small>{tr("将合并本机资料并自动接收后续变更。同名任务会分别保留。")}</small>}
            </div>
          )}
          <small className="synctip">
            {tr("首次连接前自动备份。任务备注、回收站和专注记录将以明文同步。断开后，历史文件仍可能保留已删除内容。")}
          </small>
          {preview && !mismatched && <>
            <small className="syncwarning">
              {tr("能读取目录的人可以查看内容。知行不验证写入者身份，有写入权限的人可能更改或删除你的数据。")}
            </small>
            <label className="syncconfirm">
              <input type="checkbox" checked={ok} disabled={busy} onChange={(e) => checked(e.target.checked)} />
              {tr("我确认此目录仅供本人使用，同意将本机数据写入该目录，并自动应用目录中的更改和删除。")}
            </label>
          </>}
          {(mismatched || error) && (
            <small role="alert" className="danger">
              {mismatched ? tr("该文件夹不属于当前资料库，请重新选择。") : error}
            </small>
          )}
          <div className="actions">
            <button className="btn" disabled={busy} onClick={close}>
              {tr("取消")}
            </button>
            {preview ? (
              <button
                className="btn primary"
                disabled={busy || !connection}
                onClick={() => connection && action("connect", connection)}
              >
                {busy
                  ? tr("处理中…")
                  : linked
                    ? tr("确认更换")
                    : join
                      ? tr("加入已有资料库")
                      : tr("创建并启用同步")}
              </button>
            ) : (
              <button
                className="btn primary"
                disabled={!path.trim() || busy}
                onClick={() => void work(async () => review(await api.inspectFolder(path)))}
              >
                {busy ? tr("检查中…") : tr("检查文件夹")}
              </button>
            )}
          </div>
        </Modal>
      )}
      {conflict && s && (
        <Resolution
          item={conflict}
          lists={lists}
          device={s.device}
          close={close}
          busy={busy}
          error={error}
          save={(choice, text) => action("resolve", { choice, text, token: conflict.token })}
        />
      )}
    </section>
  );
}
