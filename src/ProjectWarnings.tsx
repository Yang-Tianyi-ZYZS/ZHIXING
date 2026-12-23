import { displayTime } from "./lib/regional";
import { useMemo, useState } from "react";
import { compareDeadline } from "./lib/dates";
import type { projectsWithRange } from "./lib/project";
import { maxWarningDays, validWarningDays, type ProjectWarning } from "./lib/projectWarnings";
import { tr } from "./locale";
import { I } from "./ui";
import { VirtualList } from "./VirtualList";

type Group = "soon" | "late";
const validInput = (text: string) => /^\d+$/.test(text) && validWarningDays(Number(text));

export function ProjectWarnings({ items, warning, change, open }: {
  items: ReturnType<typeof projectsWithRange>;
  warning: ProjectWarning;
  change: (v: ProjectWarning) => void;
  open: (id: string) => void;
}) {
  const [expanded, expand] = useState<Group>();
  const [draft, edit] = useState<{ text: string; original: number }>();
  const invalid = !!draft && !validInput(draft.text);
  const groups = useMemo(() => ({
    soon: items.flatMap(p => p.soonTasks),
    late: items.flatMap(p => p.lateTasks),
  }), [items]);
  const active = expanded && groups[expanded].length ? expanded : undefined;
  const rows = useMemo(() => active ? groups[active].slice().sort(compareDeadline) : [], [active, groups]);
  const names = { soon: tr("即将到期"), late: tr("已逾期") };

  function count(group: Group) {
    const n = groups[group].length;
    return (
      <button className="warning-count" type="button" disabled={!n} aria-expanded={active === group}
        aria-controls={active === group ? "warning-tasks" : undefined}
        onClick={() => expand(active === group ? undefined : group)}>
        <I name={group === "soon" ? "TriangleAlert" : "Clock3"} size={16} />
        {names[group]} <b>{n}</b>
        {!!n && <I name={active === group ? "ChevronUp" : "ChevronDown"} size={14} />}
      </button>
    );
  }

  return (
    <section className="project-warnings" aria-label={tr("到期预警")}>
      <div className="between warning-toolbar">
        <div className="flex">
          <label className="flex">
            <input type="checkbox" role="switch" className="switch" checked={warning.enabled}
              aria-describedby="warning-help" onChange={e => {
                if (expanded === "soon") expand(undefined);
                change({ ...warning, enabled: e.currentTarget.checked });
              }} />
            <strong>{tr("到期预警")}</strong>
          </label>
          <label className="flex warning-days">
            {tr("提前天数")}
            <input type="number" min={0} max={maxWarningDays} step={1} inputMode="numeric"
              disabled={!warning.enabled} value={draft?.text ?? warning.days}
              aria-invalid={invalid} aria-describedby="warning-help"
              onChange={e => {
                const text = e.currentTarget.value;
                // Typing 999 must not silently save the intermediate 99.
                const original = draft?.original ?? warning.days;
                const days = validInput(text) ? Number(text) : original;
                edit({ text, original });
                if (days !== warning.days) change({ ...warning, days });
              }}
              onBlur={() => edit(undefined)}
              onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          </label>
        </div>
        <div className="flex" aria-live="polite">
          {warning.enabled && count("soon")}
          {count("late")}
        </div>
      </div>
      <small id="warning-help" className={invalid ? "danger" : ""} role={invalid ? "alert" : undefined}>
        {invalid ? tr("请输入 0 至 365 的整数") : tr("按截止日高亮项目，0 表示仅当天。已逾期的任务单独计数。")}
      </small>
      {active && (
        <div key={active} id="warning-tasks" className="scroll warning-tasks" role="region" aria-label={names[active]}>
          <VirtualList items={rows} estimatedHeight={61} renderItem={t => (
            <button className="warning-task" title={t.title} onClick={() => open(t.id)}>
              <span><b>{t.title}</b><small className="clip" title={t.listName}>{t.listName}</small></span>
              <time>{t.dueDate}{t.dueTime && " " + displayTime(t.dueTime)}</time>
              <I name="ChevronRight" size={16} />
            </button>
          )} />
        </div>
      )}
    </section>
  );
}
