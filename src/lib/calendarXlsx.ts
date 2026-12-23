// Small, offline OOXML subset for the four-column calendar interchange format.
// Only the workbook, relationships, shared strings and first sheet are read.
const MAX_FILE = 5 * 1024 * 1024;
const MAX_ROWS = 10_001;
const MAX_CELL = 32_767;
const INVALID = "Excel 文件无效或已损坏。";
const LARGE = "Excel 文件过大，最多 5 MB、10000 条记录。";
const UNSAFE = "请使用不含公式、宏或外部链接的 Excel 文件。";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

function check(condition: unknown, message = INVALID): asserts condition {
  if (!condition) throw new Error(message);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function crc32(bytes: Uint8Array) {
  let sum = 0xffffffff;
  for (const b of bytes) sum = (sum >>> 8) ^ crcTable[(sum ^ b) & 255];
  return ~sum >>> 0;
}

interface Part {
  bytes: Uint8Array;
  size: number;
  crc: number;
  method: number;
}

function directory(data: Uint8Array) {
  check(data.byteLength <= MAX_FILE, LARGE);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  let end = data.length - 22;
  const min = Math.max(0, end - 65535);
  while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== data.length)) end--;
  check(end >= min && u32(end + 4) === 0);
  const count = u16(end + 10);
  check(count > 0 && count === u16(end + 8));
  check(count <= 256, LARGE);
  const start = u32(end + 16);
  check(start + u32(end + 12) === end);
  const parts = new Map<string, Part>();
  let at = start;
  let total = 0;
  for (let i = 0; i < count; i++) {
    check(at + 46 <= end && u32(at) === 0x02014b50);
    const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16);
    const packed = u32(at + 20), size = u32(at + 24), length = u16(at + 28);
    const local = u32(at + 42);
    check((flags & ~0x080e) === 0 && (method === 0 || method === 8));
    check(length > 0 && length <= 512 && at + 46 + length <= end);
    const name = decoder.decode(data.subarray(at + 46, at + 46 + length));
    check(!parts.has(name) && !/^[\\/]|[\\:\0]|(?:^|\/)\.\.?(?:\/|$)/.test(name));
    check(!/(?:vbaProject|macrosheets\/|externalLinks\/|activeX\/|embeddings\/)/i.test(name), UNSAFE);
    total += size;
    check(size <= 2 * MAX_FILE && total <= 5 * MAX_FILE, LARGE);
    check(local + 30 <= start && u32(local) === 0x04034b50);
    check(u16(local + 6) === flags && u16(local + 8) === method && u16(local + 26) === length);
    const offset = local + 30 + length + u16(local + 28);
    check(offset + packed <= start && (method !== 0 || size === packed));
    check(decoder.decode(data.subarray(local + 30, local + 30 + length)) === name);
    parts.set(name, { bytes: data.subarray(offset, offset + packed), size, crc, method });
    at += 46 + length + u16(at + 30) + u16(at + 32);
  }
  check(at === end);
  return parts;
}

async function unpack({ bytes, size, crc, method }: Part) {
  let output = bytes;
  if (method === 8) {
    // Feed bounded slices and check actual output as it arrives. A malicious
    // compressed stream can greatly exceed the length declared in its header.
    let offset = 0;
    const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(controller) {
        if (offset >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(offset, offset + 4096));
        offset += 4096;
      },
    });
    const reader = stream.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    output = new Uint8Array(size);
    let written = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        check(written + value.length <= size, LARGE);
        output.set(value, written);
        written += value.length;
      }
      check(written === size);
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  check(crc32(output) === crc);
  return decoder.decode(output);
}

function elements(node: Document | Element, name: string) {
  return node.getElementsByTagNameNS("*", name);
}

async function xml(parts: Map<string, Part>, path: string, root: string) {
  const part = parts.get(path);
  check(part);
  const text = await unpack(part);
  // No DTDs, entities, stylesheets or other processing instructions.
  check(!/<!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)/i.test(text), UNSAFE);
  const maxTags = root === "worksheet" || root === "sst" ? 320_000 : 16_000;
  let tags = 0;
  for (let i = text.indexOf("<"); i >= 0; i = text.indexOf("<", i + 1)) {
    check(++tags <= maxTags, LARGE);
  }
  const doc = new DOMParser().parseFromString(text, "application/xml");
  check(doc.documentElement.localName === root && elements(doc, "parsererror").length === 0);
  return doc.documentElement;
}

const DAY = 86_400_000;
const EPOCH = Date.UTC(1899, 11, 31);
function excelDate(value: string, mac: boolean) {
  // Calendars typed as eight consecutive digits are numbers in Excel too.
  if (/^[1-9]\d{7}$/.test(value))
    return value.slice(0, 4) + "-" + value.slice(4, 6) + "-" + value.slice(6);
  const n = Math.floor(Number(value));
  // Excel's 1900 date system includes a non-existent 29 February.
  check(Number.isFinite(n) && n >= (mac ? 0 : 1) && n <= 2_958_465 && (mac || n !== 60));
  const date = new Date((mac ? Date.UTC(1904, 0, 1) : EPOCH) + (n - Number(!mac && n > 60)) * DAY);
  check(date.getUTCFullYear() <= 9999);
  return date.toISOString().slice(0, 10);
}

function validateText(s: string) {
  check(s.length <= MAX_CELL, LARGE);
  check(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(s));
  return s;
}

function richText(node: Element) {
  // Only display text, not phonetic annotations (<rPh>) in Japanese workbooks.
  let s = "";
  for (const child of Array.from(node.children)) {
    if (child.localName === "t") s += child.textContent || "";
    if (child.localName === "r") s += elements(child, "t")[0]?.textContent || "";
  }
  return validateText(s.replace(/_x([\da-f]{4})_/gi, (_, code) => String.fromCharCode(parseInt(code, 16))));
}

function sheetRows(sheet: Element, strings: string[], mac: boolean) {
  check(!elements(sheet, "f").length, UNSAFE);
  const rows = elements(sheet, "sheetData")[0]?.children;
  check(rows?.length);
  check(rows.length <= MAX_ROWS, LARGE);
  const result: string[][] = [];
  let characters = 0;
  for (const row of Array.from(rows)) {
    check(row.localName === "row");
    const number = Number(row.getAttribute("r") ?? result.length + 1);
    check(Number.isInteger(number) && number > result.length);
    check(number <= MAX_ROWS, LARGE);
    while (result.length < number) result.push(["", "", "", ""]);
    const values = result[number - 1];
    let col = 0;
    for (const cell of Array.from(row.children)) {
      if (cell.localName !== "c") continue;
      const ref = cell.getAttribute("r");
      if (ref !== null) {
        const m = /^([A-Z]{1,3})(\d{1,7})$/.exec(ref);
        check(m && Number(m[2]) === number);
        const column = Array.from(m[1]).reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
        check(column > col && column <= 16_384);
        col = column - 1;
      }
      const type = cell.getAttribute("t") || "n";
      let value = elements(cell, "v")[0]?.textContent || "";
      if (type === "inlineStr") {
        const inline = elements(cell, "is")[0];
        value = inline ? richText(inline) : "";
      } else if (type === "s" && value) {
        check(/^\d+$/.test(value) && Number(value) < strings.length);
        value = strings[Number(value)];
      } else if (type === "n" && value && col === 0) {
        value = excelDate(value, mac);
      } else if (type === "d" && col === 0) {
        value = value.split("T")[0];
      } else {
        check(!value || type === "n" || type === "str" || type === "b" || type === "d");
        validateText(value);
      }
      characters += value.length;
      check(characters <= MAX_FILE, LARGE);
      if (col < 4) values[col] = value;
      else check(!value);
      col++;
    }
  }
  return result;
}

export async function readXlsx(data: Uint8Array): Promise<string[][]> {
  try {
    const parts = directory(data);
    const types = await xml(parts, "[Content_Types].xml", "Types");
    for (const type of Array.from(types.children)) {
      check(!/macroEnabled|vbaProject|macroSheet|externalLink/i.test(type.getAttribute("ContentType") || ""), UNSAFE);
    }
    const workbook = await xml(parts, "xl/workbook.xml", "workbook");
    const first = elements(workbook, "sheets")[0]?.firstElementChild;
    check(first?.localName === "sheet");
    const id = Array.from(first.attributes).find((attr) => attr.localName === "id")?.value;
    check(id);
    const mac = ["1", "true"].includes(elements(workbook, "workbookPr")[0]?.getAttribute("date1904") || "");
    let sheet = "", shared = "";
    for (const path of parts.keys()) {
      if (!path.endsWith(".rels")) continue;
      const relationships = await xml(parts, path, "Relationships");
      for (const rel of Array.from(relationships.children)) {
        const target = rel.getAttribute("Target") || "";
        const type = rel.getAttribute("Type") || "";
        check(!/^external$/i.test(rel.getAttribute("TargetMode") || ""), UNSAFE);
        check(!/^[a-z][\w+.-]*:|^\/\/|\\/i.test(target), UNSAFE);
        if (path !== "xl/_rels/workbook.xml.rels") continue;
        const file = target.startsWith("/") ? target.slice(1) : "xl/" + target;
        if (rel.getAttribute("Id") === id) {
          check(!sheet && type.endsWith("/worksheet") && file.startsWith("xl/worksheets/"));
          sheet = file;
        } else if (type.endsWith("/sharedStrings")) {
          check(!shared && file.startsWith("xl/"));
          shared = file;
        }
      }
    }
    check(sheet);
    const strings = shared ? Array.from(elements(await xml(parts, shared, "sst"), "si"), richText) : [];
    return sheetRows(await xml(parts, sheet, "worksheet"), strings, mac);
  } catch (error) {
    if (error instanceof Error && [INVALID, LARGE, UNSAFE].includes(error.message)) throw error;
    throw new Error(INVALID);
  }
}

// Store ZIP entries without compression so exporting needs no native API or
// extra dependencies. All offsets and CRCs use the encoded bytes, not JS length.
function zip(files: Record<string, string>) {
  const entries = Object.entries(files).map(([file, content]) => ({
    name: encoder.encode(file), body: encoder.encode(content),
  }));
  const directoryOffset = entries.reduce((n, e) => n + 30 + e.name.length + e.body.length, 0);
  const directorySize = entries.reduce((n, e) => n + 46 + e.name.length, 0);
  const end = directoryOffset + directorySize;
  check(end + 22 <= MAX_FILE, LARGE);
  const bytes = new Uint8Array(end + 22);
  const view = new DataView(bytes.buffer);
  const u16 = (pos: number, value: number) => view.setUint16(pos, value, true);
  const u32 = (pos: number, value: number) => view.setUint32(pos, value, true);
  let local = 0, central = directoryOffset;
  for (const { name, body } of entries) {
    const crc = crc32(body);
    u32(local, 0x04034b50);
    u32(central, 0x02014b50);
    u16(central + 4, 20);
    for (const p of [local + 4, central + 6]) {
      u16(p, 20);
      u16(p + 2, 0x0800);
      u16(p + 8, 33); // 1980-01-01, a valid deterministic DOS date
      u32(p + 10, crc);
      u32(p + 14, body.length);
      u32(p + 18, body.length);
      u16(p + 22, name.length);
    }
    u32(central + 42, local);
    bytes.set(name, local + 30);
    bytes.set(body, local + 30 + name.length);
    bytes.set(name, central + 46);
    local += 30 + name.length + body.length;
    central += 46 + name.length;
  }
  u32(end, 0x06054b50);
  u16(end + 8, entries.length);
  u16(end + 10, entries.length);
  u32(end + 12, directorySize);
  u32(end + 16, directoryOffset);
  return bytes;
}

function escapeText(value: string) {
  return validateText(value).replace(/_(?=x[\da-f]{4}_)/gi, "_x005F_")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#13;");
}

const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pack = "http://schemas.openxmlformats.org/package/2006";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

const styles = declaration + '<styleSheet xmlns="' + main + '">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><color rgb="FF18395B"/><name val="Microsoft YaHei"/></font>' +
  '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts>' +
  '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FF2257AF"/></patternFill></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF0F6FF"/></patternFill></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1" applyAlignment="1">' +
  '<alignment horizontal="center" vertical="center"/></xf>' +
  [0, 3].flatMap((fill) => [0, 164].map((format) =>
    '<xf numFmtId="' + format + '" fontId="0" fillId="' + fill + '" borderId="0" xfId="0" ' +
    'applyNumberFormat="1" applyFill="1" applyAlignment="1"><alignment vertical="center" ' +
    (format ? 'horizontal="center"' : 'horizontal="left" indent="1" wrapText="1"') + '/></xf>',
  )).join("") +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

function cellXml(value: string, col: number, row: number) {
  const ref = "ABCD"[col] + row;
  const style = row === 1 ? 1 : row % 2 ? 4 : 2;
  if (row > 1 && !col && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= "1900-01-01") {
    const date = Date.parse(value);
    if (Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === value) {
      const serial = (date - EPOCH) / DAY + Number(value >= "1900-03-01");
      return '<c r="' + ref + '" s="' + (style + 1) + '"><v>' + serial + '</v></c>';
    }
  }
  // Inline string cells never interpret user text (including leading "=") as a formula.
  return '<c r="' + ref + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' +
    escapeText(value) + '</t></is></c>';
}

export function writeXlsx(rows: string[][]): Uint8Array<ArrayBuffer> {
  check(rows.length);
  check(rows.length <= MAX_ROWS, LARGE);
  const ref = "A1:D" + rows.length;
  const lines: string[] = [];
  let size = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    check(row.length <= 4);
    const cells = Array.from({ length: 4 }, (_, c) => cellXml(row[c] ?? "", c, i + 1)).join("");
    const xml = '<row r="' + (i + 1) + '"' + (i ? '' : ' ht="27" customHeight="1"') + '>' + cells + '</row>';
    size += encoder.encode(xml).length;
    check(size <= MAX_FILE, LARGE);
    lines.push(xml);
  }
  const sheet = declaration + '<worksheet xmlns="' + main + '"><dimension ref="' + ref + '"/>' +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="0">' +
    '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
    '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="22"/><cols>' +
    [18, 42, 19, 20].map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join("") +
    '</cols><sheetData>' + lines.join("") + '</sheetData><autoFilter ref="' + ref + '"/></worksheet>';
  return zip({
    "[Content_Types].xml": declaration + '<Types xmlns="' + pack + '/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="' + mime + 'sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="' + mime + 'styles+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + mime + 'worksheet+xml"/></Types>',
    "_rels/.rels": declaration + '<Relationships xmlns="' + pack + '/relationships">' +
      '<Relationship Id="rId1" Type="' + office + '/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml": declaration + '<workbook xmlns="' + main + '" xmlns:r="' + office + '">' +
      '<sheets><sheet name="日历" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": declaration + '<Relationships xmlns="' + pack + '/relationships">' +
      '<Relationship Id="rId1" Type="' + office + '/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="' + office + '/styles" Target="styles.xml"/></Relationships>',
    "xl/styles.xml": styles,
    "xl/worksheets/sheet1.xml": sheet,
  });
}
