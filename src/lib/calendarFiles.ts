export type EventInput = {
  date: string;
  name: string;
  kind: "holiday" | "work" | "anniversary" | "event";
  repeat: "none" | "yearly" | "lunar";
};

export type ImportResult = { events: EventInput[]; invalid: number };

const encoder = new TextEncoder();
const dayMs = 86400000;
const headers = ["日期", "名称", "类型", "重复方式"];
const kinds = { holiday: "放假", work: "上班", anniversary: "纪念日", event: "普通事件" };
const repeats = { none: "不重复", yearly: "每年", lunar: "每年农历" };

function checkSize(bytes: number) {
  if (bytes > 5 * 1024 * 1024) throw new Error("日历文件不能超过 5 MiB");
}

function checkCount(count: number) {
  if (count > 10000) throw new Error("日历事件不能超过 10000 条");
}

function encode(text: string) {
  const bytes = encoder.encode(text);
  checkSize(bytes.length);
  return bytes;
}

function decode(bytes: Uint8Array, csv = false) {
  checkSize(bytes.byteLength);
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" :
    bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "";
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const encodings = utf16 ? [utf16] : csv && !bom ? ["utf-8", "shift_jis", "gb18030"] : ["utf-8"];
  // Unfold before UTF-8 decoding because some producers wrap mid-codepoint.
  if (!csv && !utf16) {
    const unfolded = new Uint8Array(bytes.length);
    let n = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 13 || bytes[i] === 10) {
        const next = i + (bytes[i] === 13 && bytes[i + 1] === 10 ? 2 : 1);
        if (bytes[next] === 32 || bytes[next] === 9) {
          i = next;
          continue;
        }
      }
      unfolded[n++] = bytes[i];
    }
    bytes = unfolded.subarray(0, n);
  }
  for (const encoding of encodings) {
    try {
      const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
      // GBK and Shift-JIS overlap. Prefer Japanese only when the header matches.
      if (encoding === "shift_jis" && !/日付|年月日|開始日|国民の祝日・休日月日/.test(text.split(/\r|\n/, 1)[0]))
        continue;
      return text;
    } catch {
      // Excel may save local Simplified Chinese CSVs in GBK instead of UTF-8.
    }
  }
  throw new Error("无法识别日历文件编码");
}

// Calendar dates are civil days. UTC arithmetic avoids a local time zone or DST shift.
function civilDate(text: string) {
  const raw = text.trim().normalize("NFKC").replace(/[年月]/g, "-").replace(/日$/, "");
  const match = /^([1-9]\d{3})(?:[-/.](\d{1,2})[-/.](\d{1,2})|(\d\d)(\d\d))$/.exec(raw);
  if (!match) return "";
  const day = [match[1], (match[2] || match[4]).padStart(2, "0"), (match[3] || match[5]).padStart(2, "0")].join("-");
  const parsed = new Date(day);
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(day) ? day : "";
}

function cleanName(raw: string) {
  const name = raw.trim().replace(/[\r\n\t]+/g, " ");
  if (name.length > 240 || [...name].length > 120 || /[\x00-\x1f\x7f-\x9f]/.test(name)) return "";
  return name;
}

function validated(event: EventInput): EventInput {
  const name = cleanName(event.name);
  if (!name || civilDate(event.date) !== event.date || !event.date ||
      !Object.prototype.hasOwnProperty.call(kinds, event.kind) || !Object.prototype.hasOwnProperty.call(repeats, event.repeat))
    throw new Error("日期或事件名称无效");
  return { ...event, name };
}

const key = (s: string) => s.trim().normalize("NFKC").toLowerCase().replace(/[\s_()-]/g, "");

function aliases<T extends string>(entries: Record<T, string[]>) {
  const map = new Map<string, T>();
  for (const id of Object.keys(entries) as T[]) {
    for (const label of [id, ...entries[id]]) map.set(key(label), id);
  }
  return map;
}

const columns = aliases({
  date: ["日期", "公历日期", "开始日期", "日付", "年月日", "開始日", "国民の祝日・休日月日", "start date", "event date", "dtstart"],
  name: ["名称", "事件", "事件名称", "节日名称", "标题", "事项", "名前", "イベント名", "予定名", "件名", "タイトル", "国民の祝日・名称", "title", "summary", "subject", "event", "event name"],
  kind: ["类型", "事件类型", "类别", "種類", "種別", "タイプ", "区分", "type", "category", "event type"],
  repeat: ["重复方式", "重复", "循环", "重复规则", "繰り返し", "繰り返し方法", "繰返し", "リピート", "recurrence", "frequency", "repeat type", "repeat mode"],
});
const kindNames = aliases({
  holiday: ["放假", "节假日", "假日", "休息日", "休日", "祝日", "休み", "休", "day off"],
  work: ["上班", "工作日", "调休上班", "补班", "出勤日", "勤務日", "出勤", "振替出勤", "班", "workday", "working day", "make-up workday"],
  anniversary: ["纪念日", "生日", "記念日", "誕生日", "birthday"],
  event: ["普通事件", "事件", "普通", "一般", "通常", "イベント", "予定", "normal"],
});
const repeatNames = aliases({
  none: ["不重复", "无", "なし", "繰り返しなし", "once", "never", "no repeat"],
  yearly: ["每年", "每年重复", "每年公历", "毎年", "annual", "annually", "every year"],
  lunar: ["每年农历", "农历每年", "农历", "毎年旧暦", "旧暦毎年", "旧暦", "lunar yearly", "yearly lunar"],
});

// CSV quoting alone does not stop spreadsheets evaluating formulas. Escape a
// literal leading apostrophe too, so repeated export/import is reversible.
const formula = /^'*\s*[=+\-@＝＋－＠]/u;

function readRows(rows: Iterable<string[]>, csv: boolean): ImportResult {
  const result: ImportResult = { events: [], invalid: 0 };
  let fields: Map<string, number> | undefined;
  let size = 0;
  let defaultKind: EventInput["kind"] = "event";
  for (const row of rows) {
    if (!csv) {
      for (const field of row) size += encoder.encode(field).length;
      checkSize(size);
    }
    if (row.every((field) => !field.trim())) continue;
    if (!fields) {
      fields = new Map();
      if (/^\d{4}(?:[-./年]|\d{4}$)/.test((row[0] ?? "").trim().normalize("NFKC"))) {
        fields = new Map([["date", 0], ["name", 1], ["kind", 2], ["repeat", 3]]);
      } else {
        row.forEach((field, index) => {
          const column = columns.get(key(field));
          if (column) {
            if (fields!.has(column)) throw new Error("无法识别日历表头");
            fields!.set(column, index);
          }
        });
        if (!fields.has("name") || !fields.has("date")) throw new Error("无法识别日历表头");
        if (row[fields.get("name")!].trim() === "国民の祝日・名称") defaultKind = "holiday";
        continue;
      }
    }
    checkCount(result.events.length + result.invalid + 1);
    const cell = (column: string) => row[fields!.get(column) ?? -1]?.trim() ?? "";
    const date = civilDate(cell("date"));
    const raw = cell("name");
    const name = cleanName(csv && raw.startsWith("'") && formula.test(raw) ? raw.slice(1) : raw);
    const kind = cell("kind") ? kindNames.get(key(cell("kind"))) : defaultKind;
    const repeat = cell("repeat") ? repeatNames.get(key(cell("repeat"))) : "none";
    if (date && name && kind && repeat) result.events.push({ date, name, kind, repeat });
    else result.invalid++;
  }
  return result;
}

export function parseTable(rows: string[][]): ImportResult {
  return readRows(rows, false);
}

export function exportTable(events: EventInput[]): string[][] {
  checkCount(events.length);
  return [headers.slice(), ...events.map((event) => {
    const { date, name, kind, repeat } = validated(event);
    return [date, name, kinds[kind], repeats[repeat]];
  })];
}

function* csvRows(text: string) {
  const directive = /^sep=([,;\t])(?:\r\n|\n|\r)/i.exec(text);
  const separator = directive?.[1] ?? /^[^\r\n,;\t]*([,;\t])/.exec(text)?.[1] ?? ",";
  let i = directive?.[0].length ?? 0;
  let row: string[] = [];
  while (i < text.length) {
    if (text[i] === '"') {
      const start = ++i;
      for (;;) {
        i = text.indexOf('"', i);
        if (i < 0) throw new Error("CSV 格式错误");
        if (text[i + 1] !== '"') break;
        i += 2;
      }
      row.push(text.slice(start, i++).replace(/""/g, '"'));
      while (text[i] === " ") i++;
    } else {
      const start = i;
      while (i < text.length && text[i] !== separator && text[i] !== "\r" && text[i] !== "\n") {
        if (text[i] === '"') throw new Error("CSV 格式错误");
        i++;
      }
      row.push(text.slice(start, i));
    }
    if (text[i] === separator) {
      i++;
      continue;
    }
    if (i < text.length && text[i] !== "\n" && text[i] !== "\r") throw new Error("CSV 格式错误");
    if (text[i] === "\r") i++;
    if (text[i] === "\n") i++;
    yield row;
    row = [];
  }
  if (row.length) yield row;
}

export function parseCsv(bytes: Uint8Array): ImportResult {
  return readRows(csvRows(decode(bytes, true)), true);
}

export function exportCsv(events: EventInput[]): Uint8Array {
  const lines = exportTable(events).map((row) =>
    row.map((cell) => '"' + (formula.test(cell) ? "'" : "") + cell.replace(/"/g, '""') + '"').join(","),
  );
  return encode("\uFEFF" + lines.join("\r\n") + "\r\n");
}

type Property = { value: string; params: string };
type Fields = Map<string, Property>;

// Only event fields are interpreted. URI properties, links and attachments
// remain inert text, and alarms / time zone components cannot supply event data.
const supported = new Set([
  "DTSTART", "DTEND", "DURATION", "SUMMARY", "RRULE", "STATUS", "X-ZHIXING-KIND", "X-ZHIXING-REPEAT",
]);
const exceptions = new Set(["EXRULE", "EXDATE", "RECURRENCE-ID", "RDATE"]);

function readProperty(line: string) {
  // A quoted parameter may itself contain a colon, e.g. an ALTREP URI.
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    if (!quoted && line[i] === ":") {
      const head = line.slice(0, i).toUpperCase();
      const name = head.split(";", 1)[0];
      return { name, params: head.slice(name.length), value: line.slice(i + 1) };
    }
  }
}

function icsDate(field?: Property) {
  if (!field) return;
  const parts = /^(\d{8})(T(?:[01]\d|2[0-3])[0-5]\d(?:[0-5]\d)?Z?)?$/i.exec(field.value);
  if (!parts) return;
  const timed = !!parts[2];
  const type = /;VALUE="?([^";]+)/.exec(field.params)?.[1];
  if (type && type !== (timed ? "DATE-TIME" : "DATE")) return;
  const date = civilDate(parts[1]);
  if (date) return { date, timed };
}

function sameDayYearly(rule: string, date: string) {
  // Only an unlimited recurrence of this exact month and day is representable.
  const seen = new Set<string>();
  for (const pair of rule.toUpperCase().split(";")) {
    const [part, value, extra] = pair.split("=");
    if (!value || extra !== undefined || seen.has(part)) return false;
    seen.add(part);
    switch (part) {
      case "FREQ": if (value !== "YEARLY") return false; break;
      case "INTERVAL": if (!/^0*1$/.test(value)) return false; break;
      case "BYMONTH": if (!/^\d+$/.test(value) || +value !== +date.slice(5, 7)) return false; break;
      case "BYMONTHDAY": if (!/^\+?\d+$/.test(value) || +value !== +date.slice(8)) return false; break;
      case "WKST": if (!/^(MO|TU|WE|TH|FR|SA|SU)$/.test(value)) return false; break;
      default: return false;
    }
  }
  return seen.has("FREQ");
}

function readEvent(fields: Fields, result: ImportResult) {
  const value = (id: string) => fields.get(id)?.value;
  const start = icsDate(fields.get("DTSTART"));
  const summary = fields.get("SUMMARY");
  if (!start || !summary || /;ENCODING=/.test(summary.params) ||
      value("STATUS")?.toUpperCase() === "CANCELLED") return false;
  const name = cleanName(summary.value.replace(/\\([\\,;:nN])/g, (_, c: string) =>
    c.toLowerCase() === "n" ? "\n" : c,
  ));
  const kind = kindNames.get(key(value("X-ZHIXING-KIND") ?? "event"));
  const rule = value("RRULE");
  const repeat = repeatNames.get(key(value("X-ZHIXING-REPEAT") ?? (rule ? "yearly" : "none")));
  if (!name || !kind || !repeat || (start.timed && repeat !== "none")) return false;
  if (rule !== undefined && (repeat !== "yearly" || !sameDayYearly(rule, start.date))) return false;

  // Timed appointments keep the date as written in DTSTART, with no UTC /
  // local conversion. All-day DTEND is exclusive (RFC 5545 section 3.6.1).
  const stamp = Date.parse(start.date);
  let count = 1;
  if (fields.has("DTEND")) {
    const end = icsDate(fields.get("DTEND"));
    if (!end || start.timed !== end.timed || fields.has("DURATION")) return false;
    if (!start.timed) count = (Date.parse(end.date) - stamp) / dayMs;
  } else if (!start.timed && fields.has("DURATION")) {
    const duration = /^\+?P(\d+)(D|W)$/i.exec(value("DURATION")!);
    if (!duration) return false;
    count = +duration[1] * (duration[2].toUpperCase() === "W" ? 7 : 1);
  }
  if (count < 1) return false;
  checkCount(result.events.length + result.invalid + count);
  if (stamp + (count - 1) * dayMs > Date.parse("9999-12-31")) return false;
  for (let i = 0; i < count; i++) {
    const date = new Date(stamp + i * dayMs).toISOString().slice(0, 10);
    result.events.push({ date, name, kind, repeat });
  }
  return true;
}

export function parseIcs(bytes: Uint8Array): ImportResult {
  const text = decode(bytes).replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "");
  const result: ImportResult = { events: [], invalid: 0 };
  const stack: string[] = [];
  let fields: Fields | undefined;
  let invalid = false;
  let calendar = false;
  for (const [line] of text.matchAll(/[^\n]+/g)) {
    if (!line.trim()) continue;
    const block = /^(BEGIN|END):([A-Z0-9-]+)\s*$/i.exec(line);
    if (block) {
      const type = block[2].toUpperCase();
      if (block[1].toUpperCase() === "BEGIN") {
        if (type === "VCALENDAR") {
          if (stack.length) throw new Error("ICS 格式错误");
          calendar = true;
        } else if (type === "VEVENT") {
          if (stack.length && stack[stack.length - 1] !== "VCALENDAR") throw new Error("ICS 格式错误");
          fields = new Map();
          invalid = false;
        }
        stack.push(type);
      } else {
        if (stack.pop() !== type) throw new Error("ICS 格式错误");
        if (type === "VEVENT") {
          checkCount(result.events.length + result.invalid + 1);
          if (invalid || !fields || !readEvent(fields, result)) result.invalid++;
          fields = undefined;
        }
      }
      continue;
    }
    if (!fields || stack[stack.length - 1] !== "VEVENT") continue;
    const field = readProperty(line);
    if (!field || exceptions.has(field.name) || fields.has(field.name)) invalid = true;
    else if (supported.has(field.name)) fields.set(field.name, field);
  }
  if (stack.length || (!calendar && !result.events.length && !result.invalid)) throw new Error("ICS 格式错误");
  return result;
}

function escapeText(text: string) {
  return text.replace(/[\\;,]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");
}

// RFC 5545 section 3.1 limits each physical line to 75 octets including
// the continuation space. Never split a Unicode code point between lines.
function fold(line: string) {
  let out = "";
  let bytes = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0)!;
    const width = cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4;
    if (bytes + width > 75) {
      out += "\r\n ";
      bytes = 1;
    }
    out += ch;
    bytes += width;
  }
  return out;
}

export function exportIcs(events: EventInput[], name: string): Uint8Array {
  checkCount(events.length);
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zhixing//Calendar//ZH",
    "CALSCALE:GREGORIAN", "X-WR-CALNAME:" + escapeText(name),
  ];
  for (const item of events) {
    const event = validated(item);
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + crypto.randomUUID() + "@zhixing.local",
      "DTSTAMP:" + stamp,
      "DTSTART;VALUE=DATE:" + event.date.replace(/-/g, ""),
      "SUMMARY:" + escapeText(event.name),
      "X-ZHIXING-KIND:" + event.kind,
      "X-ZHIXING-REPEAT:" + event.repeat,
    );
    // A Gregorian RRULE would move lunar anniversaries to the wrong date.
    if (event.repeat === "yearly") lines.push("RRULE:FREQ=YEARLY");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return encode(lines.map(fold).join("\r\n") + "\r\n");
}
