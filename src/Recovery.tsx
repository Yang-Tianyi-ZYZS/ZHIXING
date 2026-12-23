import { hour12 } from "./lib/regional";
import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import * as api from "./api";
import { errorText, kindLabel, progressLabel, recoverySources } from "./lib/recovery";
import { language, setLocale, tr } from "./locale";
import { applyAppearance, normalizeMode, normalizeTheme, resolveMode } from "./theme";
import { I, Modal } from "./ui";
import logo from "./assets/Zhixing.svg";
import "./recovery.css";

type Source = api.BackupInfo | api.RecoveryCandidate;
type Enter = (workspaceId: string) => void;

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(+date) ? "—" : date.toLocaleString(document.documentElement.lang, {
    hour12: hour12(), year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

function Counts({ source }: { source: Source }) {
  return <div className="recovery-counts">
    <span>{tr("任务")} <b>{source.taskCount}</b></span>
    <span>{tr("回收站")} <b>{source.trashCount}</b></span>
    <span>{tr("项目")} <b>{Math.max(0, source.listCount - 1)}</b></span>
  </div>;
}

export function BackupRow({ source, select, disabled = false }: {
  source: Source; select: () => void; disabled?: boolean;
}) {
  const invalid = "valid" in source && !source.valid;
  const workspace = source.kind === "workspace";
  const kind = tr(kindLabel(source.kind)), date = when(source.createdAt);
  const label = tr(workspace ? "预览资料库" : "预览备份");
  return <div className="backup recovery-row" data-kind={source.kind}>
    <div>
      <div className="recovery-name">
        <strong>{kind}</strong>
        <time>{date}</time>
      </div>
      {workspace && <small className="recovery-source">{source.path}</small>}
      {invalid
        ? <small className="danger">{tr(source.problem || "此项暂不可用")}</small>
        : <Counts source={source} />}
    </div>
    <button className="btn small" title={source.path} aria-label={[label, kind, date].join(" · ")}
      disabled={disabled || invalid} onClick={select}>{label}</button>
  </div>;
}

function Progress({ stage }: { stage: api.RestoreProgress }) {
  const [slow, warn] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => warn(true), 5000);
    return () => clearTimeout(timer);
  }, []);
  return <div className="recovery-progress" role="status">
    <span><I name="RefreshCw" size={16} />{tr(progressLabel[stage])}</span>
    {slow && <small>{tr("操作仍在进行，请保持窗口打开。")}</small>}
  </div>;
}

type RestoreProps = { close: () => void } & (
  | { startup: true; source: api.RecoveryCandidate | "empty"; enter: Enter }
  | { startup?: false; source: api.BackupInfo; blocked: boolean; restore: (p: api.RestorePreview) => Promise<void> }
);

type Review = { source: Source; titles: string[]; preview?: api.RestorePreview; token: string };

async function previewSource(source: Source): Promise<Review> {
  if ("id" in source) {
    const { candidate, titles, token } = await api.recoveryPreview(source.id);
    if (candidate.id !== source.id || !candidate.valid)
      throw new Error(candidate.problem || "资料库或备份已变化，请重新预览。");
    return { source: candidate, titles, token };
  }
  const preview = await api.restoreBackupIsolated(source.path);
  if (preview.backupPath !== source.path) throw new Error("资料库或备份已变化，请重新预览。");
  const { taskCount, listCount, trashCount, titles, token } = preview;
  return { source: { ...source, taskCount, listCount, trashCount }, titles, token, preview };
}

export function RestoreDialog(props: RestoreProps) {
  const { source } = props;
  const empty = source === "empty";
  const workspace = !empty && source.kind === "workspace";
  const blocked = !props.startup && props.blocked;
  const [review, setReview] = useState<Review>();
  const [attempt, retry] = useState(0);
  const [checked, confirm] = useState(false);
  const [error, fail] = useState("");
  const [stage, progress] = useState<api.RestoreProgress>();
  const committing = useRef(false);
  useEffect(() => {
    if (source === "empty") return;
    let live = true;
    void Promise.resolve().then(async () => {
      if (!live) return;
      try {
        const result = await previewSource(source);
        if (live) setReview(result);
      } catch (e) {
        if (live) fail(errorText(e));
      }
    });
    return () => { live = false; };
  }, [source, attempt]);
  useEffect(() => {
    const off = listen<api.RestoreProgress>("restore-progress", ({ payload }) => {
      if (committing.current && Object.hasOwnProperty.call(progressLabel, payload)) progress(payload);
    }).catch(() => undefined);
    return () => { void off.then(stop => stop?.()).catch(() => {}); };
  }, []);
  const canCommit = (empty || !!review) && checked && !blocked && !error && !stage;
  async function commit() {
    if (committing.current || !canCommit) return;
    committing.current = true;
    progress("waiting");
    try {
      if (props.startup) {
        const id = props.source === "empty" ? await api.recoveryEmpty()
          : await api.recoveryApply(props.source.id, review!.token);
        props.enter(id);
      } else {
        await props.restore(review!.preview!);
      }
    } catch (e) {
      committing.current = false;
      progress(undefined);
      confirm(false);
      fail(errorText(e));
    }
  }
  function close() {
    if (!committing.current) props.close();
  }
  const item = review?.source ?? (empty ? undefined : source);
  return <Modal className={"recovery-dialog" + (stage ? " switching" : "")}
    title={tr(empty ? "创建空白资料库？" : workspace ? "资料库预览" : "备份预览")} close={close}>
    {item && <div className="recovery-preview">
      <div className="recovery-name"><strong>{tr(kindLabel(item.kind))}</strong><time>{when(item.createdAt)}</time></div>
      {review && <Counts source={review.source} />}
      <small className="recovery-source" title={item.path} tabIndex={0}>{item.path}</small>
    </div>}
    {!empty && !review && !error && <Progress stage="checking" />}
    {review && <>
      {review.source.trashCount > 0 && <p className="recovery-note">{tr("回收站中的任务恢复后仍在回收站内。")}</p>}
      {review.titles.length > 0 && <details className="recovery-titles" open>
        <summary>{tr("任务预览")} · {review.titles.length}</summary>
        <ul tabIndex={0}>{review.titles.map((title, i) => <li key={i}>{title}</li>)}</ul>
      </details>}
      <p>{tr(props.startup
        ? "将从所选内容创建独立的本机资料库，保留原文件。新资料库不会自动同步。"
        : "恢复前会备份当前资料库。恢复后将切换到新的本机资料库并刷新界面，原资料库保留。新资料库不会自动同步。")}</p>
      {blocked && <small className="danger">{tr("请先结束专注计时。如需同步，请使用新的空文件夹。")}</small>}
    </>}
    {empty && <p>{tr("知行将切换到新的空白资料库。原资料库和备份仍会保留在本机。")}</p>}
    {stage ? <Progress stage={stage} /> : error ? <p role="alert" className="danger">{tr(error)}</p>
      : (empty || review) && <label className="recovery-confirm">
        <input type="checkbox" checked={checked} disabled={blocked} onChange={e => confirm(e.target.checked)} />
        {tr(empty ? "我确认要从空白资料库开始" : workspace ? "已核对资料库，使用独立副本" : "已核对备份，切换到恢复后的资料库")}
      </label>}
    <div className="actions">
      <button className="btn" disabled={!!stage} onClick={close}>{tr("取消")}</button>
      {error ? <button className="btn" onClick={() => { setReview(undefined); fail(""); retry(n => n + 1); }}>
        {tr("重新核对")}
      </button> : <button className="btn primary" disabled={!canCommit} onClick={commit}>
        {tr(stage ? "处理中…" : empty ? "确认创建" : "确认恢复")}
      </button>}
    </div>
  </Modal>;
}

export function WorkspaceLoading({ error, retry, switching }: {
  error?: string; retry?: () => void; switching?: boolean;
}) {
  const [quitError, warn] = useState("");
  return <main className="loading recovery-loading">
    <img src={logo} alt="" width="50" />
    {retry ? <>
      <h2>{tr("已切换资料库，但读取失败")}</h2>
      <p role="alert">{tr(error || "无法打开知行")}</p>
      <p>{tr("重新读取不会再次执行恢复。")}</p>
      <div className="actions">
        <button className="btn" onClick={() => void api.requestQuit().catch(e => warn(errorText(e)))}>{tr("退出知行")}</button>
        <button className="btn primary" onClick={retry}>{tr("重新读取")}</button>
      </div>
      {quitError && <p className="danger">{tr(quitError)}</p>}
    </> : switching ? <Progress stage="ready" /> : <h2>{tr("知行")}</h2>}
  </main>;
}

export function RecoveryCenter({ status, appearance, error, enter, retry }: {
  status?: api.RecoveryStatus; appearance?: api.Appearance; error: string; enter: Enter; retry: () => void;
}) {
  const [lang, changeLanguage] = useState(language);
  const [mode, changeMode] = useState(() => normalizeMode(appearance?.mode));
  const [sources, setSources] = useState<ReturnType<typeof recoverySources>>();
  const [tab, choose] = useState<"backups" | "workspaces">("backups");
  const [selection, select] = useState<api.RecoveryCandidate | "empty">();
  const [attempt, refresh] = useState(0);
  const [scanning, scan] = useState(false);
  const [scanError, report] = useState("");
  const [issue, fail] = useState("");
  const [busy, wait] = useState(false);
  const pending = useRef(false);
  const canRecover = status?.ready === false;
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => applyAppearance(normalizeTheme(appearance?.theme), mode);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [appearance, mode]);
  useEffect(() => {
    if (!canRecover) return;
    let active = true;
    scan(true);
    report("");
    setSources(undefined);
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        const result = recoverySources(await api.recoveryCandidates());
        if (active) {
          setSources(result);
          choose(!result.latest && result.workspaces.some(s => s.valid) ? "workspaces" : "backups");
        }
      } catch (e) {
        if (active) report(errorText(e));
      } finally {
        if (active) scan(false);
      }
    });
    return () => { active = false; };
  }, [attempt, canRecover]);

  async function run(action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    wait(true);
    fail("");
    try { await action(); }
    catch (e) { fail(errorText(e)); }
    finally {
      wait(false);
      pending.current = false;
    }
  }
  const latest = sources?.latest;
  return <main className="recovery-center">
    <div className="recovery-shell">
      <header>
        <div className="flex">
          <img src={logo} width="36" alt="" />
          <b>{tr("知行")}</b>
        </div>
        <div className="flex">
          <div className="seg" role="group" aria-label={tr("界面语言")}>
            {(["zh", "en", "ja"] as const).map((code, index) => (
              <button key={code} lang={code} className={lang === code ? "current" : ""}
                aria-pressed={lang === code} onClick={() => { setLocale(code); changeLanguage(code); }}>
                {["中文", "English", "日本語"][index]}
              </button>
            ))}
          </div>
          <button className="icon" aria-label={tr("切换浅色或深色外观")} title={tr("切换浅色或深色外观")}
            onClick={() => changeMode(resolveMode(mode) === "dark" ? "light" : "dark")}>
            <I name={resolveMode(mode) === "dark" ? "Sun" : "Moon"} />
          </button>
          <button className="subtle" disabled={busy}
            onClick={() => void run(status?.ready ? api.requestQuit : api.recoveryQuit)}>
            <I name="Power" size={16} />{tr("退出知行")}
          </button>
        </div>
      </header>
      <h1>{tr("资料库恢复中心")}</h1>
      <p>{tr(canRecover ? "知行暂时无法打开当前资料库。可以重试，或预览本机文件后再决定如何恢复。" : "无法读取工作区，请重试。")}</p>
      <div className="recovery-issue">
        <I name="TriangleAlert" />
        <div>
          <strong role="alert">{tr(error)}</strong>
          {status?.root && <small className="recovery-source">{status.root}</small>}
        </div>
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => void run(api.recoveryFolder)}>
            <I name="FolderOpen" size={16} />{tr("打开资料库目录")}
          </button>
          <button className="btn" disabled={busy || scanning} onClick={() => void run(async () => {
            if (canRecover) enter(await api.recoveryRetry());
            else retry();
          })}>
            <I name="RotateCw" size={15} />{tr(busy ? "处理中…" : "重新打开")}
          </button>
        </div>
      </div>
      {issue && <p className="danger" role="alert">{tr(issue)}</p>}
      {canRecover && <>
        {latest && <section className="recovery-latest">
          <span><I name="History" size={24} /></span>
          <div>
            <h2>{tr("最近的可用备份")}</h2>
            <div className="recovery-name"><strong>{tr(kindLabel(latest.kind))}</strong><time>{when(latest.createdAt)}</time></div>
            <Counts source={latest} />
          </div>
          <button className="btn primary" disabled={busy} onClick={() => select(latest)}>
            {tr("预览备份")}<I name="ArrowRight" size={16} />
          </button>
        </section>}
        <section className="recovery-list">
          <div className="between">
            <div className="seg">
              {(["backups", "workspaces"] as const).map(value => (
                <button key={value} className={tab === value ? "current" : ""} aria-pressed={tab === value}
                  onClick={() => choose(value)}>
                  {tr(value === "backups" ? "全部备份" : "本机资料库")} {sources?.[value].length}
                </button>
              ))}
            </div>
            <button className="link" disabled={scanning || busy} onClick={() => refresh(n => n + 1)}>
              <I name="RefreshCw" size={14} />{tr("刷新列表")}
            </button>
          </div>
          {scanning && <p role="status">{tr("正在检查本机资料库和备份…")}</p>}
          {scanError && <p role="alert" className="danger">{tr(scanError)}</p>}
          {sources && !sources[tab].length && <p>{tr(tab === "backups" ? "没有找到本机备份。" : "没有找到其他资料库。")}</p>}
          {sources?.[tab].map(item => <BackupRow key={item.id} source={item} disabled={busy} select={() => select(item)} />)}
        </section>
        <footer>
          <p>{tr("预览不会改动原文件。恢复或新建时，原资料库和备份会保留在本机。")}</p>
          <button className="link" disabled={busy || scanning} onClick={() => select("empty")}>
            <I name="FolderPlus" size={16} />{tr("创建空白资料库")}
          </button>
        </footer>
      </>}
      {selection && <RestoreDialog startup source={selection} enter={enter} close={() => select(undefined)} />}
    </div>
  </main>;
}
