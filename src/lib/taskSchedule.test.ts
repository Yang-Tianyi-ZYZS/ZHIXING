import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DateFields, RepeatFields } from "../TaskScheduleFields";
import { TaskCalendar } from "../TaskCalendar";
import { parseInput } from "./dates";
import { nextRepeatDate } from "./recurrence";
import { changeDeadline, changePlanStart, planError, repeatSettings, oncePatch, orderedRange, recurringPatch } from "./taskSchedule";

const friday = new Date("2027-01-29T15:00:00");

it("uses Chinese holidays only for the explicit adjusted workday schedule", () => {
  const first = (date: string, rule = "workdays-cn") =>
    nextRepeatDate({ now: new Date(date + "T08:00"), rule });
  expect(first("2026-02-14")).toBe("2026-02-14");
  expect(first("2026-02-15")).toBe("2026-02-24");
  expect(first("2026-02-14", "weekdays")).toBe("2026-02-16");
  expect(first("2027-02-05")).toBe("2027-02-14");
  expect(first("2028-01-08")).toBe("2028-01-10");
  expect(parseInput("每个中国工作日九点开会", [], new Date("2026-02-15T08:00")).patch)
    .toEqual({});
});

describe("task editor dates", () => {
  it("sorts reverse drags and handles ranges spanning two years", () => {
    expect(orderedRange("2028-01-02", "2027-12-29")).toEqual({
      planStart: "2027-12-29", planEnd: "2028-01-02",
    });
  });

  it("updates single days, keeps the end of a longer plan, and clears only the plan", () => {
    const t = { planStart: "2028-02-28", planEnd: "2028-02-28", dueDate: "2028-04-01", planFrom: "10:00" };
    expect(changePlanStart(t, "2028-02-27")).toEqual({ planStart: "2028-02-27", planEnd: "2028-02-27" });
    expect(changePlanStart({ ...t, planEnd: "2028-03-02" }, "2028-02-29")).toEqual({
      planStart: "2028-02-29", planEnd: "2028-03-02",
    });
    expect(changePlanStart(t, "")).toEqual({ planStart: "", planEnd: "", planFrom: "", planUntil: "" });
  });

  it("moves the deadline independently and clears only dependent reminders", () => {
    const t = { planStart: "2028-01-01", dueDate: "2028-01-04", dueTime: "09:00",
      advance: 15, remindAt: "2028-01-04T08:45" };
    expect(changeDeadline(t, "2028-01-05")).toEqual({ dueDate: "2028-01-05" });
    expect(changeDeadline(t, t.dueDate, "")).toEqual({ dueDate: t.dueDate, dueTime: "", advance: -1, remindAt: "" });
    expect(changeDeadline(t, "")).toEqual({ dueDate: "", dueTime: "", advance: -1, remindAt: "" });
    expect(changeDeadline({ ...t, advance: -1 }, "")).toEqual({ dueDate: "", dueTime: "" });
  });

  it("allows overnight plans without accepting a reversed same-day interval", () => {
    const t = { planStart: "2028-01-01", planFrom: "23:00", planUntil: "06:00" };
    expect(planError(t)).toBeTruthy();
    expect(planError({ ...t, planEnd: "2028-01-02" })).toBe("");
    expect(planError({ ...t, planEnd: "2027-12-31" })).toBeTruthy();
  });

  it("exposes plan and deadline inputs without an extra click", () => {
    const html = renderToStaticMarkup(createElement(DateFields, {
      task: { planStart: "2028-02-27", planEnd: "2028-02-29", dueDate: "2028-03-01" }, change: () => {},
    }));
    expect(html.match(/type="date"/g)).toHaveLength(3);
    expect(html.match(/type="time"/g)).toHaveLength(3);
    expect(html).toContain('value="2028-02-29"');
    expect(html).toContain('value="2028-03-01"');
    expect(html).toContain("清除截止日期");
  });

  it("displays a deadline, a selected range and a solar term on the same calendar", () => {
    const html = renderToStaticMarkup(createElement(TaskCalendar, {
      task: { planStart: "2026-12-20", planEnd: "2026-12-23", dueDate: "2026-12-22" },
      change: () => {},
    }));
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(4);
    expect(html.match(/class="[^"]*tc-due/g)).toHaveLength(1);
    expect(html).toMatch(/data-day="2026-12-22"[^>]+冬至[^>]+截止日期[^>]+tc-due/);
    expect(html).toContain("左键选一天");
    expect(html).toContain("右键设置截止日期");
  });

  it("does not turn a plan or a deadline into a reminder", () => {
    const original = { planStart: "2028-04-07", planFrom: "09:30", planEnd: "2028-04-09",
      dueDate: "2028-04-10", dueTime: "16:30" };
    expect(recurringPatch(original, { now: friday })).toEqual({
      repeatRule: "daily", dueDate: "2027-01-29", dueTime: "", remindAt: "", advance: -1,
      planStart: "", planEnd: "", planFrom: "", planUntil: "",
    });
    expect(original.planEnd).toBe("2028-04-09");
  });

  it("reads older series without changing them and keeps only real reminder times", () => {
    const old = Object.freeze({ repeatRule: "weekly", dueDate: "2027-01-28", dueTime: "11:00",
      remindAt: "2027-01-28T10:30", advance: 30 });
    expect(repeatSettings(old)).toMatchObject({ weekday: 4, reminder: "10:30" });
    expect(recurringPatch(old, { now: friday, weekday: 0 })).toMatchObject({
      dueDate: "2027-01-31", dueTime: "", remindAt: "2027-01-31T10:30", advance: -1,
    });
    expect(recurringPatch(old, { now: friday, reminder: "" })).toMatchObject({
      dueDate: "2027-02-04", dueTime: "", remindAt: "", advance: -1,
    });
    expect(repeatSettings({ repeatRule: "weekly", remindAt: "2027-01-30T16:45" }))
      .toMatchObject({ weekday: 6, reminder: "16:45" });
    expect(repeatSettings({ repeatRule: "weekly", planStart: "2027-01-31", planFrom: "16:00" }))
      .toMatchObject({ weekday: 0, reminder: "" });
  });

  it("moves elapsed reminders forward to the next matching local day", () => {
    expect(nextRepeatDate({ now: friday, rule: "daily", reminder: "15:01" })).toBe("2027-01-29");
    expect(nextRepeatDate({ now: friday, rule: "daily", reminder: "15:00" })).toBe("2027-01-30");
    expect(nextRepeatDate({ now: friday, rule: "weekdays", reminder: "11:00" })).toBe("2027-02-01");
    expect(nextRepeatDate({ now: friday, rule: "weekly", weekday: 5, reminder: "09:30" })).toBe("2027-02-05");
    expect(nextRepeatDate({ now: friday, rule: "weekly", weekday: 5 })).toBe("2027-01-29");
    expect(nextRepeatDate({ now: new Date("2027-01-30T12:00"), rule: "weekdays" })).toBe("2027-02-01");
    expect(nextRepeatDate({ now: new Date("2027-01-31T12:00"), rule: "weekdays" })).toBe("2027-02-01");
  });

  it("uses the last day of a short month without losing the original 31st", () => {
    const now = new Date("2028-01-31T10:00");
    const item = recurringPatch({}, { now, rule: "monthly", monthDay: 31, reminder: "09:00" });
    expect(item).toMatchObject({
      repeatRule: "monthly:31", dueDate: "2028-02-29", remindAt: "2028-02-29T09:00",
    });
    expect(recurringPatch(item, { now: new Date("2028-02-29T11:00") }).remindAt).toBe("2028-03-31T09:00");
    expect(recurringPatch(item, { now, monthDay: 16 }).remindAt).toBe("2028-02-16T09:00");
    expect(nextRepeatDate({ now: new Date("2027-02-05T10:00"), rule: "monthly:31" })).toBe("2027-02-28");
    expect(nextRepeatDate({ now: new Date("2027-12-30T10:00"), rule: "monthly:1" })).toBe("2028-01-01");
  });

  it("keeps parsed cadence when changing the reminder and drops anchors on conversion", () => {
    const { patch } = parseInput("每周二上午十点练习书法", [], friday);
    const edited = recurringPatch(patch, { now: friday, reminder: "07:15" });
    expect(edited).toMatchObject({
      repeatRule: "weekly", dueDate: "2027-02-02", dueTime: "", remindAt: "2027-02-02T07:15",
    });
    expect({ ...edited, ...oncePatch() }).toEqual({
      planStart: "", planEnd: "", planFrom: "", planUntil: "", advance: -1,
      dueDate: "", dueTime: "", repeatRule: "", remindAt: "",
    });
  });

  it.each(["daily", "weekdays", "weekly", "monthly:31"])("renders %s without calendar or deadline fields", (repeatRule) => {
    const html = renderToStaticMarkup(createElement(RepeatFields, {
      task: { repeatRule, dueDate: "2027-02-28", dueTime: "09:30", remindAt: "2027-02-28T09:15" },
      change: () => {},
    }));
    expect(html).not.toMatch(/type="date|2027-02-28|09:30|执行日|执行时刻|提前|截止/);
    expect(html.match(/type="time"/g)).toHaveLength(1);
    expect(html).toContain("09:15");
    if (repeatRule === "weekly") expect(html.match(/aria-label="星期/g)).toHaveLength(7);
    if (repeatRule === "monthly:31") expect(html.match(/<option/g)).toHaveLength(31);
  });
});
