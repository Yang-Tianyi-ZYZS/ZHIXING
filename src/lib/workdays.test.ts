import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkdayPicker } from "../WorkdayPicker";
import { RegionalSettings } from "../RegionalSettings";
import { iso, move, repeatLabel } from "./dates";
import { nextRepeatDate } from "./recurrence";
import { normalizeFormat } from "./regional";
import { recurringPatch } from "./taskSchedule";
import { isoWeekdays, isCustomWorkdayRule, toggleWorkday } from "./workdays";

describe("custom workdays", () => {
  it("checks all 127 nonempty schedules from each starting weekday", () => {
    for (let mask = 1; mask < 128; mask++) {
      const digits = isoWeekdays.filter((_, i) => mask & (1 << i)).join("");
      const rule = `workdays-${digits}` as const;
      expect(normalizeFormat({workdays:rule}).workdays).toBe(rule);
      for (let i = 0; i < 7; i++) {
        const start = new Date(2024, 0, i + 1, 12);
        let offset = 0;
        while (!(mask & (1 << ((i + offset) % 7)))) offset++;
        expect(nextRepeatDate({rule, now:start})).toBe(move(iso(start),offset));
      }
    }
  });
  it("keeps a nonempty canonical selection and rejects invalid saved values", () => {
    expect(toggleWorkday("workdays-7", "7")).toBe("workdays-7");
    expect(toggleWorkday("workdays-27", "1")).toBe("workdays-127");
    expect(toggleWorkday("workdays-127", "2")).toBe("workdays-17");
    for (const value of [null, 6, "", "workdays-", "workdays-0", "workdays-8", "workdays-11", "workdays-32"]) {
      expect(isCustomWorkdayRule(value)).toBe(false);
    }
  });
  it("moves past elapsed reminders and keeps monthly and custom rules separate", () => {
    const now = new Date(2024,0,5,10);
    const patch = recurringPatch({}, {rule:"workdays-15",reminder:"09:30",now});
    expect(patch).toMatchObject({dueDate:"2024-01-08", remindAt:"2024-01-08T09:30",repeatRule:"workdays-15"});
    expect(repeatLabel(patch)).toContain("一、五");
    expect(recurringPatch(patch, { rule:"monthly",now }).repeatRule).toBe("monthly:8");
  });
  it("renders one shared two-option picker in settings and tasks", () => {
    for (const preference of [false,true]) {
      const markup = renderToStaticMarkup(createElement(WorkdayPicker,{rule:"workdays-67",change:()=>{},preference}));
      expect(markup.match(/<option /g)).toHaveLength(2);
      expect(markup.match(/aria-pressed="true"/g)).toHaveLength(2);
      expect(markup.match(/<button/g)).toHaveLength(7);
      expect(markup).not.toMatch(/中国大陆放假调休|日本工作日/);
      expect(markup.indexOf("周一")).toBeLessThan(markup.indexOf("周日"));
    }
    const settings = renderToStaticMarkup(createElement(RegionalSettings));
    expect(settings).toContain("知行不会联网更新节假日数据");
    expect(settings).toContain("请务必核对当地官方日历");
    expect(settings).not.toContain("节假日与节气");
    expect(settings.match(/2025–2027 年/g)).toHaveLength(2);
    expect(settings.match(/2025–2030 年/g)).toHaveLength(2);
    expect(settings.match(/2025–2035 年/g)).toHaveLength(2);
  });
});
