import { describe, expect, it } from "vitest";
import { language, setLocale } from "../locale";
import { move } from "./dates";
import { calendarMark, defaultCalendars, hasHolidaySchedule, normalizeCalendars } from "./holidays";
import { japanHolidays } from "./japanHolidays";

describe("offline mainland China calendar", () => {
  it.each([[2025, 28, 5], [2026, 33, 6], [2027, 29, 5]])(
    "includes announced days off and weekend workdays in %i", (year, off, work) => {
      const marks = [];
      for (let day = year + "-01-01"; day <= year + "-12-31"; day = move(day, 1))
        marks.push(calendarMark(day));
      expect(marks.filter((m) => m?.kind === "off")).toHaveLength(off);
      expect(marks.filter((m) => m?.kind === "work")).toHaveLength(work);
    });
  it("keeps both the occasion and holiday status, including solar terms on a break", () => {
    expect(calendarMark("2027-02-05")).toMatchObject({label:"除夕",flag:"休"});
    expect(calendarMark("2027-02-06")).toMatchObject({label:"春节",flag:"休"});
    expect(calendarMark("2027-02-14")).toMatchObject({kind:"work",flag:"班"});
    expect(calendarMark("2026-04-05")?.title).toContain("清明");
    expect(calendarMark("2026-05-05")).toMatchObject({label:"立夏",flag:"休"});
    expect(calendarMark("2025-10-06")).toMatchObject({label:"中秋",flag:"休"});
    expect(calendarMark("2026-12-22")?.title).toBe("冬至");
  });
  it("marks festivals without inventing future public holidays", () => {
    expect(calendarMark("2028-01-26")).toMatchObject({kind:"festival",flag:"",label:"春节"});
    expect(hasHolidaySchedule("2028-01-26")).toBe(false);
    expect(calendarMark("2028-01-27")).toBeUndefined();
    expect(calendarMark("2036-01-01")).toBeUndefined();
  });
  it("includes all 24 solar terms for every bundled year", () => {
    const terms = "小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至".split(" ");
    for (let year = 2025; year <= 2035; year++) {
      const found = [];
      for (let day = year + "-01-01"; day <= year + "-12-31"; day = move(day, 1)) {
        const name = calendarMark(day)?.title.split(" · ").find((v) => terms.includes(v));
        if (name) found.push(name);
      }
      expect(found).toEqual(terms);
    }
  });
});

describe("calendar selections", () => {
  const none = { cn: false, jp: false, festival: false, term: false, us: false, fr: false };
  const jpOnly = { ...none, jp: true };
  const cnOnly = { ...none, cn: true };
  const festivalOnly = { ...none, festival: true };
  const termOnly = { ...none, term: true };

  it("preserves both countries and the solar term on May 5, 2026", () => {
    const day = "2026-05-05";
    const mark = calendarMark(day);
    expect(mark).toMatchObject({ kind: "off", label: "立夏", flag: "休" });
    expect(mark?.localTitle).toContain("劳动节");
    expect(mark?.localTitle).toContain("立夏");
    expect(mark?.jpTitle).toContain("こどもの日");
    expect(mark?.title).toBe([mark?.localTitle, mark?.jpTitle].join(" · "));
    expect(calendarMark(day, { ...termOnly, jp: true })).toMatchObject({
      kind: "term", localTitle: "立夏", jpTitle: mark?.jpTitle, flag: "",
    });
    expect(calendarMark(day, { ...cnOnly, jp: true })).toMatchObject({
      kind: "off", label: "休", flag: "休", localTitle: "劳动节 放假", jpTitle: mark?.jpTitle,
    });
  });

  it("isolates Chinese days off and makeup workdays from festivals and solar terms", () => {
    expect(calendarMark("2026-05-05", cnOnly)).toMatchObject({
      kind: "off", label: "休", flag: "休", title: "劳动节 放假", jpLabel: "", jpTitle: "",
    });
    expect(calendarMark("2027-02-14", cnOnly)).toMatchObject({ kind: "work", label: "班", flag: "班" });
    expect(calendarMark("2026-05-05", termOnly)).toMatchObject({ kind: "term", title: "立夏", flag: "" });
    expect(calendarMark("2027-02-06", festivalOnly)).toMatchObject({ kind: "festival", title: "春节", flag: "" });
    expect(calendarMark("2027-02-14", festivalOnly)).toBeUndefined();
    expect(calendarMark("2026-05-05", festivalOnly)).toBeUndefined();
    expect(calendarMark("2026-12-22", cnOnly)).toBeUndefined();
    expect(calendarMark("2026-09-22", cnOnly)).toBeUndefined();
  });

  it("keeps Japanese holidays independent of the mainland status flag", () => {
    expect(calendarMark("2026-05-05", jpOnly)).toMatchObject({
      kind: "jp", flag: "", localTitle: "", label: "儿童", jpLabel: "儿童",
    });
    expect(calendarMark("2026-09-22", jpOnly)?.title).toContain("国民の休日");
    expect(calendarMark("2027-03-22", jpOnly)?.title).toContain("振替休日");
    expect(calendarMark("2027-02-06", jpOnly)).toBeUndefined();
    expect(calendarMark("2027-02-14", jpOnly)).toBeUndefined();
  });

  it.each(["zh", "ja", "en"])("renders every published Japanese holiday in %s", (locale) => {
    const previous = language();
    try {
      setLocale(locale);
      for (const [day, name] of Object.entries(japanHolidays)) {
        const mark = calendarMark(day, jpOnly);
        expect(mark?.jpLabel).toBeTruthy();
        expect(mark?.label).toBe(mark?.jpLabel);
        expect(mark?.jpTitle).toBeTruthy();
        expect(mark?.title).toBe(mark?.jpTitle);
        if (locale === "zh") expect(mark?.title).toContain(name);
        expect(calendarMark(day)?.jpTitle).toBe(mark?.jpTitle);
      }
    } finally {
      setLocale(previous);
    }
  });

  it("allows every calendar to be disabled at once", () => {
    const disabled = normalizeCalendars(none);
    expect(disabled).toEqual(none);
    for (const day of ["2026-01-01", "2026-05-05", "2026-07-03", "2026-07-14", "2026-09-22", "2027-02-14", "2028-01-26"])
      expect(calendarMark(day, disabled)).toBeUndefined();
  });

  it("distinguishes unknown holiday years from available almanac dates", () => {
    for (const country of ["cn", "jp"] as const) {
      for (const year of [2025, 2026, 2027]) expect(hasHolidaySchedule(year + "-06-01", country)).toBe(true);
      for (const year of [2024, 2028, 2036]) expect(hasHolidaySchedule(year + "-01-01", country)).toBe(false);
    }
    expect(calendarMark("2028-01-01", { ...cnOnly, jp: true })).toBeUndefined();
    expect(calendarMark("2028-01-01", festivalOnly)?.label).toBe("元旦");
    expect(calendarMark("2036-01-01")).toBeUndefined();
  });

  it("uses defaults for invalid preferences and keeps explicitly disabled sources", () => {
    for (const input of [undefined, null, "jp", false, 123, [], {}])
      expect(normalizeCalendars(input)).toEqual(defaultCalendars);
    const partial = normalizeCalendars({ cn: false, jp: "false", festival: 0, term: false, unknown: true });
    expect(partial).toEqual({ ...defaultCalendars, cn: false, term: false });
    expect(normalizeCalendars({ jp: false })).toEqual({ ...defaultCalendars, jp: false });
    expect(normalizeCalendars(null)).not.toBe(defaultCalendars);
  });
});
