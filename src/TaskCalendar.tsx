import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { TaskPatch } from "./api";
import { iso, month, move, week, weekName, ym } from "./lib/dates";
import { orderedRange, type Schedule } from "./lib/taskSchedule";
import { useCalendars } from "./calendarPreferences";
import { tr } from "./locale";
import { IconBtn } from "./ui";

export function TaskCalendar({ task, change }: {
  task: Schedule;
  change: (patch: TaskPatch) => void;
}) {
  const today = iso();
  const { markFor } = useCalendars();
  const start = task.planStart || "";
  const end = task.planEnd || start;
  const due = task.dueDate || "";
  const [page, show] = useState(() => month(start || due || today, 0));
  const [pending, anchor] = useState("");
  const picked = useRef<{ start: string; end: string } | null>(null);
  const previous = useRef({ start, end, due });
  const [hovered, hover] = useState("");
  const pointer = useRef<{ id: number; start: string; current: string } | null>(null);
  const [dragging, moveFrom] = useState("");
  const first = week(page);
  const days = Array.from({ length: 42 }, (_, i) => move(first, i));
  const last = days[41];
  const preview = hovered && (pending || dragging)
    ? orderedRange(dragging || pending, hovered)
    : { planStart: start, planEnd: end || start };

  useEffect(() => {
    const before = previous.current;
    previous.current = { start, end, due };
    if (before.start === start && before.end === end && before.due === due) return;
    if (before.due !== due) {
      if (due) show(month(due, 0));
      anchor("");
      hover("");
      return;
    }
    const latest = picked.current;
    if (latest && latest.start === start && latest.end === end) return;
    picked.current = null;
    if (start) show(month(before.start === start ? end : start, 0));
    anchor("");
    hover("");
  }, [start, end, due]);

  // Dwell on a neighbouring month while dragging to continue past the edge.
  useEffect(() => {
    if (!dragging || !hovered || hovered < first || hovered > last) return;
    const next = month(hovered, 0);
    if (next === page) return;
    const timer = window.setTimeout(() => show(next), 540);
    return () => window.clearTimeout(timer);
  }, [dragging, hovered, first, last, page]);

  function pick(a: string, b: string) {
    const { planStart, planEnd } = orderedRange(a, b);
    picked.current = { start: planStart, end: planEnd };
    change({ planStart, planEnd });
    show(month(b, 0));
    hover("");
    anchor(!pending && a === b ? b : "");
  }
  function targetAt(e: PointerEvent<HTMLDivElement>) {
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-day]");
    return cell && e.currentTarget.contains(cell) ? cell.dataset.day : undefined;
  }
  function cancelDrag() {
    pointer.current = null;
    moveFrom("");
    hover("");
  }

  return (
    <section className="task-calendar" aria-label={tr("计划日期")}>
      <div className="between tc-heading">
        <b aria-live="polite">{ym(page)}</b>
        <div className="flex">
          <IconBtn name="ChevronLeft" label={tr("上个月")} onClick={() => show(month(page, -1))} />
          <button type="button" className="tc-today" onClick={() => show(month(today, 0))}>
            {tr("今天")}
          </button>
          <IconBtn name="ChevronRight" label={tr("下个月")} onClick={() => show(month(page, 1))} />
        </div>
      </div>
      <div className="tc-week" aria-hidden>
        {days.slice(0, 7).map((d) => <span key={d}>{weekName(d)}</span>)}
      </div>
      <div
        className="tc-days"
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          const day = targetAt(e);
          if (!day) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          pointer.current = { id: e.pointerId, start: day, current: day };
          moveFrom(pending || day);
          hover(day);
        }}
        onPointerMove={(e) => {
          const d = targetAt(e);
          if (!d) return;
          const drag = pointer.current;
          if (drag && drag.id === e.pointerId) {
            drag.current = d;
            // A fresh drag replaces a previous single-click anchor.
            moveFrom(d === drag.start ? pending || drag.start : drag.start);
          }
          if (drag || pending) hover(d);
        }}
        onPointerUp={(e) => {
          const drag = pointer.current;
          if (!drag || drag.id !== e.pointerId) return;
          pick(drag.start === drag.current ? pending || drag.start : drag.start, drag.current);
          cancelDrag();
        }}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}
        onPointerLeave={() => !pointer.current && hover("")}
      >
        {days.map((d) => {
          const mark = markFor(d);
          const deadline = d === due;
          const label = [d, mark?.title, deadline && tr("截止日期")].filter(Boolean).join(" · ");
          const firstDay = d === preview.planStart;
          const lastDay = d === preview.planEnd;
          const selected = d >= preview.planStart && d <= preview.planEnd;
          return (
            <button
              key={d}
              type="button"
              data-day={d}
              title={label}
              aria-label={label}
              aria-pressed={selected}
              aria-current={today === d ? "date" : undefined}
              className={[
                d.slice(0, 7) !== page.slice(0, 7) ? "tc-out" : "",
                firstDay ? "tc-start" : "",
                lastDay ? "tc-end" : "",
                deadline ? "tc-due" : "",
              ].join(" ")}
              onClick={(e) => { if (e.detail === 0) pick(pending || d, d); }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                cancelDrag();
                anchor("");
                show(month(d, 0));
                if (!deadline) change({ dueDate: d });
              }}
            >
              <span>
                {Number(d.slice(8))}
                {mark?.flag && mark.flag !== mark.label && (
                  <small className={"tc-mark tc-flag " + mark.kind}>{mark.flag}</small>
                )}
                <small aria-hidden className={"tc-mark " + (mark?.kind || "")}>
                  {mark?.label}
                  {mark?.localTitle && mark.jpTitle && <i className="also-jp" />}
                  {!!mark?.custom.length && <i className="also-jp" style={{ background: mark.custom[0].color }} />}
                </small>
              </span>
            </button>
          );
        })}
      </div>
      <div className="tc-tip">
        <small aria-live="polite">{pending ? tr("请点选结束日，可切换月份") : tr("左键选一天，拖动或依次点击起止日可选多天。")}</small>
        <small>{tr("右键设置截止日期，也可直接输入日期和时间。")}</small>
      </div>
    </section>
  );
}
