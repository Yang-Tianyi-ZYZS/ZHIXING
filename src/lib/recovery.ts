import * as api from "../api";

export const progressLabel: Record<api.RestoreProgress, string> = {
  waiting: "正在等待本机操作完成…",
  checking: "正在核对资料库和备份…",
  preparing: "正在准备独立副本…",
  saving: "正在备份当前资料库…",
  switching: "正在切换资料库…",
  ready: "正在读取新资料库…",
};

const kinds: Record<string, string> = {
  daily: "每日备份", weekly: "每周备份", event: "操作前备份", manual: "手动备份",
  legacy: "旧版备份", restore: "恢复前备份", upgrade: "升级前备份", workspace: "本机资料库",
};
export const kindLabel = (kind: string) => kinds[kind] || "本机备份";
export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function recoverySources(items: api.RecoveryCandidate[]) {
  const time = (item: api.RecoveryCandidate) => Date.parse(item.createdAt) || 0;
  const sorted = [...items].sort((a, b) => time(b) - time(a));
  const backups = sorted.filter(item => item.kind !== "workspace");
  const workspaces = sorted.filter(item => item.kind === "workspace");
  return { backups, workspaces, latest: backups.find(item => item.valid) };
}

// The receipt names the new workspace. A completed restore must never be
// submitted a second time just because reading the new workspace failed.
export async function readWorkspace(expected?: string) {
  const boot = await api.bootstrap();
  if (!boot.workspaceId || (expected !== undefined && boot.workspaceId !== expected))
    throw new Error("当前资料库与恢复结果不一致，请重新读取。");
  const [lists, tasks, removed, jobs, appearance] = await Promise.all([
    api.listLists(true),
    api.taskSnapshot(),
    api.deletedLists(),
    api.alerts(),
    api.getAppearance(),
  ]);
  if (expected !== undefined && (await api.bootstrap()).workspaceId !== expected)
    throw new Error("当前资料库与恢复结果不一致，请重新读取。");
  return { boot, lists, ...tasks, removed, jobs, appearance };
}

export type Snapshot = Awaited<ReturnType<typeof readWorkspace>>;

// Each mounted workspace owns one session. Background refreshes, including
// those triggered by tray focus and sync events, cannot replace a switch.
export class WorkspaceSession {
  private revision = 0;
  private reading?: Promise<void>;
  private again = false;
  private missed = false;
  switching = false;

  // Focus, tray and sync events often arrive together. Only one workspace
  // snapshot can be crossing IPC at once, with a trailing read for changes.
  refresh(publish: (next: Snapshot) => void): Promise<void> {
    if (this.switching) {
      this.missed = true;
      return Promise.resolve();
    }
    if (this.reading) {
      this.again = true;
      return this.reading;
    }
    this.reading = this.readLatest(publish);
    return this.reading;
  }

  private async readLatest(publish: (next: Snapshot) => void) {
    try {
      do {
        const ticket = ++this.revision;
        this.again = false;
        try {
          const next = await readWorkspace();
          if (ticket === this.revision && !this.again) publish(next);
        } catch (error) {
          if (ticket === this.revision && !this.again) throw error;
        }
      } while (this.again && !this.switching);
    } finally {
      this.reading = undefined;
    }
  }

  // Called from the serialized edit queue. Reuse the unaffected rows unless
  // an edit changes membership, completion (including repeats), or ordering.
  async refreshTask(id: string, current: () => Snapshot, publish: (next: Snapshot) => void) {
    if (this.switching) {
      this.missed = true;
      return;
    }
    if (this.reading) return this.refresh(publish);
    const ticket = this.revision;
    const [row, jobs] = await Promise.all([api.taskSummary(id), api.alerts()]);
    if (this.switching) {
      this.missed = true;
      return;
    }
    if (ticket !== this.revision) return;
    if (!row || row.id !== id) return this.refresh(publish);
    const snapshot = current();
    const group = row.completed ? "done" : "open";
    const rows = snapshot[group];
    const index = rows.findIndex(t => t.id === id);
    const old = rows[index];
    if (!old || old.listId !== row.listId || old.sortOrder !== row.sortOrder ||
        old.completedAt !== row.completedAt) return this.refresh(publish);
    const next = rows.slice();
    next[index] = row;
    publish({ ...snapshot, [group]: next, jobs });
  }

  async restore(preview: api.RestorePreview, edits: Promise<void>, enter: (id: string) => void,
    catchUp?: () => void) {
    if (this.switching) return;
    this.switching = true;
    this.missed = !!this.reading;
    ++this.revision;
    try {
      await edits;
      enter(await api.restoreBackup(preview.backupPath, preview.token));
    } catch (error) {
      this.switching = false;
      // A queued edit may have committed while its UI refresh was blocked.
      // Don't issue a new read for a simple busy error with no pending work.
      if (this.missed) catchUp?.();
      throw error;
    }
  }
}
