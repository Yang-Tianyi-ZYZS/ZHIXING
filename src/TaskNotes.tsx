import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import type { TaskDetail, TaskPatch } from "./api";
import { NoteDraft } from "./lib/noteDraft";
import { I } from "./ui";
import { tr } from "./locale";

type NoteProps = {
  value: string;
  full: boolean;
  toggle: (open: boolean) => void;
  draft?: (s: string) => void;
  existing?: {
    workspaceId: string;
    task: TaskDetail;
    save: (p: TaskPatch) => Promise<TaskDetail>;
  };
};

export function TaskNotes({ value, full, toggle, draft, existing }: NoteProps) {
  const [editor] = useState(() => existing &&
    new NoteDraft(existing.workspaceId, existing.task.id, existing.task, existing.save));
  const [, redraw] = useReducer((v: number) => v + 1, 0);
  const text = editor?.text ?? value;
  const area = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const composing = useRef(false);
  const wasFull = useRef(false);

  useLayoutEffect(() => editor?.protectEditor(), [editor]);
  useLayoutEffect(() => {
    if (!editor || !existing) return;
    editor.receive(existing.task);
    redraw();
  }, [editor, existing?.task]);
  useLayoutEffect(() => {
    if (full || wasFull.current) area.current?.focus({preventScroll: true});
    wasFull.current = full;
  }, [full]);
  function flush() {
    window.clearTimeout(timer.current);
    if (editor) void editor.flush().then(redraw);
  }
  function schedule(s: string) {
    draft?.(s);
    if (editor) {
      editor.edit(s);
      redraw();
      window.clearTimeout(timer.current);
      if (!composing.current) timer.current = window.setTimeout(flush, 1100);
    }
  }
  // A navigation event can unmount the editor before a browser blur event.
  useEffect(() => () => flush(), []);
  return (
    <div className="editblock notes">
      <div className="between note-tools">
        <b>{tr(editor?.reviewing ? "本机草稿" : "备注")}</b>
        <small>{Array.from(text).length.toLocaleString()} {tr("字")}</small>
        <button type="button" className="link" aria-expanded={full}
          onClick={() => { flush(); toggle(!full); }}>
          <I name={full ? "Minimize2" : "Maximize2"} size={16} />
          {full ? tr("收起备注") : tr("展开编辑")}
        </button>
      </div>
      {editor?.memoryOnly && <small className="danger" role="alert">
        {tr("草稿暂时只保留在此窗口，请在退出前复制或保存。")}
      </small>}
      <textarea ref={area} aria-label={tr(editor?.reviewing ? "本机草稿" : "备注")} rows={5} value={text}
        placeholder={tr("写下补充信息")}
        onChange={(e) => schedule(e.target.value)}
        onCompositionStart={() => { composing.current = true; window.clearTimeout(timer.current); }}
        onCompositionEnd={e => { composing.current = false; schedule(e.currentTarget.value); }}
        onBlur={flush}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            if (!composing.current) flush();
          }
        }}/>
      {editor?.reviewing && existing && (
        <div className="edittools" style={{ flexShrink: 0, minWidth: 0, marginTop: 8 }}>
          <small className="danger" role="alert">{tr("请核对草稿与最新备注，编辑后再保存。")}</small>
          <b>{tr("最新备注")}</b>
          <pre tabIndex={0} style={{ maxHeight: "15vh", overflow: "auto", whiteSpace: "pre-wrap",
            overflowWrap: "anywhere", font: "inherit", userSelect: "text", margin: 0 }}>{value || "—"}</pre>
          <div className="between">
            <button type="button" className="subtle" onClick={() => {
              editor.discard(existing.task);
              redraw();
            }}>{tr("放弃草稿")}</button>
            <button type="button" className="btn primary small" onClick={() => {
              void editor.flush(existing.task).then(redraw);
              redraw();
            }}>{tr("保存上方草稿")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
