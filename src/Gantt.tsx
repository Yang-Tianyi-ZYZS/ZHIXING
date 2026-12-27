import { displayTime } from "./lib/regional";
import { tr } from "./locale";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as PE,
  type MouseEvent as ME,
} from "react";
import { createPortal } from "react-dom";
import type { TaskRow, TaskPatch } from "./api";
import { projectSteps, type StepItem } from "./api";
import { VirtualList } from "./VirtualList";
import { date, days, iso, move, weekName, short, pretty, repeatLabel, ym } from "./lib/dates";
import { I, Check, Range, Empty } from "./ui";
import { useCalendars } from "./calendarPreferences";

import { chartRows, progressAt, progressOrigin, useTaskOrder, type ReorderTasks } from "./lib/ganttRows";
import {
  axisDate,
  dailyView,
  dateAt,
  deadlineChange,
  headerTicks,
  projectView,
  rangeLength,
  timelinePresets,
  timelineWindow,
  timeScale,
  type ChartRow,
  type TimelineRange,
  type Zoom,
} from "./lib/timeline";
import "./gantt-enhancements.css";
import "./gantt-range.css";
type Kind = "move" | "start" | "end" | "due" | "new";
type MenuPoint = { id?: string; date?: string; x: number; y: number };
type Drag = {
  id: string;
  pointerId: number;
  original: ChartRow;
  x: number;
  scroll: number;
} & (
  | { kind: Kind; delta: number; start: string }
  | { kind: "progress"; width: number; pinned: boolean; progress: number }
);
export function reschedule(t: TaskRow, kind: Kind, delta: number, start: string): TaskPatch {
  const a = t.planStart || start,
    b = t.planEnd || a;
  if (kind === "due") return { dueDate: move(t.dueDate || a, delta) };
  if (kind === "move") return { planStart: move(a, delta), planEnd: move(b, delta) };
  if (kind === "new")
    return { planStart: move(start, Math.min(0, delta)), planEnd: move(start, Math.max(0, delta)) };
  if (kind === "start") return { planStart: move(a, Math.min(delta, days(a, b))) };
  return { planEnd: move(b, Math.max(delta, -days(a, b))) };
}
function initialView(key: string) {
  try {
    return dailyView(JSON.parse(localStorage.getItem(key) || "null"));
  } catch {
    /* A missing or corrupt local preference must never block the chart. */
    return dailyView();
  }
}

// Keep step details scoped to the open project. The parent keys this component
// by workspace and list. Filtering by keyword does not reload the step map.
export function ProjectGantt({ listId, ...props }: React.ComponentProps<typeof Gantt> & {
  listId: string;
  projectRows: TaskRow[];
}) {
  const { projectRows } = props;
  const [loaded, setLoaded] = useState<{ source: TaskRow[]; steps: Record<string, StepItem[]> }>();
  const [failure, fail] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    fail("");
    void projectSteps(listId).then(steps => {
      if (live) setLoaded({ source: projectRows, steps });
    }).catch(e => { if (live) fail(String(e)); });
    return () => { live = false; };
  }, [listId, projectRows, attempt]);
  const rows = useMemo(() => props.rows.map(t => ({ ...t, steps: loaded?.steps[t.id] ?? [] })),
    [props.rows, loaded]);
  if (failure) return <div className="flex" role="alert">
    <span className="danger">{tr(failure)}</span>
    <button className="btn" onClick={() => retry(n => n + 1)}>{tr("重试")}</button>
  </div>;
  if (!loaded) return <p role="status">{tr("正在加载项目步骤…")}</p>;
  return <Gantt {...props} rows={rows} updating={loaded.source !== projectRows} />;
}

export function Gantt({
  rangeKey,
  rows,
  projectRows = rows,
  reorder,
  step,
  open,
  patch,
  toggle,
  add,
  updating,
}: {
  rangeKey: string;
  updating?: boolean;
  projectRows?: TaskRow[];
  rows: TaskRow[];
  reorder?: ReorderTasks;
  step: (id: string, p: import("./api").StepPatch) => void;
  open: (id: string) => void;
  patch: (id: string, p: TaskPatch) => void;
  toggle: (t: TaskRow) => void;
  add: (date?: string) => void;
}) {
  const now = iso();
  const { markFor } = useCalendars();
  const [active, setActive] = useState("");
  const [nav, setNav] = useState(() => initialView(rangeKey));
  // Resolve automatic bounds from the full project, never from search results.
  // Only explicit ranges belong in nav, so edits can move either end.
  const { zoom, range, target } = useMemo(() => projectView(projectRows, nav), [projectRows, nav]);
  const activeZoom = zoom === "custom" ? "fit" : zoom;
  const [position, setPosition] = useState({ physical: 0, exact: 0 });
  const [size, setSize] = useState({ width: 850, scale: 1 });
  const { width: w, scale } = size;
  const [menu, setMenu] = useState<MenuPoint>();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [error, setError] = useState("");
  const sc = useRef<HTMLDivElement>(null);
  const leftEdge = useRef(target);
  const appliedNav = useRef({ nav, bounded: !!range });
  const anchor = useRef({ physical: -1, exact: 0 });
  const left = Math.round(Math.min(w * 0.52, (w < 730 ? 243 : 302) * scale));
  const [folded, fold] = useState<Set<string>>(new Set());
  useLayoutEffect(() => {
    const ob = new ResizeObserver(([e]) => {
      const scale = Number(getComputedStyle(e.target).getPropertyValue("--font-scale")) || 1;
      setSize({ width: e.contentRect.width, scale });
    });
    ob.observe(sc.current!);
    return () => ob.disconnect();
  }, []);
  const sorted = useMemo(() => chartRows(rows, folded), [rows, folded]);
  const estimateRow = useMemo(() => (row: ChartRow) => (row.parent ? 52 : 60) * Math.max(1, scale), [scale]);
  const order = useTaskOrder(rows, reorder);
  const orderHint = tr("拖动排序，也可用 Alt + ↑ / ↓ 移动");
  const available = Math.max(w - left, 1);
  const length = range ? rangeLength(range) : 0;
  const { origin, extent, col, viewDays } = timeScale(
    available, scale, zoom, range ?? { first: now, last: now }, now, range?.first ?? target, length,
  );
  const viewport = (x: number) => timelineWindow(origin, extent, available, col, x, viewDays);
  const { first: start, last: finish, scroll, step: unit, max, value: slider } = viewport(position.exact);
  const grid = {
    gridTemplateColumns: left + "px " + extent + "px",
    "--timeline-shift": position.physical - scroll + "px",
  } as CSSProperties;
  const ticks = headerTicks(origin, scroll, available, col, scale, viewDays);
  const inRange = (day: string) => !range || (range.first <= day && day <= range.last);
  const todayX = days(origin, now) * col;
  const focused = sorted.find((t) => t.id === active) || sorted[0];
  const contextRow = menu && sorted.find((t) => t.id === menu.id);
  const jumpTo = (target: string, next = zoom) => {
    setNav({ ...nav, zoom: next, target });
    setMenu(undefined);
  };
  const choose = (next: Zoom) => {
    if (range) jumpTo(range.first, next === "fit" ? "custom" : next);
    else if (next === "fit") jumpTo(move(now, -2), next);
    else jumpTo(start, next);
  };
  function applyRange(range?: TimelineRange) {
    if (range && !rangeLength(range)) return;
    // Only an explicit choice persists. Panning is temporary and never changes task dates.
    try {
      if (range) localStorage.setItem(rangeKey, JSON.stringify(range));
      else localStorage.removeItem(rangeKey);
    } catch {
      /* Session only. */
    }
    setMenu(undefined);
    setNav(dailyView(range));
  }
  // Growing the viewport can clamp scrollLeft before ResizeObserver reports
  // the new width. That scroll event must not replace the user's start date.
  const measured = () => Math.abs(sc.current!.clientWidth - w) < 1;
  function syncScroll() {
    if (!measured()) return;
    // WebView rounds scrollLeft to a physical pixel. Preserve the exact anchor
    // for compressed ranges where that pixel can represent several dates.
    const physical = sc.current!.scrollLeft;
    const exact = physical === anchor.current.physical ? anchor.current.exact : physical;
    leftEdge.current = viewport(exact).first;
    setPosition((old) => old.physical === physical && old.exact === exact ? old : { physical, exact });
    setMenu(undefined);
  }
  function scrollToOffset(exact: number) {
    sc.current!.scrollLeft = exact;
    anchor.current = { physical: sc.current!.scrollLeft, exact };
    syncScroll();
  }
  // Preserve the visible date if a newly scheduled task extends the range to the left.
  useLayoutEffect(() => {
    if (!measured()) return;
    const keepDate = appliedNav.current.nav === nav && appliedNav.current.bounded === !!range;
    const startDate = (keepDate ? leftEdge.current : target) || move(now, -3);
    appliedNav.current = { nav, bounded: !!range };
    scrollToOffset(Math.min(extent - available, Math.max(0, days(origin, startDate) * col)));
  }, [origin, col, nav, target, extent, available]);
  const jump = (amount: number) => {
    if (range) scrollToOffset(Math.max(0, Math.min(max, slider + amount)) * col);
    else jumpTo(move(start, amount));
  };
  const panKeys = (e: React.KeyboardEvent) => {
    if (e.target === e.currentTarget && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      jump((e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 7 : 1));
    }
  };
  const change = (t: ChartRow, p: TaskPatch) => {
    setError("");
    if (t.parent) step(t.id, p);
    else patch(t.id, p);
  };
  function value(t: ChartRow) {
    if (!drag || drag.id !== t.id) return t;
    if (drag.kind === "progress")
      return { ...t, progress: drag.progress, completed: drag.progress === 100 };
    return { ...t, ...reschedule(t, drag.kind, drag.delta, drag.start) };
  }
  function capture(e: PE, t: ChartRow) {
    e.preventDefault();
    e.stopPropagation();
    setActive(t.id);
    setError("");
    sc.current!.focus({ preventScroll: true });
    sc.current!.setPointerCapture(e.pointerId);
    return {
      id: t.id,
      pointerId: e.pointerId,
      original: t,
      scroll: sc.current!.scrollLeft,
    };
  }
  const begin = (e: PE, t: ChartRow, kind: Kind) => {
    if (drag || e.button !== 0 || t.repeatRule) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const startDay = dateAt(origin, x, col);
    setDrag({ ...capture(e, t), kind, x: e.clientX, delta: 0,
      start: range && startDay > range.last ? range.last : startDay });
  };
  function beginProgress(e: PE, t: ChartRow, pinned: boolean) {
    if (drag || e.button !== 0 || t.steps?.length) return;
    const track = pinned ? e.currentTarget : e.currentTarget.parentElement!;
    const { width, left } = track.getBoundingClientRect();
    if (!width) return;
    const x = progressOrigin(e.clientX, left, width, t.progress, pinned);
    setDrag({
      ...capture(e, t), kind: "progress", width, x, pinned,
      progress: progressAt(e.clientX - x, width),
    });
  }
  function draggingProgress(e: PE, action: Extract<Drag, { kind: "progress" }>) {
    const shift = action.pinned ? 0 : sc.current!.scrollLeft - action.scroll;
    return progressAt(e.clientX - action.x + shift, action.width);
  }
  function context(e: ME<HTMLDivElement>) {
    const target = e.target as Element;
    const chart = sc.current!;
    const inChart = chart.contains(target);
    // Portal overlays and text inputs have their own context behavior.
    if (!e.currentTarget.contains(target) || target.closest("input, textarea")) return;
    if (!inChart && target.closest("button, .time-scroll, .chartnav, .gsummary")) return;
    e.preventDefault();
    if (drag) return;
    const id = target.closest<HTMLElement>(".ganttrow")?.dataset.rowId;
    const rect = chart.getBoundingClientRect();
    const x = e.clientX || rect.left + 12;
    const y = e.clientY || rect.top + 12;
    const offset = x - rect.left - chart.clientLeft - left;
    const day = inChart
      ? axisDate(origin, scroll, col, offset, available, { first: start, last: finish })
      : undefined;
    if (id) setActive(id);
    setMenu({ id, date: target.closest<HTMLElement>(".milestone")?.dataset.date || day, x, y });
  }
  useEffect(() => {
    if (!drag) return;
    const cancel = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setDrag(null);
      }
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [drag]);
  function finishDrag(e: PE) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (drag.kind === "progress") {
      const progress = draggingProgress(e, drag);
      if (progress !== drag.original.progress) change(drag.original, { progress });
    } else if (drag.delta !== 0 || drag.kind === "new")
      change(drag.original, reschedule(drag.original, drag.kind, drag.delta, drag.start));
    setDrag(null);
  }
  function cancelDrag(e: PE) {
    if (drag?.pointerId === e.pointerId) setDrag(null);
  }
  const selected = focused && value(focused);
  const summaryTime = selected?.repeatRule
    ? displayTime(selected.remindAt?.slice(11, 16))
    : selected?.dueDate && pretty(selected.dueDate) + (selected.dueTime ? " " + displayTime(selected.dueTime) : "");
  return (
    <div className="gantt" onContextMenu={context} inert={updating}>
      <div className="chartnav">
        <div className="flex">
          <button
            title={tr("向前一周")}
            aria-label={tr("向前一周")}
            className="icon"
            disabled={!!range && !slider}
            onClick={() => jump(-7)}
          >
            <I name="ChevronLeft" />
          </button>
          <strong title={start + " — " + finish}>
            {range ? start + (start === finish ? "" : " – " + finish) : ym(start)}
            {!range && start.slice(0, 7) !== finish.slice(0, 7)
              ? " – " +
                (start.slice(0, 4) === finish.slice(0, 4)
                  ? date(finish).toLocaleDateString(document.documentElement.lang, { month: "short" })
                  : ym(finish))
              : ""}
          </strong>
          <button
            title={tr("向后一周")}
            aria-label={tr("向后一周")}
            className="icon"
            disabled={!!range && slider === max}
            onClick={() => jump(7)}
          >
            <I name="ChevronRight" />
          </button>
          <button className="btn small" disabled={!inRange(now)}
            title={!inRange(now) ? tr("今天在所选范围外") : undefined}
            onClick={() => jumpTo(move(now, -3), "day")}>
            {tr("今天")}
          </button>
        </div>
        <div className="seg">
          {(["fit", "day", "week"] as const).map((k, i) => (
            <button
              key={k}
              aria-pressed={activeZoom === k}
              className={activeZoom === k ? "current" : ""}
              onClick={() => choose(k)}
            >
              {[tr("适应范围"), tr("按日"), tr("按周")][i]}
            </button>
          ))}
        </div>
      </div>
      <div
        className="chart"
        {...order.background}
        ref={sc}
        tabIndex={0}
        aria-busy={order.busy}
        aria-label={tr("项目推进图时间轴")}
        onScroll={syncScroll}
        onKeyDown={panKeys}
        onPointerMove={(e) => {
          if (!drag || e.pointerId !== drag.pointerId) return;
          if (drag.kind === "progress") {
            const progress = draggingProgress(e, drag);
            if (progress !== drag.progress) setDrag({ ...drag, progress });
          } else {
            const delta = Math.round(
              (e.clientX - drag.x + e.currentTarget.scrollLeft - drag.scroll) / col,
            );
            if (delta !== drag.delta) setDrag({ ...drag, delta });
          }
        }}
        onPointerUp={finishDrag}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={cancelDrag}
      >
        <div className="ganttcanvas" style={{ width: left + extent }}>
          <div className="charthdr" style={grid}>
            <div className="glabel">
              <span>{tr("任务与步骤")}</span>
              <span>{tr("进度")}</span>
            </div>
            <div className="ticks">
              {ticks.map(({ day: s, x, interval, align }) => {
                const mark = interval === 1 && !align ? markFor(s) : undefined;
                const weekend = mark?.kind !== "work" && date(s).getDay() % 6 === 0;
                return (
                  <div
                    className={
                      align
                        ? "period range-mark " + align
                        : interval > 1
                          ? "period"
                          : (s === now ? "now " : "") + (weekend ? "weekend" : "")
                    }
                    data-kind={mark?.kind}
                    style={{ left: x, width: align ? undefined : col * interval }}
                    key={s}
                    title={mark ? s + " · " + mark.title : s}
                  >
                    {col >= 32 * scale && <span>{weekName(s)}</span>}
                    <b>
                      {align
                        ? viewDays > 366 ? s : short(s)
                        : interval === 1 ? date(s).getDate() : interval < 30 ? short(s) : s.slice(0, 7)}
                    </b>
                    {mark && col >= 25 * scale && (
                      <small>{mark.label}{mark.localTitle && mark.jpTitle && <i className="also-jp" />}{mark.custom.length > 0 && <i className="also-jp" style={{ background: mark.custom[0].color }} />}</small>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <VirtualList items={sorted} estimatedHeight={estimateRow}
            renderItem={(orig, index) => {
            const t = value(orig),
              sa = t.repeatRule ? null : t.planStart,
              ea = t.repeatRule ? null : t.planEnd || sa,
              due = t.repeatRule ? null : t.dueDate;
            const x = sa ? days(origin, sa) * col : 0,
              len = sa && ea ? (days(sa, ea) + 1) * col : 0;
            const late = ea && due && ea > due;
            const color = t.completed
              ? "var(--green)"
              : late
                ? "var(--orange)"
                : t.parent
                  ? t.listColor
                  : "var(--primary)";
            const off =
              (x + len <= scroll || x >= scroll + available || !sa) &&
              (!due || due < start || due > finish);
            const showPlan = sa && ea && (!range || (sa <= range.last && ea >= range.first));
            const jumpDate = showPlan ? (range && sa < range.first ? range.first : sa)
              : due && inRange(due) ? due : null;
            const handle = order.handle(orig);
            return (
              <div key={t.id}>
                <div
                  {...order.target(orig, index === sorted.length - 1)}
                  data-row-id={t.id}
                  onClick={() => setActive(t.id)}
                  className={
                    "ganttrow " +
                    (t.parent ? "subrow " : "") +
                    (selected?.id === t.id ? "active" : "")
                  }
                  style={grid}
                >
                  <div className="gname">
                    {handle && (
                      <button
                        {...handle}
                        className="task-grip"
                        title={orderHint}
                        aria-label={t.title + " · " + orderHint}
                      >
                        <I name="GripVertical" size={16} />
                      </button>
                    )}
                    {(t.steps?.length || 0) > 0 ? (
                      <button
                        className="foldstep"
                        aria-expanded={!folded.has(t.id)}
                        title={tr("展开或折叠步骤")}
                        onClick={() => {
                          const next = new Set(folded);
                          if (!next.delete(t.id)) next.add(t.id);
                          fold(next);
                        }}
                      >
                        <I name={folded.has(t.id) ? "ChevronRight" : "ChevronDown"} size={15} />
                      </button>
                    ) : null}
                    <Check
                      task={t}
                      toggle={() =>
                        t.parent ? step(t.id, { progress: t.completed ? 0 : 100 }) : toggle(t)
                      }
                    />
                    <button
                      {...handle}
                      className="clip"
                      title={handle ? t.title + " · " + orderHint : t.title}
                      onClick={() => open(t.parent || t.id)}
                    >
                      {t.title}
                      {t.repeatRule && <small className="repeat-label">{repeatLabel(t)}</small>}
                      {!t.parent && !t.repeatRule && !sa && !due && (
                        <small title={tr("点击或拖动添加计划")}>{tr("未排期")}</small>
                      )}
                      {t.parent && (
                        <small>
                          {t.weightLabel}%{" "}
                          {t.planFrom && " · " + displayTime(t.planFrom) + (t.planUntil ? "–" + displayTime(t.planUntil) : "")}
                        </small>
                      )}
                      {late && (
                        <small className="orange clip">
                          {tr("晚于截止")} {days(due!, ea!)} {tr("天")}
                        </small>
                      )}
                    </button>
                    {t.steps?.length ? (
                      <button className="derived" title={tr("按步骤计算")} onClick={() => open(t.id)}>
                        {t.progress}%
                      </button>
                    ) : (
                      <div className="row-progress" style={{ color }}>
                        <label className="num">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            aria-label={t.title + tr(" 进度")}
                            key={t.progress}
                            defaultValue={t.progress}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.currentTarget.blur();
                              if (e.key === "Escape") {
                                e.currentTarget.value = String(t.progress);
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={(e) => {
                              const n = e.currentTarget.valueAsNumber;
                              if (!Number.isInteger(n) || n < 0 || n > 100) {
                                e.currentTarget.value = String(t.progress);
                                setError(tr("进度应为 0 至 100 的整数"));
                              } else if (t.progress !== n) change(t, { progress: n });
                            }}
                          />
                          %
                        </label>
                        <span
                          aria-hidden
                          className="progress-track"
                          title={tr("调整完成程度")}
                          onPointerDown={(e) => beginProgress(e, orig, true)}
                        >
                          <i style={{ width: t.progress + "%" }} />
                        </span>
                      </div>
                    )}
                  </div>
                  <div
                    className={"track" + (t.repeatRule ? " recurring" : "")}
                    style={{
                      backgroundSize: col + "px 100%",
                      backgroundImage: col < 4 ? "none" : undefined,
                    }}
                    title={
                      t.repeatRule
                        ? tr("右键新建任务")
                        : !sa
                          ? tr("点击或拖动添加计划")
                          : undefined
                    }
                    onPointerDown={(e) => {
                      if (!sa) begin(e, orig, "new");
                    }}
                  >
                    {inRange(now) && <i className="todayline" style={{ left: todayX, width: col }} />}
                    {showPlan && (
                      <div
                        className="gbar"
                        title={t.title + " · " + sa + tr(" 至 ") + ea + " · " + t.progress + "%"}
                        style={{
                          left: x + Math.min(2, col / 5),
                          width: Math.max(4, len - Math.min(4, col * 0.4)),
                          color,
                        }}
                        onPointerDown={(e) => begin(e, orig, "move")}
                        onDoubleClick={() => open(t.parent || t.id)}
                      >
                        <div style={{ width: t.progress + "%" }} />
                        {!t.steps?.length && (
                          <i
                            aria-hidden
                            className="progress-grip"
                            title={tr("调整完成程度")}
                            style={{ left: t.progress + "%" }}
                            onPointerDown={(e) => beginProgress(e, orig, false)}
                            onDoubleClick={(e) => e.stopPropagation()}
                          />
                        )}
                        {!t.repeatRule && (
                          <>
                            <i
                              className="handle left"
                              onPointerDown={(e) => begin(e, orig, "start")}
                            />
                            <i
                              className="handle right"
                              onPointerDown={(e) => begin(e, orig, "end")}
                            />
                          </>
                        )}
                      </div>
                    )}
                    {due && inRange(due) && (
                      <span
                        className="milestone"
                        data-date={due}
                        style={{ left: (days(origin, due) + 0.5) * col }}
                        title={tr("截止 ") + due}
                        onPointerDown={(e) => begin(e, orig, "due")}
                      />
                    )}
                    {off && jumpDate && !drag && (
                      <button
                        className="jumpday"
                        style={{ right: extent - scroll - available + 10 }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => jumpTo(move(jumpDate, -2), "day")}
                      >
                        {jumpDate < start && <I name="ArrowLeft" size={13} />}
                        {short(jumpDate)}
                        {jumpDate > finish && <I name="ArrowRight" size={13} />}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          }} />
          {!rows.length && (
            <div className="gantt-empty" style={{ width: w }}>
              <Empty
                icon="ChartGantt"
                title={tr("从第一项任务开始排期")}
                sub={tr("添加任务后，在日期格中拖出它的计划区间。")}
              >
                <button className="btn primary" onClick={() => add()}>
                  {tr("添加任务")}
                </button>
              </Empty>
            </div>
          )}
        </div>
      </div>
      <div className="time-scroll" style={{ gridTemplateColumns: left + "px 1fr" }}>
        <RangePicker first={range?.first ?? start} last={range?.last ?? finish} custom={!!nav.range} apply={applyRange} />
        {range && !max ? (
          <span className="range-fitted">
            {tr("已显示全部日期")}
            {length * 46 * scale > available && length > 1 && (
              <button onClick={() => choose("day")}>{tr("按日放大")}</button>
            )}
          </span>
        ) : <input
          type="range"
          min={0}
          max={max}
          value={slider}
          aria-label={tr("项目推进图时间轴")}
          aria-valuetext={start + " — " + finish}
          onKeyDown={panKeys}
          onChange={(e) => scrollToOffset(e.currentTarget.valueAsNumber * unit)}
          style={{ "--thumb": (available / extent) * 100 + "%" } as CSSProperties}
        />}
      </div>
      {menu && (
        <ChartMenu
          row={contextRow}
          point={menu}
          close={() => setMenu(undefined)}
          add={add}
          open={open}
          apply={(date) => {
            if (!contextRow) return;
            const p = deadlineChange(contextRow, date);
            if (p) change(contextRow, p);
          }}
        />
      )}
      {error && <small className="danger">{error}</small>}
      {selected && (
        <div className="gsummary">
          <button className="clip" onClick={() => open(selected.parent || selected.id)}>
            <small>{selected.parent ? tr("当前步骤") : tr("当前任务")}</small>
            <b>{selected.title}</b>
          </button>
          <div>
            <small>{selected.repeatRule ? tr("任务重复") : tr("计划时间")}</small>
            <b>
              {selected.repeatRule
                ? repeatLabel(selected)
                : selected.planStart
                  ? short(selected.planStart) +
                    (selected.planEnd && selected.planStart !== selected.planEnd
                      ? " – " + short(selected.planEnd)
                      : "")
                  : tr("未排期")}
            </b>
          </div>
          <div>
            <small>{selected.repeatRule ? tr("提醒") : tr("截止")}</small>
            <b>{summaryTime || tr("未设置")}</b>
          </div>
          <div>
            <small>{tr("完成程度")}</small>
            {selected.steps?.length ? (
              <button className="autoProgress" onClick={() => open(selected.id)}>
                <b>{selected.progress}%</b> {tr("· 按步骤计算")}
              </button>
            ) : (
              <Range n={selected.progress} save={(n) => change(selected, { progress: n })} />
            )}
          </div>
        </div>
      )}
      <div className="legend">
        <span>
          <i />
          {tr("计划与进度")}
        </span>
        <span>
          <I name="Diamond" size={14} />
          {tr("截止")}
        </span>
        <span>
          <i />
          {tr("已完成")}
        </span>
        <span className="weekend-key">{tr("周末")}</span>
        <span>{order.enabled ? tr("拖动圆点调进度 · 拖动任务名排序") : tr("拖动圆点调进度")}</span>
        <span>{tr("拖动排期 · 右键新建任务或设置截止日期")}</span>
      </div>
    </div>
  );
}

function RangePicker({
  first,
  last,
  custom,
  apply,
}: TimelineRange & { custom: boolean; apply: (range?: TimelineRange) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLFormElement>(null);
  const [draft, edit] = useState<TimelineRange>();
  const open = !!draft;
  const periods = timelinePresets(iso());
  const presets = [
    [tr("本周"), periods.week],
    [tr("本月"), periods.month],
    [tr("本季度"), periods.quarter],
    [tr("本年"), periods.year],
  ] as const;
  function dismiss() {
    edit(undefined);
    trigger.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    const form = panel.current!;
    const position = () => {
      const rect = trigger.current!.getBoundingClientRect();
      form.style.left = Math.max(8, Math.min(rect.left, innerWidth - form.offsetWidth - 8)) + "px";
      form.style.top = Math.max(8, rect.top - form.offsetHeight - 8) + "px";
    };
    const outside = (e: Event) => {
      const el = e.target as Node;
      if (!form.contains(el) && !trigger.current?.contains(el)) edit(undefined);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        dismiss();
      }
    };
    position();
    form.querySelector("input")?.focus({ preventScroll: true });
    window.addEventListener("resize", position);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        className={"range-picker" + (custom ? " custom" : "")}
        title={tr("自定义时间范围")}
        aria-label={tr("自定义时间范围") + " " + first + " — " + last}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => edit(open ? undefined : { first, last })}
      >
        <I name="CalendarRange" size={16} />
        <span>
          {first} — {last}
        </span>
        <I name={open ? "ChevronDown" : "ChevronUp"} size={14} />
      </button>
      {draft &&
        createPortal(
          <form
            ref={panel}
            className="gantt-range-panel"
            role="dialog"
            aria-label={tr("自定义时间范围")}
            onSubmit={(e) => {
              e.preventDefault();
              if (rangeLength(draft)) {
                apply(draft);
                dismiss();
              }
            }}
          >
            <header>
              <strong>{tr("自定义时间范围")}</strong>
              <button type="button" className="icon" aria-label={tr("取消")} onClick={dismiss}>
                <I name="X" size={16} />
              </button>
            </header>
            <div className="range-presets">
              {presets.map(([label, period]) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={draft.first === period.first && draft.last === period.last}
                  onClick={() => edit(period)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="range-fields">
              {(["first", "last"] as const).map((key) => (
                <label key={key}>
                  {key === "first" ? tr("开始日期") : tr("结束日期")}
                  <input
                    type="date"
                    min="1000-01-01"
                    max="9999-12-31"
                    required
                    value={draft[key]}
                    onChange={(e) => edit({ ...draft, [key]: e.currentTarget.value })}
                  />
                </label>
              ))}
            </div>
            <small className="range-help">{tr("所选日期限定滚动范围。按日或按周可放大查看。")}</small>
            {draft.first && draft.last && draft.first > draft.last && (
              <small role="alert" className="danger">
                {tr("结束日期不能早于开始日期")}
              </small>
            )}
            <footer>
              <button
                type="button"
                className="range-reset"
                onClick={() => {
                  apply();
                  dismiss();
                }}
              >
                {tr("恢复自动范围")}
              </button>
              <button className="btn primary" disabled={!rangeLength(draft)}>
                {tr("应用")}
              </button>
            </footer>
          </form>,
          document.body,
        )}
    </>
  );
}

function ChartMenu({
  row,
  point,
  close,
  add,
  apply,
  open,
}: {
  row?: ChartRow;
  point: MenuPoint;
  close: () => void;
  add: (day?: string) => void;
  apply: (date: string) => void;
  open: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const day = point.date;
  const { markFor } = useCalendars();
  useLayoutEffect(() => {
    const panel = ref.current!;
    const previous = document.activeElement;
    const { width, height } = panel.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(point.x, innerWidth - width - 8)) + "px";
    panel.style.top = Math.max(8, Math.min(point.y, innerHeight - height - 8)) + "px";
    const buttons = Array.from(panel.querySelectorAll("button"));
    buttons[0]?.focus({ preventScroll: true });
    const dismiss = (e: Event) => {
      if (!panel.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
        if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const active = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const step = e.key === "ArrowDown" ? 1 : -1;
        buttons[(active + step + buttons.length) % buttons.length]?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss, true);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss, true);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key, true);
    };
  }, [point]);
  return createPortal(
    <div
      ref={ref}
      className="menu deadline-menu"
      role="group"
      aria-label={tr("项目推进图时间轴")}
      onContextMenu={(e) => e.preventDefault()}
    >
      {day && <time dateTime={day}>{[day, weekName(day), markFor(day)?.title].filter(Boolean).join(" · ")}</time>}
      <button
        className="create-task"
        onClick={() => {
          close();
          if (day) add(day);
          else add();
        }}
      >
        <I name="Plus" size={17} />
        {tr("新建任务")}
      </button>
      {row && <small className="clip">{row.title}</small>}
      {row && !row.parent && !row.repeatRule && day && (
        <>
          <button
            className="set-deadline"
            onClick={() => {
              close();
              apply(day);
            }}
          >
            <I name="Flag" size={16} />
            {tr("设为截止日期")}
          </button>
          {row.dueDate && (
            <button
              className="clear-deadline"
              onClick={() => {
                close();
                apply("");
              }}
            >
              <I name="X" size={16} />
              {tr("清除截止日期")}
            </button>
          )}
        </>
      )}
      {row && (
        <button
          onClick={() => {
            close();
            open(row.parent || row.id);
          }}
        >
          <I name="SquarePen" size={16} />
          {tr("打开任务详情")}
        </button>
      )}
    </div>,
    document.body,
  );
}
