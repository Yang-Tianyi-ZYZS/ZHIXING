import { tr } from "../locale";
import type { EventInput, ImportResult } from "./calendarFiles";
import { calendarMark, type Calendars } from "./holidays";
import { lunarDay } from "./lunarCalendar";

export type LocalEvent = EventInput & { id: string };
export type UserCalendar = {
  id: string; name: string; color: string; visible: boolean; events: LocalEvent[];
};
export type CalendarTarget = { screen: "list" | "new" | "import" | "event"; id?: string; event?: LocalEvent };
export const eventKinds = { event: "普通事件", holiday: "放假", work: "上班", anniversary: "纪念日" };
export const repeatKinds = { none: "不重复", yearly: "每年", lunar: "每年农历" };
export const palette = ["#087f73","#3661d6","#8846c1","#c24278","#d06226","#498633","#45647c"];
export const eventLimit = 10000;
export const calendarLimit = 64;
export const limitError = "自定义日历最多 64 个，日程合计最多 10000 条。";
export const dateError = "日期或事件名称无效";
export function validEvent(e: EventInput) {
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(e.date) || !Number.isFinite(Date.parse(e.date))
    || new Date(e.date).toISOString().slice(0, 10) !== e.date) return false;
  return !!e.name.trim() && Array.from(e.name).length <= 120 && !/[\x00-\x1f\x7f-\x9f]/.test(e.name)
    && (e.repeat !== "lunar" || !!lunarDay(e.date));
}
export const normalized = (s: string) => s.normalize("NFKC").trim().toLowerCase();
export function eventKey(e: EventInput) {
  return [e.date, normalized(e.name), e.kind, e.repeat].join("\u0000");
}
export function previewImport(input: ImportResult, existing: EventInput[]) {
  const seen = new Set(existing.map(eventKey));
  const fresh: EventInput[] = [];
  const duplicates: EventInput[] = [];
  let invalid = input.invalid;
  for (const item of input.events) {
    if (!validEvent(item)) { invalid++; continue; }
    const key = eventKey(item);
    if (seen.has(key)) duplicates.push(item);
    else { fresh.push(item); seen.add(key); }
  }
  return { fresh, duplicates, invalid };
}

type Hit = { calendarId: string; calendarName: string; color: string; event: LocalEvent };
export function calendarIndex(data: UserCalendar[]) {
  const byKey = new Map<string, Hit[]>();
  let anyLunar = false;
  for (const c of data) {
    if (!c.visible) continue;
    for (const event of c.events) {
      const key = event.repeat === "yearly" ? event.date.slice(5)
        : event.repeat === "lunar" ? "lunar:" + lunarDay(event.date)?.key : event.date;
      if (event.repeat === "lunar") anyLunar = true;
      const group = byKey.get(key) ?? [];
      group.push({ calendarId: c.id, calendarName: c.name, color: c.color, event });
      byKey.set(key, group);
    }
  }
  return (day: string) => {
    if (!byKey.size) return [];
    const lunar = anyLunar && lunarDay(day);
    const result = [...(byKey.get(day) || []), ...(byKey.get(day.slice(5)) || [])];
    if (lunar) result.push(...(byKey.get("lunar:" + lunar.key) || []));
    return result.filter(({ event }) => day >= event.date);
  };
}

export function dayInfo(day: string, enabled: Calendars, custom: Hit[]) {
  const base = calendarMark(day, enabled);
  if (!base && !custom.length) return;
  const first = custom[0]?.event;
  const flag = first?.kind === "holiday" ? tr("休") : first?.kind === "work" ? tr("班") : "";
  const labels = custom.slice(0, 3).map(({ calendarName, event }) => calendarName + " · " + event.name);
  if (custom.length > 3) labels.push("+" + (custom.length - 3));
  return {
    ...(base ?? {
      kind: "custom", flag, label: Array.from(first.name).slice(0, 2).join(""),
      jpTitle: "", jpLabel: "", localTitle: "", regions: [], shared: "",
    }),
    title: [base?.title, ...labels].filter(Boolean).join(" · "), custom,
  };
}
