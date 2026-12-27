import { displayTime } from "./lib/regional";
import { tr } from "./locale";
import { createContext, createElement, useContext, useEffect, useRef, useState, type CSSProperties, type MouseEventHandler, type ReactNode } from "react";
import data from "./assets/icons.json";
import type { TaskRow, TaskDetail } from "./api";
import { deadlineDate, iso, overdue, pretty, repeatLabel } from "./lib/dates";

export type IconName = keyof typeof data;
export function I({ name, size = 18, fill = false }: { name: IconName; size?: number; fill?: boolean }) {
  const shapes = data[name] as [string, Record<string, string>][];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {shapes.map(([tag, props], i) => createElement(tag, { ...props, key: i }))}
    </svg>
  );
}
export function IconBtn({
  label,
  name,
  onClick,
  active,
  size = 18,
}: {
  label: string;
  name: IconName;
  onClick: () => void;
  active?: boolean;
  size?: number;
}) {
  return (
    <button
      type="button"
      className={"icon " + (active ? "on" : "")}
      title={label}
      aria-label={label}
      onClick={onClick}
    >
      <I name={name} size={size} />
    </button>
  );
}
// Keep the row in place while the write is in flight. The same task may
// also appear in a dialog, the chart, or the Today sidebar.
export const CompletionPreview = createContext<ReadonlyMap<string, boolean>>(new Map());

export function Check({ task, toggle }: { task: TaskRow | TaskDetail; toggle: () => void }) {
  const target = useContext(CompletionPreview).get(task.id);
  const done = target ?? task.completed;
  return (
    <button
      className={"check " + (done ? "done" : "")}
      type="button"
      aria-busy={target !== undefined}
      aria-disabled={target !== undefined}
      aria-label={(done ? tr("重新打开 ") : tr("完成 ")) + task.title}
      onClick={e => { if (target === undefined && e.detail < 2) toggle(); }}
    >
      {done && <I name="Check" size={14} />}
    </button>
  );
}
export function Star({ task, toggle }: { task: TaskRow | TaskDetail; toggle: () => void }) {
  return (
    <button
      className={"star icon " + (task.importance === 2 ? "lit" : "")}
      type="button"
      title={task.importance === 2 ? tr("取消重要") : tr("标为重要")}
      aria-label={tr("切换重要")}
      onClick={toggle}
    >
      <I name="Star" size={20} fill={task.importance === 2} />
    </button>
  );
}
export function Progress({ value }: { value: number }) {
  return (
    <span className="meter">
      <span style={{ width: value + "%" }} />
    </span>
  );
}
export function Dot({ color }: { color: string }) {
  return <i className="dot" style={{ background: color }} />;
}
export function Badge({ children }: { children: ReactNode }) {
  return <span className="badge">{children}</span>;
}
export function Empty({
  icon,
  title,
  sub,
  children,
}: {
  icon: IconName;
  title: string;
  sub?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <I name={icon} size={29} />
      </div>
      <b>{title}</b>
      {sub && <span>{sub}</span>}
      {children}
    </div>
  );
}
export function Modal({
  title,
  children,
  close,
  className,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="modalbody">
        <div className="between">
          <h2>{title}</h2>
          <IconBtn name="X" label={tr("关闭")} onClick={close} />
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Field({
  value,
  onSave,
  placeholder,
  multi = false,
  label,
  limit,
}: {
  value: string;
  onSave: (s: string) => void;
  placeholder: string;
  multi?: boolean;
  label?: string;
  limit?: number;
}) {
  const [s, set] = useState(value);
  const dirty = useRef(false);
  useEffect(() => {
    if (!dirty.current) set(value);
  }, [value]);
  const props = {
    value: s,
    placeholder,
    "aria-label": label || placeholder,
    maxLength: limit,
    onChange: (e: { target: { value: string } }) => {
      dirty.current = true;
      set(e.target.value);
    },
    onBlur: () => {
      if (dirty.current && value !== s) {
        if (!multi && !s.trim()) set(value);
        else onSave(s);
      }
      dirty.current = false;
    },
  };
  return multi ? (
    <textarea {...props} rows={2} />
  ) : (
    <input
      {...props}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
      }}
    />
  );
}
export function Range({ n, save }: { n: number; save: (n: number) => void }) {
  const [v, set] = useState(n);
  useEffect(() => set(n), [n]);
  return (
    <div className="range">
      <input
        aria-label={tr("调整完成程度")}
        type="range"
        value={v}
        min={0}
        max={100}
        style={{ "--pct": v + "%" } as CSSProperties}
        onChange={(e) => set(+e.target.value)}
        onPointerUp={(e) => {
          if (+e.currentTarget.value !== n) save(+e.currentTarget.value);
        }}
        onKeyUp={() => {
          if (v !== n) save(v);
        }}
      />
      <b>{v}%</b>
    </div>
  );
}
export function JumpToToday({ task, onClick }: { task: TaskRow | TaskDetail; onClick: () => void }) {
  const busy = useContext(CompletionPreview).has(task.id);
  return (
    <button type="button" className="btn small task-jump" disabled={busy}
      aria-label={tr("跳转到今天") + " " + task.title}
      title={tr("跳过今天之前的未完成期次，按原规则排期并加入今天。")}
      onClick={e => { if (e.detail < 2) onClick(); }}>
      <I name="Repeat2" size={16} />
      {tr("跳转到今天")}
    </button>
  );
}

export function TaskLine({
  task: t,
  selected,
  open,
  toggle,
  star,
  toggleToday,
  jumpToToday,
  action,
  onContextMenu,
  remove,
  hideList = false,
}: {
  task: TaskRow;
  selected?: boolean;
  open: () => void;
  toggle: () => void;
  star: () => void;
  toggleToday?: () => void;
  jumpToToday?: () => void;
  action?: ReactNode;
  onContextMenu: MouseEventHandler<HTMLDivElement>;
  remove?: () => void;
  hideList?: boolean;
}) {
  const today = iso();
  const done = useContext(CompletionPreview).get(t.id) ?? t.completed;
  return (
    <div
      className={"taskline " + (selected ? "picked " : "") + (done ? "finished" : "")}
      onContextMenu={onContextMenu}
    >
      <Check task={t} toggle={toggle} />
      <button
        className="tasktext"
        onClick={open}
        onKeyDown={(e) => {
          if (remove && e.key === "Delete" && !e.repeat && !e.nativeEvent.isComposing &&
              !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
            e.preventDefault();
            remove();
          }
        }}
      >
        <b>{t.title}</b>
        <span className="taskmeta">
          {!hideList && t.listName && (
            <span>
              <Dot color={t.listColor} />
              {t.listName}
            </span>
          )}
          {t.planStart && !t.repeatRule && (
            <span>
              <I name="CalendarDays" size={13} />
              {pretty(t.planStart)}
              {t.planEnd && t.planEnd !== t.planStart
                ? " – " + pretty(t.planEnd)
                : t.planFrom
                  ? " " + displayTime(t.planFrom)
                  : ""}
            </span>
          )}
          {t.repeatRule && (
            <span className="accent">
              <I name="Repeat2" size={14} />
              {repeatLabel(t)}
            </span>
          )}
          {deadlineDate(t) && t.dueDate && (
            <span className={overdue(t) ? "danger" : t.dueDate === today ? "accent" : ""}>
              <I name="Flag" size={13} />
              {pretty(t.dueDate)} {displayTime(t.dueTime)} {tr("截止")}
            </span>
          )}
          {t.remindAt && (
            <span>
              <I name="Bell" size={13} />
              {t.repeatRule ? displayTime(t.remindAt.slice(11, 16)) + tr(" 提醒") : pretty(t.remindAt)}
            </span>
          )}
        </span>
      </button>
      {t.progress > 0 && !t.completed && (
        <span className="taskpercent">
          <Progress value={t.progress} />
          {t.progress}%
        </span>
      )}
      {jumpToToday && <JumpToToday task={t} onClick={jumpToToday} />}
      {toggleToday && (
        <button
          type="button"
          className={"btn small task-today" + (t.inToday ? " chosen" : "")}
          title={t.inToday ? tr("从今天移除") : tr("加入今天")}
          aria-label={tr("加入今天") + " " + t.title}
          aria-pressed={t.inToday}
          disabled={done}
          onClick={toggleToday}
        >
          <I name="Sun" size={16} fill={t.inToday} />
          <span>{t.inToday ? tr("已加入") : tr("加入今天")}</span>
        </button>
      )}
      {action ?? <Star task={t} toggle={star} />}
      {remove && (
        <button
          type="button"
          className="icon task-delete"
          onClick={remove}
          title={tr("删除任务")}
          aria-label={tr("删除任务") + " " + t.title}
        >
          <I name="Trash2" size={17} />
        </button>
      )}
    </div>
  );
}
