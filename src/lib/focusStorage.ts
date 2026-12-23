import type { FocusLog } from "../api";

export type Session = {
  kind: "focus" | "break";
  total: number;
  remaining: number;
  running: boolean;
  title: string;
  target: string;
};

const defaults = { minutes: 25, short: 5, long: 15, every: 4, sound: true, auto: false };
export const limits = { minutes: 180, short: 60, long: 60, every: 12 };

function inRange(n: unknown, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= max;
}

export function focusNumber(text: string, max: number) {
  const n = Number(text);
  return /^\d+$/.test(text) && inRange(n, max) ? n : undefined;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function restoreTimer(value: unknown): Session | null {
  if (!object(value)) return null;
  const { kind, total, remaining, running, title, target } = value;
  if (
    (kind !== "focus" && kind !== "break") ||
    !inRange(total, (kind === "focus" ? limits.minutes : limits.short) * 60) ||
    total % 60 !== 0 || !inRange(remaining, total) || typeof running !== "boolean" ||
    typeof title !== "string" || typeof target !== "string" ||
    (!title.trim() && !(title === "" && target === "" && kind === "focus"))
  ) return null;
  // Time spent outside the app never counts as time focused.
  return { kind, total, remaining, running: false, title, target };
}

function restoreRecord(value: unknown): FocusLog | null {
  if (!object(value)) return null;
  const { id, title, at, seconds, full } = value;
  // A single invalid entry would reject the entire focus_records transaction.
  if (
    typeof title !== "string" || new TextEncoder().encode(title).length >= 65536 ||
    typeof at !== "string" || !/^\d{4}-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(at) ||
    !Number.isFinite(Date.parse(at + "Z")) || new Date(at + "Z").toISOString().slice(0, 16) !== at ||
    !inRange(seconds, 86400) || typeof full !== "boolean" ||
    (id != null && id !== "" && (typeof id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)))
  ) return null;
  return { id: id || crypto.randomUUID(), title, at, seconds, full };
}

export function restoreFocus(key: string) {
  let unavailable = false, invalid = false, legacy = false;
  function read(name: string, fallback: unknown): unknown {
    let raw: string | null;
    try {
      raw = localStorage.getItem(name);
    } catch {
      unavailable = true;
      return fallback;
    }
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      invalid = true;
      return fallback;
    }
  }
  const config = read("focus-config", {});
  const prefs = { ...defaults };
  if (object(config)) {
    for (const field of ["minutes", "short", "long", "every"] as const) {
      const n = config[field];
      if (inRange(n, limits[field])) prefs[field] = n;
      else if (field in config) invalid = true;
    }
    for (const field of ["sound", "auto"] as const) {
      const flag = config[field];
      if (typeof flag === "boolean") prefs[field] = flag;
      else if (field in config) invalid = true;
    }
  } else invalid = true;

  const raw = read("timer:" + key, null);
  const session = restoreTimer(raw);
  if (raw !== null && !session) invalid = true;
  const records = read("focus-history:" + key, []);
  const log: FocusLog[] = [];
  if (Array.isArray(records)) {
    for (const item of records) {
      const record = restoreRecord(item);
      if (!record) {
        invalid = true;
        continue;
      }
      if (!item.id) legacy = true;
      log.push(record);
    }
  } else invalid = true;
  return { prefs, session, log, unavailable, invalid, legacy };
}

export function saveFocus(name: string, value: typeof defaults | Session | FocusLog[] | null) {
  try {
    if (value === null) localStorage.removeItem(name);
    else localStorage.setItem(name, JSON.stringify(value));
    return true;
  } catch {
    // Storage can be unavailable, read-only or full. Keep the live timer usable.
    return false;
  }
}

// The response is an authoritative snapshot. A successful write can omit
// submitted IDs already removed on a peer, which must not be retried.
export function reconcileFocus(pending: FocusLog[], submitted: FocusLog[], rows: FocusLog[]) {
  const handled = new Set([...submitted, ...rows].map((row) => row.id));
  const waiting = pending.filter((row) => !handled.has(row.id));
  return { waiting, log: [...waiting, ...rows] };
}

// Replace retry data before committing a purge. A restart after commit must
// never resubmit old titles. On rejection restore each key exactly as it was.
export async function clearFocusCache(workspace: string, commit: () => Promise<unknown>,
  anonymous?: { session: Session | null; waiting: FocusLog[] }) {
  const keys = ["timer:" + workspace, "focus-history:" + workspace];
  const saved = new Map<string, string | null>();
  const session = anonymous?.session;
  const timer = !session ? null : {
    ...session, target: "", title: session.kind === "focus" ? "" : session.title,
  };
  const waiting = anonymous?.waiting.map((row) => ({ ...row, title: "" })) ?? [];
  try {
    try {
      for (const key of keys) saved.set(key, localStorage.getItem(key));
      if (!saveFocus(keys[0], timer) || !saveFocus(keys[1], waiting.length ? waiting : null))
        throw "无法访问本机缓存";
    } catch {
      throw "无法访问本机缓存";
    }
    await commit();
    return { timer, waiting };
  } catch (error) {
    let failed = false;
    for (const [key, raw] of saved) {
      try {
        if (raw === null) localStorage.removeItem(key);
        else localStorage.setItem(key, raw);
      } catch { failed = true; }
    }
    if (failed) throw "未清空资料库，部分专注缓存未能恢复。请先不要退出知行。";
    throw error;
  }
}

// Only remove disposable, namespaced UI state. A history key may contain
// records awaiting SQLite acknowledgement, even for an inactive workspace.
export function clearOldWorkspaceCache(workspace: string) {
  if (!workspace) return false;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (!key) continue;
      const owner = key.match(/^timer:([^:]+)$/)?.[1]
        ?? key.match(/^zhixing\.range\.v1\.([^.]+)\..+$/)?.[1];
      if (owner && owner !== workspace) localStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}
