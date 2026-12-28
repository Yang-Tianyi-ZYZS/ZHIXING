import { tr, language } from "./locale";
import { isCustomWorkdayRule, isoWeekdays, toggleWorkday, type WorkdayRule } from "./lib/workdays";

type Props = { rule: string; change: (rule: WorkdayRule) => void; preference?: boolean };

export function WorkdayPicker({ rule, change, preference }: Props) {
  const custom = isCustomWorkdayRule(rule);
  const legacy = !custom && rule !== "weekdays";
  const selected = custom ? rule.slice("workdays-".length) : "";
  const label = tr(preference ? "新建任务的工作日规则" : "工作日规则");
  return <>
    <label className={preference ? "between" : "repeat-line"}>
      {label}
      <select value={legacy ? "legacy" : custom ? "custom" : "weekdays"}
        onChange={e => change(e.target.value === "custom" ? "workdays-12345" : "weekdays")}>
        {legacy && <option value="legacy" hidden disabled>{tr("保留原规则")}</option>}
        <option value="weekdays">{tr("周一至周五")}</option>
        <option value="custom">{tr("自定义")}</option>
      </select>
    </label>
    {custom && <div className="workday-picker">
      <div className="repeat-days" role="group" aria-label={tr("选择工作日")}>
        {isoWeekdays.map(day => {
          // 2024-01-01 was a Monday. Use a local noon for localized day names.
          const date = new Date(2024, 0, Number(day), 12);
          const name = date.toLocaleDateString(language(), { weekday: "long" });
          return <button type="button" key={day} aria-label={name} title={name}
            aria-pressed={selected.includes(day)} disabled={selected === day}
            onClick={() => change(toggleWorkday(rule, day))}>
            {date.toLocaleDateString(language(), { weekday: "short" })}
          </button>;
        })}
      </div>
      <small>{tr("可多选，至少保留一天。同步前请确认所有设备均支持自定义工作日。")}</small>
    </div>}
    {legacy && <small>{tr("此任务仍按旧版规则重复。重新选择后将按星期重复。")}</small>}
  </>;
}
