import { describe, expect, it } from "vitest";
import type { ChartRow } from "./timeline";
import {
  axisDate,
  dailyView,
  dateAt,
  deadlineChange,
  headerTicks,
  projectSpan,
  projectView,
  rangeLength,
  timelinePresets,
  timelineWindow,
  timeScale,
} from "./timeline";
import { days, move } from "./dates";

const now = "2026-12-26";

describe("custom timeline window", () => {
  it("starts in daily zoom when opening, clearing or discarding an invalid range", () => {
    for (const range of [undefined, null, { first: "2026-12-20", last: "2026-12-01" }]) {
      expect(dailyView(range)).toEqual({ zoom: "day", target: "" });
    }
  });
  it("opens a selected month at its first day and lets the user fit it manually", () => {
    const range = timelinePresets(now).month;
    const nav = dailyView(range);
    expect(nav).toEqual({ zoom: "day", target: range.first, range });
    const length = rangeLength(range);
    const grid = timeScale(460, 1, nav.zoom, range, now, nav.target, length);
    expect(grid).toMatchObject({ origin: range.first, viewDays: 10, col: 46 });
    expect(timeScale(460, 1, "custom", range, now, nav.target, length).viewDays).toBe(length);
  });
  it("uses calendar weeks, months, quarters and years, including leap days", () => {
    expect(timelinePresets("2028-02-29")).toEqual({
      week: { first: "2028-02-28", last: "2028-03-05" },
      month: { first: "2028-02-01", last: "2028-02-29" },
      quarter: { first: "2028-01-01", last: "2028-03-31" },
      year: { first: "2028-01-01", last: "2028-12-31" },
    });
    expect(timelinePresets("2026-04-01").quarter).toEqual({
      first: "2026-04-01", last: "2026-06-30",
    });
    expect(timelinePresets("2026-09-30").quarter).toEqual({
      first: "2026-07-01", last: "2026-09-30",
    });
    expect(timelinePresets("2026-12-31").quarter).toEqual({
      first: "2026-10-01", last: "2026-12-31",
    });
  });
  it.each([1, 7, 31, 91, 366, 73049])(
    "keeps a %i-day selection and both end labels after changing widths and project spans",
    (length) => {
      const first = "2028-01-01";
      const last = move(first, length - 1);
      for (const width of [248, 483.75, 772, 1346.25]) {
        for (const span of [
          { first: now, last: now },
          { first: "2010-02-02", last: "2135-02-02" },
        ]) {
          const { origin, col, extent } = timeScale(width, 1.25, "custom", span, now, first, length);
          const x = days(origin, first) * col;
          const view = timelineWindow(origin, extent, width, col, x, length);
          expect([view.first, view.last]).toEqual([first, last]);
          expect(view.value * view.step).toBeCloseTo(x);
          expect(dateAt(origin, view.scroll, col)).toBe(first);
          const ticks = headerTicks(origin, view.scroll, width, col, 1.25, length);
          expect(ticks[0].day).toBe(first);
          expect(ticks[0].x).toBeCloseTo(x);
          expect(ticks[ticks.length - 1].day).toBe(last);
          expect(ticks.every((t) => t.day >= first && t.day <= last)).toBe(true);
          expect(ticks.length).toBeLessThan(65);
          const hit = (offset: number) => axisDate(origin, view.scroll, col, offset, width, view);
          expect(hit(0)).toBe(first);
          expect(hit(width - col / 2)).toBe(last);
          const moved = timelineWindow(origin, extent, width, col, (view.value + 1) * view.step, length);
          expect(origin).toBe(first);
          expect(extent).toBe(width);
          expect(moved).toEqual(view);
          expect(timelineWindow(origin, extent, width, col, -99999, length)).toEqual(view);
        }
      }
    },
  );
  it("snaps a native pan to a whole day and stops at the canvas edges", () => {
    const width = 513;
    const length = 31;
    const { origin, col, extent, viewDays } = timeScale(width, 1, "day", projectSpan([], now), now, now, length);
    const pan = (x: number) => timelineWindow(origin, extent, width, col, x, viewDays);
    expect(pan(12.4 * col).first).toBe(move(origin, 12));
    expect(pan(12.6 * col).first).toBe(move(origin, 13));
    expect(pan(-10).first).toBe(origin);
    expect(pan(extent).value).toBe(pan(extent).max);
    expect(pan(extent).scroll + width).toBeCloseTo(extent);
  });
  it.each(["day", "week", "fit"] as const)("keeps both bounds in %s despite distant tasks and zoom", (zoom) => {
    const span = { first: "2019-11-02", last: "2035-10-01" };
    const first = "2026-12-15";
    for (const length of [1, 7, 32, 92, 365, 73049]) {
      const last = move(first, length - 1);
      for (const width of [248, 513.25, 1032.5]) {
        const { origin, extent, col, viewDays } = timeScale(width, 1.15, zoom, span, now, first, length);
        const pan = (x: number) => timelineWindow(origin, extent, width, col, x, viewDays);
        expect(origin).toBe(first);
        expect(pan(-1e9).first).toBe(first);
        expect(pan(1e9).last).toBe(last);
        expect(pan(0).max).toBe(length - viewDays);
        expect(pan(1e9).scroll + width).toBeCloseTo(extent);
        for (const view of [pan(-1e9), pan(extent / 2), pan(1e9)]) {
          const ticks = headerTicks(origin, view.scroll, width, col, 1.15, viewDays);
          expect(ticks[0].day).toBe(view.first);
          expect(ticks[ticks.length - 1].day).toBe(view.last);
          expect(ticks.every((tick) => tick.day >= first && tick.day <= last)).toBe(true);
        }
      }
    }
  });
  it.each([
    ["2027-02-01", "2027-02-01", 1],
    ["2028-02-27", "2028-03-03", 6],
    ["2026-12-30", "2027-01-06", 8],
    ["1900-01-01", "2099-12-31", 73049],
  ] as const)("fits both endpoints %s through %s", (first, last, length) => {
    expect(rangeLength({ first, last })).toBe(length);
    const width = 620.75;
    const { origin, col, extent } = timeScale(
      width,
      1.35,
      "custom",
      { first: now, last: now },
      now,
      first,
      length,
    );
    const x = days(origin, first) * col;
    expect(col * length).toBeCloseTo(width);
    expect(dateAt(origin, x + col / 2, col)).toBe(first);
    expect(dateAt(origin, x + width - col / 2, col)).toBe(last);
    expect(x + width).toBe(extent);
    expect(headerTicks(origin, x, width, col, 1.35).length).toBeLessThan(40);
  });
  it("rejects incomplete, impossible and reversed windows", () => {
    for (const first of ["", "2027-02-29", "2027-04-01", "10000-01-01"]) {
      expect(rangeLength({ first, last: "2027-03-01" })).toBe(0);
    }
  });
});
const task = {
  id: "p",
  planStart: "2026-12-25",
  planEnd: "2027-01-02",
  dueDate: "2027-01-03",
  dueTime: "09:00",
  remindAt: "2027-01-03T08:30",
  advance: 30,
  repeatRule: "",
} as ChartRow;

describe("automatic project timeline", () => {
  const unscheduled = { ...task, planStart: null, planEnd: null, dueDate: null };
  it("fits the earliest plan through the last deadline, in any task order", () => {
    const rows = [
      { ...task, planEnd: "2027-02-05" },
      { ...unscheduled, dueDate: "2026-11-12" },
      { ...unscheduled, dueDate: "2027-02-03" },
      { ...unscheduled, planStart: "2026-12-01", completed: true },
    ];
    const range = { first: "2026-12-01", last: "2027-02-03" };
    for (const project of [rows, rows.slice().reverse()]) {
      const view = projectView(project, dailyView());
      expect(view).toEqual({ zoom: "fit", target: range.first, range });
      const length = rangeLength(view.range!);
      const grid = timeScale(460, 1, view.zoom, range, now, view.target, length);
      expect(grid).toMatchObject({ origin: range.first, viewDays: length, extent: 460 });
    }
  });
  it("uses the full step span from summaries or details and skips recurring anchors", () => {
    const recurring = { ...task, repeatRule: "weekly", dueDate: "2050-02-04" };
    const first = "2025-12-20", last = "2029-05-01";
    for (const row of [
      { ...recurring, stepStart: first, stepEnd: last },
      { ...recurring, steps: [{ planStart: first, planEnd: last }] } as ChartRow,
    ]) {
      expect(projectView([row], dailyView()).range).toEqual({ first, last });
    }
    for (const rows of [[], [unscheduled], [recurring]]) {
      expect(projectView(rows, dailyView())).toEqual({ zoom: "day", target: "" });
    }
  });
  it("falls back to available dates for partial and reversed schedules", () => {
    const first = "2026-10-03", last = "2027-02-12";
    const dates = (rows: ChartRow[]) => projectView(rows, dailyView()).range;
    expect(dates([{ ...unscheduled, planStart: first }])).toEqual({ first, last: first });
    expect(dates([{ ...unscheduled, planStart: first, planEnd: last }])).toEqual({ first, last });
    expect(dates([{ ...unscheduled, dueDate: last }, { ...unscheduled, dueDate: first }])).toEqual({ first, last });
    expect(dates([{ ...unscheduled, planStart: last, dueDate: first }])).toEqual({ first, last });
  });
  it("follows edits after zooming, preserves manual limits, and fits again after reset", () => {
    const saved = dailyView(timelinePresets(now).month);
    const rows = [{ ...task, dueDate: "2028-03-09" }];
    const zoomed = { zoom: "week", target: now } as const;
    expect(projectView([task], zoomed).range?.last).toBe(task.dueDate);
    expect(projectView(rows, zoomed)).toMatchObject({ ...zoomed, range: { last: rows[0].dueDate } });
    expect(projectView(rows, saved)).toBe(saved);
    expect(projectView(rows, dailyView())).toMatchObject({ zoom: "fit", range: { last: rows[0].dueDate } });
    expect(projectView(rows, dailyView({ first: "bad", last: now }))).toEqual(projectView(rows, dailyView()));
  });
});

describe("project timeline deadlines", () => {
  it("preserves the existing plan, time and relative reminder when moving a deadline", () => {
    expect(deadlineChange(task, "2027-08-12")).toEqual({ dueDate: "2027-08-12" });
  });
  it("removes only dependent alerts along with the deadline", () => {
    expect(deadlineChange(task, "")).toEqual({ dueDate: "", dueTime: "", advance: -1, remindAt: "" });
    expect(deadlineChange({ ...task, advance: -1 }, "")).toEqual({ dueDate: "", dueTime: "" });
  });
  it("never edits a parent through a step or sets a deadline on a recurring task", () => {
    for (const row of [
      { ...task, parent: "p" },
      { ...task, repeatRule: "daily" },
    ]) {
      expect(deadlineChange(row, "2027-02-02")).toBeUndefined();
      expect(deadlineChange(row, "")).toBeUndefined();
    }
  });
  it("excludes old recurring anchors and reminders without dropping separately planned steps", () => {
    const t = { ...task, repeatRule: "daily" };
    expect(projectSpan([t], now)).toEqual({ first: now, last: now });
    const step = { planStart: "2026-12-28", planEnd: "2026-12-30" };
    expect(projectSpan([{ ...t, steps: [step] } as ChartRow], now)).toEqual({
      first: step.planStart,
      last: step.planEnd,
    });
    expect(projectSpan([t, task], now)).toEqual({ first: task.planStart, last: task.dueDate });
  });
});

describe("right-click plan date for a new task", () => {
  const visible = { first: "2028-02-27", last: "2028-03-04" };
  it("leaves non-date space and scrollbar clicks unscheduled", () => {
    for (const offset of [-300, -1, 700, 710]) {
      expect(axisDate(now, 1234, 100, offset, 700, visible)).toBeUndefined();
    }
  });
  it("maps empty chart space and row cells after fractional scrolling", () => {
    const col = 62.5;
    const scroll = (days(now, visible.first) + 0.25) * col;
    const hit = (x: number) => axisDate(now, scroll, col, x, col * 6, visible);
    expect(hit(0)).toBe(visible.first);
    expect(hit(0.75 * col - 0.1)).toBe(visible.first);
    expect(hit(0.75 * col)).toBe("2028-02-28");
    expect(hit(2 * col)).toBe("2028-02-29");
    expect(hit(6 * col - 0.1)).toBe(visible.last);
  });
  it.each([1, 31, 36525])("maps a custom %i-day window including its edges", (length) => {
    const width = 581.75;
    const col = width / length;
    const range = { first: now, last: move(now, length - 1) };
    const origin = move(now, -180);
    const hit = (x: number) => axisDate(origin, 180 * col, col, x, width, range);
    expect(hit(0)).toBe(now);
    expect(hit(width - col / 2)).toBe(range.last);
    expect(hit(width / 2)).toBe(move(now, Math.floor(length / 2)));
  });
});

describe("scrollable timeline", () => {
  const span = { first: "1980-01-01", last: "2090-12-31" };
  it("keeps both ends of a long range even when the steps are folded", () => {
    const parent = { ...task, steps: [{ planStart: span.first, planEnd: span.last }] } as ChartRow;
    expect(projectSpan([parent], now)).toEqual(span);
    expect(projectSpan([], now)).toEqual({ first: now, last: now });
  });
  it.each(["day", "week", "fit"] as const)("maps date hits after scrolling in %s view", (zoom) => {
    const { origin, extent, col } = timeScale(700, 1.35, zoom, span, now, "");
    expect(origin < span.first).toBe(true);
    expect(dateAt(origin, extent - col, col) >= span.last).toBe(true);
    const x = days(origin, "2064-02-29") * col;
    expect(dateAt(origin, x + col / 2, col)).toBe("2064-02-29");
    expect(dateAt(origin, x - col / 2, col)).toBe("2064-02-28");
    const ticks = headerTicks(origin, x, 700, col, 1.35);
    expect(ticks.length).toBeLessThan(40);
    expect(ticks[0].x).toBeLessThanOrEqual(x);
    expect(ticks[ticks.length - 1].x).toBeGreaterThan(x + 700);
    if (zoom === "fit") expect((days(span.first, span.last) + 5) * col).toBeCloseTo(700);
  });
  it("can pan beyond existing dates in weekly increments", () => {
    const target = move(now, 7 * 180);
    const grid = timeScale(320, 1, "week", projectSpan([], now), now, target);
    const x = days(grid.origin, target) * grid.col;
    expect(x + 320).toBeLessThan(grid.extent);
    expect(dateAt(grid.origin, x + 1, grid.col)).toBe(target);
  });
});
