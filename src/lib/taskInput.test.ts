import { describe, expect, it } from "vitest";
import type { ListItem } from "../api";
import { parseInput, previewTaskInput } from "./dates";

// A Monday before all the reminders used below, with local calendar arithmetic.
const now = new Date(2027, 2, 15, 10);
const parse = (title: string) => parseInput(title, [], now);

describe("literal titles and reserved phrases", () => {
  it.each([
    "每两周一次复盘", "每2周周五开会", "每两周周五开会", "每月最后一个周五",
    "每隔两周的星期五开会", "每２周周五开会", "每月第二个星期一复盘", "每周一到周五练习",
    "每周一次复盘", "每星期三次练习", "每两周一次周五开会", "每星期一至星期五早8点提醒我练习",
    "每两周周五下午3点提醒我开会", "每月最后一个周五 １５：００提醒交报告",
    "3/4完成", "3/4 完成报告", "10/10满分报告", "提交3/4的报告", "３/４ 完成报告",
    "3/4开会", "3/4", "买 1-2 斤苹果", "第10点注意事项",
  ])("preserves %s in full with recognition enabled", title => {
    expect(parse(title)).toEqual({ title, patch: {}, tags: [] });
  });

  it("keeps a protected weekday apart from an independent, explicit date", () => {
    expect(parse("讨论每两周周五开会，明早８点提醒我")).toMatchObject({
      title: "讨论每两周周五开会", patch: { remindAt: "2027-03-16T08:00" },
    });
    expect(parse("明天讨论每月最后一个周五的安排")).toMatchObject({
      title: "讨论每月最后一个周五的安排", patch: { planStart: "2027-03-16" },
    });
  });

  it("keeps unrelated full-width text, emoji and exact project names", () => {
    const lists = [{ id: "a", name: "一期２" }, { id: "b", name: "一期2" }] as ListItem[];
    const input = "#一期２ !重要 明天１０：０５核对📊版本２：３";
    const result = parseInput(input, lists, now);
    expect(result.warning).toBeUndefined();
    expect(result).toMatchObject({
      title: "核对📊版本２：３", listId: "a",
      patch: { planStart: "2027-03-16", planFrom: "10:05", importance: 2 },
    });
    expect(previewTaskInput(input, lists, false)).toEqual({ title: input, patch: {}, tags: [] });
  });
});

describe("weekly recurrence takes priority over a weekday in the title", () => {
  it.each(["每周五", "每星期五", "每个星期五", "每礼拜五"])("keeps %s as the anchor", rule => {
    const r = parse(rule + "早上9点提醒我核对下周一的安排");
    expect(r.warning).toBeUndefined();
    expect(r).toMatchObject({
      title: "核对下周一的安排",
      patch: { repeatRule: "weekly", dueDate: "2027-03-19", remindAt: "2027-03-19T09:00" },
    });
  });
  it("keeps a relative reminder on the correct weekly occurrence", () => {
    const r = parse("每周五下午3点开会提前一刻钟提醒");
    expect(r.warning).toBeUndefined();
    expect(r).toMatchObject({
      title: "开会",
      patch: { repeatRule: "weekly", dueDate: "2027-03-19", remindAt: "2027-03-19T14:45", advance: -1 },
    });
  });
});

describe("explicit dates, clocks and midnight", () => {
  it.each([
    ["明天１０：０５开会", "2027-03-16", "10:05"],
    ["明天十点零五分开会", "2027-03-16", "10:05"],
    ["3/4 15:00开会", "2028-03-04", "15:00"],
    ["２０２７/４/５开会", "2027-04-05", ""],
    ["2027/3/4开会", "2027-03-04", ""],
    ["下下周一早8点开会", "2027-03-29", "08:00"],
    ["今晚24点开会", "2027-03-16", "00:00"],
    ["24点开会", "2027-03-16", "00:00"],
    ["明天２４：００开会", "2027-03-17", "00:00"],
    ["后天晚上十二点半开会", "2027-03-18", "00:30"],
  ])("reads %s", (input, day, clock) => {
    const r = parse(input);
    expect(r.warning).toBeUndefined();
    expect(r.title).toBe("开会");
    expect(r.patch).toEqual({ planStart: day, planEnd: day, planFrom: clock, planUntil: "" });
  });

  it.each([
    ["今晚24点", "2027-03-16", "00:00"],
    ["24:00", "2027-03-16", "00:00"],
    ["后天晚上十二点半", "2027-03-18", "00:30"],
    ["下下周一早8点", "2027-03-29", "08:00"],
    ["3/4 15:00", "2028-03-04", "15:00"],
  ])("only requests a title for %s, without keeping a stray period word", (input, day, clock) => {
    expect(parse(input)).toMatchObject({
      title: "", warning: "请填写任务名称", patch: { planStart: day, planFrom: clock },
    });
  });

  it("distinguishes the end of a day from its start even across a year boundary", () => {
    expect(parse("明天晚上12点睡觉")).toMatchObject({
      title: "睡觉", patch: { planStart: "2027-03-17", planFrom: "00:00" },
    });
    expect(parse("周五晚上24点前提交")).toMatchObject({
      title: "提交", patch: { dueDate: "2027-03-20", dueTime: "00:00" },
    });
    expect(parse("3/4截止").patch).toEqual({ dueDate: "2028-03-04", dueTime: "" });
    expect(parseInput("今晚23:00到24:00值班", [], new Date(2027, 11, 31, 20))).toMatchObject({
      title: "值班",
      patch: { planStart: "2027-12-31", planEnd: "2028-01-01", planFrom: "23:00", planUntil: "00:00" },
    });
  });

  it.each(["今晚24点半值班", "周五晚上24:01前提交", "明天２５：００开会"])("rejects %s", input => {
    expect(parse(input).warning).toBe("请检查时间范围");
  });
});

describe("complete advance reminder phrases take precedence", () => {
  it.each([
    ["明天下午3点开会提前一刻钟提醒", "14:45"],
    ["明天下午3点开会，提前15分钟提醒我", "14:45"],
    ["明天下午3点开会提前半小时提醒", "14:30"],
    ["明天１５：００开会，提前 １５ 分钟提醒我", "14:45"],
  ])("reads %s as a planned meeting with a separate alarm", (input, time) => {
    const r = parse(input);
    expect(r.title).toBe("开会");
    expect(r.warning).toBeUndefined();
    expect(r.patch).toEqual({
      planStart: "2027-03-16", planEnd: "2027-03-16", planFrom: "15:00", planUntil: "",
      advance: -1, remindAt: "2027-03-16T" + time,
    });
  });

  it("supports relative alerts at the day boundary", () => {
    expect(parse("周五晚上24点前提交，提前一刻钟提醒我")).toMatchObject({
      title: "提交",
      patch: { dueDate: "2027-03-20", dueTime: "00:00", advance: 15, remindAt: "2027-03-19T23:45" },
    });
  });
});
