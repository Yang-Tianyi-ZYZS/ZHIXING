// Japanese civil dates published by the Cabinet Office and NAOJ.
// https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html
// https://eco.mtk.nao.ac.jp/koyomi/yoko/2025/rekiyou251.html
// The generic 休日 entries use the customary names 振替休日 (Article 3(2))
// and 国民の休日 (Article 3(3)). Add future years only after publication.
import schedule from "./japanSchedule.json";
export const japanHolidays: Readonly<Record<string, string>> = Object.freeze(schedule);
