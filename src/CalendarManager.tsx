import { useMemo, useRef, useState, type ReactNode } from "react";
import { exportCalendarFile } from "./api";
import { useCalendars } from "./calendarPreferences";
import { tr } from "./locale";
import { Dot, I, IconBtn, Modal } from "./ui";
import {
  exportCsv, exportIcs, exportTable, parseCsv, parseIcs, parseTable, type EventInput, type ImportResult,
} from "./lib/calendarFiles";
import { readXlsx, writeXlsx } from "./lib/calendarXlsx";
import {
  calendarLimit, dateError, eventKey, eventKinds, eventLimit, limitError, normalized, palette,
  previewImport, repeatKinds, validEvent, type CalendarTarget, type LocalEvent, type UserCalendar,
} from "./lib/userCalendars";
import { lunarDay } from "./lib/lunarCalendar";

type Screen = CalendarTarget["screen"] | "edit" | "delete" | "remove" | "export";
type Format = "xlsx" | "csv" | "ics";
const formats: Record<Format, string> = { xlsx: "Excel (.xlsx)", csv: "CSV (.csv)", ics: "iCalendar (.ics)" };
const template: EventInput[] = [
  { date: "2027-04-01", name: "开学日", kind: "event", repeat: "none" },
  { date: "2027-06-12", name: "结婚纪念日", kind: "anniversary", repeat: "yearly" },
  { date: "2027-08-13", name: "暑期休假", kind: "holiday", repeat: "none" },
  { date: "2027-08-21", name: "补班", kind: "work", repeat: "none" },
  { date: "2027-09-15", name: "农历生日", kind: "anniversary", repeat: "lunar" },
];
const uuid = () => crypto.randomUUID();
const message = (e: unknown) => tr(e instanceof Error ? e.message : String(e));
const pageSize = 20;

function EventTable({ entries, edit }: { entries: EventInput[]; edit?: (i: number) => void }) {
  const [page, turn] = useState(0);
  const max = Math.ceil(entries.length / pageSize);
  const current = Math.max(0, Math.min(page, max - 1));
  const first = current * pageSize;
  const pane = useRef<HTMLDivElement>(null);
  function go(n: number) {
    turn(n);
    pane.current?.scrollTo(0, 0);
  }
  return <>
    <div className="cm-rows" ref={pane}>
      {entries.slice(first, first + pageSize).map((e, i) => {
        const content = <>
          <time>{e.date}</time><strong className="clip">{e.name}</strong>
          <span data-kind={e.kind}>{tr(eventKinds[e.kind])}</span>
          <small>{e.repeat === "none" ? "—" : tr(repeatKinds[e.repeat])}</small>
          {edit && <I name="PenLine" size={14} />}
        </>;
        return edit
          ? <button className="cm-entry" key={i} title={e.name} onClick={() => edit(first + i)}>{content}</button>
          : <div className="cm-entry" key={i} title={e.name}>{content}</div>;
      })}
    </div>
    {max > 1 && <div className="cm-pages">
      <button type="button" aria-label={tr("上一页")} disabled={!current} onClick={() => go(current - 1)}><I name="ChevronLeft" /></button>
      {current + 1} / {max}
      <button type="button" aria-label={tr("下一页")} disabled={current + 1 >= max} onClick={() => go(current + 1)}><I name="ChevronRight" /></button>
    </div>}
  </>;
}

export function CalendarManager({ initial, day, close }: {
  initial: CalendarTarget; day: string; close: () => void;
}) {
  const { custom, save, busy } = useCalendars();
  const [screen, view] = useState<Screen>(initial.screen);
  const [id, choose] = useState(initial.id || custom[0]?.id || "");
  const [name, rename] = useState(custom.length ? "" : tr("我的日历"));
  const [color, paint] = useState<string>(palette[custom.length % palette.length]);
  const [event, draft] = useState<LocalEvent>(() => initial.event ?? {
    id: "", date: day, name: "", kind: "event", repeat: "none",
  });
  const [query, filter] = useState("");
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const [reading, wait] = useState(false);
  const [format, selectFormat] = useState<Format>("xlsx");
  const [fileName, file] = useState("");
  const [parsed, preview] = useState<ImportResult>();
  const [showDuplicates, duplicates] = useState(false);
  const [destination, target] = useState(initial.screen === "import" ? "" : id);
  const selected = custom.find(c => c.id === id);
  const importingTo = custom.find(c => c.id === destination);
  const fileInput = useRef<HTMLInputElement>(null);
  const locked = busy || reading;
  const direct = initial.screen === "event";
  const count = custom.reduce((n, c) => n + c.events.length, 0);
  const entries = useMemo(() => selected?.events.filter(e => normalized(e.name + " " + e.date).includes(normalized(query)))
    .sort((a,b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)) ?? [], [selected, query]);
  const result = useMemo(() => parsed ? previewImport(parsed, importingTo?.events || []) : null, [parsed, importingTo]);
  function switchTo(next: Screen) {
    fail(""); notify(""); view(next);
  }
  function done(next: string, text: string) {
    if (direct) { close(); return; }
    choose(next); filter(""); switchTo("list"); notify(text);
  }
  function goBack() {
    if (locked) return;
    if (screen === "remove") switchTo("event");
    else if (screen === "delete") switchTo("edit");
    else if (direct || screen === "list") close();
    else switchTo("list");
  }
  function startCalendar(edit?: UserCalendar) {
    rename(edit?.name || "");
    paint(edit?.color || palette[custom.length % palette.length]);
    switchTo(edit ? "edit" : "new");
  }
  function startEvent(e?: LocalEvent) {
    draft(e ?? { id: "", name: "", date: day, kind: "event", repeat: "none" });
    switchTo("event");
  }
  function startImport(existing = "") {
    preview(undefined); file(""); target(existing); duplicates(false);
    rename(""); paint(palette[custom.length % palette.length]); switchTo("import");
  }
  function makeCalendar(previous?: UserCalendar): UserCalendar {
    const label = name.trim();
    if (!label || Array.from(label).length > 60) throw new Error("请填写日历名称，最多 60 个字符。");
    if (custom.some(c => c.id !== previous?.id && normalized(c.name) === normalized(label)))
      throw new Error("已有同名日历，请改名或选择已有日历。");
    if (!previous && custom.length >= calendarLimit) throw new Error(limitError);
    return { id: previous?.id || uuid(), name: label, color, visible: previous?.visible ?? true,
      events: previous?.events ?? [] };
  }
  async function store(record: UserCalendar, text: string) {
    if (custom.some(c => c.id === record.id)) await save(custom.map(c => c.id === record.id ? record : c));
    else await save([...custom, record]);
    done(record.id, text);
  }
  async function saveFile(ext: Format, events: EventInput[], label: string) {
    if (locked) return;
    fail(""); notify(""); wait(true);
    try {
      const safe = label.replace(/[\\/:*?"<>|]/g, "_").replace(/[. ]+$/, "").replace(/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i, "_$1$2");
      const bytes = ext === "ics" ? exportIcs(events, label)
        : ext === "csv" ? exportCsv(events) : writeXlsx(exportTable(events));
      if (await exportCalendarFile((safe || "calendar") + "." + ext, bytes)) {
        if (screen === "export") switchTo("list");
        notify(tr("文件已保存"));
      }
    } catch (e) { fail(message(e)); }
    finally { wait(false); }
  }
  async function openFile(f: File | undefined) {
    if (!f || locked) return;
    fail(""); notify(""); wait(true); preview(undefined); duplicates(false); file(f.name);
    try {
      if (f.size > 5 * 1024 * 1024) throw new Error("日历文件不能超过 5 MiB");
      const ext = f.name.split(".").pop()?.toLowerCase();
      if (ext !== "xlsx" && ext !== "csv" && ext !== "ics") throw new Error("请选择 .xlsx、.csv 或 .ics 文件。");
      const bytes = new Uint8Array(await f.arrayBuffer());
      const input = ext === "xlsx" ? parseTable(await readXlsx(bytes)) : ext === "csv" ? parseCsv(bytes) : parseIcs(bytes);
      const fileLabel = f.name.replace(/\.[^.]+$/, "").slice(0,60);
      rename(fileLabel);
      if (!destination) target(custom.find(c => normalized(c.name) === normalized(fileLabel))?.id || "");
      preview(input);
    } catch(e) { fail(message(e)); }
    finally { wait(false); }
  }
  async function submit() {
    if (locked) return;
    fail(""); notify("");
    try {
      if (screen === "new" || screen === "edit") {
        await store(makeCalendar(screen === "edit" ? selected : undefined), tr("日历已保存"));
      } else if (screen === "event") {
        const c = selected ?? makeCalendar();
        const record = { ...event, name: event.name.trim(), id: event.id || uuid() };
        if (!validEvent(record)) throw new Error(dateError);
        if (!event.id && count >= eventLimit) throw new Error(limitError);
        if (c.events.some(e => e.id !== record.id && eventKey(e) === eventKey(record)))
          throw new Error("该日程已存在。");
        const next = event.id ? c.events.map(e => e.id === record.id ? record : e) : [...c.events, record];
        await store({ ...c, events: next }, tr("日程已保存"));
      } else if (screen === "import" && result?.fresh.length) {
        if (count + result.fresh.length > eventLimit) throw new Error(limitError);
        const c = importingTo || makeCalendar();
        const added = result.fresh.map(e => ({ ...e, id: uuid() }));
        await store({ ...c, events: [...c.events, ...added] }, tr("已导入") + " " + added.length);
      } else if (screen === "remove" && selected) {
        await store({ ...selected, events: selected.events.filter(e => e.id !== event.id) }, tr("日程已删除"));
      } else if (screen === "delete" && selected) {
        const next = custom.filter(c => c.id !== id);
        await save(next);
        done(next[0]?.id || "", tr("日历已删除"));
      } else if (screen === "export" && selected) await saveFile(format, selected.events, selected.name);
    } catch(e) { fail(message(e)); }
  }
  const lunar = event.repeat === "lunar" && lunarDay(event.date);
  const titles = { list: "日历管理", new: "新建日历", edit: "编辑日历", import: "导入日历",
    export: "导出日历", event: event.id ? "编辑日程" : "添加日程", delete: "删除日历", remove: "删除日程" };
  const fields = <>
    <label className="cm-field">{tr("日历名称")}
      <input required maxLength={60} placeholder={tr("例如，公司假期")} value={name} onChange={e => rename(e.target.value)} />
    </label>
    <div className="cm-field"><span>{tr("日历颜色")}</span>
      <div className="cm-colors">
        {palette.map(c => <button key={c} type="button" aria-label={c} aria-pressed={color === c}
          style={{background: c}} onClick={() => paint(c)}>{color === c && <I name="Check" size={16} />}</button>)}
        <input type="color" value={color} onChange={e => paint(e.target.value)} aria-label={tr("自定义颜色")} />
      </div>
    </div>
  </>;
  const actions = (label: string, danger?: boolean, secondary?: ReactNode, disabled = false) =>
    <div className="cm-actions">
      {secondary}
      <button type="button" className="btn" onClick={goBack}>{tr("取消")}</button>
      <button type="submit" className={"btn primary" + (danger ? " cm-danger" : "")} disabled={locked || disabled}>{label}</button>
    </div>;
  return (
    <Modal title={tr(titles[screen])} close={goBack}
      className={"calendar-manager cm-" + screen}>
      {screen === "list" ? (
        <div className={"cm-layout" + (custom.length ? "" : " cm-first")}>
          {custom.length > 0 && <div className="cm-rail">
            <strong>{tr("我的日历")}</strong>
            <div className="cm-list">
              {custom.map(c => (
                <button key={c.id} aria-pressed={id === c.id} title={c.name}
                  onClick={() => { choose(c.id); filter(""); notify(""); }}>
                  <Dot color={c.color} /><span className="clip">{c.name}</span>
                  {c.visible ? <small>{c.events.length}</small> : <I name="EyeOff" size={14} />}
                </button>
              ))}
            </div>
            <button onClick={() => startCalendar()}><I name="Plus" size={16} />{tr("新建日历")}</button>
            <button onClick={() => startImport()}><I name="FolderInput" size={16} />{tr("导入日历")}</button>
          </div>}
          {selected ? <section className="cm-pane">
            <div className="cm-bar">
              <strong title={selected.name} className="clip">{selected.name}</strong>
              <IconBtn label={tr("编辑日历")} name="PenLine" onClick={() => startCalendar(selected)} />
              <IconBtn label={tr("导入此日历")} name="FolderInput" onClick={() => startImport(id)} />
              <IconBtn label={tr("导出日历")} name="Download" onClick={() => switchTo("export")} />
              <button className="btn primary small" onClick={() => startEvent()}><I name="Plus" size={16} />{tr("添加日程")}</button>
            </div>
            {!selected.visible && <small>{tr("日历已隐藏，可在「显示日历」中勾选。")}</small>}
            {selected.events.length > 0 && <label className="cm-search">
              <I name="Search" size={15} /><input type="search" aria-label={tr("搜索日程或日期")}
                placeholder={tr("搜索日程或日期")} value={query} onChange={e => filter(e.target.value)} />
              <small>{entries.length}</small>
            </label>}
            {entries.length > 0 ? <EventTable key={id + query} entries={entries} edit={i => startEvent(entries[i])} /> :
              <div className="cm-empty"><I name="CalendarDays" size={34} />
                <p>{query ? tr("没有匹配的日程") : tr("还没有日程")}</p>
                {!query && <button className="btn small" onClick={() => startImport(id)}>{tr("导入此日历")}</button>}
              </div>}
          </section> : <section className="cm-empty">
            <I name="CalendarPlus" size={42} />
            <h3>{tr("创建第一本日历")}</h3>
            <p>{tr("单独记录假期、生日和纪念日，不计入任务进度。")}</p>
            <div className="cm-bar">
              <button className="btn primary" onClick={() => startCalendar()}>{tr("新建日历")}</button>
              <button className="btn" onClick={() => startImport()}>{tr("导入日历")}</button>
            </div>
          </section>}
        </div>
      ) : (
        <form onSubmit={e => { e.preventDefault(); void submit(); }}>
          <fieldset disabled={locked}>
            {(screen === "new" || screen === "edit") && <>
              {fields}
              {actions(tr("保存"), false, screen === "edit" && <button type="button" className="cm-delete-link" onClick={() => switchTo("delete")}>{tr("删除日历")}</button>)}
            </>}
            {screen === "event" && <>
              {selected ? <label className="cm-field">{tr("所属日历")}
                <select aria-label={tr("所属日历")} value={id} disabled={!!event.id} onChange={e => choose(e.target.value)}>
                  {custom.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label> : fields}
              {selected && !selected.visible && <small>{tr("日历已隐藏，可在「显示日历」中勾选。")}</small>}
              <label className="cm-field">{tr("日程名称")}
                <input required maxLength={120} value={event.name} placeholder={tr("例如，夏季休假")}
                  onChange={e => draft({...event, name: e.target.value})} />
              </label>
              <div className="cm-fields">
                <label className="cm-field">{tr("公历日期")}
                  <input type="date" min="1000-01-01" max="9999-12-31" required value={event.date}
                    onChange={e => draft({...event, date: e.target.value})} />
                </label>
                <label className="cm-field">{tr("类型")}
                  <select aria-label={tr("类型")} value={event.kind} onChange={e => draft({...event, kind: e.target.value as EventInput["kind"]})}>
                    {Object.entries(eventKinds).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
                  </select>
                </label>
                <label className="cm-field">{tr("重复方式")}
                  <select aria-label={tr("重复方式")} value={event.repeat} onChange={e => draft({...event, repeat: e.target.value as EventInput["repeat"]})}>
                    {Object.entries(repeatKinds).map(([key, label]) => <option key={key} value={key}>{tr(label)}</option>)}
                  </select>
                </label>
              </div>
              {event.repeat === "lunar" && <small className="cm-note">
                {lunar ? tr("农历") + " " + (lunar.leap ? tr("闰") : "") + lunar.month + " / " + lunar.day + " · " + tr("只在有相同农历月日的年份显示，闰月单独匹配。")
                  : tr("农历日期范围为 1901-02-19 至 2101-01-28。")}
              </small>}
              {event.repeat === "yearly" && event.date.endsWith("-02-29") && <small>{tr("仅在闰年显示。")}</small>}
              {actions(tr("保存"), false, !!event.id && <button type="button" className="cm-delete-link" onClick={() => switchTo("remove")}>{tr("删除日程")}</button>)}
            </>}
            {(screen === "delete" || screen === "remove") && <>
              <strong>{screen === "delete" ? selected?.name : event.name}</strong>
              <p>{screen === "delete" ? tr("将删除该日历及其中的全部日程。此操作无法撤销。")
                : tr("将删除该日程及其所有重复日期。此操作无法撤销。")}</p>
              {actions(tr("确认删除"), true)}
            </>}
            {screen === "export" && selected && <>
              <strong>{selected.name} · {selected.events.length}</strong>
              <label className="cm-field">{tr("文件格式")}
                <select aria-label={tr("文件格式")} value={format} onChange={e => selectFormat(e.target.value as Format)}>
                  {Object.entries(formats).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              {format === "ics" && <small>{tr("其他日历软件可能只显示农历重复日程的首次日期。")}</small>}
              {actions(tr("另存为"))}
            </>}
            {screen === "import" && <>
              <div className="cm-bar cm-file">
                <input type="file" hidden accept=".xlsx,.csv,.ics" ref={fileInput} aria-label={tr("选择文件")}
                  onChange={e => { void openFile(e.target.files?.[0]); e.target.value = ""; }} />
                <button type="button" className="btn small" onClick={() => fileInput.current?.click()}>
                  <I name="FolderOpen" size={16} />{tr("选择文件")}</button>
                <span className="clip" title={fileName}>{fileName || "Excel (.xlsx) · CSV · ICS · ≤ 5 MiB"}</span>
                <button type="button" className="cm-link" onClick={() => void saveFile("xlsx", template, tr("日历导入模板"))}>
                  <I name="Download" size={15} />{tr("Excel 模板")}</button>
                <button type="button" className="cm-link" onClick={() => void saveFile("csv", template, tr("日历导入模板"))}>{tr("CSV 模板")}</button>
              </div>
              {!parsed && <div className="cm-example">
                <strong>{tr("表格示例")}</strong>
                <div className="cm-entry">{["日期","名称","类型","重复方式"].map(s => <span key={s}>{tr(s)}</span>)}</div>
                <EventTable entries={template.slice(0,3)} />
                <p>{tr("读取首张工作表，日期填写公历。模板含示例行，请先替换。")}</p>
                <p>{tr("ICS 只取原文件日期，忽略具体时间、链接和附件。复杂重复规则会跳过。")}</p>
              </div>}
              {result && <>
                <label className="cm-field">{tr("导入到")}
                  <select aria-label={tr("导入到")} value={destination} onChange={e => { target(e.target.value); duplicates(false); fail(""); }}>
                    <option value="">{tr("新建日历")}</option>
                    {custom.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                {!destination && <div className="cm-import-fields">{fields}</div>}
                <div className="cm-preview">
                  <button type="button" aria-pressed={!showDuplicates} onClick={() => duplicates(false)}>{tr("待导入")} {result.fresh.length}</button>
                  <button type="button" aria-pressed={showDuplicates} onClick={() => duplicates(true)}>{tr("重复项")} {result.duplicates.length}</button>
                  <span>{tr("无效或不支持")} {result.invalid}</span>
                </div>
                <EventTable key={destination + String(showDuplicates)} entries={showDuplicates ? result.duplicates : result.fresh} />
                <small>{tr("仅添加新日程。重复项和无效项将跳过，已有日程保持不变。")}</small>
              </>}
              {actions(tr("确认导入") + (result ? " (" + result.fresh.length + ")" : ""), false, undefined, !result?.fresh.length)}
            </>}
          </fieldset>
        </form>
      )}
      {error && <div role="alert" className="cm-error">{error}</div>}
      {notice && <div role="status" className="cm-success"><I name="CircleCheck" size={15} />{notice}</div>}
      {(screen === "list" || screen === "import") && <div className="cm-privacy">
        <I name="HardDrive" size={16} />{tr("日历数据仅在本机处理，随本机备份保存，不参与任务同步。")}
      </div>}
    </Modal>
  );
}
