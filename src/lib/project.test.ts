import { describe, expect, it } from "vitest";
import { shares, projectsWithRange, nextMonday, moveProject } from "./project";
import type { StepItem, ListItem, TaskRow } from "../api";
import { tr, setLocale } from "../locale";
const weigh = (...values: (number | null)[]) => shares(values.map((weight) => ({ weight }) as StepItem));
describe("project views", () => {
  it("preserves the project span without sending step objects to the overview", () => {
    const lists = [{ id: "l" } as ListItem];
    const task = { listId: "l", planStart: "2027-04-03", planEnd: "2027-04-05", progress: 10 } as TaskRow;
    const dates = { planStart: "2027-03-15", planEnd: "2027-06-17" };
    const detailed = { ...task, steps: [dates as StepItem] };
    const summary = { ...task, stepStart: dates.planStart, stepEnd: dates.planEnd };
    expect(projectsWithRange(lists, [summary])).toEqual(projectsWithRange(lists, [detailed]));
  });
  it("uses the drop boundary even when moving down, without mutating the saved order", () => {
    const ids = ["A","B","C","D"];
    expect(moveProject(ids, "B", 4)).toEqual(["A","C","D","B"]);
    expect(moveProject(ids, "D", 1)).toEqual(["A","D","B","C"]);
    expect(moveProject(ids, "C", 0)).toEqual(["C","A","B","D"]);
    expect(ids).toEqual(["A","B","C","D"]);
  });
  it("ignores invalid targets and drops directly above or below the same row", () => {
    const ids = ["A","B","C"];
    for (const line of [-1,1,2,4]) expect(moveProject(ids,"B",line)).toBe(ids);
    expect(moveProject(ids,"X",1)).toBe(ids);
  });
  it("never extends a project timeline with a recurring anchor", () => {
    const [project] = projectsWithRange([{ id: "l" } as ListItem], [
      { listId: "l", repeatRule: "weekly", dueDate: "2031-05-20", planStart: "2024-01-01" } as TaskRow,
    ]);
    expect(project.start).toBeUndefined();
    expect(project.end).toBeUndefined();
  });
  it("always advances to the following Monday", () => {
    expect(nextMonday("2026-12-20")).toBe("2026-12-21");
    expect(nextMonday("2026-12-21")).toBe("2026-12-28");
    expect(nextMonday("2026-12-31")).toBe("2027-01-04");
  });
  it("normalizes weights", () => {
    expect(weigh(null, null)).toEqual([50, 50]);
    expect(weigh(70, null, null)).toEqual([70, 15, 15]);
    expect(weigh(10, 90)).toEqual([10, 90]);
    expect(weigh(60, 60)).toEqual([50, 50]);
  });
  it("excludes archived, removed and unassigned tasks and includes step spans", () => {
    const base: ListItem = {
      id: "a",
      name: "A",
      color: "#fff",
      isInbox: false,
      archived: false,
      sortOrder: 1,
      isProject: true,
      openCount: 1,
    };
    const lists = [base, { ...base, id: "b", archived: true }, { ...base, id: "in", isInbox: true }];
    const tasks = ["a", "b", "gone", "in"].map((listId) => ({
      listId,
      progress: 30,
      dueDate: "2026-06-20",
      steps: [{ planStart: "2026-05-10" }],
    })) as TaskRow[];
    expect(projectsWithRange(lists, tasks)).toMatchObject([
      { start: "2026-05-10", end: "2026-06-20", total: 1, progress: 30 },
    ]);
  });
  it("switches languages and falls back safely", () => {
    setLocale("en");
    expect(tr("项目概览")).toBe("Project overview");
    setLocale("ja");
    expect(tr("设置")).toBe("設定");
    setLocale("zh");
    expect(tr("推进图")).toBe("推进图");
  });
});
