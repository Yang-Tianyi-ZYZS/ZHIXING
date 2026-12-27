import type { TaskPatch, TaskRow } from "../api";
import { date, days, iso, month, move, week } from "./dates";

export type Zoom = "day" | "week" | "fit" | "custom";
export type TimelineRange = { first: string; last: string };
type TimelineNavigation = { zoom: Zoom; target: string; range?: TimelineRange };

// A manually chosen range opens at the daily scale. An empty target means
// the user has not panned or zoomed since opening or resetting this chart.
export function dailyView(range?: TimelineRange | null): TimelineNavigation {
  if (typeof range?.first === "string" && typeof range.last === "string" && rangeLength(range)) {
    return { zoom: "day", target: range.first, range };
  }
  return { zoom: "day", target: "" };
}

export function timelinePresets(today: string) {
  const monday = week(today);
  const quarter = -(date(today).getMonth() % 3);
  const year = today.slice(0, 4);
  return {
    week: { first: monday, last: move(monday, 6) },
    month: { first: month(today, 0), last: move(month(today, 1), -1) },
    quarter: { first: month(today, quarter), last: move(month(today, quarter + 3), -1) },
    year: { first: year + "-01-01", last: year + "-12-31" },
  };
}

export function rangeLength({ first, last }: TimelineRange) {
  const valid = (s: string) => /^[1-9]\d{3}-\d\d-\d\d$/.test(s) && iso(date(s)) === s;
  return valid(first) && valid(last) && first <= last ? days(first, last) + 1 : 0;
}
export type ChartRow = TaskRow & { parent?: string; weightLabel?: number };

export function deadlineChange(row: ChartRow, dueDate: string): TaskPatch | undefined {
  if (row.parent || row.repeatRule) return;
  if (dueDate) return { dueDate };
  // Only relative reminders depend on a deadline. An independent alarm survives.
  return row.advance >= 0
    ? { dueDate: "", dueTime: "", advance: -1, remindAt: "" }
    : { dueDate: "", dueTime: "" };
}

function projectDates(rows: TaskRow[]) {
  let first = "", last = "", firstPlan = "", lastDue = "";
  function include(value?: string | null) {
    if (!value) return;
    if (!first || value < first) first = value;
    if (!last || value > last) last = value;
  }
  function plan(start?: string | null, end?: string | null) {
    if (start && (!firstPlan || start < firstPlan)) firstPlan = start;
    include(start);
    include(end);
  }
  for (const t of rows) {
    // Ignore legacy recurrence anchors. Independently planned steps still count.
    if (!t.repeatRule) {
      plan(t.planStart, t.planEnd);
      if (t.dueDate && t.dueDate > lastDue) lastDue = t.dueDate;
      include(t.dueDate);
    }
    // Full-project summaries include the step bounds even when a search
    // hides the task or the user has collapsed its steps.
    plan(t.stepStart, t.stepEnd);
    for (const step of t.steps ?? []) plan(step.planStart, step.planEnd);
  }
  return { first, last, firstPlan, lastDue };
}

export function projectSpan(rows: TaskRow[], fallback = "") {
  const { first, last } = projectDates(rows);
  return { first: first || fallback, last: last || fallback };
}

export function projectView(rows: TaskRow[], navigation: TimelineNavigation): TimelineNavigation {
  if (navigation.range) return navigation;
  const { first, last, firstPlan, lastDue } = projectDates(rows);
  if (!first) return navigation;
  // Without a start or deadline use the corresponding available date.
  // If all deadlines precede the first plan, keep both ends in view.
  const preferred = { first: firstPlan || first, last: lastDue || last };
  const range = preferred.first <= preferred.last ? preferred : { first, last };
  if (!rangeLength(range)) return navigation;
  return navigation.target
    ? { ...navigation, range }
    : { zoom: "fit", target: range.first, range };
}

// Keep days as the unit for click / drag math even in a multi-year overview.
// Only the text labels inside the viewport are rendered.
export function timeScale(
  width: number,
  fontScale: number,
  zoom: Zoom,
  span: { first: string; last: string },
  now: string,
  target: string,
  rangeDays = 0,
) {
  const { first, last } = span;
  if (rangeDays > 0) {
    // The saved selection IS the entire canvas. Zoom changes only the
    // number of whole days in view. Neither tasks nor today add padding.
    const fit = zoom === "custom" || zoom === "fit";
    const dayWidth = (zoom === "week" ? 24 : 46) * fontScale;
    // Leave room for the sticky column below WebView's layout size limit.
    const minimum = Math.ceil(width * rangeDays / 32_000_000);
    const viewDays = fit ? rangeDays
      : Math.min(rangeDays, Math.max(1, minimum, Math.floor(width / dayWidth)));
    const col = width / viewDays;
    return { origin: target, extent: viewDays === rangeDays ? width : col * rangeDays, col, viewDays };
  }
  const length = days(first, last) + 5;
  const col =
    zoom === "fit"
      ? Math.min(56 * fontScale, width / length)
      : Math.round((zoom === "week" ? 24 : 46) * fontScale);
  const padding = Math.max(84, Math.ceil(width / col));
  const earliest = first < now ? first : now;
  const latest = last > now ? last : now;
  const origin = move(earliest, -Math.max(padding, target ? days(target, earliest) + 7 : 0));
  const end = target > latest ? target : latest;
  const extent = (days(origin, end) + padding + 1) * col;
  return { origin, extent, col, viewDays: 0 };
}

export function dateAt(origin: string, offset: number, col: number) {
  // Avoid losing a day when a fractional column width is multiplied and divided back.
  const index = Math.max(0, offset) / col;
  return move(origin, Math.floor(index + Number.EPSILON * index));
}

// A saved date range is an inclusive set of days. Keep the slider and pointer
// hit testing on that same grid even if WebView rounds scrollLeft to a pixel.
export function timelineWindow(
  origin: string,
  extent: number,
  width: number,
  col: number,
  offset: number,
  rangeDays: number,
) {
  const step = rangeDays ? col : 1;
  const max = Math.round((extent - width) / step);
  const value = Math.max(0, Math.min(max, Math.round(offset / step)));
  const scroll = rangeDays ? value * col : offset;
  const first = rangeDays ? move(origin, value) : dateAt(origin, scroll, col);
  const last = rangeDays
    ? move(first, rangeDays - 1)
    : dateAt(origin, scroll + width - Math.min(0.01, col / 2), col);
  return { first, last, scroll, step, max, value };
}

// Offset is measured from the sticky name column's right edge, including in
// blank space below the final row. Never infer a date from a task label.
export function axisDate(
  origin: string,
  scroll: number,
  col: number,
  offset: number,
  width: number,
  visible: TimelineRange,
) {
  if (offset < 0 || offset >= width) return;
  const day = dateAt(origin, scroll + offset, col);
  // At fractional zoom the physical scroll position can be part of a day off.
  if (day < visible.first) return visible.first;
  if (day > visible.last) return visible.last;
  return day;
}

type Tick = { day: string; x: number; interval: number; align?: "start" | "middle" | "end" };

export function headerTicks(
  origin: string,
  scroll: number,
  width: number,
  col: number,
  scale: number,
  rangeDays = 0,
): Tick[] {
  if (rangeDays) {
    const first = Math.round(scroll / col);
    if (col >= 18 * scale || rangeDays === 1) {
      return Array.from({ length: rangeDays }, (_, i) => ({
        day: move(origin, first + i), x: scroll + i * col, interval: 1,
      }));
    }
    // On compressed views an offscreen tick can label the left edge with a
    // date before the selection. Pin both ends and label the dates in between.
    const label = (rangeDays > 366 ? 84 : 46) * scale;
    const inset = label * 1.35;
    const ticks: Tick[] = [{ day: move(origin, first), x: scroll, interval: 1, align: "start" }];
    const gap = Math.ceil(label / col);
    const stride = [2, 3, 5, 7, 14].find((n) => n >= gap);
    const start = ticks[0].day;
    const months = Math.ceil(gap / 28);
    for (let i = 1; i < rangeDays; i++) {
      const index = stride ? i * stride : days(start, month(start, i * months));
      const x = (index + 0.5) * col;
      if (!Number.isFinite(x) || x > width - inset) break;
      if (x >= inset)
        ticks.push({ day: move(start, index), x: scroll + x, interval: 1, align: "middle" });
    }
    ticks.push({ day: move(start, rangeDays - 1), x: scroll + width, interval: 1, align: "end" });
    return ticks;
  }
  const minimum = (col >= 18 * scale ? 18 : col >= 4 * scale ? 38 : 78) * scale;
  const interval = Math.ceil(minimum / col);
  const firstIndex = Math.max(0, (Math.floor(scroll / (col * interval)) - 1) * interval);
  const count = Math.ceil(width / (col * interval)) + 3;
  return Array.from({ length: count }, (_, n) => {
    const index = firstIndex + n * interval;
    return { day: move(origin, index), x: index * col, interval };
  });
}
