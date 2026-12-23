import { describe, expect, it } from "vitest";
import type { StepItem, TaskRow } from "../api";
import { chartRows, insertionLine, progressAt, progressOrigin } from "./ganttRows";
import { moveProject } from "./project";

describe("Gantt task order", () => {
  const fixture: Partial<TaskRow>[] = [
    { id: "unscheduled" },
    {
      id: "planned", planStart: "2026-12-22", dueDate: "2027-01-01",
      steps: [
        { id: "draft", progress: 100, done: true, weight: 70 },
        { id: "review", progress: 55, done: false, weight: null },
      ] as StepItem[],
    },
    { id: "recurring", repeatRule: "weekly" },
    { id: "done", completed: true, progress: 100 },
  ];
  const tasks = fixture as TaskRow[];
  const ids = tasks.map((t) => t.id);
  const rows = chartRows(tasks, new Set());

  it("keeps the project order while expanding and collapsing steps", () => {
    expect(rows.map((r) => r.id)).toEqual([
      "unscheduled", "planned", "draft", "review", "recurring", "done",
    ]);
    expect(rows[3]).toMatchObject({
      parent: "planned", taskIndex: 1, weightLabel: 30, dueDate: null, progress: 55,
    });
    expect(chartRows(tasks, new Set(["planned"])).map((r) => r.id)).toEqual(ids);
  });

  it("drops on either half of a task and always after an expanded step group", () => {
    expect(moveProject(ids, "done", insertionLine(rows[1], false))).toEqual([
      "unscheduled", "done", "planned", "recurring",
    ]);
    for (const target of [insertionLine(rows[1], true), insertionLine(rows[2], false), insertionLine(rows[3], true)]) {
      expect(moveProject(ids, "done", target)).toEqual(["unscheduled", "planned", "done", "recurring"]);
      expect(moveProject(ids, "planned", target)).toBe(ids);
    }
    expect(moveProject(ids, "planned", insertionLine(rows[5], true))).toEqual([
      "unscheduled", "recurring", "done", "planned",
    ]);
  });
});

describe("Gantt progress", () => {
  it("preserves a short bar's existing value on grab and clamps on release", () => {
    const origin = progressOrigin(110, 100, 4, 42, false);
    expect(progressAt(110 - origin, 4)).toBe(42);
    expect(progressAt(111 - origin, 4)).toBe(67);
    expect(progressAt(0 - origin, 4)).toBe(0);
    expect(progressAt(180 - origin, 4)).toBe(100);
  });

  it("accepts direct clicks on the fixed track, even close to the current percentage", () => {
    const click = progressOrigin(132, 100, 60, 10, true);
    expect(progressAt(132 - click, 60)).toBe(53);
    const near = progressOrigin(130, 100, 60, 55, true);
    expect(progressAt(130 - near, 60)).toBe(50);
    expect(progressAt(145 - near, 60)).toBe(75);
  });
});
