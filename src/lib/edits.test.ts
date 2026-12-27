import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskPatch } from "../api";
import { belongsToToday, overdueOccurrence, scheduleUndo, StepSubmission } from "./edits";
import { clearNoteDrafts, NoteDraft } from "./noteDraft";

const storage = new Map<string, string>();

it("only offers to skip earlier, unfinished occurrences and respects the deadline over a reminder", () => {
  const today = "2026-12-27", earlier = "2026-12-22";
  const task = { repeatRule: "daily", dueDate: earlier, completed: false, planStart: null, planEnd: null,
    remindAt: "2026-12-21T11:00" };
  for (const repeatRule of ["daily", "weekly", "monthly:22", "weekdays", "workdays-cn", "workdays-jp"]) {
    expect(overdueOccurrence({ ...task, repeatRule }, today)).toBe(earlier);
  }
  for (const change of [{ completed: true }, { repeatRule: "" }, { dueDate: today },
    { dueDate: "2027-01-03" }, { dueDate: null, planStart: earlier, planEnd: today },
    { dueDate: null, remindAt: null }]) {
    expect(overdueOccurrence({ ...task, ...change }, today)).toBeUndefined();
  }
  expect(overdueOccurrence({ ...task, dueDate: null, planStart: earlier }, today)).toBe(earlier);
  expect(overdueOccurrence({ ...task, dueDate: null }, today)).toBe("2026-12-21");
});

it("respects the final dates when composing on Today", () => {
  const now = "2026-12-22", next = "2026-12-23", prev = "2026-12-21";
  const check = (patch: TaskPatch) => belongsToToday(patch, true, now);
  expect(check({})).toBe(true);
  expect(check({ planStart: next, planEnd: next, planFrom: "15:00" })).toBe(false);
  expect(check({ dueDate: next, remindAt: now + "T13:00" })).toBe(false);
  expect(check({ remindAt: next + "T15:00" })).toBe(false);
  expect(check({ dueDate: next, repeatRule: "daily" })).toBe(false);
  expect(check({ planStart: next, inToday: true })).toBe(false);
  expect(check({ planStart: prev, planEnd: next })).toBe(true);
  expect(check({ planStart: now, dueDate: next })).toBe(true);
  expect(check({ dueDate: now, inToday: false })).toBe(false);
  expect(belongsToToday({}, false, now)).toBe(false);
  expect(belongsToToday({ inToday: true, planStart: now }, false, now)).toBe(true);
});
beforeEach(() => {
  storage.clear();
  vi.stubGlobal("localStorage", {
    get length() { return storage.size; },
    key: (index: number) => [...storage.keys()][index] ?? null,
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const original = { description: "旧描述", notes: "原始内容" };
const newer = { description: "", notes: "远程输入" };
it("clears only the selected drafts and defers active editors and in-flight writes", async () => {
  const create = (workspace: string, id: string) => new NoteDraft(workspace, id, original, async () => newer);
  storage.set("other", "value");
  create("w", "x").edit("x");
  create("other", "x").edit("other");
  const editor = create("w", "y");
  editor.edit("editing");
  const release = editor.protectEditor();
  const saving = create("w", "z");
  saving.edit("saving");
  const pending = saving.flush();
  expect(clearNoteDrafts({ workspace: "w", taskIds: ["x", "y", "z"] })).toBe("busy");
  expect(create("w", "x").reviewing).toBe(false);
  expect(create("other", "x").text).toBe("other");
  expect(create("w", "y").text).toBe("editing");
  expect(create("w", "z").text).toBe("saving");
  expect(clearNoteDrafts()).toBe("busy");
  await pending;
  release();
  expect(clearNoteDrafts()).toBe("done");
  expect(create("w", "y").reviewing).toBe(false);
  expect([...storage.entries()]).toEqual([["other", "value"]]);
});

it("retains unsaved text when draft cleanup is denied", () => {
  const d = new NoteDraft("w", "leftover", original, async () => newer);
  d.edit("unsaved");
  vi.stubGlobal("localStorage", undefined);
  expect(clearNoteDrafts()).toBe("error");
  expect(new NoteDraft("w", "leftover", original, async () => newer).text).toBe("unsaved");
  d.discard(original);
});
it("retains both sides after a concurrent edit and never retries without review", async () => {
  const write = vi.fn(async (p: TaskPatch) => {
    if (p.expectedNotes !== newer.notes) throw new Error("stale");
    return { notes: p.notes!, description: "" };
  });
  const d = new NoteDraft("w", "a", original, write);
  d.edit("本地草稿");
  d.receive(newer);
  await d.flush();
  expect(write.mock.calls[0][0]).toMatchObject({
    expectedDescription: original.description, expectedNotes: original.notes, notes: "本地草稿",
  });
  expect(d.reviewing).toBe(true);
  d.edit("已合并");
  await d.flush();
  const reopened = new NoteDraft("w", "a", newer, write);
  await reopened.flush();
  expect(write).toHaveBeenCalledTimes(1);
  expect(reopened.text).toBe("已合并");
  await reopened.flush(newer);
  expect(write.mock.calls[1][0]).toMatchObject({ expectedNotes: newer.notes, notes: "已合并" });
  expect(reopened.reviewing).toBe(false);
  expect(storage.size).toBe(0);
});

it("flushes the latest draft after blur during a pending write, rebased on its own successful save", async () => {
  const write = vi.fn(async (p: TaskPatch) => ({ description: "", notes: p.notes! }));
  const d = new NoteDraft("w", "b", original, write);
  d.edit("1");
  const saving = d.flush();
  d.edit("12");
  await d.flush();
  await saving;
  expect(write).toHaveBeenCalledTimes(2);
  expect(write.mock.calls[1][0]).toMatchObject({ expectedNotes: "1", expectedDescription: "", notes: "12" });
  expect(d.text).toBe("12");
  expect(storage.size).toBe(0);
});

it("does not clear another editor's draft, including an intentional empty note", async () => {
  const write = async (p: TaskPatch) => ({ description: "", notes: p.notes! });
  const first = new NoteDraft("w", "c", original, write);
  first.edit("1");
  const saving = first.flush();
  const second = new NoteDraft("w", "c", original, write);
  second.edit("");
  await saving;
  expect(new NoteDraft("w", "c", original, write).text).toBe("");
  expect(new NoteDraft("other", "c", original, write).text).toBe("旧描述\n原始内容");
  second.discard(newer);
  expect(second.text).toBe(newer.notes);
  expect(storage.size).toBe(0);
});

it("requires review when restoring an unsent draft after a restart", async () => {
  storage.set("zhixing.draft.v1.w.d", "待核对");
  const write = vi.fn(async () => newer);
  const d = new NoteDraft("w", "d", newer, write);
  await d.flush();
  expect(write).not.toHaveBeenCalled();
  expect(d.reviewing).toBe(true);
  expect(d.text).toBe("待核对");
  d.discard(newer);
  expect(storage.size).toBe(0);
});

it("keeps a memory copy and flags storage errors", () => {
  vi.stubGlobal("localStorage", undefined);
  const d = new NoteDraft("w", "e", original, async () => newer);
  d.edit("临时");
  expect(d.memoryOnly).toBe(true);
  expect(new NoteDraft("w", "e", original, async () => newer).text).toBe("临时");
  d.discard(original);
});

it("only undoes changed fields but checks the full resulting schedule", () => {
  const before = {
    planStart: null, planEnd: null, planFrom: null, planUntil: null,
    dueDate: "2030-10-12", dueTime: "12:00", advance: 30,
    remindAt: "2030-10-12T11:30", repeatRule: "",
  };
  const after = { ...before, dueDate: "2030-10-13", remindAt: "2030-10-13T11:30" };
  expect(scheduleUndo(before, after)).toEqual({
    dueDate: before.dueDate, remindAt: before.remindAt, expectedSchedule: after,
  });
  const planned = { ...before, planStart: "2030-10-10" };
  expect(scheduleUndo(before, planned)).toEqual({ planStart: "", expectedSchedule: planned });
  expect(scheduleUndo(before, before)).toBeNull();
});

it("rejects duplicate submissions and keeps a new step typed before refresh completes", async () => {
  const gate = new StepSubmission();
  const save = vi.fn(async () => true);
  const clear = vi.fn();
  const first = gate.submit("A", save, clear);
  void gate.submit("A", save, clear);
  gate.changed();
  await first;
  expect(save).toHaveBeenCalledTimes(1);
  expect(clear).not.toHaveBeenCalled();
  await gate.submit("B", save, clear);
  expect(clear).toHaveBeenCalledTimes(1);
});

it("counts Unicode scalars like Rust and keeps the step after a failed save", async () => {
  const gate = new StepSubmission();
  const save = vi.fn(async () => false);
  const clear = vi.fn();
  await gate.submit("🎯".repeat(301), save, clear);
  await gate.submit("  ", save, clear);
  await gate.submit("🎯".repeat(300), save, clear);
  expect(save).toHaveBeenCalledTimes(1);
  expect(clear).not.toHaveBeenCalled();
});
