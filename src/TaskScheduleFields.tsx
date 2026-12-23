import { useEffect, useRef, useState } from "react";
import type { TaskPatch } from "./api";
import { format } from "./lib/regional";
import { tr } from "./locale";
import { I, IconBtn } from "./ui";
import { iso, move, week, weekday, weekName, localTime, pretty } from "./lib/dates";
import { nextMonday } from "./lib/project";
import { changeDeadline, changePlanStart, repeatSettings, type Schedule } from "./lib/taskSchedule";
import type { RepeatOptions } from "./lib/recurrence";

export function TaskKind({ repeating, change }: { repeating: boolean; change: (repeat: boolean) => void }) {
  return (
    <div className="task-kind" role="group" aria-label={tr("任务类型")}>
      <button type="button" aria-pressed={!repeating} onClick={() => !repeating || change(false)}>
        <I name="CalendarDays" />{tr("普通任务")}
      </button>
      <button type="button" aria-pressed={repeating} onClick={() => repeating || change(true)}>
        <I name="Repeat2" />{tr("重复任务")}
      </button>
    </div>
  );
}

// Native date controls can emit intermediate years (0002, 0020, ...) as
// digits are typed. Only save a keyboard edit on Enter or blur. Picking
// a value from the native popup still updates the calendar immediately.
export function DateInput({ label, type, value, min, disabled, save }: {
  label: string;
  type: "date" | "time";
  value?: string | null;
  min?: string;
  disabled?: boolean;
  save: (value: string) => void;
}) {
  const typing = useRef(false);
  const [draft, set] = useState<string>();
  function commit(input: HTMLInputElement) {
    if (!input.reportValidity() || input.value === (value || "")) return;
    save(input.value);
  }
  return (
    <input aria-label={label} type={type} value={draft ?? value ?? ""} disabled={disabled}
      min={min || (type === "date" ? "1000-01-01" : undefined)}
      max={type === "date" ? "9999-12-31" : undefined}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (/^\d$/.test(e.key) || ["Delete", "Backspace", "ArrowUp", "ArrowDown"].includes(e.key)) {
          typing.current = true;
        }
      }}
      onChange={(e) => typing.current ? set(e.currentTarget.value) : commit(e.currentTarget)}
      onBlur={(e) => {
        if (typing.current) commit(e.currentTarget);
        typing.current = false;
        set(undefined);
      }}
    />
  );
}

type OrdinaryProps = { task: Schedule; change: (patch: TaskPatch) => void };

export function DateFields({ task, change }: OrdinaryProps) {
  const start = task.planStart || "";
  const end = task.planEnd || start;
  const today = iso();
  const shortcuts = [today, move(today, 1), move(today, 2), nextMonday()];
  const due = (day: string, hour?: string) => change(changeDeadline(task, day, hour));
  return (
    <div className="editblock schedule-fields">
      <div className="between">
        <b>{tr("计划时间")}</b>
        {start && <button type="button" className="subtle" onClick={() => change(changePlanStart(task, ""))}>
          {tr("清除排期")}
        </button>}
      </div>
      <div className="date-line">
        <span>{tr("开始")}</span>
        <DateInput label={tr("计划开始日期")} type="date" value={start}
          save={(d) => change(changePlanStart(task, d))} />
        <DateInput label={tr("计划开始时刻")} type="time" value={task.planFrom}
          save={(h) => change({ ...(!start && h ? changePlanStart(task, today) : {}),
            planFrom: h, ...(!h ? { planUntil: "" } : {}) })} />
      </div>
      <div className="date-line">
        <span>{tr("结束")}</span>
        <DateInput label={tr("计划结束日期")} type="date" value={end} min={start}
          save={(d) => change({ ...(!start ? { planStart: d } : {}), planEnd: d || start })} />
        <DateInput label={tr("计划结束时刻")} type="time" value={task.planUntil}
          disabled={!task.planFrom} save={(h) => change({ planUntil: h })} />
      </div>
      <div className="between deadline-heading">
        <b>{tr("截止")}</b>
        {task.dueDate && <button type="button" className="subtle" onClick={() => due("")}>
          {tr("清除截止日期")}
        </button>}
      </div>
      <div className="date-line deadline-line">
        <DateInput label={tr("截止日期")} type="date" value={task.dueDate} save={due} />
        <DateInput label={tr("截止时刻")} type="time" value={task.dueTime}
          save={(h) => due(task.dueDate || end || today, h)} />
      </div>
      <div className="flex duechips" role="group" aria-label={tr("截止日期")}>
        {[tr("今天"), tr("明天"), tr("后天"), tr("下周一")].map((label, i) => (
          <button type="button" key={label} className="pill"
            aria-pressed={shortcuts.indexOf(task.dueDate || "") === i}
            onClick={() => due(shortcuts[i])}>{label}</button>
        ))}
      </div>
    </div>
  );
}

export function ReminderFields({ task, change, draft }: OrdinaryProps & { draft?: boolean }) {
  const [open, expand] = useState(false);
  const [early, setEarly] = useState("");
  const [at, time] = useState("");
  const [error, show] = useState("");
  function commit(p: TaskPatch) {
    change(p);
    expand(false);
  }
  const description = (task.advance ?? -1) >= 0
    ? tr("提前 ") + task.advance + tr(" 分钟") : task.remindAt && pretty(task.remindAt);
  return (
    <div className="editrow">
      <button type="button" className="option" aria-expanded={open} onClick={() => {
        expand(!open);
        setEarly((task.advance ?? -1) >= 0 ? String(task.advance) : "30");
        time(task.remindAt || localTime(new Date(Date.now() + 3600000)));
        show("");
      }}>
        <I name="Bell" />
        {tr("提醒")}
        <span className={description ? "" : "muted"}>{description || tr("添加…")}</span>
        <I name={open ? "ChevronUp" : "ChevronDown"} size={16} />
      </button>
      {open && (
        <div className="edittools">
          <input aria-label={tr("提醒时间")} type="datetime-local" value={at}
            onChange={(e) => {
              time(e.target.value);
              // A new task can be submitted directly from the footer, before
              // the user closes the reminder editor.
              if (draft) change({ remindAt: e.target.value, advance: -1 });
            }} />
          {task.dueTime && (
            <label>
              {tr("提前")}
              <input type="number" min={0} max={525600} value={early}
                onChange={(e) => setEarly(e.target.value)} />
              {tr("分钟")}
              <button type="button" className="pill" onClick={() => {
                if (!early || +early < 0 || +early > 525600 || !Number.isInteger(+early))
                  return show(tr("请输入整分钟"));
                commit({ advance: +early });
              }}>{tr("应用")}</button>
            </label>
          )}
          <div className="between">
            <button type="button" className="subtle" onClick={() => commit({ remindAt: "", advance: -1 })}>
              {tr("清除")}
            </button>
            <button type="button" className="btn small primary"
              onClick={() => at <= localTime() ? show(tr("请选择未来的时间")) : commit({ remindAt: at, advance: -1 })}>
              {tr("确定")}
            </button>
          </div>
          {error && <small className="danger" role="alert">{error}</small>}
        </div>
      )}
    </div>
  );
}

type RepeatProps = {
  task: Schedule;
  change: (settings: Partial<RepeatOptions>) => void;
};

export function RepeatFields({ task, change }: RepeatProps) {
  const { rule, weekday: dow, monthDay, reminder } = repeatSettings(task);
  const frequency = rule.startsWith("workdays-") ? "weekdays" : rule.split(":")[0];
  const [time, setTime] = useState(reminder);
  useEffect(() => setTime(reminder), [reminder]);
  const firstDay = week(iso());
  function setReminder(value: string) {
    setTime(value);
    change({ reminder: value });
  }
  const choices = [
    ["daily", tr("每天")],
    ["weekdays", tr("工作日")],
    ["weekly", tr("每周")],
    ["monthly", tr("每月")],
  ];
  return (
    <div className="repeat-fields">
      <div className="repeat-frequency" role="group" aria-label={tr("任务重复")}>
        {choices.map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={frequency === key}
            onClick={() => {
              if (frequency !== key) change({ rule: key === "weekdays" ? format.workdays : key });
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {frequency === "weekdays" && <>
        <label className="repeat-line">
          {tr("工作日规则")}
          <select value={rule} onChange={e => change({rule: e.target.value})}>
            <option value="weekdays">{tr("周一至周五")}</option>
            <option value="workdays-cn">{tr("中国大陆放假调休")}</option>
            <option value="workdays-jp">{tr("日本工作日")}</option>
          </select>
        </label>
        <small>{tr("超出 2025–2027 年时按周一至周五重复。")}</small>
      {rule === "workdays-jp" && <small>{tr("使用日本工作日规则前，请先将所有同步设备升级到支持此规则的版本。")}</small>}
      </>}
      {frequency === "weekly" && (
        <div className="repeat-days" role="group" aria-label={tr("每周")}>
          {Array.from({ length: 7 }, (_, i) => {
            const day = move(firstDay, i);
            const value = new Date(day + "T12:00").getDay();
            return (
              <button key={value} type="button" aria-label={weekday(day)} title={weekday(day)}
                aria-pressed={value === dow}
                onClick={() => { if (value !== dow) change({ weekday: value }); }}>
                {weekName(day)}
              </button>
            );
          })}
        </div>
      )}
      {frequency === "monthly" && (
        <>
          <label className="repeat-line">
            <span><I name="CalendarDays" size={17} />{tr("每月几号")}</span>
            <select value={monthDay} onChange={(e) => change({ monthDay: Number(e.target.value) })}>
              {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>
          {monthDay > 28 && <small>{tr("当月没有这一天时，按该月最后一天计算")}</small>}
        </>
      )}
      <div className="repeat-alert">
        <label className="repeat-line">
          <span><I name="Bell" size={17} />{tr("提醒")}</span>
          <input
            aria-label={tr("提醒时间")}
            type="time"
            value={time}
            onChange={(e) => setReminder(e.target.value)}
          />
        </label>
        {time && <IconBtn name="X" label={tr("清除提醒")} onClick={() => setReminder("")} />}
      </div>
      <small>{tr("完成本次任务后自动生成下一次")}</small>
    </div>
  );
}
