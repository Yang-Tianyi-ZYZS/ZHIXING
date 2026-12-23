import { describe, expect, it } from "vitest";
import { japanHolidays } from "./japanHolidays";

describe("offline Japan calendar", () => {
  it.each([[2025, 19], [2026, 18], [2027, 17]])(
    "covers the 16 named holidays and additional days off in %i", (year, count) => {
      const dates = Object.keys(japanHolidays).filter((d) => d.startsWith(year + "-"));
      expect(dates).toHaveLength(count);
      const names = dates.sort().map((d) => japanHolidays[d])
        .filter((name) => name !== "振替休日" && name !== "国民の休日");
      expect(names).toEqual([
        "元日", "成人の日", "建国記念の日", "天皇誕生日", "春分の日", "昭和の日", "憲法記念日", "みどりの日",
        "こどもの日", "海の日", "山の日", "敬老の日", "秋分の日", "スポーツの日", "文化の日", "勤労感謝の日",
      ]);
      for (const d of dates) expect(new Date(d).toISOString().slice(0, 10)).toBe(d);
    });

  it("distinguishes the day between holidays from Sunday substitutes", () => {
    expect(japanHolidays["2026-09-21"]).toBe("敬老の日");
    expect(japanHolidays["2026-09-22"]).toBe("国民の休日");
    expect(japanHolidays["2026-09-23"]).toBe("秋分の日");
    expect(japanHolidays["2027-03-21"]).toBe("春分の日");
    for (const day of ["2025-02-24", "2025-05-06", "2025-11-24", "2026-05-06", "2027-03-22"])
      expect(japanHolidays[day]).toBe("振替休日");
  });

  it("does not extend holiday breaks or extrapolate the next year", () => {
    for (const day of ["2026-01-02", "2026-09-24", "2027-05-06", "2027-09-22", "2028-01-01"])
      expect(japanHolidays[day]).toBeUndefined();
  });
});
