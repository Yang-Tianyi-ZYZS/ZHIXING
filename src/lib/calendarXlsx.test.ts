import { describe, expect, it } from "vitest";
import { readXlsx, writeXlsx } from "./calendarXlsx";

const header = ["日期", "名称", "类型", "重复方式"];
const rows = [
  header,
  ["1900-02-28", "=1+1", "节日", "每年"],
  ["1900-03-01", " <春 & 秋> ", "休", "每年"],
  ["2028-02-29", "🌕 _x0041_", "", ""],
];
const text = new TextDecoder();

describe("calendar XLSX writer", () => {
  it("builds stored ZIP parts with matching local and central offsets", () => {
    const bytes = writeXlsx(rows);
    const view = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    const count = view.getUint16(end + 10, true);
    const names = [];
    let directory = view.getUint32(end + 16, true);
    for (let i = 0; i < count; i++) {
      expect(view.getUint32(directory, true)).toBe(0x02014b50);
      const local = view.getUint32(directory + 42, true);
      const length = view.getUint16(directory + 28, true);
      const name = text.decode(bytes.slice(directory + 46, directory + 46 + length));
      expect(view.getUint32(local, true)).toBe(0x04034b50);
      expect(view.getUint16(local + 8, true)).toBe(0);
      expect(text.decode(bytes.slice(local + 30, local + 30 + length))).toBe(name);
      expect(view.getUint32(directory + 16, true)).toBe(view.getUint32(local + 14, true));
      names.push(name);
      directory += 46 + length;
    }
    expect(directory).toBe(end);
    expect(names).toContain("[Content_Types].xml");
    expect(names).toContain("xl/styles.xml");
    expect(names).toContain("xl/worksheets/sheet1.xml");
  });
  it("writes dates with the Excel leap-day offset and keeps formulas as literal text", () => {
    const xml = text.decode(writeXlsx(rows));
    expect(xml).toMatch(/<c r="A2" s="\d+"><v>59<\/v>/);
    expect(xml).toMatch(/<c r="A3" s="\d+"><v>61<\/v>/);
    expect(xml).toContain('formatCode="yyyy-mm-dd"');
    expect(xml).toContain('state="frozen"');
    expect(xml).toContain('autoFilter ref="A1:D4"');
    expect(xml).toContain('xml:space="preserve">=1+1</t>');
    expect(xml).not.toContain("<f>");
    expect(xml).toContain(" &lt;春 &amp; 秋&gt; ");
    expect(xml).toContain("🌕 _x005F_x0041_");
  });
  it("limits rows, cells, encoded size and XML-invalid control characters", () => {
    expect(() => writeXlsx([])).toThrow(/无效/);
    expect(() => writeXlsx([header, ["", "bad\0name"]])).toThrow(/无效/);
    expect(() => writeXlsx([header, ["", "a".repeat(32768)]])).toThrow(/过大/);
    expect(() => writeXlsx(Array(10002).fill(header))).toThrow(/过大/);
    expect(() => writeXlsx(Array(300).fill(["", "&".repeat(4000)]))).toThrow(/过大/);
    expect(writeXlsx([header, ...Array(10000).fill(rows[3])]).length).toBeLessThan(5 * 1024 * 1024);
  });
});

describe("calendar XLSX input limits", () => {
  it("rejects non-ZIP data, truncation, excess upload size and corrupt contents", async () => {
    await expect(readXlsx(new Uint8Array(5))).rejects.toThrow(/无效/);
    await expect(readXlsx(writeXlsx(rows).slice(0, -7))).rejects.toThrow(/无效/);
    await expect(readXlsx(new Uint8Array(5 * 1024 * 1024 + 1))).rejects.toThrow(/过大/);
    const damaged = writeXlsx(rows);
    damaged[70] ^= 1;
    await expect(readXlsx(damaged)).rejects.toThrow(/无效/);
  });
  it("checks advertised expansion and local headers before extracting XML", async () => {
    const data = writeXlsx(rows);
    const view = new DataView(data.buffer);
    const start = view.getUint32(data.length - 6, true);
    const size = view.getUint32(start + 24, true);
    view.setUint32(start + 24, 100 * 1024 * 1024, true);
    await expect(readXlsx(data)).rejects.toThrow(/过大/);
    view.setUint32(start + 24, size, true);
    view.setUint32(start + 42, data.length, true);
    await expect(readXlsx(data)).rejects.toThrow(/无效/);
  });
});
