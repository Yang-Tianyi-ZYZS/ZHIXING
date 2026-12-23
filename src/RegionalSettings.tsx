import { useState } from "react";
import { tr, language } from "./locale";
import { useCalendars } from "./calendarPreferences";
import { format, formatKey, setFormat, system, type FormatPrefs } from "./lib/regional";
import "./regional.css";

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
      <h2>{tr("节假日与地区")}</h2>
      <p>{tr("系统地区")} · {region}　{tr("本地时区")} · {zone}</p>
      <div className="between">
        <label htmlFor="auto-holidays">{tr("节假日跟随系统地区")}</label>
        <input className="switch" type="checkbox" role="switch" id="auto-holidays"
          checked={automatic} onChange={e => e.target.checked ? follow() : change({})} />
      </div>
      <p>{tr("自动模式在启动时读取系统地区。单独选择节日会切换为手动模式。")}</p>
      <div className="regions-grid">
        {([["cn","中国大陆放假调休"],["jp","日本祝日"],["festival","中国节日"],["term","二十四节气"]] as const)
          .map(([key, label]) => <label key={key}>
            <input type="checkbox" checked={calendars[key]} onChange={e => change({[key]: e.target.checked})} />
            {tr(label)}
          </label>)}
      </div>
      <label className="between">{tr("新建任务的工作日规则")}
        <select value={prefs.workdays} onChange={e => edit({workdays: e.target.value as FormatPrefs["workdays"]})}>
          <option value="weekdays">{tr("周一至周五")}</option>
          <option value="workdays-cn">{tr("中国大陆放假调休")}</option>
          <option value="workdays-jp">{tr("日本工作日")}</option>
        </select>
      </label>
      <p>{tr("仅影响新选的工作日重复规则。节假日显示不改变已有任务。")}{tr("超出 2025–2027 年时按周一至周五重复。")}</p>
      {prefs.workdays === "workdays-jp" && <p>{tr("使用日本工作日规则前，请先将所有同步设备升级到支持此规则的版本。")}</p>}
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
