import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { syncStatus, type SyncStatus } from "../api";
import { tr } from "../locale";

type Snapshot = { status?: SyncStatus; readFailed?: boolean; scanError?: string };
let current: Snapshot = {};
const subscribers = new Set<() => void>();
let request = 0;
let loading = false;
let lastRead = 0;
let stop: (() => void) | undefined;

function publish(next: Snapshot) {
  current = next;
  subscribers.forEach((notify) => notify());
}

// Invalidate reads started before an action committed or the workspace changed.
export function acceptStatus(status: SyncStatus) {
  if (!subscribers.size || current.status?.workspaceId !== status.workspaceId) return;
  ++request;
  loading = false;
  lastRead = Date.now();
  publish({ status });
}

export function scanFailed(error: unknown) {
  publish({ ...current, scanError: String(error) });
}

export async function reloadStatus() {
  const id = ++request;
  loading = true;
  try {
    const status = await syncStatus();
    if (id === request) {
      lastRead = Date.now();
      publish({ status, scanError: current.scanError });
    }
  } catch {
    if (id === request) publish({ ...current, readFailed: true });
  } finally {
    if (id === request) loading = false;
  }
}

// The sidebar and settings share one subscription. Normal background checks
// do not transfer conflict contents unless the sync ledger actually changed.
function start() {
  let active = true;
  let lastCheck = 0;
  const events = [
    listen<boolean>("sync-checked", ({ payload: changed }) => {
      if (!active) return;
      lastCheck = Date.now();
      if (current.scanError) publish({ ...current, scanError: undefined });
      if (changed || (!loading && (current.readFailed || !current.status))) void reloadStatus();
    }).catch(() => undefined),
    listen<string>("sync-error", ({ payload }) => {
      if (active) scanFailed(payload);
    }).catch(() => undefined),
  ];
  const resume = () => {
    if (!document.hidden) void reloadStatus();
  };
  // Retry failed reads and recover when the WebView misses background events.
  const timer = setInterval(() => {
    if (!loading && (current.readFailed || Date.now() - lastCheck > 12_000 || Date.now() - lastRead > 60_000))
      void reloadStatus();
  }, 5000);
  document.addEventListener("visibilitychange", resume);
  void reloadStatus();
  return () => {
    active = false;
    ++request;
    loading = false;
    current = {};
    clearInterval(timer);
    document.removeEventListener("visibilitychange", resume);
    for (const pending of events) void pending.then((off) => off?.()).catch(() => {});
  };
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  if (subscribers.size === 1) stop = start();
  return () => {
    subscribers.delete(notify);
    if (!subscribers.size) stop?.();
  };
}

export function useSyncStatus() {
  return useSyncExternalStore(subscribe, () => current);
}

function notice() {
  if (current.readFailed) return "同步状态读取失败，将自动重试。";
  if (current.scanError || current.status?.problem) return "同步异常，请在设置中检查。";
  if (current.status?.conflicts.length) return "同步有冲突，请在设置中处理。";
  return "";
}

export function useSyncNotice() {
  return tr(useSyncExternalStore(subscribe, notice));
}
