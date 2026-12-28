// Workday recurrences carry their own ISO weekdays, independent of calendar display
// and device preferences. Keep the encoding canonical for cross-device comparisons.
export type WorkdayRule = "weekdays" | `workdays-${string}`;
export const isoWeekdays = ["1", "2", "3", "4", "5", "6", "7"] as const;

export function isCustomWorkdayRule(value: unknown): value is `workdays-${string}` {
  return typeof value === "string" && value.length > "workdays-".length &&
    /^workdays-1?2?3?4?5?6?7?$/.test(value);
}

export function toggleWorkday(rule: WorkdayRule, day: string): WorkdayRule {
  const days = isCustomWorkdayRule(rule) ? rule.slice("workdays-".length) : "12345";
  const next = isoWeekdays.filter(d => days.includes(d) !== (d === day)).join("");
  return next ? `workdays-${next}` : rule;
}
