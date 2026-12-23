import { tr } from "./locale";
import { useEffect, useMemo, useState } from "react";
import type { ListItem, TaskRow } from "./api";
import { iso, move, short, week, ym } from "./lib/dates";
import { projectsWithRange, span, compactLabel } from "./lib/project";
import { readProjectWarning, saveProjectWarning } from "./lib/projectWarnings";
import { ProjectWarnings } from "./ProjectWarnings";
import { Empty, I, Progress } from "./ui";
import { WeeklyReport } from "./WeeklyReport";
type Base = { projects: ListItem[]; tasks: TaskRow[] };
export function Portfolio({
  projects,
  tasks,
  enter,
  open,
  create,
}: Base & { enter: (id: string) => void; open: (id: string) => void; create: () => void }) {
  const [report, showReport] = useState(false);
  const [zoom, pick] = useState(0),
    [offset, shift] = useState(0);
  const [warning, setWarning] = useState(readProjectWarning);
  const [now, tick] = useState(() => new Date());
  useEffect(() => {
    // A timed deadline can pass while the overview stays open.
    const refresh = () => tick(new Date());
    const timer = setTimeout(refresh, 60020 - Date.now() % 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [now]);
  const today = iso(now);
  const items = useMemo(() => projectsWithRange(projects, tasks, now, warning.enabled ? warning.days : null),
    [projects, tasks, now, warning]);
  const dates = items
    .flatMap((p) => [p.start, p.end])
    .filter((d): d is string => !!d)
    .sort();
  const start = zoom ? week(today) : dates[0] || week(today);
  const end = zoom ? move(start, zoom - 3) : dates[dates.length - 1] || move(start, 25);
  const period = span(start, end, zoom === 84 ? 12 : 7, offset);
  const todayX = period.position(today) + 50 / (period.n * period.period);
  const select = (n: number) => {
    pick(n);
    shift(0);
  };
  return (
    <section className="page scroll portfolio">
      <header className="between pagehead">
        <div>
          <h1>{tr("项目概览")}</h1>
          <p>
            {items.length} {tr("个项目　·")}　{items.reduce((v, i) => v + i.total - i.done, 0)}{" "}
            {tr("项未完成")}
          </p>
        </div>
        <div className="flex">
          <button className="btn" aria-pressed={report} onClick={() => showReport(!report)}>
            <I name={report ? "ChartGantt" : "CalendarDays"} />
            {report ? tr("返回项目概览") : tr("项目周报")}
          </button>
          <button className="btn primary" onClick={create}>
            <I name="Plus" />
            {tr("新建项目")}
          </button>
        </div>
      </header>
      {!report && <ProjectWarnings items={items} open={open} warning={warning}
        change={value => { setWarning(value); saveProjectWarning(value); }} />}
      {report ? (
        <WeeklyReport projects={projects} tasks={tasks} open={open} today={today} />
      ) : !items.length ? (
        <Empty
          icon="FolderKanban"
          title={tr("从第一个项目开始")}
          sub={tr("将相关任务放入同一个项目，在这里对比排期和进度。")}
        />
      ) : (
        <>
          <div className="between portnav">
            <div className="flex">
              <button
                className="icon"
                title={tr("上一个时段")}
                onClick={() => shift((x) => x - period.n)}
              >
                <I name="ChevronLeft" />
              </button>
              <strong>
                {ym(period.origin)}
                {period.origin.slice(0, 7) !== period.end.slice(0, 7) ? " – " + ym(period.end) : ""}
              </strong>
              <button
                className="icon"
                title={tr("下一个时段")}
                onClick={() => shift((x) => x + period.n)}
              >
                <I name="ChevronRight" />
              </button>
            </div>
            <div className="seg">
              {[tr("全部时段"), tr("4 周"), tr("12 周")].map((s, i) => (
                <button
                  className={zoom === [0, 28, 84][i] ? "current" : ""}
                  key={i}
                  onClick={() => select([0, 28, 84][i])}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div className="portgrid">
            <div className="porthead">
              <b>{tr("项目")}</b>
              <div>
                {period.dates.map((d) => (
                  <span key={d}>{compactLabel(d)}</span>
                ))}
              </div>
              <b>{tr("进度")}</b>
            </div>
            {items.map(({ list: l, done, total, progress, late, soon, start, end }) => {
              const left = start ? Math.max(0, period.position(start)) : 0;
              const right = end ? Math.min(100, period.position(move(end, 1))) : 0;
              return (
                <button key={l.id} className={"portitem" + (soon ? " due-soon" : "")}
                  onClick={() => enter(l.id)} title={l.name}>
                  <div className="pname">
                    <span style={{ color: l.color }}>
                      <I name="FolderKanban" size={19} />
                    </span>
                    <div>
                      <b className="clip">{l.name}</b>
                      <small>{done} / {total} {tr("已完成")}</small>
                      {(soon > 0 || late > 0) && (
                        <small className="project-due-counts">
                          {soon > 0 && <span><I name="TriangleAlert" size={13} />{tr("即将到期")} {soon}</span>}
                          {late > 0 && <span><I name="Clock3" size={13} />{tr("已逾期")} {late}</span>}
                        </small>
                      )}
                    </div>
                  </div>
                  <div className="plane" style={{ backgroundSize: 100 / period.n + "% 100%" }}>
                    {todayX >= 0 && todayX <= 100 && <i style={{ left: todayX + "%" }} />}
                    {start && end && right > left ? (
                      <>
                        <span className="portdates">
                          {short(start)}
                          {end !== start ? " – " + short(end) : ""}
                        </span>
                        <div
                          className="projectbar"
                          style={{ color: l.color, left: left + "%", width: right - left + "%" }}
                        >
                          <div style={{ width: progress + "%" }} />
                        </div>
                      </>
                    ) : (
                      <small>{start ? tr("当前时段外") : tr("未排期")}</small>
                    )}
                  </div>
                  <div className="portpct">
                    <b>{total ? progress + "%" : "—"}</b>
                    <I name="ChevronRight" size={16} />
                  </div>
                </button>
              );
            })}
          </div>
          <div className="portlegend">
            <span>
              <i />
              {tr("项目跨度")}
            </span>
            <span>
              <i />
              {tr("完成进度")}
            </span>
            <span>
              <i />
              {tr("今天")}
            </span>
            <small>{tr("点击项目查看推进图")}</small>
          </div>
        </>
      )}
    </section>
  );
}
export function Archives({ projects, tasks, restore }: Base & { restore: (id: string) => void }) {
  return (
    <section className="page scroll portfolio">
      <header className="pagehead">
        <h1>{tr("已归档")}</h1>
        <p>{tr("查看归档项目和任务，取消归档后可继续编辑。")}</p>
      </header>
      {!projects.length && <Empty icon="Archive" title={tr("暂无归档项目")} />}
      {projects.map((l) => {
        const rows = tasks.filter((t) => t.listId === l.id);
        return (
          <article key={l.id} className="archivecard">
            <details>
              <summary>
                <I name="ChevronRight" size={17} />
                <span style={{ color: l.color }}>
                  <I name="FolderKanban" />
                </span>
                <b className="clip">{l.name}</b>
                <small>
                  {rows.length} {tr("项任务")}
                </small>
              </summary>
              {rows.length === 0 ? (
                <p>{tr("暂无任务")}</p>
              ) : (
                rows.map((t) => (
                  <div key={t.id} className="archiveitem">
                    <I name={t.completed ? "Check" : "Circle"} size={15} />
                    <span>{t.title}</span>
                    <small>{t.dueDate}</small>
                    <Progress value={t.progress} />
                    <b>{t.progress}%</b>
                  </div>
                ))
              )}
            </details>
            <button className="btn small" onClick={() => restore(l.id)}>
              <I name="ArchiveRestore" size={16} />
              {tr("取消归档")}
            </button>
          </article>
        );
      })}
    </section>
  );
}
