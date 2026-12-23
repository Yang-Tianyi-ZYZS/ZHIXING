import type { TaskDetail, TaskPatch } from "../api";

type Note = Pick<TaskDetail, "notes" | "description">;
type Write = (patch: TaskPatch) => Promise<Note>;
type Draft = { text: string; durable: boolean };

// Keep only outstanding drafts. Object identity protects a later edit (including
// one from a newly opened editor) against an earlier save's completion.
const drafts = new Map<string, Draft>();
const prefix = "zhixing.draft.v1.";
const inUse = new Map<string, number>();

function hold(key: string) {
  inUse.set(key, (inUse.get(key) ?? 0) + 1);
  return () => {
    const remaining = (inUse.get(key) ?? 0) - 1;
    if (remaining > 0) inUse.set(key, remaining);
    else inUse.delete(key);
  };
}

// A trash purge names only the tasks in its verified preview. The separate
// settings action explicitly covers all local workspaces. Never call clear().
export function clearNoteDrafts(selection?: { workspace: string; taskIds: string[] }) {
  try {
    const keys = selection
      ? new Set(selection.taskIds.map((id) => prefix + selection.workspace + "." + id))
      : new Set(drafts.keys());
    if (!selection) {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(prefix)) keys.add(key);
      }
    }
    let skipped = false;
    for (const key of keys) {
      if (inUse.has(key)) {
        skipped = true;
        continue;
      }
      localStorage.removeItem(key);
      drafts.delete(key);
    }
    return skipped ? "busy" : "done";
  } catch {
    return "error";
  }
}

export function hasVolatileDrafts() {
  return [...drafts.values()].some((d) => !d.durable);
}
export function noteText(n: Note) {
  return [n.description, n.notes].filter(Boolean).join("\n");
}

export class NoteDraft {
  private readonly key: string;
  private readonly write: Write;
  private base: Note;
  private pending?: Draft;
  private flushAgain = false;
  saving = false;
  reviewing = false;

  constructor(workspace: string, id: string, base: Note, write: Write) {
    this.key = prefix + workspace + "." + id;
    this.write = write;
    this.base = base;
    this.pending = drafts.get(this.key);
    if (!this.pending) {
      try {
        const text = localStorage.getItem(this.key);
        if (text !== null) this.pending = { text, durable: true };
      } catch { /* Private browsing or storage disabled. */ }
    }
    // A recovered draft has no trusted base. Never replay it automatically.
    this.reviewing = !!this.pending;
  }

  get text() { return this.pending?.text ?? noteText(this.base); }
  get memoryOnly() { return this.pending?.durable === false; }
  protectEditor() { return hold(this.key); }

  receive(note: Note) {
    if (!this.pending) this.base = note;
  }

  edit(text: string) {
    const draft = { text, durable: false };
    this.pending = draft;
    drafts.set(this.key, draft);
    try {
      localStorage.setItem(this.key, text);
      draft.durable = true;
    } catch { /* Keep an in-memory copy and warn before leaving the app. */ }
  }

  discard(latest: Note) {
    this.base = latest;
    this.reviewing = false;
    const owner = drafts.get(this.key);
    if (!owner || owner === this.pending) {
      drafts.delete(this.key);
      try { localStorage.removeItem(this.key); } catch { /* No persistent storage. */ }
    }
    this.pending = undefined;
  }

  async flush(reviewed?: Note): Promise<void> {
    if (!this.pending || (this.reviewing && !reviewed)) return;
    if (this.saving) {
      this.flushAgain = true;
      return;
    }
    if (reviewed) {
      this.base = reviewed;
      this.reviewing = false;
    }
    const submitting = this.pending;
    this.saving = true;
    const release = hold(this.key);
    try {
      const saved = await this.write({
        expectedDescription: this.base.description,
        expectedNotes: this.base.notes,
        description: "",
        notes: submitting.text,
      });
      this.base = saved;
      if (this.pending === submitting) this.discard(saved);
    } catch {
      // Includes stale writes and storage errors. Retain the newest text and
      // wait for an explicit decision, even after a blur or unmount.
      this.reviewing = true;
    } finally {
      release();
      this.saving = false;
    }
    if (this.flushAgain) {
      this.flushAgain = false;
      await this.flush();
    }
  }
}
