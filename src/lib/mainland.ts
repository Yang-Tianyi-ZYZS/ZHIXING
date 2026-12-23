import data from "./mainlandSchedule.json";

// Shared with src-tauri/src/schedule.rs. Each entry gives the first day off,
// consecutive days off and any weekend dates that become workdays.
export const schedules = data as unknown as Record<string, [string, string, number, ...string[]][]>;
const adjusted = new Map<number, boolean>();
for (const [year, periods] of Object.entries(schedules)) {
  const stamp = (md: string) => Date.UTC(+year, +md.slice(0,2) - 1, +md.slice(2));
  for (const [, start, length, ...work] of periods) {
    for (let i = 0; i < length; i++) adjusted.set(stamp(start) + i * 86400000, false);
    for (const day of work) adjusted.set(stamp(day), true);
  }
}
export const mainlandWorkday = (d: Date) =>
  adjusted.get(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) ?? (d.getDay() % 6 !== 0);
