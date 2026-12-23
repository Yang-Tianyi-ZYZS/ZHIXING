import { useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import type { TaskRow } from "../api";
import type { ChartRow } from "./timeline";
import { moveProject as moveItem, shares } from "./project";

type DisplayRow = ChartRow & { taskIndex: number };
export type ReorderTasks = (ids: string[], previous: string[]) => Promise<void>;

// Keep the saved order across schedule changes, completion, and folding.
export function chartRows(rows: TaskRow[], folded: ReadonlySet<string>): DisplayRow[] {
  return rows.flatMap((task, taskIndex) => {
    const parent = { ...task, taskIndex };
    const steps = folded.has(task.id) ? [] : task.steps || [];
    const weights = shares(steps);
    return [
      parent,
      ...steps.map((step, i) => ({
        ...parent,
        ...step,
        steps: [],
        parent: task.id,
        weightLabel: +weights[i].toFixed(1),
        completed: step.done,
        dueDate: null,
        dueTime: null,
        remindAt: null,
        repeatRule: "",
      })),
    ];
  });
}

export function progressAt(offset: number, width: number) {
  return Math.max(0, Math.min(100, Math.round((offset / width) * 100)));
}

// The mini track accepts absolute clicks. Grab the bar's thumb without
// jumping when it is much wider than one percentage point on a short bar.
export function progressOrigin(
  pointer: number, left: number, width: number, progress: number, pinned: boolean,
) {
  return pinned ? left : pointer - (progress / 100) * width;
}

// Drops on a step belong below its entire task, never between sibling steps.
export function insertionLine(row: DisplayRow, lowerHalf: boolean) {
  return row.taskIndex + Number(!!row.parent || lowerHalf);
}

export function useTaskOrder(rows: TaskRow[], reorder?: ReorderTasks) {
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState("");
  const [line, setLine] = useState<number>();
  const drag = useRef<{ id: string; ids: string[] } | null>(null);
  const enabled = !!reorder && rows.length > 1;
  const taskIds = () => rows.map((task) => task.id);
  function clear() {
    drag.current = null;
    setSource("");
    setLine(undefined);
  }
  async function place(id: string, ids: string[], target: number) {
    const next = moveItem(ids, id, target);
    if (!reorder || busy || next === ids) return;
    setBusy(true);
    try {
      await reorder(next, ids);
    } finally {
      setBusy(false);
    }
  }
  function handle(row: DisplayRow) {
    if (row.parent || !enabled) return;
    return {
      draggable: !busy,
      "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown",
      onDragStart(e: DragEvent) {
        if (busy) return e.preventDefault();
        drag.current = { id: row.id, ids: taskIds() };
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("application/x-zhixing-task", row.id);
        setSource(row.id);
      },
      onDragEnd: clear,
      onKeyDown(e: KeyboardEvent<HTMLElement>) {
        if (!e.altKey || e.ctrlKey || e.metaKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
        e.preventDefault();
        const button = e.currentTarget;
        const target = row.taskIndex + (e.key === "ArrowUp" ? -1 : 2);
        void place(row.id, taskIds(), target).then(() => {
          if (button === document.activeElement)
            button.scrollIntoView({ block: "nearest", inline: "nearest" });
        });
      },
    };
  }
  function dropZone(at: (e: DragEvent) => number | undefined) {
    return {
      onDragOver(e: DragEvent) {
        if (e.defaultPrevented || !drag.current) return;
        const boundary = at(e);
        setLine(boundary);
        if (boundary === undefined) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
      },
      onDrop(e: DragEvent) {
        const original = drag.current;
        if (!original) return;
        const boundary = at(e);
        if (boundary === undefined) return;
        e.preventDefault();
        clear();
        void place(original.id, original.ids, boundary);
      },
    };
  }
  function target(row: DisplayRow, last: boolean) {
    return {
      "data-dragging": (row.parent || row.id) === source || undefined,
      "data-insert": !row.parent && row.taskIndex === line ? "before"
        : last && line === rows.length ? "after" : undefined,
      ...dropZone((e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        return insertionLine(row, e.clientY >= rect.top + rect.height / 2);
      }),
    };
  }
  // Blank space below a short list is a natural drop target for appending.
  const background = dropZone((e) => e.target === e.currentTarget ? rows.length : undefined);
  return { enabled, handle, target, background, busy };
}
