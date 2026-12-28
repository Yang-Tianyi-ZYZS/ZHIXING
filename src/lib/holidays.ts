import { move, pad } from "./dates";
import { language, tr } from "../locale";
import { japanHolidays } from "./japanHolidays";
import { schedules } from "./mainland";
import { frHolidays, hasNationalSchedule, usHolidays, usObserved } from "./nationalHolidays";

// Older explicit choices must not silently opt into additional calendars.
export const defaultCalendars = { cn: true, jp: true, festival: true, term: true, us: false, fr: false };
export type Calendars = typeof defaultCalendars;

export function normalizeCalendars(value: unknown): Calendars {
  const result = { ...defaultCalendars };
  if (value && typeof value === "object") {
    for (const key of Object.keys(result) as (keyof Calendars)[]) {
      const v = (value as Partial<Calendars>)[key];
      if (typeof v === "boolean") result[key] = v;
    }
  }
  return result;
}

// UTC+8 civil dates from https://www.hko.gov.hk/sc/gts/time/conversion.htm
// Two solar terms per Gregorian month, then first days of lunar months 1, 5, 7, 8, 9.
const almanac: Record<string, [string, string]> = {
  2025: ["05 20 03 18 05 20 04 20 05 21 05 21 07 22 07 23 07 23 08 23 07 22 07 21", "0129 0527 0823 0922 1021"],
  2026: ["05 20 04 18 05 20 05 20 05 21 05 21 07 23 07 23 07 23 08 23 07 22 07 22", "0217 0615 0813 0911 1010"],
  2027: ["05 20 04 19 06 21 05 20 06 21 06 21 07 23 08 23 08 23 08 23 07 22 07 22", "0206 0605 0802 0901 0930"],
  2028: ["06 20 04 19 05 20 04 19 05 20 05 21 06 22 07 22 07 22 08 23 07 22 06 21", "0126 0524 0820 0919 1018"],
  2029: ["05 20 03 18 05 20 04 20 05 21 05 21 07 22 07 23 07 23 08 23 07 22 07 21", "0213 0612 0810 0908 1008"],
  2030: ["05 20 04 18 05 20 05 20 05 21 05 21 07 23 07 23 07 23 08 23 07 22 07 22", "0203 0601 0730 0829 0927"],
  2031: ["05 20 04 19 06 21 05 20 06 21 06 21 07 23 08 23 08 23 08 23 07 22 07 22", "0123 0620 0818 0917 1016"],
  2032: ["06 20 04 19 05 20 04 19 05 20 05 21 06 22 07 22 07 22 08 23 07 22 06 21", "0211 0608 0806 0905 1004"],
  2033: ["05 20 03 18 05 20 04 20 05 21 05 21 07 22 07 23 07 23 08 23 07 22 07 21", "0131 0528 0726 0825 0923"],
  2034: ["05 20 04 18 05 20 05 20 05 21 05 21 07 23 07 23 07 23 08 23 07 22 07 22", "0219 0616 0814 0913 1012"],
  2035: ["05 20 04 19 06 21 05 20 05 21 06 21 07 23 07 23 08 23 08 23 07 22 07 22", "0208 0606 0804 0902 1001"],
};
const terms = "小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至".split(" ");

// National holiday notices, 国办发明电〔2024〕12号, 〔2025〕7号, 〔2026〕10号.
// Only confirmed days off and make-up workdays are tagged 休 / 班.
export const hasAlmanac = (day: string) => !!almanac[Number(day.slice(0, 4))];
type Day = { term?: string; festival?: string; off?: string; work?: string };
const dates = new Map<string, Day>();
function tag(key: string, info: Day) {
  const existing = dates.get(key);
  const next = { ...existing, ...info };
  if (existing?.festival && info.festival) next.festival = info.festival + " · " + existing.festival;
  dates.set(key, next);
}
for (const [year, [solar, lunar]] of Object.entries(almanac)) {
  const day = (md: string) => year + "-" + md.slice(0, 2) + "-" + md.slice(2);
  solar.split(" ").forEach((d, i) => {
    tag(day(pad(Math.floor(i / 2) + 1) + d), { term: terms[i] });
  });
  const [spring, fifth, seventh, eighth, ninth] = lunar.split(" ").map(day);
  tag(day("0101"), { festival: "元旦" });
  tag(move(spring, -1), { festival: "除夕" });
  tag(spring, { festival: "春节" });
  tag(move(spring, 14), { festival: "元宵节" });
  tag(day("0501"), { festival: "劳动节" });
  tag(move(fifth, 4), { festival: "端午节" });
  tag(move(seventh, 6), { festival: "七夕" });
  tag(move(eighth, 14), { festival: "中秋节" });
  tag(move(ninth, 8), { festival: "重阳节" });
  tag(day("1001"), { festival: "国庆节" });
  for (const [name, start, length, ...work] of schedules[year] || []) {
    for (let n = 0; n < length; n++) tag(move(day(start), n), { off: name });
    for (const md of work) tag(day(md), { work: name });
  }
}

const jpYears = new Set(Object.keys(japanHolidays).map((d) => d.slice(0, 4)));
export function hasHolidaySchedule(day: string, region: "cn" | "jp" | "us" | "fr" = "cn") {
  const year = day.slice(0, 4);
  return region === "cn" ? !!schedules[year] : region === "jp" ? jpYears.has(year) : hasNationalSchedule(year);
}

// The calendar cell is narrow. Keep official Japanese names in full in the
// day panel and tooltip, including when the app is set to Chinese.
const jpLabels: Record<string, [string, string]> = {
  "元日": ["元日", "元日"], "成人の日": ["成人日", "成人"],
  "建国記念の日": ["建国纪念日", "建国"], "天皇誕生日": ["天皇诞辰日", "天皇"],
  "春分の日": ["春分日", "春分"], "昭和の日": ["昭和日", "昭和"],
  "憲法記念日": ["宪法纪念日", "憲法"], "みどりの日": ["绿之日", "緑"],
  "こどもの日": ["儿童节", "子供"], "海の日": ["海之日", "海"],
  "山の日": ["山之日", "山"], "敬老の日": ["敬老日", "敬老"],
  "秋分の日": ["秋分日", "秋分"], "スポーツの日": ["体育日", "体育"],
  "文化の日": ["文化日", "文化"], "勤労感謝の日": ["勤劳感谢日", "勤労"],
  "振替休日": ["补休", "振替"], "国民の休日": ["国民假日", "国民"],
};

export function calendarMark(day: string, enabled = defaultCalendars) {
  const info = dates.get(day);
  const festival = enabled.festival && info?.festival;
  const term = enabled.term && info?.term;
  const off = enabled.cn && info?.off;
  const work = enabled.cn && info?.work;
  const jp = enabled.jp && japanHolidays[day];
  const observed = enabled.us && usObserved.get(day);
  const us = enabled.us && usHolidays.get(observed || day);
  const fr = enabled.fr && frHolidays.get(day);
  if (!(festival || term || off || work || jp || us || fr)) return;
  const kind = off ? "off" : work ? "work" : festival ? "festival" : term ? "term" : jp ? "jp" : us ? "us" : "fr";
  const holiday = off || work;
  const occasion = festival || term;
  const flag = off ? tr("休") : work ? tr("班") : "";
  const localTitle = [
    festival && festival.split(" · ").map(tr).join(" · "), term && tr(term),
    holiday && (holiday === festival || (term && holiday === term + "节") ? "" : tr(holiday) + " ") +
      (off ? tr("放假") : tr("调休上班")),
  ].filter(Boolean).join(" · ");
  const [name, short] = jp ? jpLabels[jp] : ["", ""];
  const jpLabel = language() === "ja" ? short : jp && language() === "en" ? "JP" : name.slice(0, 2);
  const jpName = jp ? tr(name) : "";
  const jpTitle = jp ? tr("日本") + " · " + (language() === "zh" && jp !== name
    ? name + "（" + jp + "）" : jpName) : "";
  const regions: { code: string; name: string; label: string; title: string }[] = [];
  if (jp) regions.push({ code: "jp", name: jpName, label: jpLabel, title: jpTitle });
  if (us) {
    const title = [tr("美国"), tr(us), observed && tr("联邦补休")].filter(Boolean).join(" · ");
    regions.push({ code: "us", name: observed ? tr("联邦补休") : tr(us), label: "US", title });
  }
  if (fr) regions.push({ code: "fr", name: tr(fr), label: "FR", title: tr("法国") + " · " + tr(fr) });
  const title = [localTitle, ...regions.map(r => r.title)].filter(Boolean).join(" · ");
  const label = occasion ? occasion.slice(0, 2) : flag || regions[0].label;
  // A narrow cell shows at most two marks. The day panel and accessible
  // label always list every enabled calendar, even on New Year's Day.
  const extra = localTitle ? regions : regions.slice(1);
  const shared = extra.length > 1 ? "+" + extra.length : extra[0]?.label || "";
  return { kind, title, label, flag, localTitle, jpTitle, jpLabel, regions, shared } as const;
}
