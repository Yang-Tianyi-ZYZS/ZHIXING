import { isCustomWorkdayRule } from "./workdays";
import { displayTime, format, sundayFirst } from "./regional";
import { language, tr } from "../locale";
import { nextRepeatDate } from "./recurrence";
import type { ListItem, TaskPatch, TaskRow } from "../api";

export const pad = (n: number) => String(n).padStart(2, "0");
export function iso(d = new Date()) {
  return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
}
export const localTime = (d = new Date()) => iso(d) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
export const date = (s: string) => new Date(s.slice(0, 10) + "T12:00:00");
export const days = (a: string, b: string) =>
  Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);
export function move(s: string, n: number) {
  const d = date(s);
  d.setDate(d.getDate() + n);
  return iso(d);
}
export function month(s: string, n: number) {
  const d = date(s);
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  return iso(d);
}
export const mondayOf = (s: string) => move(s, -((date(s).getDay() + 6) % 7));
export const week = (s: string) => sundayFirst() ? move(s, -date(s).getDay()) : mondayOf(s);
export const weekName = (s: string) =>
  language() === "zh"
    ? "日一二三四五六"[date(s).getDay()]
    : date(s).toLocaleDateString(language(), { weekday: "short" });
export const weekday = (s: string) => (language() === "zh" ? "星期" + weekName(s) : weekName(s));
export const md = (s: string) =>
  language() !== "zh"
    ? date(s).toLocaleDateString(language(), { month: "short", day: "numeric" })
    : Number(s.slice(5, 7)) + " 月 " + Number(s.slice(8, 10)) + " 日";
export const ym = (s: string) =>
  language() !== "zh"
    ? date(s).toLocaleDateString(language(), { month: "short", year: "numeric" })
    : s.slice(0, 4) + " 年 " + Number(s.slice(5, 7)) + " 月";
export const short = (s: string) => Number(s.slice(5, 7)) + "/" + Number(s.slice(8, 10));
export function pretty(s: string, today = iso()) {
  const n = days(today, s);
  return (
    (n === 0
      ? tr("今天")
      : n === 1
        ? tr("明天")
        : n === -1
          ? tr("昨天")
          : n === 2
            ? tr("后天")
            : n > 2 && n < 7
              ? (language() === "zh" ? "周" : "") + weekName(s)
              : md(s)) + (s.length > 10 ? " " + displayTime(s.slice(11, 16)) : "")
  );
}
// The recurrence anchor is also the due day of the active occurrence.
// A reminder is independent and must never shorten the day.
export function deadlineDate(t: TaskRow) {
  return t.dueDate || undefined;
}
export function overdue(t: TaskRow, now = new Date()) {
  const due = deadlineDate(t);
  if (t.completed || !due) return false;
  return t.dueTime ? +new Date(due + "T" + t.dueTime) < +now : due < iso(now);
}
export function compareDeadline(a: TaskRow, b: TaskRow) {
  const left = deadlineDate(a), right = deadlineDate(b);
  if (!left || !right) return Number(!!right) - Number(!!left);
  if (left !== right) return left < right ? -1 : 1;
  // A date-only deadline lasts through the whole day, even after 23:59.
  const x = a.dueTime || "24:00", y = b.dueTime || "24:00";
  return x === y ? 0 : x < y ? -1 : 1;
}
export function repeatLabel(t: { repeatRule?: string; dueDate?: string | null; planStart?: string | null; remindAt?: string | null }) {
  const [kind, n] = (t.repeatRule || "").split(":");
  const anchor = t.dueDate || t.planStart || t.remindAt?.slice(0, 10);
  if (kind === "daily") return tr("每天");
  if (kind === "weekdays") return tr("工作日");
  if (isCustomWorkdayRule(kind)) {
    const days = [...kind.slice("workdays-".length)].map(d => weekName("2024-01-0" + d));
    return tr("每周") + " · " + days.join(language() === "en" ? ", " : "、");
  }
  if (kind === "workdays-jp") return tr("日本工作日");
  if (kind === "workdays-cn") return tr("中国工作日");
  if (kind === "weekly") {
    if (!anchor) return tr("每周");
    if (language() === "zh") return "每周" + weekName(anchor);
    const day = weekday(anchor);
    return language() === "ja" ? "毎週" + day : "Every " + day;
  }
  if (kind === "monthly") {
    const num = Number(n || anchor?.slice(8, 10));
    if (!num) return tr("每月");
    return language() === "en" ? "Monthly · Day " + num :
      language() === "ja" ? "毎月" + num + "日" : "每月" + num + "日";
  }
  return "";
}
export const scheduled = (t: TaskRow) => !!(t.remindAt || deadlineDate(t) || (!t.repeatRule && t.planStart));
export const occurs = (t: TaskRow, s: string) =>
  t.remindAt?.startsWith(s) ||
  (!t.repeatRule && (t.dueDate === s || !!(t.planStart && t.planStart <= s && (t.planEnd || t.planStart) >= s)));
export function mean(list: TaskRow[]) {
  return list.length ? Math.round(list.reduce((n, t) => n + t.progress, 0) / list.length) : 0;
}

function cn(s: string): number {
  if (!s) return 0;
  const digits = s.replace(/[零〇一二两三四五六七八九]/g, (v) =>
    String("零一二三四五六七八九".indexOf(v === "两" ? "二" : v === "〇" ? "零" : v)),
  );
  if (/^\d+$/.test(digits)) return Number(digits);
  const tens = /^([1-9]?)十(\d?)$/.exec(digits);
  return tens ? Number(tens[1] || 1) * 10 + Number(tens[2]) : -1;
}
const timeRE =
  /(?:(凌晨|早上|上午|中午|下午|傍晚|晚上|今晚|明早|早)\s*)?([零〇一二三四五六七八九十两\d]{1,3})(?::(\d{2})|[点时](半|一刻|三刻|[零〇一二三四五六七八九十\d]{1,3}分?)?)/gu;
const startsWithClock = new RegExp("^" + timeRE.source, "u");

// Keep unsupported interval, ordinal, regional and multi-day phrases as typed.
// Reserve an attached clock too, to avoid a spurious one-off reminder today.
const unsupportedRepeats = [
  /每个?(?:中国|日本)工作日/,
  /每\s*(?:隔\s*)?[零〇一二三四五六七八九十两\d]+\s*(?:个\s*)?(?:周|星期|礼拜)(?:\s*一次)?(?:\s*(?:的\s*)?(?:周|星期|礼拜)?[一二三四五六日天])?/,
  /每个?月\s*(?:最后|倒数|第)\s*(?:[零〇一二三四五六七八九十两\d]+\s*)?(?:个\s*)?(?:周|星期|礼拜)[一二三四五六日天]/,
  /每个?(?:周|星期|礼拜)\s*[零〇一二三四五六七八九十两\d]+\s*次/,
  /每个?(?:周|星期|礼拜)[一二三四五六日天](?:\s*[、和至到/-]\s*(?:周|星期|礼拜)?[一二三四五六日天])+/,
].map(rule => new RegExp(rule.source + "(?:\\s*" + timeRE.source + "(?:\\s*提醒我?)?)?", "gu"));

// Keep the source and the matching view aligned, including around emoji.
// Consumed tokens leave a gap, so their neighbours cannot form new tokens.
// Protected text stays in the title and never reaches shorter date patterns.
class InputWords {
  constructor(
    readonly raw: string,
    public text = raw.replace(/[０-９：]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)),
    private readonly used = new Uint8Array(raw.length),
  ) {}
  take(hit: RegExpMatchArray) {
    const start = hit.index!, end = start + hit[0].length;
    this.used.fill(1, start, end);
    this.text = this.text.slice(0, start) + " ".repeat(end - start) + this.text.slice(end);
  }
  protect(rule: RegExp) {
    this.text = this.text.replace(rule, token => "_".repeat(token.length));
  }
  chunks() {
    return Array.from(this.text.matchAll(/[^,，；;]+/g), hit => {
      const start = hit.index!, end = start + hit[0].length;
      return new InputWords(this.raw.slice(start, end), hit[0], this.used.subarray(start, end));
    });
  }
  title() {
    return this.raw.split("").filter((_, i) => !this.used[i]).join("").trim();
  }
}

const dateRE =
  /大后天|后天|明天|今天|今晚|明早|明晚|今早|(下下|下|本|这)?(?:周|星期)([一二三四五六日天])|(?<!\d)(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})(?!\d)[日号]?/gu;

function findDate(text: string) {
  for (const hit of text.matchAll(dateRE)) {
    // Explicit years, 月/日/号 and relative dates are unambiguous. Only
    // short M/D or M-D forms need context to distinguish quantities.
    if (!hit[4] || hit[3] || /[月日号]/.test(hit[0])) return hit;
    const before = text.slice(0, hit.index);
    const after = text.slice(hit.index! + hit[0].length).trimStart();
    if (/[A-Za-z\d.:/_-]$/.test(before) || /第\s*$/.test(before)) continue;
    if (/^(?:截止|之前|最迟|前)/.test(after) || /(?:截止|最迟)\s*$/.test(before) || startsWithClock.test(after))
      return hit;
    // A bare M/D at the start of a title can equally be a fraction or score.
    if (hit[0].includes("/")) continue;
    if (/^(?:的|斤|两|克|千克|公斤|升|毫升|杯|勺|元|块|件|份|盒|箱|本|页|章|条|个|次|人|米|厘米|毫米|小时|分钟|天|周|点|%|kg|mg|ml|km|cm|mm|g\b|[./:：_-])/i.test(after))
      continue;
    if (!before || /\s$|(?:于|在|到|截至|截止|计划|安排|日期)$/.test(before)) return hit;
  }
}
type Parsed = {
  title: string;
  patch: TaskPatch;
  listId?: string;
  warning?: string;
  ambiguous?: boolean;
  tags: string[];
};

export function previewTaskInput(input: string, lists: ListItem[], recognize: boolean, meridiem?: 0 | 12): Parsed {
  if (!recognize) return { title: input.trim(), patch: {}, tags: [] };
  return parseInput(input, lists, new Date(), meridiem);
}

export function parseInput(
  input: string,
  lists: ListItem[] = [],
  now = new Date(),
  meridiem?: 0 | 12,
): Parsed {
  const raw = input.trim(),
    today = iso(now);
  const out: Parsed = { title: raw, patch: {}, tags: [] },
    p = out.patch;
  const words = new InputWords(raw);
  const fail = (warning: string) => ({ ...out, warning: tr(warning) });
  const project = raw.match(/(?:^|\s)#([^\s#]+)/);
  if (project) {
    const name = project[1];
    const matches = lists.filter((l) => l.name === name);
    if (matches.length !== 1) return fail("请确认项目名称，或保留原文");
    out.listId = matches[0].id;
    out.tags.push(name);
    words.take(project);
  }
  const important = words.text.match(/[!！]重要/);
  if (important) {
    p.importance = 2;
    out.tags.push(tr("重要"));
    words.take(important);
  }
  for (const rule of unsupportedRepeats) words.protect(rule);
  const lead = words.text.match(/提前\s*(半|[零〇一二三四五六七八九十两\d]+)\s*(刻钟|分钟|小时|天)\s*提醒我?/);
  if (lead) {
    const minutes = (lead[1] === "半" ? 0.5 : cn(lead[1])) * ({ 刻钟: 15, 分钟: 1, 小时: 60, 天: 1440 }[lead[2]] || 1);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 525600) return fail("请检查时间范围");
    p.advance = minutes;
    words.take(lead);
  }
  const after = words.text.match(/(半|[零〇一二三四五六七八九十两\d]+)(分钟|小时)后提醒我?/);
  if (after) {
    const n = (after[1] === "半" ? 0.5 : cn(after[1])) * (after[2] === "小时" ? 60 : 1);
    const at = new Date(+now + 60000 * n);
    if (!Number.isInteger(n) || n < 0 || !Number.isFinite(+at) || at.getFullYear() > 9999)
      return fail("请检查时间范围");
    p.remindAt = localTime(at);
    words.take(after);
  }
  function dayOfWeek(day: string, prefix?: string) {
    const d = move(
      week(today),
      (sundayFirst() ? "日一二三四五六" : "一二三四五六日").indexOf(day.replace("天", "日")) + (prefix === "下下" ? 14 : prefix === "下" ? 7 : 0),
    );
    return !prefix && d < today ? move(d, 7) : d;
  }
  const names: string[] = [];
  for (const part of words.chunks()) {
    const orig = part.text;
    let d = "",
      start = "",
      end = "";
    const recur = part.text.match(/每天|每个?工作日|每月(\d{1,2})[号日]|每个?(?:周|星期|礼拜)([一二三四五六日天])/);
    if (recur) {
      if (recur[1]) {
        const n = Number(recur[1]);
        if (n < 1 || n > 31) return fail("每月日期应在 1 至 31 之间");
        const monthly = (offset: number) =>
          move(
            month(today, offset),
            Math.min(n, days(month(today, offset), month(today, offset + 1))) - 1,
          );
        d = monthly(0);
        if (d < today) d = monthly(1);
        p.repeatRule = "monthly:" + n;
      } else if (recur[2]) {
        p.repeatRule = "weekly";
        d = dayOfWeek(recur[2]);
      } else {
        p.repeatRule = recur[0] === "每天" ? "daily" : format.workdays;
        d = nextRepeatDate({rule: p.repeatRule, now});
      }
      part.take(recur);
      out.tags.push(recur[0]);
    }
    let period = "";
    // An explicit weekly cadence owns this clause's day. A second date
    // in the title (e.g. 每周五准备下周一的资料) cannot move the series.
    const when = recur?.[2] ? undefined : findDate(part.text);
    if (when) {
      if (when[4]) {
        d = (when[3] || today.slice(0, 4)) + "-" + pad(+when[4]) + "-" + pad(+when[5]);
        if (iso(date(d)) !== d) return fail("日期不存在，请检查年月日");
        if (!when[3] && d < today) d = String(now.getFullYear() + 1) + d.slice(4);
        if (iso(date(d)) !== d) return fail("日期不存在，请检查年月日");
      } else if (when[2]) {
        d = dayOfWeek(when[2], when[1]);
      } else
        d = move(
          today,
          when[0] === "大后天" ? 3 : when[0] === "后天" ? 2 : when[0].startsWith("明") ? 1 : 0,
        );
      period = when[0].endsWith("晚") ? "晚上" : when[0].endsWith("早") ? "上午" : "";
      part.take(when);
    }
    let startOffset = 0, endOffset = 0;
    function takeTime(finishing = false) {
      const t = Array.from(part.text.matchAll(timeRE)).find((match) => !/第\s*$/.test(part.text.slice(0, match.index)));
      if (!t) return "";
      const previous = period;
      period = t[1] || period;
      let offset = finishing ? startOffset : 0;
      let h = cn(t[2]);
      const mm = t[3]
        ? +t[3]
        : t[4] === "半"
          ? 30
          : t[4] === "一刻"
            ? 15
            : t[4] === "三刻"
              ? 45
              : cn(t[4]?.replace("分", "") || "");
      if (h < 0 || h > 24 || mm < 0 || mm > 59 || (h === 24 && mm !== 0)) return "bad";
      // "今晚十二点" ends tonight. An unqualified "明天零点" starts tomorrow.
      if (h === 24 || ((period === "晚上" || period === "今晚") && (h === 0 || h === 12))) {
        h = 0;
        offset = 1;
        period = "凌晨";
      } else if (h > 0 && h < 12 && /下午|晚上|中午|傍晚|今晚/.test(period)) h += 12;
      else if (h === 12 && /凌晨|上午|早/.test(period)) h = 0;
      else if (!period && h > 0 && h <= 7 && t[3] === undefined) {
        if (meridiem === undefined) out.ambiguous = true;
        h += meridiem || 0;
      }
      if (finishing && previous === "晚上" && period === "凌晨") offset = 1;
      if (finishing) endOffset = offset;
      else startOffset = offset;
      part.take(t);
      return pad(h) + ":" + pad(mm);
    }
    if (d || /提醒|截止|[点时]前|^(凌晨|上午|中午|下午|晚上|早上|早|傍晚)|^\d{1,2}:|^(?:00?|零|〇|24|二十四)点/.test(part.text.trimStart()))
      start = takeTime();
    const separator = start && part.text.match(/^\s*(到|至|~|-)/);
    if (separator) {
      end = takeTime(true);
      if (end) part.take(separator);
    }
    if (start === "bad" || end === "bad" || (end && endOffset === startOffset && end <= start))
      return fail("请检查时间范围");
    if (startOffset && p.repeatRule && p.repeatRule !== "daily" && p.repeatRule !== "weekly")
      return fail("请直接填写重复提醒的时间");
    if (start) d = startOffset ? move(d || today, startOffset) : d || today;
    if (d) {
      const alert = part.text.match(/提醒我?/);
      const deadline = part.text.match(/截止|之前|最迟|^\s*前|前\s*$/);
      if (alert) {
        if (!start) return fail("请补充提醒的具体时间");
        if (p.remindAt) return fail("请分开输入两次提醒");
        p.remindAt = d + "T" + start;
        part.take(alert);
      } else if (deadline) {
        if (p.dueDate) return fail("请分别添加这两件事");
        p.dueDate = d;
        p.dueTime = start;
        part.take(deadline);
      } else {
        if (p.planStart) return fail("请分别添加这两件事");
        p.planStart = d;
        p.planEnd = end && endOffset > startOffset ? move(d, 1) : d;
        p.planFrom = start;
        p.planUntil = end;
        if (d === today) p.inToday = true;
      }
    }
    const title = part.title();
    if (title && part.text !== orig && names.length) return fail("识别到多个事项，请分别添加");
    if (title) names.push(title);
  }
  if (p.repeatRule) {
    if (p.planUntil || p.dueDate) return fail("重复任务只需选择频率和提醒，请去掉计划区间或截止日期");
    const reference = p.planStart || p.remindAt?.slice(0, 10) || today;
    let reminder = p.remindAt?.slice(11, 16) || p.planFrom || "";
    if (p.advance !== undefined) {
      if (!reminder) return fail("请补充提醒的具体时间");
      if (p.remindAt) return fail("请选择固定提醒或提前提醒");
      const at = localTime(new Date(+new Date(reference + "T" + reminder) - 60000 * p.advance));
      if (!at.startsWith(reference)) return fail("请直接填写重复提醒的时间");
      reminder = at.slice(11);
    }
    p.dueDate = nextRepeatDate({ rule: p.repeatRule, weekday: date(reference).getDay(), reminder, now });
    p.dueTime = "";
    p.advance = -1;
    if (reminder) p.remindAt = p.dueDate + "T" + reminder;
    delete p.inToday;
    delete p.planStart;
    delete p.planEnd;
    delete p.planFrom;
    delete p.planUntil;
  }
  if (!p.repeatRule && p.advance !== undefined) {
    if (p.remindAt) return fail("请选择固定提醒或提前提醒");
    const due = p.dueDate && p.dueTime;
    const stamp = due ? p.dueDate + "T" + p.dueTime
      : p.planStart && p.planFrom ? p.planStart + "T" + p.planFrom : "";
    if (!stamp) return fail("请先说明计划开始或截止的日期和时间");
    p.remindAt = localTime(new Date(+new Date(stamp) - 60000 * p.advance));
    // The database only supports relative reminders for deadlines. Store a
    // reminder calculated from the planned start as an independent alarm.
    if (!due) p.advance = -1;
  }
  if (p.planStart)
    out.tags.push(
      pretty(p.planStart, today) +
        (p.planFrom ? " " + displayTime(p.planFrom) + (p.planUntil ? "–" + displayTime(p.planUntil) : "") : "") +
        tr(" 计划"),
    );
  if (p.dueDate && !p.repeatRule)
    out.tags.push(pretty(p.dueDate, today) + (p.dueTime ? " " + displayTime(p.dueTime) : "") + tr(" 截止"));
  if (p.remindAt) out.tags.push((p.repeatRule ? displayTime(p.remindAt.slice(11)) : pretty(p.remindAt, today)) + tr(" 提醒"));
  if (!out.tags.length) return out;
  out.title = names.join("，").trim();
  if (!out.title) return fail("请填写任务名称");
  if (out.ambiguous) return fail("请选择上午或下午");
  if (p.remindAt && p.remindAt < localTime(now)) return fail("提醒时间已过，请调整时间");
  return out;
}
