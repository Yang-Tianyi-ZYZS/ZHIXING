import type { ListItem, TaskRow } from "../api";
import { iso, move, week } from "./dates";
import { tr } from "../locale";

// Match SQLite ORDER BY sort_order, id, including ties from recurring tasks.
export function compareTaskOrder(a: TaskRow, b: TaskRow) {
  return a.sortOrder - b.sortOrder || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1);
}

function completionDay(task: TaskRow) {
  if (!task.completed || !task.completedAt) return "";
  const at = new Date(task.completedAt);
  return Number.isFinite(+at) ? iso(at) : "";
}

export function completedOn(tasks: TaskRow[], today: string) {
  return tasks.filter((t) => completionDay(t) === today)
    .sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!));
}

type Entry = { task: TaskRow; target: string; completed: string; planned: boolean; met: boolean };
function totals(entries: Entry[], start: string, today: string) {
  const plan = entries.filter((e) => e.planned);
  const actual = entries.filter((e) => e.completed >= start);
  const met = plan.filter((e) => e.met).length;
  const extra = actual.filter((e) => !e.planned).length;
  const behind = plan.filter((e) => !e.met && e.target < today).length;
  return {
    actual: actual.length, planned: plan.length, met, extra, behind,
    percentage: plan.length ? Math.round(100 * met / plan.length) : null,
  };
}

export function weeklyReport(projects: ListItem[], tasks: TaskRow[], day: string, today = iso()) {
  const start = week(day), end = move(start, 6);
  const through = today < end ? today : end;
  const groups = new Map(projects.filter((p) => !p.archived && !p.isInbox)
    .map((project) => [project.id, { project, entries: [] as Entry[] }]));
  const entries: Entry[] = [];
  for (const task of tasks) {
    const group = groups.get(task.listId);
    if (!group) continue;
    // Recurring due dates anchor the next occurrence, not a user-set deadline.
    const target = task.repeatRule ? "" : task.planEnd || task.planStart || task.dueDate || "";
    const planned = target >= start && target <= end;
    const completed = completionDay(task);
    const met = !!completed && completed <= through;
    if (!planned && !(met && completed >= start)) continue;
    const entry = { task, target, planned, met, completed: met ? completed : "" };
    group.entries.push(entry);
    entries.push(entry);
  }
  const rows = [...groups.values()].map(({ project, entries }) => ({
    project, entries, ...totals(entries, start, today),
  }));
  return { start, end, rows, ...totals(entries, start, today) };
}

export function encouragement(r: ReturnType<typeof totals>) {
  if (!r.planned) return r.actual
    ? tr("这周没有预设目标，做完的每一件事也都值得记下来。")
    : tr("这一周留了些空白。想开始时，先挑一件小事就好。");
  if (r.met === r.planned) return r.extra
    ? tr("计划全部完成，还多做了 {n} 件。干得漂亮！给自己一点奖励吧。").replace("{n}", String(r.extra))
    : tr("计划里的事都做到了。辛苦了，安心歇一会儿吧。");
  if (r.behind) return tr("这周还好吗？有些事比预计费时也没关系。先歇一歇，再挑一件最要紧的做。");
  if (r.met || r.actual) return tr("已经有了收获。照自己的节奏，接着做下一件吧。");
  return tr("计划已经排好。从最容易的一步开始，慢慢来。");
}
