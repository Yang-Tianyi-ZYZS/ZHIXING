import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ListItem, TaskRow } from "../api";
import { Portfolio } from "../Portfolio";
import { projectsWithRange } from "./project";
import { validWarningDays } from "./projectWarnings";

const now = new Date(2028, 1, 28, 12, 30);
const list = { id: "p", name: "编辑", isProject: true } as ListItem;
function task(id: string, dueDate: string | null, overrides: Partial<TaskRow> = {}) {
  return { id, listId: "p", title: id, progress: 0, completed: false, dueDate, ...overrides } as TaskRow;
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("overview due warnings", () => {
  it("includes the end of the second local day by default and keeps overdue separate", () => {
    const [p] = projectsWithRange([list], [
      task("weekly", "2028-02-27", { repeatRule: "weekly" }),
      task("earlier", "2028-02-28", { dueTime: "12:29" }),
      task("later", "2028-02-28", { dueTime: "12:31" }),
      task("today", "2028-02-28", { repeatRule: "daily", remindAt: "2028-02-28T08:00" }),
      task("leap", "2028-02-29"),
      task("limit", "2028-03-01", { dueTime: "23:59" }),
      task("future", "2028-03-02", { dueTime: "00:00" }),
      task("done", "2028-02-24", { completed: true }),
      task("complete", "2028-02-29", { completed: true }),
      task("reminder", null, { planEnd: "2028-02-27", remindAt: "2028-02-28T09:00" }),
    ], now);
    expect(p).toMatchObject({ total: 10, done: 2, late: 2, soon: 4 });
    expect(p.soonTasks.map(t => t.id)).toEqual(["later", "today", "leap", "limit"]);
    expect(p.lateTasks.map(t => t.id)).toEqual(["weekly", "earlier"]);
  });
  it("stops highlighting without dropping overdue counts, and treats 0 as today only", () => {
    const tasks = [task("old", "2028-02-27"), task("today", "2028-02-28"), task("tomorrow", "2028-02-29")];
    expect(projectsWithRange([list], tasks, now, null)[0]).toMatchObject({ soon: 0, late: 1 });
    expect(projectsWithRange([list], tasks, now, 0)[0]).toMatchObject({ soon: 1, late: 1 });
    expect(projectsWithRange([list], tasks, now, 1)[0]).toMatchObject({ soon: 2, late: 1 });
  });
  it("handles midnight, separate projects and crossing a year", () => {
    const lists = [list, { ...list, id: "b" }, { ...list, id: "x", archived: true }, { ...list, id: "i", isInbox: true }];
    const tasks = ["p", "b", "x", "i", "gone"].map(id =>
      task(id, id === "b" ? "2029-01-02" : "2028-12-31", { listId: id }));
    expect(projectsWithRange(lists, tasks, new Date(2028, 11, 31, 23, 59, 59)))
      .toMatchObject([{ late: 0, soon: 1 }, { late: 0, soon: 1 }]);
    expect(projectsWithRange(lists, tasks, new Date(2029, 0, 1)))
      .toMatchObject([{ late: 1, soon: 0 }, { late: 0, soon: 1 }]);
  });
  it("renders warning controls, a project highlight and separate text counts", () => {
    vi.useFakeTimers().setSystemTime(now);
    const html = renderToStaticMarkup(createElement(Portfolio, {
      projects: [list, { ...list, id: "safe" }],
      tasks: [task("due", "2028-02-29"), task("late", "2028-02-27")],
      enter() {}, open() {}, create() {},
    }));
    expect(html).toContain("到期预警");
    expect(html).toContain('role="switch"');
    expect(html).toMatch(/type="number"[^>]*value="2"/);
    expect(html.match(/class="portitem due-soon"/g)).toHaveLength(1);
    expect(html).toContain("即将到期 1");
    expect(html).toContain("已逾期 1");
  });
});

describe("local warning settings", () => {
  it("persists disabled state with the previous valid lead time", async () => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => values.get(k),
      setItem: (k: string, v: string) => values.set(k, v),
    });
    const { readProjectWarning, saveProjectWarning } = await import("./projectWarnings");
    expect(readProjectWarning()).toEqual({ enabled: true, days: 2 });
    saveProjectWarning({ enabled: false, days: 7 });
    saveProjectWarning({ enabled: true, days: NaN });
    vi.resetModules();
    expect((await import("./projectWarnings")).readProjectWarning()).toEqual({ enabled: false, days: 7 });
  });
  it("validates integer limits and ignores corrupt preferences", async () => {
    expect([0, 1, 365].every(validWarningDays)).toBe(true);
    expect([-1, 366, NaN, Infinity, null, "2", 0.5].some(validWarningDays)).toBe(false);
    const { readProjectWarning } = await import("./projectWarnings");
    for (const value of ["{", "null", '{"enabled":1,"days":2}', '{"enabled":true,"days":-2}']) {
      vi.stubGlobal("localStorage", { getItem: () => value });
      expect(readProjectWarning()).toEqual({ enabled: true, days: 2 });
    }
  });
  it("supports a session-only choice in a locked profile", async () => {
    const denied = () => { throw new Error("blocked"); };
    vi.stubGlobal("localStorage", { getItem: denied, setItem: denied });
    const { readProjectWarning, saveProjectWarning } = await import("./projectWarnings");
    expect(readProjectWarning()).toEqual({ enabled: true, days: 2 });
    saveProjectWarning({ enabled: true, days: 0 });
    expect(readProjectWarning()).toEqual({ enabled: true, days: 0 });
  });
});
