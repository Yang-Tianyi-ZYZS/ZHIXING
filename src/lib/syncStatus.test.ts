import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SyncStatus } from "../api";
import { setLocale, tr } from "../locale";
import { acceptStatus, reloadStatus, useSyncNotice } from "./syncStatus";

// Exercise the same subscription used by the sidebar, without a WebView or
// any real Tauri commands. The settings panel does not need to be mounted.
const bridge = vi.hoisted(() => ({
  read: vi.fn<() => Promise<SyncStatus>>(),
  events: new Map<string, (event: { payload: unknown }) => void>(),
  unsubscribe: () => {},
  notice: (): string => "",
}));
vi.mock("../api", () => ({ syncStatus: bridge.read }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (event: string, receive: (event: { payload: unknown }) => void) => {
    bridge.events.set(event, receive);
    return () => bridge.events.delete(event);
  },
}));
vi.mock("react", () => ({
  useSyncExternalStore(subscribe: (notify: () => void) => () => void, read: () => string) {
    bridge.unsubscribe = subscribe(() => {});
    bridge.notice = read;
    return read();
  },
}));

const ok: SyncStatus = {
  workspaceId: "current", device: "local", library: "mock", path: "test",
  paused: false, pending: 0, peers: 1, sent: null, received: null, conflicts: [], problem: null,
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", Object.assign(new EventTarget(), { documentElement: { lang: "zh-CN" } }));
  bridge.read.mockReset().mockResolvedValue(ok);
  useSyncNotice();
});
afterEach(async () => {
  bridge.unsubscribe();
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
  expect(bridge.events.size).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setLocale("zh");
});

it("clears transient read and worker errors as each operation recovers", async () => {
  bridge.read.mockRejectedValueOnce("offline");
  await reloadStatus();
  expect(bridge.notice()).toContain("读取失败");
  await vi.advanceTimersByTimeAsync(5000);
  expect(bridge.notice()).toBe("");
  bridge.events.get("sync-error")!({ payload: "offline" });
  expect(bridge.notice()).toContain("同步异常");
  await reloadStatus();
  expect(bridge.notice()).toContain("同步异常");
  bridge.events.get("sync-checked")!({ payload: false });
  expect(bridge.notice()).toBe("");
});

it("reports changed conflicts and ignores an old read completing after disconnect", async () => {
  const conflict = { token: "1", field: "title", key: "task", title: "demo", choices: [] };
  bridge.read.mockResolvedValueOnce({ ...ok, conflicts: [conflict] });
  bridge.events.get("sync-checked")!({ payload: true });
  await vi.advanceTimersByTimeAsync(0);
  expect(bridge.notice()).toContain("冲突");
  let finish!: (s: SyncStatus) => void;
  bridge.read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const stale = reloadStatus();
  acceptStatus({ ...ok, library: "", device: "" });
  finish({ ...ok, problem: "stale" });
  await stale;
  expect(bridge.notice()).toBe("");
  acceptStatus({ ...ok, workspaceId: "old", problem: "stale" });
  expect(bridge.notice()).toBe("");
});

it("localizes nested sync failures without changing filenames or OS details", () => {
  const key = "已跳过异常文件 $&旧{}.json。数据库错误：permission denied";
  expect(tr(key)).toBe(key);
  for (const lang of ["en", "ja"]) {
    setLocale(lang);
    expect(tr(key)).toContain("$&旧{}.json");
    expect(tr(key)).toContain("permission denied");
    expect(tr(key)).not.toMatch(/异常文件|数据库错误/);
    expect(tr("已保存在本机。同步服务不可用。")).not.toMatch(/已保存在本机|同步服务/);
  }
});
