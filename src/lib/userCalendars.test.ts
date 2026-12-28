import { describe, expect, it } from "vitest";
import { move } from "./dates";
import { calendarMark, defaultCalendars } from "./holidays";
import { lunarDay, lunarEnd, lunarStart } from "./lunarCalendar";
import {
  calendarIndex, dayInfo, eventKey, previewImport, validEvent,
  type LocalEvent, type UserCalendar,
} from "./userCalendars";

const customOnly = { cn: false, jp: false, festival: false, term: false, us: false, fr: false };
const festivalsOnly = { ...customOnly, festival: true };

function event(date: string, name: string, repeat: LocalEvent["repeat"] = "none",
  kind: LocalEvent["kind"] = "event"): LocalEvent {
  return { id: date + name, date, name, repeat, kind };
}
function calendar(id: string, events: LocalEvent[], visible = true): UserCalendar {
  return { id, name: id + "日历", color: "#3661d6", visible, events };
}

describe("offline lunar calendar", () => {
  it("includes both civil date boundaries, and never extrapolates past them", () => {
    expect(lunarStart).toBe("1901-02-19");
    expect(lunarEnd).toBe("2101-01-28");
    expect(lunarDay(lunarStart)).toEqual({ month: 1, day: 1, leap: false, key: "1-1" });
    expect(lunarDay(lunarEnd)).toEqual({ month: 12, day: 29, leap: false, key: "12-29" });
    for (const day of ["1901-02-18", "2101-01-29", "2027-02-29", "2026-04-31", "not a date"]) {
      expect(lunarDay(day)).toBeUndefined();
      expect(validEvent(event(day, "生日", "lunar"))).toBe(false);
    }
    for (const day of [lunarStart, lunarEnd]) expect(validEvent(event(day, "生日", "lunar"))).toBe(true);
    expect(validEvent(event("2101-01-29", "生日", "yearly"))).toBe(true);
  });
  it("maps 2027-02-06 to regular lunar New Year's Day", () => {
    expect(lunarDay("2027-02-06")).toEqual({ month: 1, day: 1, leap: false, key: "1-1" });
    expect(lunarDay("2027-02-05")?.month).toBe(12);
    expect(lunarDay("2027-02-07")?.key).toBe("1-2");
  });

  // The bundled holiday almanac is separate from the lunar month-length table.
  it.each(Array.from({ length: 11 }, (_, i) => i + 2025))(
    "agrees with all three bundled lunar festivals in %i", (year) => {
      const names = new Map([["1-1", "春节"], ["5-5", "端午节"], ["8-15", "中秋节"]]);
      const expectedNames = Array.from(names.values());
      const found: string[] = [];
      for (let date = year + "-01-01"; date <= year + "-12-31"; date = move(date, 1)) {
        const lunar = lunarDay(date);
        const expected = names.get(lunar!.key);
        const title = calendarMark(date, festivalsOnly)?.title ?? "";
        const festival = expectedNames.find((name) => title.includes(name));
        if (!expected && !festival) continue;
        expect(festival, date).toBe(expected);
        found.push(festival!);
      }
      expect(found).toEqual(expectedNames);
    },
  );

  it("retains both occasions when Mid-Autumn Festival coincides with National Day", () => {
    const title = calendarMark("2031-10-01", festivalsOnly)?.title;
    expect(title).toContain("国庆节");
    expect(title).toContain("中秋节");
  });

  it("distinguishes regular and intercalary sixth months, including the transition back to month seven", () => {
    expect(lunarDay("2025-06-25")?.key).toBe("6-1");
    expect(lunarDay("2025-07-24")?.key).toBe("6-30");
    expect(lunarDay("2025-07-25")).toEqual({ month: 6, day: 1, leap: true, key: "L6-1" });
    expect(lunarDay("2025-08-22")?.key).toBe("L6-29");
    expect(lunarDay("2025-08-23")?.key).toBe("7-1");
    const lookup = calendarIndex([calendar("家庭", [
      event("2025-06-25", "六月", "lunar"),
      event("2025-07-25", "闰六月", "lunar"),
    ])]);
    const names = (day: string) => lookup(day).map((hit) => hit.event.name);
    expect(names("2025-07-25")).toEqual(["闰六月"]);
    expect(names("2026-07-14")).toEqual(["六月"]);
    expect(names("2036-06-24")).toEqual(["六月"]);
    expect(names("2036-07-23")).toEqual(["闰六月"]);
  });
});

describe("personal calendar display", () => {
  it("honors the anchor date for one-off, Gregorian and lunar recurrences", () => {
    const entries = [
      event("2027-02-06", "聚餐"),
      event("2027-02-06", "公历生日", "yearly"),
      event("2027-02-06", "农历生日", "lunar"),
    ];
    const lookup = calendarIndex([calendar("家庭", entries)]);
    expect(lookup("2026-02-06")).toEqual([]);
    expect(lookup("2026-02-17")).toEqual([]);
    expect(lookup("2027-02-06").map((hit) => hit.event)).toEqual(entries);
    expect(lookup("2028-02-06").map((hit) => hit.event)).toEqual([entries[1]]);
    expect(lookup("2028-01-26").map((hit) => hit.event)).toEqual([entries[2]]);
    expect(lookup("2102-02-06").map((hit) => hit.event)).toEqual([entries[1]]);
  });
  it("does not move Feb 29 to an adjacent day in a non-leap year", () => {
    const lookup = calendarIndex([calendar("家庭", [event("2028-02-29", "生日", "yearly")])]);
    expect(lookup("2029-02-28")).toEqual([]);
    expect(lookup("2029-03-01")).toEqual([]);
    expect(lookup("2032-02-29")).toHaveLength(1);
  });
  it("keeps matching events from separate visible calendars, even with the same name", () => {
    const date = "2026-12-24";
    const item = event(date, "聚餐");
    const a = calendar("家庭", [item, event(date, "出行")]);
    const b = { ...calendar("工作", [{ ...item, id: "other" }]), color: "#112233" };
    expect(calendarIndex([a, b])(date).map((h) => [h.calendarName, h.event.name, h.color])).toEqual([
      ["家庭日历", "聚餐", a.color], ["家庭日历", "出行", a.color], ["工作日历", "聚餐", b.color],
    ]);
    const hits = calendarIndex([{ ...a, visible: false }, b])(date);
    expect(hits.map((hit) => hit.calendarId)).toEqual(["工作"]);
    expect(calendarIndex([{ ...b, visible: false }])(date)).toEqual([]);
    expect(dayInfo(date, customOnly, [])).toBeUndefined();
  });
  it("preserves both built-in countries and the solar term when personal events overlap", () => {
    const date = "2026-05-05";
    const events = [
      event(date, "轮值", "none", "work"), event(date, "报告"),
      event(date, "读书会"), event(date, "聚会"),
    ];
    const hits = calendarIndex([calendar("工作", events)])(date);
    const result = dayInfo(date, defaultCalendars, hits);
    expect(result).toMatchObject({ kind: "off", label: "立夏", flag: "休", custom: hits });
    expect(result?.localTitle).toContain("劳动节");
    expect(result?.jpTitle).toContain("こどもの日");
    expect(result?.title).toContain("工作日历 · 轮值");
    expect(result?.title).toContain("+1");
    expect(result?.custom).toHaveLength(4);
    expect(dayInfo(date, customOnly, hits)).toMatchObject({ kind: "custom", label: "轮值", flag: "班" });
    expect(dayInfo(date, customOnly, [{ ...hits[0], event: event(date, "校庆", "none", "holiday") }]))
      .toMatchObject({ kind: "custom", label: "校庆", flag: "休" });
  });
});

describe("calendar import preview", () => {
  it("detects normalized and in-file duplicates only in the selected destination", () => {
    const date = "2027-06-09";
    const source = event(date, " Ｄｅｍｏ ");
    const same = event(date, "demo");
    const different = event(date, "计划");
    const sameBatch = event(date, " 计划 ");
    const changes = [
      event("2027-06-10", "demo"),
      event(date, "demo", "yearly"),
      event(date, "demo", "none", "holiday"),
    ];
    expect(eventKey(source)).toBe(eventKey(same));
    expect(previewImport({ events: [same], invalid: 0 }, []).fresh).toEqual([same]);
    const input = { events: [same, different, sameBatch, ...changes], invalid: 0 };
    expect(previewImport(input, [source])).toEqual({
      fresh: [different, ...changes], duplicates: [same, sameBatch], invalid: 0,
    });
  });
  it("adds validation failures to the file's invalid count without changing the original list", () => {
    const invalid = [
      event("2027-02-29", "日期错误"), event("2027-02-06", "   "),
      event("2027-02-06", "a\nb"), event("2027-02-06", "🎂".repeat(121)),
      event("1901-02-18", "范围外", "lunar"),
    ];
    const valid = event("2028-02-29", "🎂".repeat(120));
    const current = [event("2027-02-06", "春游")];
    expect(previewImport({ events: [...invalid, valid], invalid: 3 }, current)).toEqual({
      invalid: 3 + invalid.length, fresh: [valid], duplicates: [],
    });
    expect(current).toHaveLength(1);
  });
});
