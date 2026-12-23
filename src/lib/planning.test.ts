import { describe, it, expect } from "vitest";
import {
  parseInput, previewTaskInput, days, mean, move, overdue, scheduled, occurs, repeatLabel, compareDeadline, deadlineDate,
} from "./dates";
import { eventsForWeek } from "../Calendar";
import { reschedule } from "../Gantt";
import type { ListItem, TaskRow } from "../api";

const parse = (s: string) =>
  parseInput(s, [{ id: "project", name: "春季发布" } as ListItem], new Date(2027, 2, 15, 10, 0));

describe("任务输入自动识别开关", () => {
  const lists = [{ id: "project", name: "春季发布" } as ListItem];
  it.each([
    "3/4完成", "3/4  完成报告", "10/10满分报告", "每两周一次复盘", "每周五下午四点提醒我写周报",
    "#春季发布 !重要 明天下午3点开会，提前15分钟提醒我", "#未建项目 今晚24点", "明天三点开会", "2月30日",
  ])("keeps %s literal without inferred fields or warnings when disabled", (title) => {
    expect(previewTaskInput("  " + title + "  ", lists, false)).toEqual({ title, patch: {}, tags: [] });
  });
  it("resumes recognition, including AM/PM choices, when re-enabled", () => {
    const input = "#春季发布 !重要 明天三点开会";
    expect(previewTaskInput(input, lists, true).ambiguous).toBe(true);
    expect(previewTaskInput(input, lists, false, 12)).toEqual({ title: input, patch: {}, tags: [] });
    expect(previewTaskInput(input, lists, true, 12)).toMatchObject({
      title: "开会", listId: "project", patch: { importance: 2, planFrom: "15:00" },
    });
  });
});

describe("离线中文输入", () => {
  it("N01 separates deadline and relative alert", () =>
    expect(parse("周五下午三点前交方案，提前半小时提醒我")).toMatchObject({
      title: "交方案",
      patch: { dueDate: "2027-03-19", dueTime: "15:00", advance: 30, remindAt: "2027-03-19T14:30" },
    }));
  it("N02 alert only", () =>
    expect(parse("明天下午三点提醒我取快递").patch).toEqual({ remindAt: "2027-03-16T15:00" }));
  it("N03 time range", () =>
    expect(parse("下周一上午9点到11点复盘")).toMatchObject({
      title: "复盘",
      patch: { planStart: "2027-03-22", planFrom: "09:00", planUntil: "11:00" },
    }));
  it("N04 day only", () => expect(parse("后天买打印纸").patch.planStart).toBe("2027-03-17"));
  it("N05 in twenty minutes", () =>
    expect(parse("20分钟后提醒我关烤箱")).toMatchObject({
      title: "关烤箱",
      patch: { remindAt: "2027-03-15T10:20" },
    }));
  it("N06 weekly", () =>
    expect(parse("每周五下午四点提醒我写周报")).toMatchObject({
      title: "写周报",
      patch: { repeatRule: "weekly", remindAt: "2027-03-19T16:00" },
    }));
  it("N07 end of month", () =>
    expect(parse("每月31日对账")).toMatchObject({
      title: "对账",
      patch: { repeatRule: "monthly:31", dueDate: "2027-03-31" },
    }));
  it("uses a recurring clock as a reminder without adding a deadline time", () => {
    const r = parse("每天上午十一点练琴，提前十分钟提醒我");
    expect(r.patch).toMatchObject({ repeatRule: "daily", dueTime: "", advance: -1, remindAt: "2027-03-15T10:50" });
    expect(r.patch).not.toHaveProperty("planStart");
    expect(r.tags.join("")).toContain("10:50");
    expect(r.tags.join("")).not.toMatch(/执行|截止|计划/);
    expect(overdue(r.patch as TaskRow, new Date(2027, 2, 15, 18))).toBe(false);
  });
  it("rolls a past reminder to the next matching weekday", () => {
    const r = parse("每周一早上九点喝水");
    expect(r.patch.remindAt).toBe("2027-03-22T09:00");
    expect(repeatLabel(r.patch)).toBe("每周一");
    expect(r.patch.inToday).toBeUndefined();
  });
  it("includes the current occurrence in planned tasks without creating a calendar alarm", () => {
    const t = parse("每月31号对账").patch as TaskRow;
    expect(t.remindAt).toBeUndefined();
    expect(repeatLabel(t)).toBe("每月31日");
    expect(scheduled(t)).toBe(true);
    expect(occurs(t,"2027-03-31")).toBe(false);
  });
  it("shows only an explicit alert for legacy recurring tasks in calendar views", () => {
    const task = {planStart:"2027-03-15",dueDate:"2027-03-16",dueTime:"09:00",repeatRule:"daily"} as TaskRow;
    expect(eventsForWeek([task],"2027-03-15")).toEqual([]);
    task.remindAt = "2027-03-17T09:30";
    expect(eventsForWeek([task],"2027-03-15")).toMatchObject([{kind:"alert",col:2}]);
    expect(occurs(task,"2027-03-15")).toBe(false);
    expect(occurs(task,"2027-03-17")).toBe(true);
  });
  it("rejects mixed recurrence and date ranges", () => {
    expect(parse("每天上午九点到十点读书").warning).toBeTruthy();
    expect(parse("每天复盘，周五截止").warning).toBeTruthy();
  });
  it("N08 today", () => expect(parse("今天买菜").patch.inToday).toBe(true));
  it("N09 list and star", () =>
    expect(parse("#春季发布 !重要 校对报价单")).toMatchObject({
      title: "校对报价单",
      listId: "project",
      patch: { importance: 2 },
    }));
  it("N10 ambiguous", () => expect(parse("明天三点开会").ambiguous).toBe(true));
  it.each([
    "今天上午八点提醒我交单",
    "2月30日交材料",
    "提前十分钟提醒我带伞",
    "明天上午十点开会，周五下午三点前交报告",
  ])("asks before saving %s", (text) => expect(parse(text).warning).toBeTruthy());
  it("N13 preserve plain text", () => expect(parse("买3盒2B铅笔和一根Type-C线").tags).toHaveLength(0));
  it("N16 independent reminder", () =>
    expect(parse("周五下午三点前交方案，明天上午九点提醒我")).toMatchObject({
      title: "交方案",
      patch: { dueDate: "2027-03-19", dueTime: "15:00", remindAt: "2027-03-16T09:00" },
    }));
});
describe("快速新建的数字与日期边界", () => {
  it.each(["一", "二", "三", "四", "五", "六", "七", "八", "九"])("reads zero-prefixed minutes 零%s", (digit) => {
    const r = parse("明天十点零" + digit + "分开会");
    expect(r.warning).toBeUndefined();
    expect(r.title).toBe("开会");
    expect(r.patch.planFrom).toBe("10:0" + "零一二三四五六七八九".indexOf(digit));
  });
  it("keeps Chinese tens and the zero minutes of both interval endpoints", () => {
    expect(parse("明天上午十点零五分到十一点〇八分开会").patch)
      .toMatchObject({ planFrom: "10:05", planUntil: "11:08" });
    expect(parse("明天下午两点三十五分提醒我出发").patch.remindAt).toBe("2027-03-16T14:35");
    expect(parse("明天十点六十分开会").warning).toBeTruthy();
  });
  it.each([
    "提交3/4的报告", "购买1-2斤苹果", "购买 1-2 kg 苹果", "准备 3/4 杯水",
    "第10点注意事项", "第十点注意事项", "参照第10点前的说明", "核对型号 A1-2B",
  ])("leaves quantities and ordinal labels in %s intact", (title) => {
    const r = parse(title);
    expect(r).toMatchObject({ title, tags: [] });
    expect(r.patch).toEqual({});
    expect(r.warning).toBeUndefined();
  });
  it("skips an ordinal even with a real date or another clock in the same title", () => {
    expect(parse("明天第10点注意事项")).toMatchObject({
      title: "第10点注意事项", patch: { planStart: "2027-03-16", planFrom: "" },
    });
    expect(parse("明天第10点注意事项 10点提醒我")).toMatchObject({
      title: "第10点注意事项", patch: { remindAt: "2027-03-16T10:00" },
    });
    expect(parse("提交3/4的报告，明天15:00提醒我")).toMatchObject({
      title: "提交3/4的报告", patch: { remindAt: "2027-03-16T15:00" },
    });
  });
  it.each([
    ["2027-04-05提交报告", "2027-04-05"], ["提交2027/04/05的报告", "2027-04-05"],
    ["4月5日买1-2斤苹果", "2027-04-05"], ["3/4 15:00开会", "2028-03-04"],
    ["4-5复盘", "2027-04-05"], ["排期 4/5 15:00", "2027-04-05"],
    ["会议4/5下午3点", "2027-04-05"], ["4/5日提交材料", "2027-04-05"],
  ])("keeps explicit dates in %s", (input, date) => {
    const r = parse(input);
    expect(r.warning).toBeUndefined();
    expect(r.patch.planStart).toBe(date);
  });
  it("keeps clock ranges separate from hyphenated dates", () => {
    expect(parse("09:30-11:00写报告").patch).toMatchObject({
      planStart: "2027-03-15", planFrom: "09:30", planUntil: "11:00",
    });
  });
});
describe("午夜和提前提醒", () => {
  it.each(["今晚十二点", "晚上12点", "晚上0点", "今晚零点", "晚上12:00", "明天0点", "明天凌晨十二点"])(
    "interprets %s as midnight on the right civil day", (when) => {
      const r = parse(when + "提醒我检查");
      expect(r.warning).toBeUndefined();
      expect(r).toMatchObject({ title: "检查", patch: { remindAt: "2027-03-16T00:00" } });
    },
  );
  it("distinguishes noon, the end of tomorrow night, and midnight at a year boundary", () => {
    expect(parse("明天中午12点开会").patch.planFrom).toBe("12:00");
    expect(parse("明晚十二点零五分前交单").patch).toMatchObject({ dueDate: "2027-03-17", dueTime: "00:05" });
    const r = parseInput("今晚12点提醒我跨年", [], new Date(2027, 11, 31, 23, 40));
    expect(r.patch.remindAt).toBe("2028-01-01T00:00");
    expect(r.warning).toBeUndefined();
  });
  it("allows an explicit evening-to-midnight interval but rejects a backwards clock range", () => {
    expect(parse("明天晚上11点到12点值班").patch).toMatchObject({
      planStart: "2027-03-16", planEnd: "2027-03-17", planFrom: "23:00", planUntil: "00:00",
    });
    expect(parse("明天11:00-09:00值班").warning).toBeTruthy();
  });
  it("saves an advance alert for a planned start as a fixed reminder without inventing a deadline", () => {
    const r = parse("明天下午3点开会，提前15分钟提醒我");
    expect(r.warning).toBeUndefined();
    expect(r.title).toBe("开会");
    expect(r.patch).toEqual({
      planStart: "2027-03-16", planEnd: "2027-03-16", planFrom: "15:00", planUntil: "",
      advance: -1, remindAt: "2027-03-16T14:45",
    });
    expect(r.tags.join(" ")).toContain("14:45");
  });
  it("supports a preceding-day reminder and prefers a timed deadline when both are given", () => {
    expect(parse("明天零点零五分开会，提前 15 分钟提醒我").patch)
      .toMatchObject({ advance: -1, remindAt: "2027-03-15T23:50", planFrom: "00:05" });
    expect(parse("明天上午9点开会，周五下午3点截止，提前半小时提醒我").patch)
      .toMatchObject({ advance: 30, remindAt: "2027-03-19T14:30", planFrom: "09:00", dueTime: "15:00" });
  });
  it.each([
    "明天开会，提前15分钟提醒我", "今天10点开会，提前15分钟提醒我",
    "明天10点开会，明天9点提醒我，提前半小时提醒我", "明天10点开会，提前半分钟提醒我",
  ])("asks for clarification before persisting %s", (input) => expect(parse(input).warning).toBeTruthy());
});

describe("explicit deadlines and recurring anchors", () => {
  const now = new Date(2027, 2, 15, 10, 0, 1);
  const row = (dueDate: string | null, dueTime: string | null = null, repeatRule = "") =>
    ({ dueDate, dueTime, repeatRule, completed: false }) as TaskRow;
  it("orders times, date-only deadlines, later days and unscheduled tasks in that order", () => {
    const ordered = [
      row("2027-01-01", null, "daily"), row("2027-03-15", "08:30"), row("2027-03-15", "15:00", "weekly"),
      row("2027-03-15", "23:59"), row("2027-03-15"), row("2027-03-16", "00:00"),
      row(null),
    ];
    expect([ordered[5], ...ordered.slice(0, 5).reverse(), ordered[6]].sort(compareDeadline)).toEqual(ordered);
    expect(compareDeadline(row(null), row(null))).toBe(0);
  });
  it("treats the recurrence date as due through the end of that day, independent of reminders", () => {
    const anchor = row("2027-02-01", null, "weekly");
    expect(deadlineDate(anchor)).toBe("2027-02-01");
    expect(overdue(anchor, now)).toBe(true);
    expect(overdue({ ...anchor, remindAt: "2027-02-01T12:30" }, new Date(2027, 1, 1, 23, 59, 59))).toBe(false);
    expect(overdue(anchor, new Date(2027, 1, 2, 0, 0))).toBe(true);
    expect(overdue({ ...row(null), remindAt: "2027-02-01T12:30" }, now)).toBe(false);
    expect(scheduled(anchor)).toBe(true);
  });
  it("respects real recurring deadlines, completion and end-of-day semantics", () => {
    const due = row("2027-03-15", "10:00", "weekly");
    expect(scheduled(due)).toBe(true);
    expect(overdue(due, now)).toBe(true);
    expect(overdue({ ...due, completed: true }, now)).toBe(false);
    expect(overdue(row("2027-03-15", "10:01", "weekly"), now)).toBe(false);
    expect(overdue(row("2027-03-15"), new Date(2027, 2, 15, 23, 59, 59))).toBe(false);
    expect(overdue(row("2027-03-15"), new Date(2027, 2, 16, 0, 0))).toBe(true);
  });
});
describe("calendar and timeline", () => {
  const t = { planStart: "2027-01-30", planEnd: "2027-02-02", dueDate: "2027-02-02", id: "a" } as TaskRow;
  it("counts calendar days across DST", () => expect(days("2027-03-13", move("2027-03-13", 5))).toBe(5));
  it("splits across weeks, coalesces same day deadline", () => {
    expect(eventsForWeek([t], "2027-01-25")).toMatchObject([{ span: 2, col: 5 }]);
    expect(eventsForWeek([t], "2027-02-01")).toMatchObject([{ span: 2, col: 0 }]);
  });
  it("keeps project denominator", () =>
    expect(mean([100, 60, 30, 0].map((progress) => ({ progress }) as TaskRow))).toBe(48));
  it("does not drag deadline with planned range", () =>
    expect(reschedule(t, "move", 2, "")).toEqual({ planStart: "2027-02-01", planEnd: "2027-02-04" }));
  it("does not allow a negative duration", () =>
    expect(reschedule(t, "start", 9, "")).toEqual({ planStart: t.planEnd }));
  it("moves the deadline independently", () =>
    expect(reschedule(t, "due", -1, "")).toEqual({ dueDate: "2027-02-01" }));
});
