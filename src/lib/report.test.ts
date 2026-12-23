import { describe, expect, it } from "vitest";
import type { ListItem, TaskRow } from "../api";
import { completedOn, compareTaskOrder, encouragement, weeklyReport } from "./report";
import { iso } from "./dates";

const projects: ListItem[] = ["p", "b", "i", "x"].map((id, sortOrder) => ({
  id, sortOrder, name: id, color: "#000000", isInbox: id === "i",
  archived: id === "x", isProject: id !== "i", openCount: 0,
}));
const task = (target = "", stamp = "", attrs: Partial<TaskRow> = {}) =>
  ({listId: "p", planEnd: target, completedAt: stamp, completed: !!stamp, ...attrs} as TaskRow);
const today = "2027-01-03";
const report = (tasks: TaskRow[], on = today) => weeklyReport(projects, tasks, on, on);

describe("completion history", () => {
  it("uses local completion time even for tasks finished outside Today, newest first", () => {
    const stamp = (h: number) => new Date(2027, 0, 3, h, 2).toISOString();
    const first = task("", stamp(0));
    const second = task("", stamp(23));
    const other = task("", stamp(-1), {inToday: true});
    const list = [first, other, second, task("", stamp(24)), task("", stamp(0), {completed: false})];
    expect(completedOn(list, today)).toEqual([second, first]);
    expect(completedOn([task("", "invalid")], today)).toEqual([]);
    expect(completedOn([task("", "2027-01-03T22:05:00Z")], iso(new Date("2027-01-03T22:05:00Z")))).toHaveLength(1);
  });
  it("orders completed and open tasks together with a deterministic tie break", () => {
    const sorted = [{sortOrder:2,id:"a"}, {sortOrder:1,id:"c"}, {sortOrder:1,id:"b",completed:true}] as TaskRow[];
    expect(sorted.sort(compareTaskOrder).map((t) => t.id)).toEqual(["b","c","a"]);
  });
  it("groups Monday through Sunday across the year, using the end of a plan before a deadline", () => {
    const r = report([
      task("2026-12-28","2026-12-28T00:00:00",{dueDate:"2027-01-28"}),
      task("","2027-01-03T23:59:59",{dueDate:today, listId:"b"}),
      task("2027-01-04","2027-01-04T12:00:00"),
      task("2027-01-04","", {planStart:"2026-12-28"}),
      ...["x","i","gone"].map(listId => task(today,today+"T12:00:00",{listId})),
    ]);
    expect(r).toMatchObject({start:"2026-12-28",end:today,planned:2,met:2,actual:2,extra:0,percentage:100});
    expect(r.rows.map((p) => p.met)).toEqual([1,1]);
  });
  it("counts early delivery towards the goal only, and ignores completions after week end", () => {
    const r = weeklyReport(projects,[
      task(today,"2026-12-27T12:00:00"),
      task(today,"2027-01-04T00:00:00"),
    ], today, "2027-01-06");
    expect(r).toMatchObject({planned:2, met:1, actual:0, behind:1, percentage:50});
    expect(r.rows[0].entries[1].completed).toBe("");
    expect(encouragement(r)).toContain("还好吗");
  });
  it("praises extra work only when all targets are met and does not treat repeat anchors as goals", () => {
    const r = report([task(today,today+"T11:30:00"), task("",today+"T14:00:00",{repeatRule:"daily",dueDate:today})]);
    expect(r).toMatchObject({met:1,planned:1,actual:2,extra:1});
    expect(encouragement(r)).toContain("多做了 1 件");
    const missed = report([task("2026-12-29"), task("",today+"T10:00:00"),task("",today+"T17:00:00")]);
    expect(encouragement(missed)).toContain("还好吗");
  });
  it("does not discourage an empty or unfinished week before targets fall due", () => {
    const r = report([], "2026-12-29");
    expect(r.percentage).toBeNull();
    expect(encouragement(r)).toContain("空白");
    const upcoming = report([task(today)], "2026-12-29");
    expect(upcoming.behind).toBe(0);
    expect(encouragement(upcoming)).toContain("慢慢来");
  });
});
