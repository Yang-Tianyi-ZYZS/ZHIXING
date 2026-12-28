import { beforeEach, expect, it, vi } from "vitest";
import * as api from "../api";
import { readWorkspace, recoverySources, WorkspaceSession } from "./recovery";

const ipc = vi.hoisted(() => vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));

function source(id: string, kind: string, date: string, valid = true): api.RecoveryCandidate {
  return {
    id, kind, createdAt: date, path: id, valid, problem: valid ? "" : "invalid",
    taskCount: kind === "manual" ? 13 : 11, trashCount: kind === "event" ? 2 : 0, listCount: 2,
  };
}
const preview: api.RestorePreview = {
  backupPath: "manual", token: "checked", titles: [], taskCount: 13, listCount: 2, trashCount: 0,
};
let active: string;
async function respond(command: string, _args?: Record<string, unknown>) {
  switch (command) {
    case "bootstrap": return { workspaceId: active };
    case "restore_backup": active = "restored"; return active;
    case "task_snapshot": return { open: Array(active === "restored" ? 13 : 11).fill({}), done: [], trash: [] };
    case "get_appearance": return { language: "zh", theme: "sky", mode: "light" };
    default: return [];
  }
}
beforeEach(() => {
  active = "original";
  ipc.mockReset().mockImplementation(respond);
});

it("coalesces concurrent window events and publishes only the latest snapshot", async () => {
  const session = new WorkspaceSession(), publish = vi.fn();
  const first = session.refresh(publish);
  const rest = Array.from({ length: 8 }, () => session.refresh(publish));
  await Promise.all([first, ...rest]);
  expect(ipc.mock.calls.filter(([cmd]) => cmd === "task_snapshot")).toHaveLength(2);
  expect(ipc.mock.calls.some(([cmd]) => cmd === "query_tasks")).toBe(false);
  expect(publish).toHaveBeenCalledTimes(1);
});

it("can retry a failed refresh across midnight without replaying a task creation", async () => {
  const session = new WorkspaceSession(), publish = vi.fn();
  ipc.mockResolvedValueOnce({ workspaceId: active, today: "2027-03-15" });
  await session.refresh(publish);
  await api.createTask("Review", undefined, true);
  ipc.mockRejectedValueOnce("busy");
  await expect(session.refresh(publish)).rejects.toBe("busy");
  expect(publish).toHaveBeenCalledTimes(1);
  ipc.mockResolvedValueOnce({ workspaceId: active, today: "2027-03-16" });
  await session.refresh(publish);
  expect(publish.mock.calls.map(([data]) => data.boot.today)).toEqual(["2027-03-15", "2027-03-16"]);
  expect(ipc.mock.calls.filter(([cmd]) => cmd === "create_task")).toHaveLength(1);
});

it("updates one task, preserving unrelated rows and falling back on completion", async () => {
  const session = new WorkspaceSession();
  const data = await readWorkspace();
  const row = { id: "a", listId: "l", sortOrder: 1, completedAt: null, progress: 10 } as api.TaskRow;
  data.open = [row, { ...row, id: "b" }];
  const publish = vi.fn(), latest = () => data;
  ipc.mockClear().mockResolvedValueOnce({ ...row, progress: 50 });
  await session.refreshTask("a", latest, publish);
  const next = publish.mock.calls[0][0];
  expect(next.open[0].progress).toBe(50);
  expect(next.open[1]).toBe(data.open[1]);
  expect(next.done).toBe(data.done);
  expect(data.open[0].progress).toBe(10);
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(["task_summary", "alerts"]);
  ipc.mockResolvedValueOnce({ ...row, completed: true });
  await session.refreshTask("a", latest, publish);
  expect(ipc.mock.calls.some(([cmd]) => cmd === "task_snapshot")).toBe(true);
});

it("prevents a late task edit read from replacing a newer full refresh", async () => {
  const session = new WorkspaceSession(), publish = vi.fn();
  const data = await readWorkspace();
  const row = { id: "a", listId: "l", sortOrder: 1, completedAt: null } as api.TaskRow;
  data.open = [row];
  let release!: () => void;
  const late = new Promise<void>(resolve => { release = resolve; });
  ipc.mockImplementationOnce(async () => { await late; return row; });
  const pending = session.refreshTask("a", () => data, publish);
  await session.refresh(publish);
  release();
  await pending;
  expect(publish).toHaveBeenCalledTimes(1);
  expect(publish.mock.calls[0][0].open).toHaveLength(11);
});

it("does not lose a trailing read if restore is rejected while another read is pending", async () => {
  const session = new WorkspaceSession(), publish = vi.fn();
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  ipc.mockImplementationOnce(async () => { await delayed; return { workspaceId: active }; });
  const prior = session.refresh(publish);
  ipc.mockRejectedValueOnce("busy");
  const retry = vi.fn(() => session.refresh(publish));
  await expect(session.restore(preview, Promise.resolve(), vi.fn(), retry)).rejects.toBe("busy");
  release();
  await prior;
  expect(retry).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledOnce();
  expect(publish.mock.calls[0][0].boot.workspaceId).toBe("original");
});

it("reconciles skipped edits after failure without refetching on an ordinary lock error", async () => {
  const session = new WorkspaceSession(), retry = vi.fn();
  ipc.mockRejectedValueOnce("busy");
  await expect(session.restore(preview, Promise.resolve(), vi.fn(), retry)).rejects.toBe("busy");
  expect(retry).not.toHaveBeenCalled();
  const pending = Promise.resolve().then(() => session.refreshTask("edited", vi.fn(), vi.fn()));
  ipc.mockRejectedValueOnce("changed");
  await expect(session.restore(preview, pending, vi.fn(), retry)).rejects.toBe("changed");
  expect(retry).toHaveBeenCalledOnce();
});

it("picks the latest valid backup, separate from newer libraries and unreadable files", () => {
  const items = [
    source("m", "manual", "2026-12-01"), source("w", "workspace", "2026-12-05"),
    source("bad", "daily", "2026-12-04", false), source("e", "event", "2026-12-02"),
  ];
  const rows = recoverySources(items);
  expect(rows.workspaces.map(c => c.id)).toEqual(["w"]);
  expect(rows.backups.map(c => c.id)).toEqual(["bad", "e", "m"]);
  expect(rows.latest).toMatchObject({ id: "e", taskCount: 11, trashCount: 2 });
  expect(rows.backups.find(c => c.kind === "manual")?.taskCount).toBe(13);
  expect(recoverySources(items.slice(1, 3)).latest).toBeUndefined();
});

it("uses the selected manual token once, drops an old 11-task refresh, then reads 13 tasks", async () => {
  const session = new WorkspaceSession();
  const publish = vi.fn(), enter = vi.fn();
  let release!: () => void;
  const late = new Promise<void>(resolve => { release = resolve; });
  ipc.mockImplementationOnce(async () => { await late; return { workspaceId: "original" }; });
  const stale = session.refresh(publish);
  await Promise.all([
    session.restore(preview, Promise.resolve(), enter),
    session.restore(preview, Promise.resolve(), enter),
    session.refresh(publish),
  ]);
  expect(enter).toHaveBeenCalledExactlyOnceWith("restored");
  expect(ipc.mock.calls.filter(([name]) => name === "restore_backup")).toEqual([
    ["restore_backup", { backupPath: "manual", token: "checked" }],
  ]);
  release();
  await stale;
  await session.refresh(publish);
  expect(publish).not.toHaveBeenCalled();
  await expect(api.deleteTask("late")).rejects.toContain("切换");
  const snapshot = await readWorkspace("restored");
  expect(snapshot.open).toHaveLength(13);
  api.acceptWorkspace(snapshot.boot.workspaceId);
  await api.deleteTask("new");
  expect(ipc).toHaveBeenLastCalledWith("delete_task", { taskId: "new" });
});

it("never presents a different library or retries a committed restore after a read error", async () => {
  const id = await api.restoreBackup(preview.backupPath, preview.token);
  ipc.mockImplementationOnce(async () => ({ workspaceId: "wrong" }));
  await expect(readWorkspace(id)).rejects.toThrow("不一致");
  api.acceptWorkspace("wrong");
  await expect(api.restoreBackup("manual", "checked")).rejects.toContain("忙");
  let reads = 0;
  ipc.mockImplementation(async (command, args) =>
    command === "bootstrap" && ++reads === 2 ? { workspaceId: "changed" } : respond(command, args));
  await expect(readWorkspace(id)).rejects.toThrow("不一致");
  const snapshot = await readWorkspace(id);
  api.acceptWorkspace(snapshot.boot.workspaceId);
  expect(ipc.mock.calls.filter(([name]) => name === "restore_backup")).toHaveLength(1);
});

it("does not switch while a write is outstanding and unblocks after a rejected restore", async () => {
  const session = new WorkspaceSession(), enter = vi.fn();
  let release!: () => void;
  ipc.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  const pending = api.saveCalendars([]);
  await expect(session.restore(preview, Promise.resolve(), enter)).rejects.toContain("忙");
  expect(ipc).toHaveBeenCalledTimes(1);
  release();
  await pending;
  ipc.mockRejectedValueOnce("资料库或备份已变化，请重新预览。");
  await expect(session.restore(preview, Promise.resolve(), enter)).rejects.toContain("重新预览");
  expect(enter).not.toHaveBeenCalled();
  expect(session.switching).toBe(false);
  const publish = vi.fn();
  await session.refresh(publish);
  expect(publish.mock.calls[0][0].open).toHaveLength(11);
  await api.saveCalendars([]);
});
