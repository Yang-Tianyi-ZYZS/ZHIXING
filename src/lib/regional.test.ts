import { describe, expect, it, afterEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RegionalSettings } from "../RegionalSettings";
import { displayTime, defaults, holidaysFor, initRegion, normalizeFormat, setFormat, system } from "./regional";
import { language, setLocale } from "../locale";
import { calendarMark, normalizeCalendars } from "./holidays";
import { iso, localTime, parseInput, week } from "./dates";
import { nextMonday } from "./project";
import { nextRepeatDate } from "./recurrence";
import { weeklyReport } from "./report";

const device = { language: "zh", region: "JP", zone: "Asia/Tokyo", sunday: true, twelve: false };
afterEach(() => { setFormat(normalizeFormat({ firstDay: "monday", clock: "24" })); setLocale("zh"); });

describe("regional preferences", () => {
  it("uses region independently from language and time zone", () => {
    initRegion(device);
    setLocale("system");
    expect(language()).toBe("zh");
    const none = { cn:false, jp:false, festival:false, term:false, us:false, fr:false };
    expect(holidaysFor(system.region)).toEqual({ ...none, jp:true });
    expect(holidaysFor("CN")).toEqual({ ...none, cn:true, festival:true, term:true });
    expect(holidaysFor("US")).toEqual({ ...none, us:true });
    expect(holidaysFor("FR")).toEqual({ ...none, fr:true });
    expect(holidaysFor("GB")).toEqual(none);
    expect(defaults({ ...device, language: "fr" }).language).toBe("en");
    expect(defaults({ ...device, region:"CN", language:"ja" }).language).toBe("ja");
  });
  it("keeps explicit calendar choices", () => {
    const previous = {cn:false, jp:true, festival:true, term:false};
    const migrated = normalizeCalendars(previous);
    expect(migrated).toEqual({ ...previous, us:false, fr:false });
    expect(calendarMark("2026-05-06",migrated)?.jpTitle).toBeTruthy();
    expect(normalizeCalendars({ ...previous, us:true, fr:true })).toEqual({ ...previous, us:true, fr:true });
    expect(calendarMark("2026-05-06",holidaysFor("GB"))).toBeUndefined();
    expect(normalizeFormat(null)).toEqual({firstDay:"system",clock:"system",workdays:"weekdays"});
  });
  it.each([
    ["zh", "日历与时间格式", "美国联邦节假日", "法国本土公共假日"],
    ["en", "Calendar and time format", "US federal holidays", "Public holidays in metropolitan France"],
    ["ja", "カレンダーと時刻の形式", "米国の連邦祝日", "フランス本土の祝日"],
  ])("starts with all six calendar choices folded in %s", (locale, heading, us, fr) => {
    setLocale(locale);
    const html = renderToStaticMarkup(createElement(RegionalSettings));
    expect(html).toContain(heading);
    const choices = html.match(/<details([^>]*)>(.*?)<\/details>/s);
    expect(choices?.[1]).not.toContain("open");
    const grid = choices?.[2].split('class="regions-grid"')[1];
    expect(grid).toContain(us);
    expect(grid).toContain(fr);
    expect(grid?.match(/type="checkbox"/g)).toHaveLength(6);
  });
  it("aligns Sunday-based calendars and reports but preserves the next Monday shortcut", () => {
    initRegion(device);
    expect(week("2026-05-06")).toBe("2026-05-03");
    expect(weeklyReport([], [], "2026-05-06").end).toBe("2026-05-09");
    expect(nextMonday("2026-05-03")).toBe("2026-05-04");
    expect(parseInput("每周一开会", [], new Date(2026,4,3,10)).patch.dueDate).toBe("2026-05-04");
    setFormat(normalizeFormat({firstDay:"monday"}));
    expect(week("2026-05-06")).toBe("2026-05-04");
  });
  it.each([["00:00","12:00 AM"],["09:05","9:05 AM"],["12:00","12:00 PM"],["23:59","11:59 PM"]])(
    "formats %s without altering storage", (value, text) => {
      expect(displayTime(value,true)).toBe(text);
      expect(displayTime(value,false)).toBe(value);
      setFormat(normalizeFormat({clock:"12"}));
      const local = new Date("2027-01-07T" + value);
      expect(localTime(local)).toBe("2027-01-07T" + value);
      expect(iso(local)).toBe("2027-01-07");
    });
  it("uses weekday preferences for new work and preserves legacy task dates", () => {
    const now = new Date(2026,4,2,10);
    for (const workdays of ["workdays-cn","workdays-jp"] as const) {
      expect(normalizeFormat({ workdays }).workdays).toBe("weekdays");
    }
    setFormat(normalizeFormat({workdays:"workdays-27"}));
    expect(parseInput("每工作日开会",[],now).patch).toMatchObject({repeatRule:"workdays-27",dueDate:"2026-05-03"});
    expect(parseInput("每中国工作日开会",[],now).patch.repeatRule).toBeUndefined();
    expect(nextRepeatDate({rule:"weekdays",now})).toBe("2026-05-04");
    expect(nextRepeatDate({rule:"workdays-jp",now})).toBe("2026-05-07");
    expect(nextRepeatDate({rule:"workdays-jp",now:new Date(2030,0,5)})).toBe("2030-01-07");
  });
});
