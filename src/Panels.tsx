import { RegionalSettings } from "./RegionalSettings";
import { displayTime } from "./lib/regional";
import { tr } from "./locale";
import { readPreference, setPreference, playCompletion } from "./feedback";
import { version } from "../package.json";
import { useContext, useEffect, useRef, useState } from "react";
import { BackupRow, RestoreDialog } from "./Recovery";
import { VirtualList } from "./VirtualList";
import * as api from "./api";
import { applyAppearance, themeOptions, type ModeId, type ThemeId } from "./theme";
import { Badge, Check, CompletionPreview, Dot, Empty, I, IconBtn, Modal, Progress } from "./ui";
import { localTime, pretty } from "./lib/dates";
import type { Timer } from "./Focus";
import { Personalize, type Personalization } from "./Personalize";

export function Horizon() {
  return (
    <svg className="horizon" viewBox="0 0 312 116" fill="none" aria-hidden>
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".02" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".13" />
        </linearGradient>
        <linearGradient id="hill" x2="1" y2="0">
          <stop stopColor="currentColor" stopOpacity=".5" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".8" />
        </linearGradient>
      </defs>
      <rect width="312" height="116" fill="url(#sky)" />
      <circle cx="230" cy="35" r="26" fill="#ffcf62" opacity=".15" />
      <circle cx="230" cy="35" r="17" fill="#ffcd67" />
      <path
        d="M0 66Q25 41 51 56T93 54Q114 43 142 60L177 78L199 67Q224 45 245 61L273 51Q295 37 312 41V116H0Z"
        fill="currentColor"
        opacity=".09"
      />
      <path
        d="M0 80Q48 50 95 77T189 78Q222 51 256 71Q284 53 312 59V116H0Z"
        fill="currentColor"
        opacity=".16"
      />
      <path d="M0 74 Q50 74 104 94 T210 89 Q262 65 312 76 V116H0Z" fill="currentColor" opacity=".22" />
      <path d="M0 85 Q54 85 107 106 Q145 119 226 98 T312 86 V116H0Z" fill="url(#hill)" />
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity=".65">
        <path d="M99 27q4 0 6 4q3-5 7-5M122 20q3 0 5 3q2-4 5-4M134 36q2 0 4 2q2-3 5-3" />
      </g>
      <path
        d="M88 116L109 103H137V91L157 78H177V66L198 53H226L205 66V78L185 91V103L164 116Z"
        fill="#fff"
        opacity=".94"
      />
      <path d="M137 91H185V103H137ZM177 66H205V78H177Z" fill="currentColor" opacity=".3" />
    </svg>
  );
}
type Run = (fn: () => Promise<unknown>, message?: string) => Promise<boolean>;
export function Summary({
  remaining,
  finished,
  toggle,
  f,
  go,
  open,
  notice,
}: {
  remaining: number;
  finished: api.TaskRow[];
  toggle: (t: api.TaskRow) => void;
  f: Timer;
  go: (v: "calendar" | "focus" | "alerts") => void;
  open: (id: string) => void;
  notice: number;
}) {
  const count = finished.length, total = remaining + count;
  const pct = total ? Math.round((100 * count) / total) : 0;
  return (
    <aside className="summary">
      <div className="daycard">
        <div>
          <div className="between">
            <strong>{tr("今日进度")}</strong>
            <b>{pct}%</b>
          </div>
          <Progress value={pct} />
          <small>
            {tr("已完成")} {count} / {total} {tr("项任务")}
          </small>
        </div>
        <Horizon />
      </div>
      <div className="sectionhead">{tr("专注计时")}</div>
      <button className="launchfocus" onClick={() => go("focus")}>
        <span className="timericon">
          <I name="Timer" size={21} />
        </span>
        <span>
          <b>{f.session ? tr("返回计时") : f.prefs.minutes + tr(" 分钟")}</b>
          <small>
            {tr("今日已专注")} {Math.floor(f.seconds / 60)} {tr("分钟")}
          </small>
        </span>
        <I name="Play" fill size={16} />
      </button>
      <div className="sectionhead" aria-live="polite">
        {tr("今日完成")} <Badge>{count}</Badge>
      </div>
      {finished.length ? (
        <VirtualList items={finished} estimatedHeight={64} renderItem={t => (
          <div className="finished-row" key={t.id}>
            <Check task={t} toggle={() => toggle(t)} />
            <button title={t.title} onClick={() => open(t.id)}>
              <b className="clip">{t.title}</b>
              <small>
                <time>{displayTime(localTime(new Date(t.completedAt!)).slice(11))}</time>
                {t.listName && <><Dot color={t.listColor} /><span className="clip">{t.listName}</span></>}
              </small>
            </button>
          </div>
        )} />
      ) : (
        <small>{tr("今天每完成一件事，都会留在这里。")}</small>
      )}
      {!!notice && (
        <button className="notice" onClick={() => go("alerts")}>
          <I name="BellRing" />
          {tr("有")} {notice} {tr("条提醒待处理")} <I name="ChevronRight" />
        </button>
      )}
    </aside>
  );
}
export function Alerts({
  onSnooze,
  jobs,
  run,
  open,
  complete,
}: {
  jobs: api.TaskAlert[];
  onSnooze: (jobId: string) => void;
  run: Run;
  open: (id: string) => void;
  complete: (id: string) => void;
}) {
  const pending = useContext(CompletionPreview);
  return (
    <div className="scroll page">
      <h1>{tr("提醒中心")}</h1>
      <p>{tr("到时和错过的提醒会留在这里，直到你处理。")}</p>
      {!jobs.length ? (
        <Empty icon="Bell" title={tr("没有待处理的提醒")} sub={tr("在任务详情中设置提醒时间。")} />
      ) : (
        jobs.map((j) => {
          const id = j.taskId;
          return (
            <div key={j.id} className="alertline">
              <I name="BellRing" size={21} />
              <div>
                <button onClick={() => open(id)}>
                  <b>{j.title}</b>
                </button>
                <small>
                  {pretty(localTime(new Date(j.fireAt)))} ·{" "}
                  {j.status === "missed"
                    ? tr("错过提醒")
                    : j.status === "failed"
                      ? tr("系统发送失败")
                      : tr("已到时间")}
                </small>
              </div>
              <button
                className="btn"
                onClick={() => onSnooze(j.id)}
              >
                {tr("稍后 10 分钟")}
              </button>
              <button className="btn primary" disabled={pending.has(id)} onClick={() => complete(id)}>
                {tr(pending.has(id) ? "处理中…" : "标记完成")}
              </button>
              <IconBtn
                label={tr("已读")}
                name="X"
                onClick={() => void run(() => api.dismissAlert(j.id))}
              />
            </div>
          );
        })
      )}
    </div>
  );
}
import { SyncPanel } from "./SyncPanel";
import { PrivacySettings } from "./PrivacySettings";
import { clearOldWorkspaceCache } from "./lib/focusStorage";
export function Settings({
  workspace,
  taskRecognition,
  changeTaskRecognition,
  restoreBackup,
  personal,
  focus,
  hideNotificationTitles,
  language,
  switchLanguage,
  theme,
  mode,
  lists,
  run,
  quit,
}: {
  workspace: string;
  taskRecognition: boolean;
  changeTaskRecognition: (enabled: boolean) => void;
  restoreBackup: (preview: api.RestorePreview) => Promise<void>;
  personal: Personalization;
  focus: Timer;
  hideNotificationTitles: boolean;
  theme: ThemeId;
  mode: ModeId;
  language: string;
  switchLanguage: (lang: string) => Promise<void>;
  lists: api.ListItem[];
  run: Run;
  quit: () => void;
}) {
  const [sound, setSound] = useState(() => readPreference("completionSound"));
  const [licenses, showLicenses] = useState(false);
  const [clearing, askClear] = useState(false);
  const [cleared, setCleared] = useState<boolean | null>(null);
  const [notices, setNotices] = useState("");
  useEffect(() => {
    if (licenses && !notices) {
      void api.licenseNotices()
        .then(setNotices)
        .catch(() => setNotices(tr("请查看安装目录中的 THIRD_PARTY_NOTICES.txt。")));
    }
  }, [licenses, notices]);
  const [backups, backup] = useState<api.BackupInfo[]>([]);
  const [preview, show] = useState<api.BackupInfo>();
  const [manualOnly, filterManual] = useState(false);
  const [creating, save] = useState(false);
  const [error, bad] = useState("");
  const listRead = useRef(0);
  async function loadBackups() {
    const id = ++listRead.current;
    try {
      const items = await api.listBackups();
      if (id === listRead.current) { backup(items); bad(""); }
    } catch (e) {
      if (id === listRead.current) bad(tr(String(e)));
    }
  }
  useEffect(() => {
    void loadBackups();
    return () => { ++listRead.current; };
  }, []);
  const change = (t: ThemeId, m: ModeId) => {
    applyAppearance(t, m);
    void run(() => api.setAppearance(t, m));
  };
  return (
    <div className="scroll page settings">
      <h1>{tr("设置")}</h1>
      <p>{tr("个性化你的知行工作区")}</p>
      <div className="between languages">
        <h2>{tr("界面语言")}</h2>
        <div className="seg" role="group" aria-label={tr("界面语言")}>
          {[tr("跟随系统"), "中文", "English", "日本語"].map((label, i) => {
            const lang = ["system", "zh", "en", "ja"][i];
            return (
              <button
                key={lang}
                lang={lang === "system" ? undefined : lang}
                aria-pressed={lang === language}
                className={lang === language ? "current" : ""}
                onClick={() => void switchLanguage(lang)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <RegionalSettings />
      <div className="between">
        <h2>{tr("外观")}</h2>
        <div className="seg">
          {(["system", "light", "dark"] as const).map((m, i) => (
            <button key={m} className={mode === m ? "current" : ""} onClick={() => change(theme, m)}>
              {[tr("跟随系统"), tr("浅色"), tr("深色")][i]}
            </button>
          ))}
        </div>
      </div>
      <div className="swatches">
        {themeOptions.map((t) => (
          <button
            key={t.id}
            className={t.id === theme ? "chosen" : ""}
            onClick={() => change(t.id, mode)}
          >
            <div style={{ background: t.preview.content, color: t.preview.primary }}>
              <i style={{ background: t.preview.sidebar }} />
              <span style={{ background: t.preview.selected }}>
                <I name="Sun" size={17} />
                {tr("今天")}
              </span>
              <Progress value={55} />
            </div>
            <footer>
              <Dot color={t.preview.primary} />
              {tr(t.label)}
              {t.id === theme && <I name="Check" size={17} />}
            </footer>
          </button>
        ))}
      </div>
      <Personalize personal={personal} />
      <section className="task-input-settings">
        <div className="between">
          <h2><label htmlFor="task-recognition">{tr("任务输入自动识别")}</label></h2>
          <input id="task-recognition" className="switch" type="checkbox" role="switch"
            aria-describedby="task-recognition-help" checked={taskRecognition}
            onChange={(e) => changeTaskRecognition(e.currentTarget.checked)} />
        </div>
        <p id="task-recognition-help">
          {tr("新建任务时，从标题中识别日期、时间、提醒、重复规则、项目和重要标记。关闭后保留标题原文，仍可手动设置。")}
        </p>
      </section>
      <div className="between">
        <h2>{tr("任务完成音效")}</h2>
        <div className="seg" role="group" aria-label={tr("任务完成音效")}>
          {[true, false].map((on) => (
            <button key={String(on)} aria-pressed={sound === on} className={sound === on ? "current" : ""}
              onClick={() => {
                setSound(on);
                setPreference("completionSound", on);
                if (on) playCompletion();
              }}>{on ? tr("开启") : tr("关闭")}</button>
          ))}
        </div>
      </div>
      <PrivacySettings workspace={workspace} focus={focus} hideTitles={hideNotificationTitles}
        updateTitles={hide => run(() => api.setHideNotificationTitles(hide))}
        updated={() => void loadBackups()} />
      <SyncPanel lists={lists} updated={() => void loadBackups()} />
      <section>
        <div className="between">
          <h2>{tr("本机备份")}</h2>
          <button
            className="btn"
            disabled={creating || !!preview}
            onClick={() => {
              save(true);
              void run(async () => {
                await api.createBackup();
                await loadBackups();
              }, tr("备份已保存")).finally(() => save(false));
            }}
          >
            <I name="Database" size={16} />
            {tr(creating ? "处理中…" : "立即备份")}
          </button>
        </div>
        <p>{tr("每个资料库保留最近 7 份每日备份、4 份每周备份和 7 份操作前备份。手动备份、升级前备份和恢复前备份会一直保留。")}</p>
        <p>{tr("本机备份包括任务、日历和专注记录。未保存的草稿、背景图片及设备偏好不包含在内。")}</p>
        <button className="link" onClick={() => askClear(true)}>{tr("清理旧工作区缓存")}</button>
        {cleared !== null && <p role="status" className={cleared ? "" : "danger"}>
          {cleared ? tr("本机缓存已清理") : tr("无法访问本机缓存")}
        </p>}
        {clearing && (
          <Modal title={tr("清理旧工作区缓存")} close={() => askClear(false)}>
            <p>{tr("将清理其他工作区的计时器和时间轴偏好，保留专注记录和备注草稿。")}</p>
            <p>{tr("清理前请先退出其他工作区。")}</p>
            <div className="actions">
              <button className="btn" onClick={() => askClear(false)}>{tr("取消")}</button>
              <button className="btn primary" onClick={() => {
                setCleared(clearOldWorkspaceCache(workspace));
                askClear(false);
              }}>{tr("确认清理")}</button>
            </div>
          </Modal>
        )}
        {error && <p className="danger">{error}</p>}
        {backups.length > 0 && <div className="seg recovery-filter">
          <button className={!manualOnly ? "current" : ""} aria-pressed={!manualOnly}
            onClick={() => filterManual(false)}>{tr("全部备份")}</button>
          <button className={manualOnly ? "current" : ""} aria-pressed={manualOnly}
            onClick={() => filterManual(true)}>{tr("手动备份")}</button>
        </div>}
        {manualOnly && !backups.some(b => b.kind === "manual") && <p>{tr("暂无手动备份。")}</p>}
        {backups.filter(b => !manualOnly || b.kind === "manual").map(b => (
          <BackupRow key={b.path} source={b} disabled={creating} select={() => show(b)} />
        ))}
      </section>
      {preview && <RestoreDialog source={preview} blocked={!!focus.session}
        restore={restoreBackup} close={() => show(undefined)} />}
      <div className="between">
        <div>
          <small>{tr("知行")}　{version} · © 2026 杨天羿 (YANG TIANYI)</small>
          <button className="link" onClick={() => showLicenses(true)}>{tr("开源许可")}</button>
        </div>
        {licenses && <Modal title={tr("开源许可")} close={() => showLicenses(false)}>
          <p>{tr("知行")} {version} · MIT</p>
          <pre tabIndex={0} style={{ maxHeight: "54vh", overflow: "auto", whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: 12, userSelect: "text" }}>{notices}</pre>
        </Modal>}
        <button className="subtle" onClick={quit}>
          <I name="Power" size={16} />
          {tr("退出知行")}
        </button>
      </div>
    </div>
  );
}
export function ListDialog({
  list,

  save,
  close,
}: {
  list?: api.ListItem;

  save: (name: string, color: string, project: boolean) => Promise<boolean>;
  close: () => void;
}) {
  const [name, type] = useState(list?.name || ""),
    [raw, pick] = useState(list?.color || "#4167d5");
  const hex = raw.trim().replace(/^#/, "").toLowerCase();
  const valid = /^[0-9a-f]{6}$/.test(hex);
  const color = valid ? "#" + hex : "#4167d5";
  const [busy, wait] = useState(false);
  return (
    <Modal title={list ? tr("编辑项目") : tr("新建项目")} close={close}>
      <form
        className="listdialog"
        onSubmit={async (e) => {
          e.preventDefault();
          if (name.trim() && valid && !busy) {
            wait(true);
            if (await save(name.trim(), color, true)) close();
            wait(false);
          }
        }}
      >
        <input
          autoFocus
          placeholder={tr("项目名称")}
          maxLength={80}
          value={name}
          onChange={(e) => type(e.target.value)}
        />
        <div className="colors">
          {["#4167d5", "#178775", "#db8b2f", "#9060c8", "#d15b7b", "#477588"].map((c, i) => (
            <button
              type="button"
              key={c}
              title={[tr("蓝"), tr("绿"), tr("橙"), tr("紫"), tr("粉"), tr("青")][i]}
              style={{ background: c }}
              onClick={() => pick(c)}
            >
              {valid && c === color && <I name="Check" size={17} />}
            </button>
          ))}
        </div>
        <div className="project-paint">
          <label>
            <input type="color" aria-label={tr("自定义颜色")} value={color}
              onChange={(e) => pick(e.target.value)} />
            {tr("自定义颜色")}
          </label>
          <input type="text" aria-label={tr("颜色代码")} value={raw} maxLength={7}
            spellCheck={false} placeholder="#4167D5" aria-invalid={!valid}
            onChange={e => pick(e.target.value)}
            onBlur={() => { if (valid) pick(color); }}/>
        </div>
        {!valid && <small role="alert" className="danger">{tr("请输入六位十六进制颜色，如 #4167D5")}</small>}
        <div className="actions">
          <button type="button" className="btn" onClick={close}>
            {tr("取消")}
          </button>
          <button className="btn primary" disabled={!name.trim() || !valid || busy}>
            {list ? tr("保存") : tr("创建")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
