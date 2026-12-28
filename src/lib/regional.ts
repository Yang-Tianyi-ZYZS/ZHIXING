import { isCustomWorkdayRule, type WorkdayRule } from "./workdays";

export type NativeRegion = {
  language: string; region: string; sunday: boolean | null; twelve: boolean | null; zone: string;
};
export type FormatPrefs = {
  firstDay: "system" | "monday" | "sunday";
  clock: "system" | "12" | "24";
  workdays: WorkdayRule;
};

export const formatKey = "zhixing.regional.v1";
export function normalizeFormat(raw: Partial<FormatPrefs> | null): FormatPrefs {
  return {
    firstDay: raw?.firstDay === "monday" || raw?.firstDay === "sunday" ? raw.firstDay : "system",
    clock: raw?.clock === "12" || raw?.clock === "24" ? raw.clock : "system",
    workdays: isCustomWorkdayRule(raw?.workdays) ? raw.workdays : "weekdays",
  };
}

export function holidaysFor(region: string) {
  const cn = region === "CN";
  return { cn, jp: region === "JP", festival: cn, term: cn, us: region === "US", fr: region === "FR" };
}

export function defaults(info?: NativeRegion) {
  const tag = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale);
  const region = info?.region || tag.region || "";
  const ui = info?.language || tag.language;
  const locale = new Intl.Locale(tag, region && /^[A-Z]{2}$/.test(region) ? { region } : {});
  const extended = locale as Intl.Locale & {
    getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number };
  };
  const first = extended.getWeekInfo?.().firstDay ?? extended.weekInfo?.firstDay;
  return {
    region, language: ui === "zh" || ui === "ja" ? ui : "en",
    sunday: info?.sunday ?? (first ? first === 7 : ["JP","US","CA","TW","HK"].includes(region)),
    twelve: info?.twelve ?? !!new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12,
    zone: info?.zone || Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

// Pure helpers also run outside the desktop, without OS preferences.
export let system = { ...defaults(), sunday: false, twelve: false };
export let format = normalizeFormat(null);
export function setFormat(next: FormatPrefs) { format = next; }
export function initRegion(info?: NativeRegion) {
  system = defaults(info);
  try { setFormat(normalizeFormat(JSON.parse(localStorage.getItem(formatKey) || "null"))); }
  catch { setFormat(normalizeFormat(null)); }
}

export const sundayFirst = () => format.firstDay === "system" ? system.sunday : format.firstDay === "sunday";
export const hour12 = () => format.clock === "system" ? system.twelve : format.clock === "12";
export function displayTime(value?: string | null, twelve = hour12()) {
  if (!value || !twelve || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return value || "";
  const hour = Number(value.slice(0, 2));
  return (hour % 12 || 12) + value.slice(2) + (hour < 12 ? " AM" : " PM");
}
