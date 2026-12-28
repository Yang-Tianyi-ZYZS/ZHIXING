// Local civil dates, independent of the computer's time zone. Use only
// published years and update the US observances below at the same time.
// https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/
// https://calendrier.api.gouv.fr/jours-feries/metropole.json
const schedules = {
  // US: MLK, Washington, Memorial, Labor, Columbus, Thanksgiving.
  // France: Easter Monday, Ascension, Whit Monday.
  2025: [["01-20","02-17","05-26","09-01","10-13","11-27"], ["04-21","05-29","06-09"]],
  2026: [["01-19","02-16","05-25","09-07","10-12","11-26"], ["04-06","05-14","05-25"]],
  2027: [["01-18","02-15","05-31","09-06","10-11","11-25"], ["03-29","05-06","05-17"]],
  2028: [["01-17","02-21","05-29","09-04","10-09","11-23"], ["04-17","05-25","06-05"]],
  2029: [["01-15","02-19","05-28","09-03","10-08","11-22"], ["04-02","05-10","05-21"]],
  2030: [["01-21","02-18","05-27","09-02","10-14","11-28"], ["04-22","05-30","06-10"]],
} as const;

const years = new Set(Object.keys(schedules));
export const hasNationalSchedule = (year: string) => years.has(year);

const us = new Map<string, string>();
const fr = new Map<string, string>();
for (const [year, [usDates, frDates]] of Object.entries(schedules)) {
  const [king, washington, memorial, labor, columbus, thanksgiving] = usDates;
  const [easter, ascension, whit] = frDates;
  // Nationwide federal holidays only. Inauguration Day is local to the DC area.
  const federal = {
    "01-01": "元旦", [king]: "马丁·路德·金纪念日", [washington]: "华盛顿诞辰",
    [memorial]: "阵亡将士纪念日", "06-19": "六月节", "07-04": "独立日",
    [labor]: "劳工节", [columbus]: "哥伦布日", "11-11": "退伍军人节",
    [thanksgiving]: "感恩节", "12-25": "圣诞节",
  };
  // Métropole, excluding additional regional holidays and overseas territories.
  const metropolitan = {
    "01-01": "元旦", [easter]: "复活节星期一", "05-01": "劳动节",
    "05-08": "二战欧洲胜利日", [ascension]: "耶稣升天节", [whit]: "圣灵降临节星期一",
    "07-14": "法国国庆日", "08-15": "圣母升天节", "11-01": "诸圣节",
    "11-11": "一战停战纪念日", "12-25": "圣诞节",
  };
  for (const [date, name] of Object.entries(federal)) us.set(year + "-" + date, name);
  for (const [date, name] of Object.entries(metropolitan)) fr.set(year + "-" + date, name);
}

// OPM publishes days off for Mon–Fri schedules. Preserve the actual weekend
// holiday too. New Year's Day 2028 is observed in the previous calendar year.
const observed = new Map([
  ["2026-07-03", "2026-07-04"],
  ["2027-06-18", "2027-06-19"],
  ["2027-07-05", "2027-07-04"],
  ["2027-12-24", "2027-12-25"],
  ["2027-12-31", "2028-01-01"],
  ["2028-11-10", "2028-11-11"],
  ["2029-11-12", "2029-11-11"],
]);
export const usHolidays: ReadonlyMap<string, string> = us;
export const usObserved: ReadonlyMap<string, string> = observed;
export const frHolidays: ReadonlyMap<string, string> = fr;
