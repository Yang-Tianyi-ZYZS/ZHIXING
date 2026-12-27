import type { TaskPatch, TaskRow } from "../api";

type Occurrence = Pick<TaskRow, "repeatRule" | "completed" | "dueDate" | "planStart" | "planEnd" | "remindAt">;

// Older recurring tasks can have only a plan or a reminder. An elapsed
// reminder on the current day does not mean there is a day to skip.
export function overdueOccurrence(task: Occurrence, today: string) {
  if (task.completed || !task.repeatRule) return;
  const day = task.dueDate || task.planEnd || task.planStart || task.remindAt?.slice(0, 10);
  return day && day < today ? day : undefined;
}

// A parsed "today" flag can become stale after editing dates in the full
// composer. Decide from the final schedule, including spans covering today.
export function belongsToToday(p: TaskPatch, fromToday: boolean, today: string) {
  if (p.inToday === false) return false;
  if (!fromToday && !p.inToday) return false;
  if (p.planStart || p.dueDate) {
    return p.dueDate === today ||
      !!(p.planStart && p.planStart <= today && today <= (p.planEnd || p.planStart));
  }
  return !p.remindAt || p.remindAt.slice(0, 10) === today;
}

type Schedule = NonNullable<TaskPatch["expectedSchedule"]>;

export function scheduleOf(t: Schedule): Schedule {
  const { planStart, planEnd, planFrom, planUntil, dueDate, dueTime, advance, remindAt, repeatRule } = t;
  return { planStart, planEnd, planFrom, planUntil, dueDate, dueTime, advance, remindAt, repeatRule };
}

// Restore only the differences, but guard every schedule field. In particular,
// moving a plan must not re-arm an unrelated, already dismissed reminder.
export function scheduleUndo(before: Schedule, after: Schedule): TaskPatch | null {
  const expectedSchedule = scheduleOf(after);
  const changed = (Object.keys(expectedSchedule) as (keyof Schedule)[])
    .filter((k) => before[k] !== after[k]);
  if (!changed.length) return null;
  return {
    ...Object.fromEntries(changed.map((k) => [k, before[k] ?? ""])),
    expectedSchedule,
  };
}

// A user can type the next step, even with an identical title, while an
// earlier submission is saving. Only clear the field for that exact edit.
export class StepSubmission {
  private pending = false;
  private edit = 0;

  changed() { this.edit++; }

  async submit(title: string, save: (name: string) => Promise<boolean>, clear: () => void) {
    const name = title.trim();
    if (this.pending || !name || Array.from(name).length > 300) return;
    this.pending = true;
    const revision = this.edit;
    try {
      if (await save(name) && revision === this.edit) clear();
    } finally {
      this.pending = false;
    }
  }
}
