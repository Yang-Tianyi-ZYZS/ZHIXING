import { useRef, useState, type DragEvent, type MouseEvent } from "react";
import type { ListItem } from "./api";
import { tr } from "./locale";
import { moveProject } from "./lib/project";
import { I } from "./ui";
import "./project-nav.css";

type Props = {
  items: ListItem[];
  active: string;
  open: (id: string) => void;
  context: (e: MouseEvent, id: string) => void;
  reorder: (ids: string[], previous: string[]) => Promise<void>;
};

export function ProjectNav({ items, active, open, context, reorder }: Props) {
  const [source, setSource] = useState("");
  const [line, setLine] = useState<number>();
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ id: string; order: string[] } | null>(null);
  const ids = items.map((p) => p.id);
  const hint = tr("拖动排序，也可用 Alt + ↑ / ↓ 移动");
  function clear() {
    drag.current = null;
    setLine(undefined);
    setSource("");
  }
  function indexAt(e: DragEvent<HTMLButtonElement>, index: number) {
    const rect = e.currentTarget.getBoundingClientRect();
    return index + Number(e.clientY >= rect.top + rect.height / 2);
  }
  async function place(id: string, target: number, before: string[]) {
    const next = moveProject(before, id, target);
    if (busy || next === before) return;
    setBusy(true);
    try { await reorder(next, before); }
    finally { setBusy(false); }
  }
  return (
    <div className="project-nav" role="group" aria-label={tr("项目")} aria-busy={busy}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setLine(undefined);
      }}>
      {items.map((l, index) => (
        <button
          key={l.id}
          title={l.name + (items.length > 1 ? " · " + hint : "")}
          aria-description={items.length > 1 ? hint : undefined}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          className={"nav" + (active === l.id ? " active" : "") + (source === l.id ? " dragging" : "")}
          data-insert={line === index ? "before" : line === items.length && index === line - 1 ? "after" : undefined}
          draggable={!busy && items.length > 1}
          onDragStart={(e) => {
            if (busy) { e.preventDefault(); return; }
            drag.current = { id: l.id, order: ids };
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("application/x-zhixing-project", l.id);
            setSource(l.id);
          }}
          onDragOver={(e) => {
            if (!drag.current) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setLine(indexAt(e, index));
          }}
          onDrop={(e) => {
            const original = drag.current;
            if (!original) return;
            e.preventDefault();
            clear();
            void place(original.id, indexAt(e, index), original.order);
          }}
          onDragEnd={clear}
          onKeyDown={(e) => {
            if (!e.altKey || e.ctrlKey || e.metaKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
            e.preventDefault();
            void place(l.id, e.key === "ArrowUp" ? index - 1 : index + 2, ids)
              .then(() => { if (document.activeElement === e.target) (e.target as HTMLElement).scrollIntoView({ block: "nearest" }); });
          }}
          onContextMenu={(e) => context(e, l.id)}
          onClick={() => open(l.id)}
        >
          <span className="projectIcon" style={{color:l.color}}>
            <I name="FolderKanban" size={18}/>
            <I name="GripVertical" size={18}/>
          </span>
          <span className="clip">{l.name}</span>
          {!!l.openCount && <small>{l.openCount}</small>}
        </button>
      ))}
    </div>
  );
}
