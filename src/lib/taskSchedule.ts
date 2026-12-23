import type { TaskDetail, TaskPatch } from "../api";
import { date, iso } from "./dates";
import { nextRepeatDate, type RepeatOptions } from "./recurrence";

export type Schedule = Partial<Pick<TaskDetail,
  "planStart" | "planEnd" | "planFrom" | "planUntil" | "dueDate" |
  "dueTime" | "repeatRule" | "remindAt" | "advance"
>>;

export function orderedRange(a: string, b: string) {
  return a <= b ? { planStart: a, planEnd: b } : { planStart: b, planEnd: a };
}

export function changePlanStart(t: Schedule, day: string): TaskPatch {
  if (!day) return { planStart: "", planEnd: "", planFrom: "", planUntil: "" };
  // Moving a single day keeps it a single day. Preserve the far end of
  // a multi-day plan when the new start is still within its bounds.
  const end = t.planEnd && t.planEnd !== t.planStart && t.planEnd > day ? t.planEnd : day;
  return { planStart: day, planEnd: end };
}

export function changeDeadline(t: Schedule, day: string, hour?: string): TaskPatch {
  // Moving a deadline only changes the date. The stored time and any
  // relative reminder follow it. A fixed reminder is independent.
  if (day && hour === undefined) return { dueDate: day };
  const dueTime = day ? hour || "" : "";
  const clearReminder = !dueTime && (t.advance ?? -1) >= 0;
  return { dueDate: day, dueTime, ...(clearReminder ? { advance: -1, remindAt: "" } : {}) };
}

export function planError(t: Schedule) {
  const start = t.planStart;
  const end = t.planEnd || start;
  if (start && end && end < start) return "请检查日期范围";
  if (t.planUntil && (!t.planFrom || (start === end && t.planFrom >= t.planUntil))) {
    return "请检查时间范围";
  }
  return "";
}

// A legacy occurrence can have a plan or just a reminder. Read its cadence
// without writing it back until the user edits the recurrence itself.
export function repeatSettings(t: Schedule, now = new Date()) {
  const rule = t.repeatRule || "daily";
  const anchor = (t.repeatRule && (t.dueDate || t.planStart || t.remindAt?.slice(0, 10))) || iso(now);
  return {
    rule,
    weekday: date(anchor).getDay(),
    monthDay: Number(rule.split(":")[1]) || Number(anchor.slice(8)),
    reminder: t.remindAt?.slice(11, 16) || "",
  };
}

export function recurringPatch(t: Schedule, update: Partial<RepeatOptions> = {}): TaskPatch {
  const now = update.now ?? new Date();
  const current = repeatSettings(t, now);
  const rule = update.rule || current.rule;
  const weekday = update.weekday ?? current.weekday;
  const monthDay = update.monthDay ?? (Number(rule.split(":")[1]) || current.monthDay);
  const reminder = update.reminder ?? current.reminder;
  const day = nextRepeatDate({ rule, weekday, monthDay, reminder, now });
  return {
    repeatRule: rule === "monthly" || rule.startsWith("monthly:") ? "monthly:" + monthDay : rule,
    dueDate: day,
    dueTime: "",
    planStart: "",
    planEnd: "",
    planFrom: "",
    planUntil: "",
    advance: -1,
    remindAt: reminder ? day + "T" + reminder : "",
  };
}

export function oncePatch(): TaskPatch {
  return {
    repeatRule: "",
    planStart: "",
    planEnd: "",
    planFrom: "",
    planUntil: "",
    dueDate: "",
    dueTime: "",
    remindAt: "",
    advance: -1,
  };
}
