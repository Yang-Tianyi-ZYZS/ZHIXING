import { isCustomWorkdayRule } from "./workdays";
import { japanHolidays } from "./japanHolidays";
import { mainlandWorkday } from "./mainland";

export type RepeatOptions = {
  rule: string;
  /** Local weekday, 0 for Sunday through 6 for Saturday. */
  weekday?: number;
  monthDay?: number;
  /** Local HH:mm, or an empty string for no reminder. */
  reminder?: string;
  now?: Date;
};

/** First matching local day. If today's reminder has passed, start tomorrow.
 * Use noon for calendar arithmetic so DST changes do not shift weekdays. */
export function nextRepeatDate({
  rule,
  weekday,
  monthDay,
  reminder,
  now = new Date(),
}: RepeatOptions): string {
  const day = new Date(now);
  day.setHours(12, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (reminder && reminder <= pad(now.getHours()) + ":" + pad(now.getMinutes())) {
    day.setDate(day.getDate() + 1);
  }
  if (isCustomWorkdayRule(rule)) {
    const days = rule.slice("workdays-".length);
    while (!days.includes(String(day.getDay() || 7))) day.setDate(day.getDate() + 1);
  } else if (rule === "workdays-cn") {
    while (!mainlandWorkday(day)) day.setDate(day.getDate() + 1);
  } else if (rule === "workdays-jp") {
    const holiday = () => japanHolidays[day.getFullYear() + "-" + pad(day.getMonth()+1) + "-" + pad(day.getDate())];
    while (day.getDay() === 0 || day.getDay() === 6 || holiday()) day.setDate(day.getDate() + 1);
  } else if (rule === "weekdays") {
    if (day.getDay() === 6) day.setDate(day.getDate() + 2);
    else if (day.getDay() === 0) day.setDate(day.getDate() + 1);
  } else if (rule === "weekly") {
    day.setDate(day.getDate() + ((weekday ?? now.getDay()) - day.getDay() + 7) % 7);
  } else if (rule === "monthly" || rule.startsWith("monthly:")) {
    const requested = monthDay ?? (Number(rule.slice(8)) || now.getDate());
    const inMonth = () => Math.min(requested, new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate());
    if (day.getDate() > inMonth()) day.setMonth(day.getMonth() + 1, 1);
    day.setDate(inMonth());
  }
  return [day.getFullYear(), pad(day.getMonth() + 1), pad(day.getDate())].join("-");
}
