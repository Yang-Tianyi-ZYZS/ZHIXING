import { displayTime } from "./lib/regional";
import { tr } from "./locale";
import { lazy, Suspense, useEffect, useState, type CSSProperties } from "react";
import type { ListItem, TaskRow, TaskPatch } from "./api";
import { date, iso, md, ym, days, week, move, month, weekday, occurs, short, overdue, repeatLabel } from "./lib/dates";
import { I, IconBtn, Dot, Badge, Check, Progress, Empty } from "./ui";
import { hasAlmanac, hasHolidaySchedule } from "./lib/holidays";
import "./calendar-manager.css";
import { eventKinds, type CalendarTarget } from "./lib/userCalendars";
import { CalendarPicker } from "./CalendarPicker";
import { useCalendars } from "./calendarPreferences";

const CalendarManager = lazy(async () => ({ default: (await import("./CalendarManager")).CalendarManager }));

export function eventsForWeek(tasks: TaskRow[], first: string) {
  type Entry = { task: TaskRow; kind: "due" | "plan" | "alert"; col: number; span: number; lane: number };
  const entries: Entry[] = [];
  for (const task of tasks) {
    const a = task.repeatRule ? null : task.planStart,
      b = task.planEnd || a,
      d = task.repeatRule ? null : task.dueDate,
      r = task.remindAt?.slice(0, 10);
    const add = (kind: Entry["kind"], start: string, end = start) => {
      const col = Math.max(0, days(first, start)),
        span = Math.min(7, days(first, end) + 1) - col;
      if (span > 0) entries.push({ task, kind, col, span, lane: 0 });
    };
    if (a && b) add("plan", a, b);
    if (d && !(a && b && a <= d && d <= b)) add("due", d);
    if (r && r !== d && !(a && b && a <= r && r <= b)) add("alert", r);
  }
  const lanes: number[] = [];
  for (const e of entries.sort((a, b) => b.span - a.span || a.col - b.col)) {
    const mask = ((1 << e.span) - 1) << e.col;
    let i = 0;
    while ((lanes[i] || 0) & mask) i++;
    lanes[i] = (lanes[i] || 0) | mask;
    e.lane = i;
  }
  return entries;
}
type Props = {
  settings: () => void;
  tasks: TaskRow[];
  lists: ListItem[];
  open: (id: string) => void;
  patch: (id: string, p: TaskPatch) => void;
  toggle: (t: TaskRow) => void;
  add: (s: string, listId?: string) => void;
};
export function Calendar({ settings, tasks, lists, open, patch, toggle, add }: Props) {
  const now = iso();
  const [day, select] = useState(now),
    [weekly, setWeek] = useState(false);
  const [filter, filterBy] = useState(""),
    [showDone, show] = useState(false);
  const [hover, over] = useState("");
  const [height, setHeight] = useState(window.innerHeight);
  useEffect(() => {
    const resize = () => setHeight(window.innerHeight);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const first = weekly ? week(day) : week(month(day, 0));
  const { calendars, custom, busy, failed, markFor, retry } = useCalendars();
  const dayMark = markFor(day);
  const [manager, manage] = useState<CalendarTarget>();
  const weeks = weekly ? 1 : Math.ceil(days(first, month(day, 1)) / 7);
  const visible = tasks.filter((t) => (!filter || t.listId === filter) && (!t.completed || showDone));
  const timeOf = (t: TaskRow) => (t.repeatRule ? t.remindAt?.slice(11) : t.planFrom || t.dueTime) || "";
  const selected = visible
    .filter((t) => occurs(t, day))
    .sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
  const slots = Array.from({ length: 7 }, (_, j) => {
    const d = move(first, j);
    return visible
      .flatMap((t) => {
        const items: { at: string; t: TaskRow; kind: string }[] = [];
        if (!t.repeatRule && t.planStart === d && t.planFrom) items.push({ at: t.planFrom, t, kind: tr("计划") });
        if (!t.repeatRule && t.dueDate === d && t.dueTime) items.push({ at: t.dueTime, t, kind: tr("截止") });
        if (t.remindAt?.startsWith(d)) items.push({ at: t.remindAt.slice(11), t, kind: tr("提醒") });
        return items;
      })
      .sort((a, b) => a.at.localeCompare(b.at));
  });
  const clockTimes = Array.from(new Set(slots.flatMap((a) => a.map((v) => v.at)))).sort();
  const inbox = visible.filter((t) => !t.repeatRule && !t.planStart && !t.dueDate && !t.remindAt && !t.completed);
  const step = (n: number) => select(weekly ? move(day, 7 * n) : month(day, n));
  const drop = (s: string, payload: string) => {
    over("");
    const [id, mode, anchor] = payload.split("|"),
      t = tasks.find((t) => t.id === id);
    if (!t || t.repeatRule) return;
    if (mode === "due") patch(id, { dueDate: s });
    else if (mode === "plan" || mode === "new") {
      const a = mode === "new" ? s : move(t.planStart!, days(anchor, s));
      patch(id, {
        planStart: a,
        planEnd: t.planStart && t.planEnd ? move(a, days(t.planStart, t.planEnd)) : a,
      });
    } else if (mode === "alert" && t.remindAt && t.advance < 0)
      patch(id, { remindAt: s + t.remindAt.slice(10) });
    select(s);
  };
  return (
    <div className="calendar">
      <section className="cal-main">
        <div className="cal-title between">
          <div className="flex">
            <h1>{weekly ? short(first) + " – " + short(move(first, 6)) : ym(day)}</h1>
            <button className="btn small" onClick={() => select(now)}>
              {tr("今天")}
            </button>
            <IconBtn label={tr("上一页")} name="ChevronLeft" onClick={() => step(-1)} />
            <IconBtn label={tr("下一页")} name="ChevronRight" onClick={() => step(1)} />
          </div>
          <div className="seg">
            {[tr("月"), tr("周")].map((s, i) => (
              <button key={s} className={weekly === !!i ? "current" : ""} onClick={() => setWeek(!!i)}>
                {s}
              </button>
            ))}
          </div>
        </div>
        <div className="between cal-filter">
          <select aria-label={tr("项目筛选")} value={filter} onChange={(e) => filterBy(e.target.value)}>
            <option value="">{tr("所有任务")}</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <CalendarPicker manage={manage} settings={settings} />
          <label className="flex">
            <input type="checkbox" checked={showDone} onChange={(e) => show(e.target.checked)} />
            {tr("显示已完成")}
          </label>
        </div>
        <div className="weekdays">
          {Array.from({ length: 7 }, (_, i) => weekday(move(first, i))).map((c) => (
            <span key={c}>{c}</span>
          ))}
        </div>
        <div
          className={"calgrid " + (weekly ? "weekly" : "")}
          style={{
            gridTemplateRows:
              "repeat(" +
              weeks +
              ", minmax(" +
              (weekly
                ? Math.max(
                    141,
                    32 +
                      eventsForWeek(visible, first).reduce((max, e) => Math.max(max, e.lane + 1), 0) * 50,
                  )
                : height < 700
                  ? 88
                  : 104) +
              "px, 1fr))",
            flex: weekly ? "none" : 1,
          }}
        >
          {Array.from({ length: weeks }, (_, i) => {
            const a = move(first, i * 7),
              events = eventsForWeek(visible, a);
            const max = weekly ? 500 : height > 170 + weeks * 128 ? 3 : height < 165 + weeks * 99 ? 1 : 2;
            return (
              <div className="week" key={a}>
                {Array.from({ length: 7 }, (_, j) => {
                  const s = move(a, j);
                  const mark = markFor(s);
                  const extra = events.filter(
                    (e) => e.col <= j && j < e.col + e.span && e.lane >= max,
                  ).length;
                  return (
                    <button
                      key={s}
                      aria-label={mark ? s + " · " + mark.title : s}
                      title={mark?.title}
                      data-kind={mark?.kind}
                      data-weekend={[0, 6].includes(date(s).getDay()) || undefined}
                      onClick={() => select(s)}
                      onDoubleClick={() => add(s, filter)}
                      className={
                        "cell " +
                        (s === day || s === hover ? "selected " : "") +
                        (s === now ? "today " : "") +
                        (s.slice(0, 7) !== day.slice(0, 7) && !weekly ? "dim" : "")
                      }
                      onDragOver={(e) => {
                        if (e.dataTransfer.types.includes("application/x-zhixing")) {
                          e.preventDefault();
                          over(s);
                        }
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        drop(s, e.dataTransfer.getData("application/x-zhixing"));
                      }}
                    >
                      <b>{date(s).getDate()}</b>
                      {mark && (
                        <span className={"cal-mark " + mark.kind + (mark.shared ? " shared" : "")}
                          style={mark.kind === "custom" ? { "--event-color": mark.custom[0].color } as CSSProperties : undefined}>
                          {!mark.localTitle && mark.regions.length > 0 ? (
                            <>
                              <span className="region-compact">{mark.label}</span>
                              <span className="region-name">{mark.regions[0].name}</span>
                            </>
                          ) : mark.label !== mark.flag && <span>{mark.label}</span>}
                          {mark.flag && <strong>{mark.flag}</strong>}
                          {mark.shared && <em>{mark.shared}</em>}
                        </span>
                      )}
                      {!!mark?.custom.length && (
                        <span className="cal-dots" aria-hidden>
                          {mark.custom.slice(0, 3).map(({ color }, i) => <Dot key={i} color={color} />)}
                        </span>
                      )}
                      {!!extra && (
                        <small>
                          +{extra} {tr("项")}
                        </small>
                      )}
                    </button>
                  );
                })}
                {events
                  .filter((e) => e.lane < max)
                  .map(({ task: t, kind, col, span, lane }) => {
                    const color = t.completed
                      ? "var(--muted)"
                      : kind === "alert"
                        ? "var(--green)"
                        : kind === "due"
                          ? overdue(t)
                            ? "var(--danger)"
                            : "var(--orange)"
                          : t.listColor;
                    const when =
                      kind === "plan" ? t.planFrom : kind === "due" ? t.dueTime : t.remindAt?.slice(11);
                    const merged =
                      kind === "plan" &&
                      t.dueDate &&
                      t.dueDate >= move(a, col) &&
                      t.dueDate <= move(a, col + span - 1);
                    return (
                      <button
                        key={t.id + kind}
                        className={"calevent " + (t.completed ? "strike" : "")}
                        style={
                          {
                            "--ink": color,
                            left: (col / 7) * 100 + "%",
                            width: (span / 7) * 100 + "%",
                            top: 32 + lane * (weekly ? 50 : 24),
                          } as CSSProperties
                        }
                        draggable={!t.repeatRule && (kind !== "alert" || t.advance < 0)}
                        title={
                          t.title +
                          " · " +
                          (kind === "alert" ? tr("提醒") : kind === "plan" ? tr("计划") : tr("截止"))
                        }
                        onDragStart={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const start = move(
                            a,
                            col + Math.floor((span * (e.clientX - rect.left)) / rect.width),
                          );
                          e.dataTransfer.setData(
                            "application/x-zhixing",
                            t.id + "|" + kind + "|" + start,
                          );
                        }}
                        onDragEnd={() => over("")}
                        onClick={() => {
                          select(move(a, col));
                          open(t.id);
                        }}
                      >
                        {kind === "due" || merged ? (
                          <I name="Diamond" size={11} />
                        ) : kind === "alert" ? (
                          <I name="Bell" size={12} />
                        ) : null}
                        <span className="clip">
                          {weekly && when && <b>{displayTime(when)}</b>}
                          {t.title}
                        </span>
                      </button>
                    );
                  })}
              </div>
            );
          })}
        </div>
        {weekly && (
          <div className="timeagenda">
            <div className="sectionhead">{tr("本周时间表")}</div>
            {clockTimes.length === 0 && (
              <small>{tr("有具体时刻的日程、提醒和截止时间会列在这里。")}</small>
            )}
            {clockTimes.map((at) => (
              <div key={displayTime(at)} className="clockrow">
                {slots.map((events, i) => (
                  <div
                    key={i}
                    className={move(first, i) === day ? "chosen" : ""}
                    onClick={() => select(move(first, i))}
                  >
                    {i === 0 && <time>{displayTime(at)}</time>}
                    {events
                      .filter((e) => e.at === at)
                      .map(({ t, kind }) => (
                        <button
                          key={t.id + kind}
                          title={t.title + " · " + kind}
                          className={
                            "slot " +
                            (kind === tr("截止") ? "orange" : kind === tr("提醒") ? "green" : "accent")
                          }
                          onClick={() => open(t.id)}
                        >
                          <b>
                            {displayTime(at)} · {kind}
                          </b>
                          <span>{t.title}</span>
                        </button>
                      ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
      <aside className="daypanel">
        <h2>
          {md(day)} <span>{weekday(day)}</span>
        </h2>
        {dayMark?.localTitle && <p className={"day-mark " + dayMark.kind}>{dayMark.localTitle}</p>}
        {dayMark?.regions.map(region => <p className={"day-mark " + region.code} key={region.code}>{region.title}</p>)}
        {calendars.cn && !hasHolidaySchedule(day) && <small className="no-schedule">{tr("本年未收录中国大陆放假调休安排。")}</small>}
        {calendars.jp && !hasHolidaySchedule(day, "jp") && <small className="no-schedule">{tr("本年未收录日本祝日安排。")}</small>}
        {calendars.us && !hasHolidaySchedule(day, "us") && <small className="no-schedule">{tr("美国联邦节假日仅收录 2025–2030 年。")}</small>}
        {calendars.fr && !hasHolidaySchedule(day, "fr") && <small className="no-schedule">{tr("法国本土公共假日仅收录 2025–2030 年。")}</small>}
        {(calendars.festival || calendars.term) && !hasAlmanac(day) &&
          <small className="no-schedule">{tr("中国节日和节气仅收录 2025–2035 年。")}</small>}
        {!!dayMark?.custom.length && <div className="cal-personal-list">
        {dayMark.custom.map(({calendarId, calendarName, color, event}) => (
          <button key={calendarId + event.id} className="cal-personal" title={calendarName + " · " + event.name}
            onClick={() => manage({ screen: "event", id: calendarId, event })}>
            <Dot color={color} />
            <span>{event.name}<small>{calendarName} · {tr(eventKinds[event.kind])}</small></span>
            {event.repeat !== "none" && <I name="Repeat2" size={14} />}
          </button>
        ))}
        </div>}
        {failed ? <button className="cal-manage-link" onClick={retry}>{tr("日历读取失败，点击重试")}</button> :
          <div className="cal-actions">
            <button disabled={busy} onClick={() => manage({ screen: "event", id: custom.find(c => c.visible)?.id })}>
              <I name="CalendarPlus" size={15} />{tr("添加日程")}
            </button>
            <button disabled={busy} onClick={() => manage({ screen: "list" })}>
              <I name="Settings2" size={15} />{tr("日历管理")}
            </button>
          </div>}
        <div className="sectionhead">
          {tr("当天任务")} <Badge>{selected.length}</Badge>
        </div>
        {selected.map((t) => (
          <div className="agendaitem" key={t.id}>
            <div className="flex">
              <Check task={t} toggle={() => toggle(t)} />
              <button className="agenda-title" onClick={() => open(t.id)}>
                {t.title}
              </button>
            </div>
            {t.listName && (
              <small>
                <Dot color={t.listColor} />
                {t.listName}
              </small>
            )}
            {t.repeatRule && <small className="accent"><I name="Repeat2" size={14}/>{repeatLabel(t)}</small>}
            {!t.repeatRule && t.planStart && (
              <small>
                <I name="CalendarDays" size={15} />
                {short(t.planStart)}
                {t.planEnd && t.planEnd !== t.planStart ? " – " + short(t.planEnd) : ""} {displayTime(t.planFrom)}
                {t.planUntil ? " – " + displayTime(t.planUntil) : ""}
              </small>
            )}
            {!t.repeatRule && t.dueDate && (
              <small
                className="orange"
                draggable
                onDragStart={(e) =>
                  e.dataTransfer.setData("application/x-zhixing", t.id + "|due|" + t.dueDate)
                }
              >
                <I name="Diamond" size={14} />
                {short(t.dueDate)} {displayTime(t.dueTime)} {tr("截止")}
              </small>
            )}
            {t.remindAt && (
              <small className="green">
                <I name="Bell" size={15} />
                {short(t.remindAt)} {displayTime(t.remindAt.slice(11))} {tr("提醒")}
              </small>
            )}
            {t.progress > 0 && (
              <span className="taskpercent">
                <Progress value={t.progress} />
                {t.progress}%
              </span>
            )}
          </div>
        ))}
        {!selected.length && !dayMark?.custom.length && <Empty icon="CalendarDays" title={tr("这一天暂无安排")} />}
        <button className="link" onClick={() => add(day, filter)}>
          <I name="Plus" />
          {tr("在这一天添加任务")}
        </button>
        {!!inbox.length && (
          <>
            <div className="sectionhead">
              {tr("待安排")} <Badge>{inbox.length}</Badge>
            </div>
            {inbox.map((t) => (
              <button
                key={t.id}
                className="pending"
                draggable
                onDragStart={(e) => e.dataTransfer.setData("application/x-zhixing", t.id + "|new|" + day)}
                onDragEnd={() => over("")}
                onClick={() => open(t.id)}
              >
                <I name="GripVertical" size={16} />
                {t.title}
              </button>
            ))}
          </>
        )}
      </aside>
      {manager && <Suspense fallback={null}>
        <CalendarManager initial={manager} day={day} close={() => manage(undefined)} />
      </Suspense>}
    </div>
  );
}
