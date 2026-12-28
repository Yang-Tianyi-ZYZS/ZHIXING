import { WorkdayPicker } from "./WorkdayPicker";
import { useState } from "react";
import { tr, language } from "./locale";
import { useCalendars } from "./calendarPreferences";
import { format, formatKey, setFormat, system, type FormatPrefs } from "./lib/regional";
import { I } from "./ui";
import "./regional.css";

const sources = [
  ["cn", "中国大陆放假调休", "2025–2027 年，含放假日和调休补班日。"],
  ["jp", "日本祝日", "2025–2027 年，含法定节假日、振替休日和国民休日。"],
  ["us", "美国联邦节假日", "2025–2030 年，另标周一至周五上班的联邦雇员补休日。"],
  ["fr", "法国本土公共假日", "2025–2030 年，仅含法国本土全国通行的公共假日。"],
  ["festival", "中国节日", "2025–2035 年，含春节、端午节、中秋节等。"],
  ["term", "二十四节气", "2025–2035 年，标注立春、夏至等节气。"],
] as const;

export function RegionalSettings() {
  const { calendars, automatic, follow, change, persistent } = useCalendars();
  const [prefs, update] = useState(format);
  const [stored, saved] = useState(true);
  function edit(patch: Partial<FormatPrefs>) {
    const next = { ...prefs, ...patch };
    setFormat(next);
    update(next);
    try { localStorage.setItem(formatKey, JSON.stringify(next)); saved(true); }
    catch { saved(false); }
  }
  const region = /^[A-Z]{2}$/.test(system.region)
    ? new Intl.DisplayNames([language()], { type: "region" }).of(system.region) : tr("未指定");
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || system.zone;
  return (
    <section className="regional">
      <h2>{tr("日历与时间格式")}</h2>
      <p>{tr("系统地区")} · {region}　{tr("本地时区")} · {zone}</p>
      <details className="holiday-options">
        <summary>
          {tr("节假日")}
          <span>{automatic ? tr("跟随系统") : tr("手动选择")} · {sources.filter(([key]) => calendars[key]).length}/{sources.length}</span>
          <I name="ChevronDown" size={16} />
        </summary>
        <div className="holiday-options-body">
          <div className="between">
            <label htmlFor="auto-holidays">{tr("节假日跟随系统地区")}</label>
            <input className="switch" type="checkbox" role="switch" id="auto-holidays"
              checked={automatic} onChange={e => e.target.checked ? follow() : change({})} />
          </div>
          <p>{tr("自动模式在启动时读取系统地区。单独选择节日会切换为手动模式。")}</p>
          <div className="regions-grid">
            {sources.map(([key, label, note]) => <label key={key}>
              <input type="checkbox" checked={calendars[key]} onChange={e => change({[key]: e.target.checked})} />
              <span>{tr(label)}<small>{tr(note)}</small></span>
            </label>)}
          </div>
          <small className="holiday-notice"><I name="CircleAlert" size={16} />
            {tr("知行不会联网更新节假日数据，日期可能有遗漏或偏差。请务必核对当地官方日历和单位通知，确认实际工作时间。")}
          </small>
        </div>
      </details>
      <WorkdayPicker preference rule={prefs.workdays} change={workdays => edit({ workdays })} />
      <p>{tr("仅影响新选的工作日重复规则。节假日显示不改变已有任务。")}</p>
      <label className="between">{tr("每周起始日")}
        <select value={prefs.firstDay} onChange={e => edit({firstDay:e.target.value as FormatPrefs["firstDay"]})}>
          <option value="system">{tr("跟随系统")} · {system.sunday ? tr("星期日") : tr("星期一")}</option>
          <option value="monday">{tr("星期一")}</option><option value="sunday">{tr("星期日")}</option>
        </select>
      </label>
      <label className="between">{tr("时间格式")}
        <select value={prefs.clock} onChange={e => edit({clock:e.target.value as FormatPrefs["clock"]})}>
          <option value="system">{tr("跟随系统")} · {system.twelve ? "2:30 PM" : "14:30"}</option>
          <option value="12">{tr("12 小时制")}</option><option value="24">{tr("24 小时制")}</option>
        </select>
      </label>
      <p>{tr("提醒跟随本地时区。夏令时跳过的时刻顺延至首个有效分钟，重复的时刻仅提醒一次。")}</p>
      {(!persistent || !stored) && <small role="status">{tr("未能保存，下次打开时需重新选择。")}</small>}
    </section>
  );
}
