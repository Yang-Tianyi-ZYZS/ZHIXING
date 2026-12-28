import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../locale";
import { calendarMark, defaultCalendars, hasHolidaySchedule } from "./holidays";
import { frHolidays, usHolidays, usObserved } from "./nationalHolidays";
import { holidaysFor } from "./regional";
import { dayInfo } from "./userCalendars";

// Independent date fixtures from the published OPM and data.gouv.fr calendars.
// OPM lists the observance of New Year's Day 2028 under 2028, on 2027-12-31.
const opm = [
  [2025, "01-01 01-20 02-17 05-26 06-19 07-04 09-01 10-13 11-11 11-27 12-25"],
  [2026, "01-01 01-19 02-16 05-25 06-19 07-03 09-07 10-12 11-11 11-26 12-25"],
  [2027, "01-01 01-18 02-15 05-31 06-18 07-05 09-06 10-11 11-11 11-25 12-24 12-31"],
  [2028, "01-17 02-21 05-29 06-19 07-04 09-04 10-09 11-10 11-23 12-25"],
  [2029, "01-01 01-15 02-19 05-28 06-19 07-04 09-03 10-08 11-12 11-22 12-25"],
  [2030, "01-01 01-21 02-18 05-27 06-19 07-04 09-02 10-14 11-11 11-28 12-25"],
] as const;
const metropole = [
  [2025, "01-01 04-21 05-01 05-08 05-29 06-09 07-14 08-15 11-01 11-11 12-25"],
  [2026, "01-01 04-06 05-01 05-08 05-14 05-25 07-14 08-15 11-01 11-11 12-25"],
  [2027, "01-01 03-29 05-01 05-06 05-08 05-17 07-14 08-15 11-01 11-11 12-25"],
  [2028, "01-01 04-17 05-01 05-08 05-25 06-05 07-14 08-15 11-01 11-11 12-25"],
  [2029, "01-01 04-02 05-01 05-08 05-10 05-21 07-14 08-15 11-01 11-11 12-25"],
  [2030, "01-01 04-22 05-01 05-08 05-30 06-10 07-14 08-15 11-01 11-11 12-25"],
] as const;

function inYear(dates: string[], year: number) {
  return dates.filter(d => d.startsWith(year + "-")).sort().map(d => d.slice(5)).join(" ");
}

const us = holidaysFor("US"), fr = holidaysFor("FR");
const all = { ...defaultCalendars, us: true, fr: true };
afterEach(() => setLocale("zh"));

describe("nationwide holidays", () => {
  it.each(opm)("matches every US federal holiday observed on a weekday in %i", (year, expected) => {
    const actual = Array.from(usHolidays.keys());
    const weekdays = actual.filter(d => new Date(d).getUTCDay() % 6 !== 0);
    expect(inYear([...weekdays, ...usObserved.keys()], year)).toBe(expected);
    expect(inYear(actual, year).split(" ")).toHaveLength(11);
    expect(hasHolidaySchedule(year + "-01-01", "us")).toBe(true);
  });

  it.each(metropole)("matches metropolitan France in %i, including weekends", (year, expected) => {
    expect(inYear(Array.from(frHolidays.keys()), year)).toBe(expected);
    expect(hasHolidaySchedule(year + "-01-01", "fr")).toBe(true);
  });

  it("keeps weekend holidays and links each to the correct observed day", () => {
    const weekends = Array.from(usHolidays.keys()).filter(d => new Date(d).getUTCDay() % 6 === 0);
    expect(Array.from(usObserved.values()).sort()).toEqual(weekends.sort());
    for (const [observed, actual] of usObserved) {
      const date = new Date(actual);
      date.setUTCDate(date.getUTCDate() + (date.getUTCDay() === 6 ? -1 : 1));
      expect(date.toISOString().slice(0, 10)).toBe(observed);
      expect(calendarMark(observed, us)?.title).toBe(calendarMark(actual, us)?.title + " · 联邦补休");
    }
    expect(calendarMark("2026-07-04", us)?.title).toBe("美国 · 独立日");
    expect(calendarMark("2027-12-31", us)?.title).toBe("美国 · 元旦 · 联邦补休");
    expect(calendarMark("2025-01-20", us)?.title).toBe("美国 · 马丁·路德·金纪念日");
  });

  it("does not invent French substitute or local holidays or extrapolate past verified years", () => {
    for (const day of ["2026-04-03", "2026-08-17", "2026-12-26", "2027-12-24"])
      expect(calendarMark(day, fr)).toBeUndefined();
    for (const day of ["2024-12-25", "2031-01-01"]) {
      for (const code of ["us", "fr"] as const) expect(hasHolidaySchedule(day, code)).toBe(false);
      expect(calendarMark(day, { ...us, fr: true })).toBeUndefined();
    }
  });

  it("keeps all region labels and custom events on overlapping days", () => {
    const hit = { calendarName: "家庭", color: "#ffcc00", calendarId: "1",
      event: { id: "1", name: "聚餐", date: "2026-01-01", kind: "event", repeat: "none" } } as const;
    const mark = dayInfo("2026-01-01", all, [hit]);
    expect(mark).toMatchObject({ kind: "off", flag: "休", shared: "+3" });
    expect(mark?.regions.map(r => r.code)).toEqual(["jp", "us", "fr"]);
    for (const name of ["元旦", "日本", "美国", "法国", "聚餐"]) expect(mark?.title).toContain(name);
    const two = calendarMark("2026-05-25", { ...us, fr: true });
    expect(two?.title).toBe("美国 · 阵亡将士纪念日 · 法国 · 圣灵降临节星期一");
    expect(two?.shared).toBe("FR");
    expect(calendarMark("2026-07-14", fr)).toMatchObject({ kind: "fr", flag: "" });
    expect(calendarMark("2026-07-14", us)).toBeUndefined();
  });

  it.each(["zh", "en", "ja"])("localizes all names and observances in %s", locale => {
    setLocale(locale);
    for (const [days, prefs] of [[usHolidays, us], [frHolidays, fr], [usObserved, us]] as const) {
      for (const day of days.keys()) {
        const label = calendarMark(day, prefs)?.title;
        expect(label).toBeTruthy();
        if (locale === "en") expect(label).not.toMatch(/[\u4e00-\u9fff]/u);
        if (locale === "ja") expect(label).toMatch(/^(米国|フランス) · /u);
      }
    }
  });
});
