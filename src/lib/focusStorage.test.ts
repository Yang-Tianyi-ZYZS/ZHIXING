import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearFocusCache, clearOldWorkspaceCache, focusNumber, reconcileFocus, restoreFocus, saveFocus, type Session } from "./focusStorage";

const values = new Map<string, string>();
const timer: Session = {
  kind: "focus", total: 1500, remaining: 722, running: true, title: "读书", target: "",
};
beforeEach(() => {
  values.clear();
  vi.stubGlobal("localStorage", {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const record = {
  id: "11111111-4444-4444-bbbb-111111111111", at: "2026-12-01T15:10", title: "读书", seconds: 120, full: false,
};

it("does not replay acknowledged focus IDs removed or anonymized by another device", () => {
  const other = { ...record, id: "new" };
  const anonymous = { ...record, title: "" };
  expect(reconcileFocus([record, other], [record], [])).toEqual({ waiting: [other], log: [other] });
  expect(reconcileFocus([record, other], [], [anonymous])).toEqual({ waiting: [other], log: [other, anonymous] });
  expect(reconcileFocus([], [], [])).toEqual({ waiting: [], log: [] });
});

it("removes only this workspace's retry cache and timer before committing", async () => {
  for (const key of ["a", "b"]) {
    saveFocus("timer:" + key, timer);
    saveFocus("focus-history:" + key, [record]);
  }
  await clearFocusCache("a", async () => {
    expect(restoreFocus("a")).toMatchObject({ session: null, log: [] });
  });
  expect(restoreFocus("a")).toMatchObject({ session: null, log: [] });
  expect(restoreFocus("b")).toMatchObject({ session: { title: timer.title }, log: [record] });
});

it("redacts both a live timer and cached submissions even across a restart", async () => {
  const session = { ...timer, target: "task-id" };
  saveFocus("timer:a", session);
  saveFocus("focus-history:a", [record]);
  const result = await clearFocusCache("a", async () => {}, { session, waiting: [record] });
  expect(result.timer).toEqual({ ...session, title: "", target: "" });
  expect(result.waiting).toEqual([{ ...record, title: "" }]);
  expect(restoreFocus("a")).toMatchObject({
    session: { ...result.timer, running: false }, log: result.waiting, invalid: false,
  });
  expect(session.title).toBe("读书");
});

it("restores raw cache data when the verified preview is stale", async () => {
  values.set("timer:a", "raw");
  values.set("focus-history:a", "[]");
  await expect(clearFocusCache("a", async () => { throw "stale"; },
    { session: timer, waiting: [record] })).rejects.toBe("stale");
  expect(values.get("timer:a")).toBe("raw");
  expect(values.get("focus-history:a")).toBe("[]");
});

it("does not commit a purge if local retry data cannot be removed", async () => {
  vi.stubGlobal("localStorage", {
    getItem: () => "original",
    removeItem: () => { throw new Error("blocked"); },
    setItem: () => {},
  });
  const commit = vi.fn(async () => {});
  await expect(clearFocusCache("a", commit)).rejects.toBe("无法访问本机缓存");
  expect(commit).not.toHaveBeenCalled();
});

it("removes only other workspaces' disposable keys and preserves pending notes and sessions", () => {
  const retained = ["timer:ws", "zhixing.range.v1.ws.project", "draft:ws2:task", "focus-history:ws2", "focus-config", "other"];
  for (const key of [...retained, "timer:ws2", "zhixing.range.v1.ws2.project"]) values.set(key, "value");
  expect(clearOldWorkspaceCache("")).toBe(false);
  expect(values.size).toBe(retained.length + 2);
  expect(clearOldWorkspaceCache("ws")).toBe(true);
  expect([...values.keys()]).toEqual(retained);
});

it("rejects blank, non-decimal, fractional and out-of-range input before saving", () => {
  for (const text of ["", " ", "0", "-1", "0.5", "1.5", "1e1", "十", "NaN", "Infinity", "61"]) {
    expect(focusNumber(text, 60)).toBeUndefined();
  }
  expect(focusNumber("01", 60)).toBe(1);
  expect(focusNumber("60", 60)).toBe(60);
  expect(focusNumber("180", 180)).toBe(180);
  expect(focusNumber("13", 12)).toBeUndefined();
});

it("recovers individual settings, preserving valid rest and sound preferences", () => {
  values.set("focus-config", JSON.stringify({
    minutes: 45, short: null, long: 22, every: 4.2, sound: false, auto: "false",
  }));
  const restored = restoreFocus("a");
  expect(restored.invalid).toBe(true);
  expect(restored.prefs).toEqual({ minutes: 45, short: 5, long: 22, every: 4, sound: false, auto: false });
  expect(saveFocus("focus-config", restored.prefs)).toBe(true);
  expect(restoreFocus("b")).toMatchObject({ prefs: restored.prefs, invalid: false });
});

it("recovers each key separately even if another key cannot be parsed", () => {
  values.set("focus-config", "null");
  values.set("timer:a", "{");
  values.set("focus-history:a", "{}");
  expect(restoreFocus("a")).toMatchObject({ invalid: true, session: null, prefs: { long: 15 }, log: [] });
  saveFocus("timer:a", timer);
  expect(restoreFocus("a").session).toEqual({ ...timer, running: false });
});

it("restores a break paused and removes only the current workspace timer on stop", () => {
  const rest = { ...timer, kind: "break" as const, total: 60, remaining: 1 };
  saveFocus("timer:a", timer);
  saveFocus("timer:b", rest);
  expect(restoreFocus("b").session).toEqual({ ...rest, running: false });
  expect(saveFocus("timer:a", null)).toBe(true);
  expect(restoreFocus("a")).toMatchObject({ invalid: false, session: null });
  expect(restoreFocus("b").session?.remaining).toBe(1);
});

it.each([
  { kind: "invalid" }, { running: "true" }, { title: {} }, { target: null },
  { remaining: -1 }, { remaining: 0 }, { remaining: 1.1 }, { remaining: 1501 },
  { total: 1499 }, { total: 10860 }, { total: null }, { kind: "break", total: 3660 },
])("ignores invalid timer fields %j", (fields) => {
  values.set("timer:a", JSON.stringify({ ...timer, ...fields }));
  expect(restoreFocus("a")).toMatchObject({ invalid: true, session: null });
});

it("keeps good and legacy records independently of broken history entries", () => {
  const old = { title: "阅读", at: "2027-03-10T15:30", seconds: 120, full: false };
  const current = { ...old, id: crypto.randomUUID() };
  values.set("focus-history:a", JSON.stringify([
    old, current, null, { ...old, id: "broken" }, { ...old, at: null },
    { ...old, at: "2027-02-29T11:20" }, { ...old, seconds: -1 }, { ...old, title: [] },
  ]));
  const restored = restoreFocus("a");
  expect(restored).toMatchObject({ legacy: true, invalid: true, log: [old, current] });
  expect(restored.log[0].id).toBeTruthy();
  saveFocus("focus-history:a", restored.log);
  expect(restoreFocus("a")).toMatchObject({ legacy: false, invalid: false, log: restored.log });
});

it("keeps a valid timer usable after read, write and deletion failures", () => {
  const deny = () => { throw new Error("Storage denied"); };
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => key === "timer:a" ? JSON.stringify(timer) : deny(),
    setItem: deny,
    removeItem: deny,
  });
  const restored = restoreFocus("a");
  expect(restored).toMatchObject({ unavailable: true, session: { remaining: 722, running: false } });
  expect(saveFocus("timer:a", timer)).toBe(false);
  expect(saveFocus("timer:a", null)).toBe(false);
  expect(saveFocus("focus-config", restored.prefs)).toBe(false);
  expect(saveFocus("focus-history:a", restored.log)).toBe(false);
});
