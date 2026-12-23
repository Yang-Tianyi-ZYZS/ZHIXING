import { displayTime } from "./lib/regional";
import { tr } from "./locale";
import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { focusChime, focusRecords, type FocusLog, type TaskRow } from "./api";
import { iso, localTime, pad } from "./lib/dates";
import { clearFocusCache, focusNumber, limits, reconcileFocus, restoreFocus, saveFocus, type Session } from "./lib/focusStorage";
import { Badge, I, IconBtn, Modal } from "./ui";
import logo from "./assets/Zhixing.svg";

const clock = (n: number) => pad(Math.floor(n / 60)) + ":" + pad(n % 60);
export function useFocus(key: string) {
  const [initial] = useState(() => restoreFocus(key));
  const [unavailable, warn] = useState(initial.unavailable);
  const [prefs, setPrefs] = useState(initial.prefs);
  useEffect(() => {
    if (!initial.unavailable && !saveFocus("focus-config", prefs)) warn(true);
  }, [initial, prefs]);
  const storage = "focus-history:" + key;
  const [log, setLog] = useState(initial.log);
  const pending = useRef(initial.log);
  const queue = useRef(Promise.resolve());
  const clearing = useRef(false);
  const mounted = useRef(false);
  function pull(items: FocusLog[] = []) {
    if (clearing.current) return;
    // Serialize writes and snapshots. A late pre-purge response must never
    // repopulate the UI, and a peer's deletion must replace old saved rows.
    queue.current = queue.current.then(async () => {
      if (!mounted.current) return;
      const rows = await focusRecords(items);
      if (!mounted.current) return;
      const next = reconcileFocus(pending.current, items, rows);
      if (pending.current.length !== next.waiting.length) {
        pending.current = next.waiting;
        if (!saveFocus(storage, next.waiting.length ? next.waiting : null)) warn(true);
      }
      setLog(next.log);
    }).catch(() => { /* Keep retry data on failed writes. */ });
  }
  useEffect(() => {
    mounted.current = true;
    let live = true;
    // Save IDs for legacy 0.2 sessions before IPC to avoid duplicates on restart.
    const ready = !initial.legacy || (!initial.unavailable && saveFocus(storage, pending.current));
    if (!ready) warn(true);
    pull(ready ? pending.current : []);
    const off = listen("sync-received", () => { if (live) pull(); });
    return () => {
      mounted.current = false;
      live = false;
      void off.then((f) => f()).catch(() => {});
    };
  }, [initial, storage]);
  const [task, setTask] = useState("");
  const [minutes, duration] = useState(String(prefs.minutes));
  const [session, update] = useState(initial.session);
  const [done, finish] = useState<string>("");
  const ref = useRef(session);
  const last = useRef(performance.now());
  const [confirm, ask] = useState(false);
  const today = log.filter((l) => l.at.startsWith(iso()));
  const rounds = today.filter((l) => l.full).length;
  const seconds = today.reduce((n, l) => n + l.seconds, 0);
  const rest = (n: number) => (n && n % prefs.every === 0 ? prefs.long : prefs.short);
  async function clearHistory(commit: () => Promise<unknown>, anonymous: boolean) {
    if (clearing.current) throw "正在处理，请稍候。";
    clearing.current = true;
    try {
      await queue.current;
      if (!mounted.current) throw "正在切换资料库，请稍候。";
      const result = await clearFocusCache(key, commit, anonymous
        ? { session: ref.current, waiting: pending.current } : undefined);
      pending.current = result.waiting;
      ref.current = result.timer;
      update(result.timer);
      setLog((rows) => anonymous ? rows.map((row) => ({ ...row, title: "" })) : []);
      setTask("");
      finish("");
      ask(false);
    } finally {
      clearing.current = false;
      if (mounted.current) pull();
    }
  }
  function store(next: Session | null) {
    ref.current = next;
    update(next);
    if (!initial.unavailable && !saveFocus("timer:" + key, next)) warn(true);
  }
  function start(title: string, interval?: number) {
    if (ref.current || clearing.current) return;
    const length = interval === undefined
      ? focusNumber(minutes, limits.minutes)
      : focusNumber(String(interval), limits.short);
    if (length === undefined) return;
    const total = length * 60;
    last.current = performance.now();
    finish("");
    store({
      kind: interval ? "break" : "focus",
      total,
      remaining: total,
      running: true,
      title,
      target: task,
    });
  }
  function toggle() {
    if (!session || clearing.current) return;
    last.current = performance.now();
    store({ ...session, running: !session.running });
  }
  function stop(save: boolean, full = false) {
    const s = ref.current;
    if (!s || clearing.current) return;
    store(null);
    ask(false);
    if (s.kind === "focus" && save) {
      const seconds = full ? s.total : s.total - s.remaining;
      if (seconds) {
        const record = { id: crypto.randomUUID(), title: s.title, at: localTime(), seconds, full };
        setLog((prev) => [record, ...prev]);
        pending.current = [record, ...pending.current];
        if (!initial.unavailable && !saveFocus(storage, pending.current)) warn(true);
        pull([record]);
      }
      if (full) {
        finish(s.title || tr("匿名专注"));
        if (prefs.auto) start(tr("休息"), rest(rounds + 1));
      }
    }
    if (full) {
      void focusChime(
        s.kind === "focus" ? tr("本轮专注完成，休息一下吧。") : tr("休息结束，准备下一轮。"),
      ).catch(() => {});
      if (prefs.sound)
        try {
          const ctx = new AudioContext();
          const osc = ctx.createOscillator(),
            g = ctx.createGain();
          osc.frequency.value = 740;
          g.gain.setValueAtTime(0.07, ctx.currentTime);
          g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.8);
          osc.connect(g);
          g.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.9);
          osc.onended = () => void ctx.close();
        } catch {
          /* audio may be disabled */
        }
    }
  }
  const tick = useRef(() => {});
  tick.current = () => {
    const s = ref.current;
    if (!s?.running || clearing.current) return;
    const n = Math.floor((performance.now() - last.current) / 1000);
    if (n < 1) return;
    last.current += 1000 * n;
    if (n >= s.remaining) stop(true, true);
    else store({ ...s, remaining: s.remaining - n });
  };
  useEffect(() => {
    const id = setInterval(() => tick.current(), 500);
    return () => clearInterval(id);
  }, []);
  return {
    clearHistory,
    pendingCount: pending.current.length,
    unavailable,
    invalidStorage: initial.invalid,
    seconds,
    rounds,
    today,
    prefs,
    setPrefs,
    minutes,
    duration,
    task,
    setTask,
    session,
    start,
    done,
    finish,
    stop,
    toggle,
    rest,
    ask,
    confirm,
  };
}
export type Timer = ReturnType<typeof useFocus>;
function RestSetting({ f, field, label }: {
  f: Timer;
  field: "short" | "long" | "every";
  label: string;
}) {
  const [draft, edit] = useState<string>();
  const value = draft ?? String(f.prefs[field]);
  const n = focusNumber(value, limits[field]);
  return (
    <>
      <label className="between pref">
        {label}
        <input
          type="number"
          min={1}
          max={limits[field]}
          aria-invalid={n === undefined}
          value={value}
          onChange={(e) => edit(e.target.value)}
          onBlur={() => {
            if (n !== undefined) f.setPrefs((prev) => ({ ...prev, [field]: n }));
            edit(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && n !== undefined) e.currentTarget.blur();
          }}
        />
      </label>
      {n === undefined && (
        <small role="alert" className="danger">
          {field === "every" ? tr("请输入 1–12 的整数") : tr("请输入 1–60 的整数")}
        </small>
      )}
    </>
  );
}
export function MiniTimer({ f, go }: { f: Timer; go: () => void }) {
  return f.session ? (
    <div className="mini">
      <button onClick={go}>
        <I name="Timer" />
        {clock(f.session.remaining)}
      </button>
      <IconBtn
        name={f.session.running ? "Pause" : "Play"}
        label={f.session.running ? tr("暂停") : tr("继续")}
        onClick={f.toggle}
      />
    </div>
  ) : null;
}
export function Focus({ f, rows, back }: { f: Timer; rows: TaskRow[]; back: () => void }) {
  const { prefs: p, session: s, task, minutes } = f;
  const [custom, setCustom] = useState(!["25", "45", "60"].includes(minutes));
  const taskName = rows.find((t) => t.id === task)?.title || tr("自由专注");
  const chosen = focusNumber(minutes, limits.minutes);
  const invalid = chosen === undefined;
  const warning = f.unavailable
    ? tr("番茄钟无法访问本地存储，重启后可能丢失本次更改。")
    : f.invalidStorage ? tr("部分番茄钟数据无效，已忽略。") : "";
  if (s) {
    const frac = 1 - s.remaining / s.total;
    return (
      <div className="immersive">
        <header className="between">
          <div className="brand">
            <img src={logo} />
            知行 <span>{s.kind === "focus" ? tr("专注中") : tr("休息中")}</span>
          </div>
          <button onClick={back}>
            <I name="Minimize2" />
            {tr("返回任务")}
          </button>
        </header>
        <div className="dial">
          <svg viewBox="0 0 320 320">
            <circle cx="160" cy="160" r="150" fill="none" stroke="var(--dial)" strokeWidth="9" />
            <circle
              cx="160"
              cy="160"
              r="150"
              pathLength="100"
              strokeWidth="9"
              fill="none"
              stroke="var(--glow)"
              strokeLinecap="round"
              strokeDasharray={100 * frac + " 100"}
              transform="rotate(-90 160 160)"
            />
            <circle
              r="8"
              cx={160 + 150 * Math.sin(frac * 2 * Math.PI)}
              cy={160 - 150 * Math.cos(frac * 2 * Math.PI)}
              fill="#ffce54"
            />
          </svg>
          <span>
            {s.running
              ? s.kind === "focus"
                ? tr("第 ") + (f.rounds + 1) + tr(" 轮")
                : tr("休息中")
              : tr("已暂停")}{" "}
            · {s.total / 60} {tr("分钟")}
          </span>
          <strong>{clock(s.remaining)}</strong>
          <b className="clip">{s.title || tr("匿名专注")}</b>
        </div>
        <div className="dialfoot">
          <div className="flex">
            <button className="btn" onClick={f.toggle}>
              <I name={s.running ? "Pause" : "Play"} fill />
              {s.running ? tr("暂停") : tr("继续")}
            </button>
            <button className="btn" onClick={() => (s.kind === "break" ? f.stop(false) : f.ask(true))}>
              {s.kind === "break" ? tr("跳过休息") : tr("提前结束")}
            </button>
          </div>
          <small>
            {s.kind === "focus"
              ? tr("本轮结束后，休息 ") + f.rest(f.rounds + 1) + tr(" 分钟")
              : tr("下一轮由你开始")}
          </small>
          {warning && <div role="status"><small>{warning}</small></div>}
        </div>
        {f.confirm && (
          <Modal title={tr("提前结束专注？")} close={() => f.ask(false)}>
            <p>
              {tr("本轮已专注")} {clock(s.total - s.remaining)}
              {tr("，保存后会计入时长。")}
            </p>
            <div className="actions">
              <button className="btn" onClick={() => f.stop(false)}>
                {tr("放弃本轮")}
              </button>
              <button className="btn" onClick={() => f.ask(false)}>
                {tr("取消")}
              </button>
              <button className="btn primary" onClick={() => f.stop(true)}>
                {tr("保存并结束")}
              </button>
            </div>
          </Modal>
        )}
      </div>
    );
  }
  return (
    <div className="focuspage">
      <div className="focusmain">
        <h1>{f.done ? tr("本轮完成") : tr("专注")}</h1>
        <p>
          {tr("今日已专注")} {Math.floor(f.seconds / 60)} {tr("分钟　·　已完成")} {f.rounds} {tr("轮")}
        </p>
        <div className="focusbox">
          {f.done ? (
            <>
              <img src={logo} width="56" />
              <h2>{f.done}</h2>
              <p>{f.unavailable ? tr("本轮专注完成，休息一下吧。") : tr("本轮记录已保存，休息一下吧。")}</p>
              <button className="btn primary wide" onClick={() => f.start(tr("休息"), f.rest(f.rounds))}>
                {tr("开始休息 ·")} {f.rest(f.rounds)} {tr("分钟")}
              </button>
              <button className="link" onClick={() => f.finish("")}>
                {tr("跳过休息，准备下一轮")}
              </button>
            </>
          ) : (
            <>
              <div className="taskpick">
                <I name="Target" />
                <select
                  value={task}
                  aria-label={tr("关联专注任务")}
                  onChange={(e) => f.setTask(e.target.value)}
                >
                  <option value="">{tr("自由专注")}</option>
                  {rows.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                      {t.listName ? "　·　" + t.listName : ""}
                    </option>
                  ))}
                </select>
              </div>
              <span>{tr("本轮专注")}</span>
              <div className="duration">
                {custom ? (
                  <input
                    aria-label={tr("自定义专注时长")}
                    autoFocus
                    type="number"
                    min={1}
                    max={limits.minutes}
                    aria-invalid={invalid}
                    value={minutes}
                    onChange={(e) => f.duration(e.target.value)}
                  />
                ) : (
                  minutes
                )}
                <small>{tr("分钟")}</small>
              </div>
              <div className="presets">
                {["25", "45", "60", tr("自定义")].map((v) => (
                  <button
                    className={"btn " + ((custom ? v === tr("自定义") : v === minutes) ? "chosen" : "")}
                    key={v}
                    onClick={() => {
                      setCustom(v === tr("自定义"));
                      if (v !== tr("自定义")) f.duration(v);
                    }}
                  >
                    {v}
                    {v === tr("自定义") ? "" : tr(" 分钟")}
                  </button>
                ))}
              </div>
              {invalid && <small className="danger">{tr("请输入 1–180 的整数")}</small>}
              <button className="btn primary wide" disabled={invalid} onClick={() => f.start(taskName)}>
                <I name="Play" fill />
                {tr("开始专注")}
              </button>
              <button
                className="link"
                disabled={invalid || p.minutes === chosen}
                onClick={() => {
                  if (!invalid) f.setPrefs((prev) => ({ ...prev, minutes: chosen }));
                }}
              >
                {p.minutes === chosen ? tr("已设为常用时长") : tr("设为常用时长")}
              </button>
            </>
          )}
        </div>
      </div>
      <aside className="focusprefs">
        <h2>{tr("番茄钟设置")}</h2>
        {warning && <p role="status" className="danger">{warning}</p>}
        <p>
          {tr("下一轮结束后休息")} {f.rest(f.rounds + 1)} {tr("分钟")}
        </p>
        <RestSetting f={f} field="short" label={tr("短休息（分钟）")} />
        <RestSetting f={f} field="long" label={tr("长休息（分钟）")} />
        <RestSetting f={f} field="every" label={tr("长休息间隔（轮）")} />
        {(["sound", "auto"] as const).map((k, i) => (
          <label key={k} className="between pref">
            {[tr("到点提示音"), tr("自动开始休息")][i]}
            <input
              type="checkbox"
              className="switch"
              checked={p[k]}
              onChange={(e) => f.setPrefs({ ...p, [k]: e.target.checked })}
            />
          </label>
        ))}
        <div className="sectionhead">
          {tr("今日记录")} <Badge>{f.today.length}</Badge>
        </div>
        {f.today.length === 0 && <p>{tr("专注结束后，记录会出现在这里。")}</p>}
        {f.today.map((t, i) => (
          <div className="log" key={i}>
            <b className="clip">{t.title || tr("匿名专注")}</b>
            <small>
              {displayTime(t.at.slice(11))} · {clock(t.seconds)} {t.full ? "" : tr("· 提前结束")}
            </small>
          </div>
        ))}
      </aside>
    </div>
  );
}
