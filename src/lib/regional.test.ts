import { describe, expect, it, afterEach } from "vitest";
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
    expect(holidaysFor(system.region)).toEqual({ cn:false, jp:true, festival:false, term:false });
    expect(holidaysFor("CN")).toEqual({ cn:true, jp:false, festival:true, term:true });
    expect(holidaysFor("US")).toEqual({ cn:false, jp:false, festival:false, term:false });
    expect(defaults({ ...device, language: "fr" }).language).toBe("en");
    expect(defaults({ ...device, region:"CN", language:"ja" }).language).toBe("ja");
  });
  it("keeps explicit calendar choices", () => {
    const previous = {cn:false, jp:true, festival:true, term:false};
    expect(normalizeCalendars(previous)).toEqual(previous);
    expect(calendarMark("2026-05-06",previous)?.jpTitle).toBeTruthy();
    expect(calendarMark("2026-05-06",holidaysFor("GB"))).toBeUndefined();
    expect(normalizeFormat(null)).toEqual({firstDay:"system",clock:"system",workdays:"weekdays"});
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
  it("honors Japan substitute holidays independently of display and explicit Chinese rules", () => {
    const now = new Date(2026,4,2,10);
    setFormat(normalizeFormat({workdays:"workdays-jp"}));
    expect(parseInput("每工作日开会",[],now).patch).toMatchObject({repeatRule:"workdays-jp",dueDate:"2026-05-07"});
    expect(parseInput("每中国工作日开会",[],now).patch.repeatRule).toBe("workdays-cn");
    expect(nextRepeatDate({rule:"weekdays",now})).toBe("2026-05-04");
    expect(nextRepeatDate({rule:"workdays-jp",now:new Date(2030,0,5)})).toBe("2030-01-07");
  });
});
