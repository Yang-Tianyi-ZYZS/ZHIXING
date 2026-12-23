import type { TaskRow, StepItem, ListItem } from "../api";
import { date, days, deadlineDate, iso, mean, move, overdue, mondayOf } from "./dates";
import { defaultWarningDays } from "./projectWarnings";
export const nextMonday = (s = iso()) => move(mondayOf(s), 7);
// 'line' is an insertion boundary measured in the original list.
export function moveProject(ids: string[], id: string, line: number) {
  const from = ids.indexOf(id);
  if (from < 0 || !Number.isInteger(line) || line < 0 || line > ids.length) return ids;
  const to = line > from ? line - 1 : line;
  if (to === from) return ids;
  const reordered = ids.slice();
  reordered.splice(from, 1);
  reordered.splice(to, 0, id);
  return reordered;
}
export function shares(steps: StepItem[]) {
  const sum = steps.reduce((a, s) => a + (s.weight || 0), 0);
  const auto = steps.filter((s) => !s.weight).length;
  return steps.map((s) =>
    auto === 0 || sum >= 100
      ? (100 * (s.weight || sum / (steps.length - auto))) / (sum + (auto * sum) / (steps.length - auto))
      : s.weight || (100 - sum) / auto,
  );
}
export function projectsWithRange(
  lists: ListItem[], tasks: TaskRow[], at: Date | string = new Date(),
  warningDays: number | null = defaultWarningDays,
) {
  const now = typeof at === "string" ? date(at) : at;
  // Count local calendar days. A warning of zero still covers today.
  const through = warningDays === null ? null : move(iso(now), warningDays);
  const groups = new Map<string, TaskRow[]>();
  for (const task of tasks) {
    const rows = groups.get(task.listId);
    if (rows) rows.push(task);
    else groups.set(task.listId, [task]);
  }
  return lists
    .filter((l) => !l.isInbox && !l.archived)
    .map((l) => {
      const rows = groups.get(l.id) ?? [];
      const lateTasks: TaskRow[] = [], soonTasks: TaskRow[] = [];
      for (const t of rows) {
        const due = deadlineDate(t);
        if (!due || t.completed) continue;
        if (overdue(t, now)) lateTasks.push(t);
        else if (through && due <= through) soonTasks.push(t);
      }
      const dates = rows
        .flatMap((t) => [
          ...(t.repeatRule ? [] : [t.planStart, t.planEnd, t.dueDate]),
          t.stepStart, t.stepEnd,
          ...(t.steps || []).flatMap((s) => [s.planStart, s.planEnd]),
        ])
        .filter((d): d is string => !!d)
        .sort();
      return {
        list: l,
        total: rows.length,
        done: rows.filter((t) => t.completed).length,
        progress: mean(rows),
        late: lateTasks.length,
        soon: soonTasks.length,
        lateTasks,
        soonTasks,
        start: dates[0],
        end: dates[dates.length - 1],
      };
    });
}
export function span(start: string, end: string, n: number, offset: number) {
  const a = days(start, end);
  const period = Math.max(1, Math.ceil((a + 3) / n));
  const origin = move(start, offset * period - 1);
  const dates = Array.from({ length: n }, (_, i) => move(origin, i * period));
  return {
    origin,
    end: move(origin, n * period - 1),
    dates,
    period,
    n,
    position: (s: string) => (100 * days(origin, s)) / (period * n),
  };
}
export function compactLabel(s: string) {
  return date(s).getMonth() + 1 + "/" + date(s).getDate();
}
