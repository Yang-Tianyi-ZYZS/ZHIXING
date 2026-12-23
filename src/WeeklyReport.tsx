import { useState } from "react";
import type { ListItem, TaskRow } from "./api";
import { week, weekName, move, short } from "./lib/dates";
import { weeklyReport, encouragement } from "./lib/report";
import { tr } from "./locale";
import { Dot, I, IconBtn, Progress } from "./ui";
import "./weekly-report.css";

export function WeeklyReport({ projects, tasks, today, open }: {
  projects: ListItem[];
  tasks: TaskRow[];
  today: string;
  open: (id: string) => void;
}) {
  const [offset, shift] = useState(0);
  const r = weeklyReport(projects, tasks, move(today, offset * 7), today);
  const completions = r.rows.flatMap((row) => row.entries.map((e) => e.completed));
  const daily = Array.from({ length: 7 }, (_, i) => {
    const date = move(r.start, i);
    return { date, count: completions.filter((d) => d === date).length };
  });
  const peak = Math.max(1, ...daily.map((d) => d.count));
  return (
    <section className="weekly-report" aria-label={tr("项目周报")}>
      <div className="between wr-nav">
        <h2>{tr("项目周报")}</h2>
        <div className="flex">
          <IconBtn name="ChevronLeft" label={tr("上一周")} onClick={() => shift(offset - 1)} />
          <strong aria-live="polite">{r.start.replace(/-/g, "/")} – {r.end.replace(/-/g, "/")}</strong>
          <button className="icon" aria-label={tr("下一周")} title={tr("下一周")}
            disabled={r.start >= week(today)} onClick={() => shift(offset + 1)}>
            <I name="ChevronRight" />
          </button>
          <button className="btn small" disabled={!offset} onClick={() => shift(0)}>{tr("本周")}</button>
        </div>
      </div>
      <section className="wr-summary">
        <div>
          <div className="wr-stats">
            <div><small>{tr("本周完成")}</small><b>{r.actual}</b></div>
            <div><small>{tr("计划达成")}</small><b>{r.met} <em>/ {r.planned}</em></b></div>
            <div><small>{tr("计划外完成")}</small><b>{r.extra}</b></div>
          </div>
          <p>{encouragement(r)}</p>
        </div>
        <div className="wr-days" aria-label={tr("每天完成的任务数")}>
          {daily.map(({ date, count }) => (
            <div key={date} title={date} aria-current={date === today ? "date" : undefined}>
              <span>{date > today ? "" : count}</span>
              <i style={{ height: (count ? Math.max(4, 49 * count / peak) : 2) + "px" }} />
              <small>{weekName(date)}</small>
            </div>
          ))}
        </div>
      </section>
      <div className="wr-projects" key={r.start}>
        <header>
          <span>{tr("项目")}</span>
          <span>{tr("本周完成")}</span>
          <span>{tr("计划达成")}</span>
          <span>{tr("计划外完成")}</span>
        </header>
        {r.rows.map((p) => (
          <details key={p.project.id}>
            <summary>
              <span className="flex">
                <I name="ChevronRight" size={16} />
                <Dot color={p.project.color} />
                <b className="clip" title={p.project.name}>{p.project.name}</b>
              </span>
              <b>{p.actual}</b>
              <span className="flex">
                {p.percentage === null ? "—" : (
                  <><Progress value={p.percentage} /><span>{p.met} / {p.planned}</span></>
                )}
              </span>
              <span>{p.extra || "—"}</span>
            </summary>
            <div className="wr-detail">
              <p>{encouragement(p)}</p>
              {p.entries.map(({ task, planned, target, completed, met }) => (
                <button key={task.id} className={met ? "done" : ""} onClick={() => open(task.id)} title={task.title}>
                  <I name={met ? "CircleCheck" : "Circle"} size={16} />
                  <span className="clip">{task.title}</span>
                  <small>{planned ? tr("计划") + " " + short(target) : tr("计划外完成")}</small>
                  <small>{completed ? short(completed) + " " + tr("已完成") :
                    r.end < today ? tr("周末时未完成") : tr("未完成")}</small>
                </button>
              ))}
            </div>
          </details>
        ))}
        {!r.rows.length && <p>{tr("从第一个项目开始")}</p>}
      </div>
      <p className="wr-note">{tr("按周一至周日统计，点击项目查看明细。以计划结束日为准，没有计划时用截止日。提前完成计入计划达成，重复任务只计实际完成。")}</p>
      <p className="wr-note">{tr("周报按当前未归档项目中的任务及其完成时间计算，重新打开或改期后会更新。")}</p>
    </section>
  );
}
