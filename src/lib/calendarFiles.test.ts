import { describe, expect, it } from "vitest";
import {
  exportCsv, exportIcs, exportTable, parseCsv, parseIcs, parseTable, type EventInput,
} from "./calendarFiles";

const utf8 = (text: string) => new TextEncoder().encode(text);
const text = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);
const events: EventInput[] = [
  { date: "2027-05-01", name: "劳动节", kind: "holiday", repeat: "yearly" },
  { date: "2026-09-20", name: '调休上班, "上午"', kind: "work", repeat: "none" },
  { date: "2028-02-29", name: "家族の記念日🎂", kind: "anniversary", repeat: "lunar" },
  { date: "2026-12-31", name: "报告: A;B\\C", kind: "event", repeat: "none" },
];

describe("calendar table preview", () => {
  it("round-trips all four kinds and three repeat modes in fixed columns", () => {
    const rows = exportTable(events);
    expect(rows[0]).toEqual(["日期", "名称", "类型", "重复方式"]);
    expect(rows[3]).toEqual(["2028-02-29", "家族の記念日🎂", "纪念日", "每年农历"]);
    expect(parseTable(rows)).toEqual({ events, invalid: 0 });
  });
  it("accepts reordered English, Japanese and two-column headers", () => {
    expect(parseTable([
      [" Summary ", "Type", "Start Date", "Recurrence"],
      ["劳动节", "Holiday", "2027/5/1", "Annual"],
    ]).events).toEqual([events[0]]);
    expect(parseTable([
      ["日付", "件名", "種類", "繰り返し"],
      ["２０２８年２月２９日", "家族の記念日🎂", "記念日", "毎年（旧暦）"],
    ]).events).toEqual([events[2]]);
    expect(parseTable([
      ["日期", "名称"], ["20261231", "报告: A;B\\C"], ["", ""],
    ]).events).toEqual([events[3]]);
  });
  it("counts bad dates, names, kinds and unsupported recurrences without dropping duplicates", () => {
    const rows = [
      ["日期", "名称", "类型", "重复方式"],
      ["0999-01-01", "a"], ["10000-01-01", "b"], ["2027-02-29", "c"],
      ["2028-02-29", "   "], ["2028-02-29", "🎂".repeat(121)],
      ["2028-02-29", "a", "??"], ["2028-02-29", "b", "普通事件", "每周"],
      ["1000-01-01", "A"], ["1000-01-01", "A"], ["9999-12-31", "🎂".repeat(120)],
    ];
    const preview = parseTable(rows);
    expect(preview.invalid).toBe(7);
    expect(preview.events.map((e) => e.date)).toEqual(["1000-01-01", "1000-01-01", "9999-12-31"]);
    expect(() => parseTable([["Date", "Date", "Name"]])).toThrow("无法识别日历表头");
    expect(() => parseTable([["地址", "描述"]])).toThrow("无法识别日历表头");
  });
});

describe("calendar CSV", () => {
  it("writes UTF-8 BOM and Excel CRLF records with escaped quotes", () => {
    const bytes = exportCsv(events);
    expect([...bytes.slice(0, 3)]).toEqual([239, 187, 191]);
    expect(text(bytes)).toContain('"调休上班, ""上午"""');
    expect(text(bytes).split("\r\n")).toHaveLength(events.length + 2);
    expect(parseCsv(bytes)).toEqual({ events, invalid: 0 });
  });
  it("escapes spreadsheet formula prefixes reversibly", () => {
    const input = ["=1+1", "+test", "-3", "@item", "＝1", "'=literal", "''-text"].map(
      (name) => ({ ...events[0], name }),
    );
    const bytes = exportCsv(input);
    expect(text(bytes).split("\r\n").slice(1, -1).every((line) => line.includes('","' + "'"))).toBe(true);
    expect(parseCsv(bytes)).toEqual({ events: input, invalid: 0 });
  });
  it("reads legacy Chinese GBK and BOM-marked UTF-16 Excel files", () => {
    const gbk = "c8d5c6da2cc3fbb3c62cc0e0d0cd2cd6d8b8b4b7bdcabd0a323032372d30352d30312cc0cdb6afbdda2cb7c5bcd92cc3bfc4ea";
    expect(parseCsv(Uint8Array.from(gbk.match(/../g)!, (s) => parseInt(s, 16))).events).toEqual([events[0]]);
    const tsv = "\uFEFF日期\t名称\t类型\t重复方式\r\n2027-05-01\t劳动节\t放假\t每年";
    const bytes = Uint8Array.from(tsv.split("").flatMap((s) => [s.charCodeAt(0) & 255, s.charCodeAt(0) >> 8]));
    expect(parseCsv(bytes).events).toEqual([events[0]]);
  });
  it("keeps semicolons and quoted line breaks in one single-line title", () => {
    expect(parseCsv(utf8('sep=;\r\nDate;Name\r\n2027-03-09;"A;B\r\nC"\r\n')).events[0].name).toBe("A;B C");
    expect(parseCsv(utf8("20270229,invalid\n2027.3.4,ok")).invalid).toBe(1);
    expect(() => parseCsv(utf8('Date,Name\n20270101,"unfinished'))).toThrow("CSV 格式错误");
    expect(() => parseCsv(utf8('Date,Name\n20270101,"ok"missing delimiter'))).toThrow("CSV 格式错误");
  });
  it("recognizes a two-column Japanese Shift-JIS holiday list", () => {
    const hex = "8d9196af82cc8f6a93fa81458b7893fa8c8e93fa2c8d9196af82cc8f6a93fa814596bc8fcc0a323032372f312f312c8cb393fa";
    const bytes = Uint8Array.from(hex.match(/../g)!, (s) => parseInt(s, 16));
    expect(parseCsv(bytes).events).toEqual([
      { date: "2027-01-01", name: "元日", kind: "holiday", repeat: "none" },
    ]);
  });
});

const calendar = (...items: string[]) => utf8([
  "BEGIN:VCALENDAR", "VERSION:2.0",
  ...items.flatMap((fields) => ["BEGIN:VEVENT", fields, "END:VEVENT"]), "END:VCALENDAR", "",
].join("\r\n"));
const base = "DTSTART;VALUE=DATE:20270501\nSUMMARY:劳动节";

describe("offline iCalendar", () => {
  it("round-trips kinds and repeat modes without exporting a false Gregorian rule for lunar dates", () => {
    const items = [...events, { ...events[0], name: "报告🎂".repeat(40) }];
    const bytes = exportIcs(items, "中文, calendar;\r\nEND:VCALENDAR");
    const lines = text(bytes).split("\r\n");
    expect(lines.every((line) => utf8(line).length <= 75)).toBe(true);
    expect(lines.filter((s) => s === "END:VCALENDAR")).toHaveLength(1);
    expect(lines.filter((s) => s === "RRULE:FREQ=YEARLY")).toHaveLength(2);
    expect(new Set(lines.filter((s) => s.startsWith("UID:"))).size).toBe(items.length);
    expect(parseIcs(bytes)).toEqual({ events: items, invalid: 0 });
  });
  it("reads only the event date and text, ignoring nested alarms and URI properties", () => {
    const result = parseIcs(calendar([
      "DTSTART;TZID=Asia/Tokyo:20271231T235900",
      "DTEND;TZID=Asia/Tokyo:20280101T003000",
      'SUMMARY;ALTREP="https://example.invalid/event":Session\\, A\\;B\\nPart',
      "  2", "ATTACH:https://example.invalid/x", "URL:https://example.invalid/y",
      "BEGIN:VALARM", "SUMMARY:ignored", "END:VALARM",
    ].join("\r\n"), "DTSTART:20261231T235900Z\nSUMMARY:UTC"));
    expect(result.invalid).toBe(0);
    expect(result.events.map((e) => [e.date, e.name])).toEqual([
      ["2027-12-31", "Session, A;B Part 2"], ["2026-12-31", "UTC"],
    ]);
  });
  it("unfolds even a UTF-8 character split across physical lines", () => {
    const original = calendar(base);
    const cut = original.indexOf(utf8("劳")[0]) + 1;
    const split = Uint8Array.from([...original.slice(0, cut), ...utf8("\r\n "), ...original.slice(cut)]);
    expect(parseIcs(split).events[0].name).toBe("劳动节");
  });
  it("expands all-day events with exclusive DTEND or day durations across leap and year boundaries", () => {
    const input = calendar(
      "DTSTART:20280228\nDTEND;VALUE=DATE:20280301\nSUMMARY:leap",
      "DTSTART:20281231\nDURATION:P2D\nSUMMARY:year",
    );
    expect(parseIcs(input).events.map((e) => e.date)).toEqual([
      "2028-02-28", "2028-02-29", "2028-12-31", "2029-01-01",
    ]);
  });
  it("accepts equivalent annual rules, rejects limited or incompatible repeats and exceptions", () => {
    const bad = [
      "RRULE:FREQ=WEEKLY", "RRULE:FREQ=YEARLY;COUNT=3", "RRULE:FREQ=YEARLY;UNTIL=20300101",
      "RRULE:FREQ=YEARLY;BYMONTH=12", "RRULE:FREQ=YEARLY;INTERVAL=2",
      "RRULE:FREQ=YEARLY;BYDAY=1MO", "RRULE:FREQ=YEARLY\nEXDATE:20280501",
      "RDATE:20280501", "RECURRENCE-ID:20270501", "X-ZHIXING-REPEAT:bad",
    ];
    const input = calendar(
      base + "\nrrule:freq=yearly;interval=1;bymonth=5;bymonthday=1;wkst=mo",
      ...bad.map((s) => base + "\n" + s),
    );
    const result = parseIcs(input);
    expect(result.invalid).toBe(bad.length);
    expect(result.events).toEqual([{ ...events[0], kind: "event" }]);
  });
  it("distinguishes bad events from invalid calendar files", () => {
    const input = calendar(
      "SUMMARY:no start", "DTSTART:20270229\nSUMMARY:bad", "DTSTART:20270228",
      base + "\nDTEND:20270430", base + "\nSTATUS:CANCELLED", base + "\nDTSTART:20270430",
      "DTSTART:20270228T286000Z\nSUMMARY:bad", "DTSTART:99991231\nDURATION:P2D\nSUMMARY:bad",
    );
    expect(parseIcs(input)).toEqual({ events: [], invalid: 8 });
    expect(() => parseIcs(utf8("not a calendar"))).toThrow("ICS 格式错误");
    expect(() => parseIcs(calendar(base).slice(0, -16))).toThrow("ICS 格式错误");
    expect(() => parseIcs(Uint8Array.of(255))).toThrow("无法识别日历文件编码");
  });
});

describe("file guardrails", () => {
  it("enforces file byte and event limits, including expanded multi-day events", () => {
    const large = new Uint8Array(5 * 1024 * 1024 + 1);
    for (const read of [parseIcs, parseCsv]) expect(() => read(large)).toThrow("5 MiB");
    const rows = Array.from({ length: 10000 }, () => ["2027-05-01", "test"]);
    expect(parseTable(rows).events).toHaveLength(10000);
    expect(() => parseTable([...rows, ...rows.slice(0, 1)])).toThrow("10000");
    expect(() => parseIcs(calendar(base + "\nDURATION:P10001D"))).toThrow("10000");
    expect(() => exportCsv(Array(10001).fill(events[0]))).toThrow("10000");
    expect(() => exportIcs(Array(10001).fill(events[0]), "test")).toThrow("10000");
    expect(() => exportTable([{ ...events[0], date: "2027-02-29" }])).toThrow("日期或事件名称无效");
  });
});
