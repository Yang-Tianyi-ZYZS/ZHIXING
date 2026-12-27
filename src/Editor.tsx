import { displayTime } from "./lib/regional";
import { tr } from "./locale";
import { useEffect, useMemo, useState, useRef, type CSSProperties, type ReactNode, type FormEvent } from "react";
import { shares } from "./lib/project";
import type { ListItem, NewStep, TaskDetail, TaskPatch, StepItem, StepPatch } from "./api";
import { iso, localTime, previewTaskInput, short } from "./lib/dates";
import { changePlanStart, oncePatch, recurringPatch, planError, type Schedule } from "./lib/taskSchedule";
import { previewWeights, weightDraft } from "./lib/stepWeights";
import { blankStep, prepareSteps, type StepDraft } from "./lib/newSteps";
import { StepSubmission } from "./lib/edits";
import type { RepeatOptions } from "./lib/recurrence";
import { Check, Star, I, IconBtn, Field, Range, Progress, Modal, JumpToToday } from "./ui";
import { TaskCalendar } from "./TaskCalendar";
import { TaskNotes } from "./TaskNotes";
import { TaskKind, RepeatFields, DateFields, DateInput, ReminderFields } from "./TaskScheduleFields";
import "./task-editor.css";

export type NewTask = (title: string, listId: string, patch: TaskPatch, steps?: NewStep[]) => Promise<boolean>;

function ProjectSelect({ lists, value, label, change }: {
  lists: ListItem[];
  value: string;
  label: string;
  change: (id: string) => void;
}) {
  const current = lists.find((item) => item.id === value) ?? lists.find((item) => item.isInbox);
  const color = (item?: ListItem) => ({
    "--project-color": !item || item.isInbox ? "var(--muted)" : item.color,
  } as CSSProperties);
  return (
    <span className="project-choice" style={color(current)}>
      <select className="task-project" aria-label={label} title={current?.name}
        value={current?.id ?? value} onChange={(e) => change(e.currentTarget.value)}>
        {lists.map((item) => (
          <option key={item.id} value={item.id} style={color(item)} data-unassigned={item.isInbox}>
            {item.name}
          </option>
        ))}
      </select>
      <span className="project-caption" aria-hidden="true">
        <I name={current?.isInbox ? "Inbox" : "FolderKanban"} />
        <span className="clip">{current?.name}</span>
        <I name="ChevronDown" />
      </span>
    </span>
  );
}

function TaskDialog({ title, writing, collapse, close, children }: {
  title: string;
  writing: boolean;
  collapse: () => void;
  close: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  function dismiss() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    close();
  }
  return (
    <dialog
      className={"editor task-detail" + (writing ? " writing" : "")}
      aria-label={title}
      ref={dialog}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        if (writing) collapse();
        else dismiss();
      }}
      onClick={(e) => { if (e.target === dialog.current) dismiss(); }}
    >
      {children}
    </dialog>
  );
}

export function Composer({
  lists,
  taskRecognition,
  initialList = "",
  day = "",
  save,
  auto = false,
  close,
  message,
}: {
  lists: ListItem[];
  taskRecognition: boolean;
  initialList?: string;
  day?: string;
  save: NewTask;
  auto?: boolean;
  close?: () => void;
  message?: ReactNode;
}) {
  const [value, set] = useState(""),
    [raw, literal] = useState(false),
    [period, choose] = useState<0 | 12>();
  const [busy, wait] = useState(false),
    [extra, expand] = useState(false),
    [manualRepeat, repeat] = useState<boolean>(),
    [list, listTo] = useState("");
  const [custom, customize] = useState<TaskPatch>({});
  const [stepRows, setStepRows] = useState(() => [blankStep(0)]);
  const [weightTarget, editWeights] = useState("");
  const draft = useMemo(() => prepareSteps(stepRows), [stepRows]);
  const [recurrence, configure] = useState<Partial<RepeatOptions>>({});
  const [writing, write] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => previewTaskInput(value, lists, taskRecognition && !raw, period),
    [value, lists, taskRecognition, raw, period]);
  const full = auto || extra;
  useEffect(() => {
    if (!full) return;
    // A dialog only accepts focus after its native showModal() call.
    const id = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [full]);
  const warn = parsed.warning;
  const suggested = parsed.patch;
  const repeating = manualRepeat ?? !!suggested.repeatRule;
  // Keep the two drafts separate. A hidden series anchor must never become
  // a deadline when switching back to the ordinary task editor.
  const ordinary: TaskPatch = {
    ...(day && !suggested.repeatRule ? { planStart: day, planEnd: day } : {}),
    ...suggested,
    ...(suggested.repeatRule ? oncePatch() : {}),
    ...custom,
  };
  const advance = ordinary.advance ?? -1;
  if (advance >= 0 && ordinary.dueDate && ordinary.dueTime) {
    const at = new Date(ordinary.dueDate + "T" + ordinary.dueTime);
    ordinary.remindAt = localTime(new Date(at.getTime() - advance * 60_000));
  }
  // Only override user-edited settings. For example, choosing a reminder
  // before typing “每周二” must still allow the title to supply the weekday.
  const patch = repeating
    ? { ...ordinary, ...recurringPatch(suggested.repeatRule ? suggested : ordinary, recurrence) }
    : ordinary;
  const listId = list || parsed.listId || initialList;
  const important = patch.importance === 2;
  const start = patch.planStart || "";
  const change = (p: TaskPatch) => customize((v) => ({ ...v, ...p }));
  const issue = !repeating && planError(patch);
  const error = issue ? tr(issue)
    : !repeating && patch.remindAt && patch.remindAt < localTime() ? tr("请选择未来的时间") : tr(draft.error);
  async function submit() {
    const input = value.trim();
    if (warn || error || !input || busy) return;
    const final = repeating ? { ...patch, ...recurringPatch(patch) } : { ...patch };
    if (!repeating && !start) {
      delete final.planFrom;
      delete final.planUntil;
      delete final.planEnd;
    }
    wait(true);
    const ok = await save(parsed.title, listId, final, draft.steps.length ? draft.steps : undefined);
    wait(false);
    if (ok && ref.current?.value === value) {
      set("");
      literal(false);
      choose(undefined);
      expand(false);
      write(false);
      repeat(undefined);
      configure({});
      customize({});
      setStepRows([blankStep(0)]);
      listTo("");
      requestAnimationFrame(() => ref.current?.focus());
    }
  }
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit();
  }
  function edit(value: string) {
    set(value);
    choose(undefined);
    if (!value.trim()) literal(false);
  }
  function setLiteral(on: boolean) {
    literal(on);
    choose(undefined);
    ref.current?.focus();
  }
  const titleInput = (
    <input
      ref={ref}
      aria-label={tr("快速新建任务")}
      maxLength={300}
      placeholder={taskRecognition ? tr("添加任务，可以直接写日期和提醒") : tr("任务名称")}
      value={value}
      onChange={(e) => edit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
      }}
    />
  );
  const tags = taskRecognition && (parsed.tags.length || warn || raw) ? (
    <div className="tools parse">
      {warn ? (
        <>
          <span className="orange">{warn}</span>
          {parsed.ambiguous && (
            <>
              <button type="button" className="pill" onClick={() => choose(0)}>{tr("上午")}</button>
              <button type="button" className="pill" onClick={() => choose(12)}>{tr("下午")}</button>
            </>
          )}
        </>
      ) : !raw && <>
        {full && <span className="parsed-title">{parsed.title}</span>}
        {parsed.tags.map((tag, i) =>
          <button key={i} type="button" className="pill parse-tag"
            title={tr("取消本次识别，保留原文")}
            aria-label={tag + " · " + tr("取消本次识别，保留原文")}
            onClick={() => setLiteral(true)}>
            <span className="clip">{tag}</span><I name="X" size={13} />
          </button>)}
      </>}
      <button type="button" className="subtle" onClick={() => setLiteral(!raw)}>
        {raw ? tr("重新识别") : tr("仅存原文")}
      </button>
    </div>
  ) : null;
  const add = (
    <button type="submit" className="btn primary small" disabled={!value.trim() || busy || !!warn || !!error}>
      {busy ? tr("保存中") : tr("添加")}
      <I name="CornerDownLeft" size={14} />
    </button>
  );

  if (!full) {
    return (
      <form className="composer" onSubmit={onSubmit}>
        <div className="composebar">
          <button type="button" className="addsign" title={tr("添加任务")}
            onClick={() => value.trim() ? void submit() : ref.current?.focus()}>
            <I name="Plus" size={21} />
          </button>
          {titleInput}
          <IconBtn name="Repeat2" label={tr("重复任务")} active={repeating} onClick={() => {
            repeat(true);
            expand(true);
          }} />
          <IconBtn name="CalendarPlus" label={tr("设置日期和项目")} onClick={() => expand(true)} />
          {value.trim() && add}
        </div>
        {tags}
      </form>
    );
  }

  function dismiss() {
    if (close) return close();
    expand(false);
    write(false);
    repeat(undefined);
    configure({});
    customize({});
    setStepRows([blankStep(0)]);
    listTo("");
    requestAnimationFrame(() => ref.current?.focus());
  }
  return (
    <TaskDialog title={tr("添加任务")} writing={writing} collapse={() => write(false)} close={dismiss}>
      <form className="task-builder" onSubmit={onSubmit}>
        <header className="detail-header">
          <div className="between edithead">
            <ProjectSelect lists={lists} label={tr("目标项目")} value={listId} change={listTo} />
            <b>{tr("添加任务")}</b>
            <IconBtn name="X" label={tr("关闭")} onClick={dismiss} />
          </div>
          <div className="edittitle">
            <I name="Plus" size={21} />
            {titleInput}
            <button type="button" className={"star icon " + (important ? "lit" : "")}
              aria-pressed={important}
              aria-label={tr("重要")}
              title={important ? tr("取消重要") : tr("标为重要")}
              onClick={() => change({ importance: important ? 1 : 2 })}>
              <I name="Star" size={20} fill={important} />
            </button>
          </div>
          {tags}
        </header>
        <div className="detail-content">
          <div className="detail-main">
            {!repeating && (
              <>
                <DateFields task={patch} change={change} />
                <ReminderFields task={patch} change={change} draft />
              </>
            )}
            <StepDrafts rows={stepRows} count={draft.filled.length} busy={busy}
              day={start} change={setStepRows} weights={() => editWeights(draft.filled[0].id)} />
            <TaskNotes value={custom.notes || ""} full={writing} toggle={write}
              draft={(notes) => change({ notes })} />
          </div>
          <div className="detail-dates">
            <TaskKind repeating={repeating} change={repeat} />
            {repeating ? (
              <RepeatFields task={patch} change={(p) => configure((o) => ({ ...o, ...p }))} />
            ) : (
              <TaskCalendar task={patch} change={change} />
            )}
          </div>
        </div>
        <footer className="between detail-bottom">
          {error ? <small role="alert" className="danger">{error}</small> : (
            <button type="button" className="subtle" onClick={dismiss}>{tr("取消")}</button>
          )}
          {add}
        </footer>
      </form>
      {weightTarget && (
        <WeightEditor steps={draft.filled} focus={weightTarget} close={() => editWeights("")}
          save={({ weights }) => {
            if (weights) setStepRows(stepRows.map((s, i) => weights[i] ? { ...s, weight: weights[i].weight } : s));
          }} />
      )}
      {message}
    </TaskDialog>
  );
}

function StepDrafts({ rows, count, day, busy, change, weights }: {
  rows: StepDraft[];
  count: number;
  day: string;
  busy: boolean;
  change: (rows: StepDraft[]) => void;
  weights: () => void;
}) {
  const [expanded, expand] = useState("");
  const last = useRef<HTMLInputElement>(null);
  function add() {
    const tail = rows[rows.length - 1];
    if (tail.title.trim() && Array.from(tail.title.trim()).length <= 300) {
      change([...rows, blankStep(Number(tail.id) + 1)]);
      expand("");
    }
    requestAnimationFrame(() => last.current?.focus());
  }
  function remove(id: string) {
    const next = rows.filter((row) => row.id !== id);
    change(next.length ? next : [blankStep(0)]);
    if (expanded === id) expand("");
  }
  return (
    <fieldset className="editblock draft-steps" disabled={busy} aria-label={tr("步骤")}>
      <div className="between">
        <div className="flex"><b>{tr("步骤")}</b>{count > 0 && <small>{count}</small>}</div>
        {count > 0 && <button type="button" className="link edit-weights" onClick={weights}>
          {tr("调整占比")}
        </button>}
      </div>
      {rows.map((s, i) => {
        const tail = i === rows.length - 1;
        const open = expanded === s.id;
        const update = (p: Partial<StepDraft>) => change(rows.map((item) => item === s ? { ...s, ...p } : item));
        return (
          <div key={s.id}>
            <div className="step">
              {tail ? (
                <button type="button" title={tr("添加步骤")} onClick={add}><I name="Plus" /></button>
              ) : <small>{i + 1}</small>}
              <input ref={tail ? last : null} value={s.title}
                aria-label={tail ? tr("添加步骤") : tr("步骤名称") + " " + (i + 1)}
                placeholder={tr(tail ? "添加步骤" : "步骤名称")}
                onChange={(e) => update({ title: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (tail) add();
                  else e.currentTarget.blur();
                }} />
              {i < count && (
                <>
                  <button type="button" className={"icon " + (open || s.planStart ? "on" : "")}
                    aria-expanded={open} title={tr("步骤排期")} aria-label={tr("步骤排期") + " · " + s.title}
                    onClick={() => expand(open ? "" : s.id)}>
                    <I name="CalendarPlus" size={17} />
                  </button>
                  <IconBtn name="X" label={tr("移除步骤") + " · " + s.title} onClick={() => remove(s.id)} />
                </>
              )}
            </div>
            {(s.planStart || s.weight !== null) && (
              <small className="stephelp">
                {stepScheduleLabel(s)}{s.weight !== null && <> {tr("· 占比")} {s.weight}%</>}
              </small>
            )}
            {open && i < count && (
              <div className="stepbox edittools">
                <StepSchedule s={s} schedule={update} day={day} />
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

type EditProps = {
  task: TaskDetail;
  workspaceId: string;
  saveNotes: (p: TaskPatch) => Promise<TaskDetail>;
  message?: ReactNode;
  lists: ListItem[];
  save: (p: TaskPatch) => void;
  toggle: () => void;
  jumpToToday?: () => void;
  focus: () => void;
  remove: () => void;
  close: () => void;
  step: (title: string) => Promise<boolean>;
  check: (id: string) => void;
  editStep: (id: string, p: StepPatch) => void | Promise<boolean>;
};
export function Detail({
  task: t,
  workspaceId,
  saveNotes,
  message,
  lists,
  save,
  toggle,
  jumpToToday,
  focus,
  remove,
  close,
  step,
  check,
  editStep,
}: EditProps) {
  const [input, set] = useState("");
  const [submit] = useState(() => new StepSubmission());
  const [adding, setAdding] = useState(false);
  const [weightTarget, editWeights] = useState("");
  const stepInput = useRef<HTMLInputElement>(null);
  const tooLong = Array.from(input.trim()).length > 300;
  const [writing, write] = useState(false);
  const [error, show] = useState("");
  function schedule(p: TaskPatch) {
    const issue = planError({ ...t, ...p });
    show(issue && tr(issue));
    if (!issue) save(p);
  }
  const weights = shares(t.steps);
  const repeating = !!t.repeatRule;
  return (
    <TaskDialog title={tr("任务详情")} writing={writing} collapse={() => write(false)} close={close}>
      <header className="detail-header">
        <div className="between edithead">
          <ProjectSelect lists={lists} label={tr("移动到项目")} value={t.listId}
            change={(listId) => save({ listId })} />
          <button className="link" onClick={focus}>
            <I name="Timer" size={17} />
            {tr("开始专注")}
          </button>
          <IconBtn name="X" label={tr("关闭详情")} onClick={close} />
        </div>
        <div className="edittitle">
          <Check task={t} toggle={toggle} />
          <Field
            limit={300}
            label={tr("任务名称")}
            value={t.title}
            placeholder={tr("任务名称")}
            onSave={(title) => save({ title })}
          />
          <Star task={t} toggle={() => save({ importance: t.importance === 2 ? 1 : 2 })} />
        </div>
      </header>
      <div className="detail-content">
        <div className="detail-main">
          {!repeating && (
            <>
              <DateFields task={t} change={schedule} />
              {error && <small role="alert" className="danger">{error}</small>}
              <ReminderFields task={t} change={save} />
            </>
          )}
          <div className="editblock">
            <b>{tr("完成程度")}</b>
            {t.steps.length ? (
              <div className="weighted">
                <span>{tr("按步骤计算")}</span>
                <Progress value={t.progress} />
                <b>{t.progress}%</b>
              </div>
            ) : (
              <Range n={t.progress} save={(progress) => save({ progress })} />
            )}
          </div>
          <TaskNotes value={[t.description, t.notes].filter(Boolean).join("\n")}
            full={writing} toggle={write} existing={{ workspaceId, task: t, save: saveNotes }} />
          <div className="editblock">
            <div className="between">
              <div className="flex">
                <b>{tr("步骤")}</b>
                <small>{t.steps.filter((s) => s.done).length} / {t.steps.length}</small>
              </div>
              {t.steps.length > 0 && (
                <button className="link edit-weights" onClick={() => editWeights(t.steps[0].id)}>
                  {tr("调整占比")}
                </button>
              )}
            </div>
            {t.steps.length > 0 && <small className="stephelp">{tr("未设占比的步骤平分剩余比例")}</small>}
            {t.steps.map((s, i) => (
              <Step
                key={s.id}
                s={s}
                weight={weights[i]}
                editWeights={() => editWeights(s.id)}
                check={() => check(s.id)}
                save={(p) => editStep(s.id, p)}
              />
            ))}
            <form
              className="step"
              onSubmit={(e) => {
                e.preventDefault();
                void submit.submit(input, async (title) => {
                  stepInput.current?.select();
                  setAdding(true);
                  try { return await step(title); }
                  finally { setAdding(false); }
                }, () => set(""));
              }}
            >
              <button title={tr("添加步骤")} disabled={adding || tooLong}>
                <I name="Plus" />
              </button>
              <input ref={stepInput} value={input} aria-invalid={tooLong} placeholder={tr("添加步骤")}
                onChange={(e) => { submit.changed(); set(e.target.value); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
                }} />
            </form>
            {tooLong && <small role="alert" className="danger">{tr("步骤名称需为 1–300 个字符。")}</small>}
          </div>
        </div>
        <div className="detail-dates">
          <TaskKind repeating={repeating} change={(on) => {
            show("");
            save(on ? recurringPatch(t) : oncePatch());
          }} />
          {repeating ? (
            <>
              <RepeatFields task={t} change={(p) => save(recurringPatch(t, p))} />
              {jumpToToday && <JumpToToday task={t} onClick={jumpToToday} />}
            </>
          ) : (
            <TaskCalendar task={t} change={schedule} />
          )}
          <button
            className={"option " + (t.inToday ? "marked" : "")}
            onClick={() => save({ inToday: !t.inToday })}
          >
            <I name="Sun" />
            {tr("今天")}
            <span>{t.inToday ? tr("已加入") : tr("加入今天")}</span>
          </button>
        </div>
      </div>
      <footer className="between detail-bottom">
        <button className="subtle trash" onClick={remove}>
          <I name="Trash2" size={16} />
          {tr("移至回收站")}
        </button>
        <small>{tr("选择后自动保存")}</small>
      </footer>
      {!weightTarget && message}
      {weightTarget && (
        <WeightEditor steps={t.steps} focus={weightTarget} close={() => editWeights("")}
          save={(p) => editStep(weightTarget, p)} message={message} />
      )}
    </TaskDialog>
  );
}

function WeightEditor({ steps, focus, close, save, message }: {
  steps: Pick<StepItem, "id" | "title" | "weight">[];
  focus: string;
  close: () => void;
  save: (p: StepPatch) => void | Promise<boolean>;
  message?: ReactNode;
}) {
  const [draft, set] = useState(() => weightDraft(steps));
  const [busy, wait] = useState(false);
  const selected = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      selected.current?.focus();
      selected.current?.select();
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const { assigned, automatic, patch, error } = previewWeights(steps, draft);
  const remainder = 100 - assigned;
  const preview = !error && automatic ? String(+(remainder / automatic).toFixed(1)) : tr("自动");
  function change(index: number, value: string) {
    set((items) => items.map((item, i) => i === index ? { ...item, value } : item));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !patch) return;
    wait(true);
    try {
      if (await save(patch) !== false) close();
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title={tr("调整占比")} className="step-weights" close={() => { if (!busy) close(); }}>
      <form onSubmit={submit}>
        <small>{tr("留空的步骤平分剩余占比，修改后请点击保存。")}</small>
        <div className="weight-list">
          {draft.map(({ id, title, value }, i) => (
            <div className="weight-row" key={id}>
              <span>{title}</span>
              <label>
                <input aria-label={tr("步骤占比") + " · " + title}
                  ref={focus === id ? selected : null}
                  type="text" inputMode="numeric" value={value} placeholder={preview}
                  disabled={busy} onChange={(e) => change(i, e.target.value)} />
                %
              </label>
              <button type="button" className="pill" aria-pressed={!value}
                aria-label={tr("自动分配") + " · " + title}
                onClick={() => change(i, "")} disabled={busy}>
                {tr("自动")}
              </button>
            </div>
          ))}
        </div>
        <div className="between weight-total" aria-live="polite">
          <span>{tr("手动合计")} <b>{assigned}%</b></span>
          {automatic > 0 && !error && <span>{tr("自动分配")} <b>{remainder}%</b></span>}
        </div>
        {error && !busy && <small className="danger" role="alert">{tr(error)}</small>}
        <div className="actions">
          <button type="button" className="btn" onClick={close} disabled={busy}>{tr("取消")}</button>
          <button type="submit" className="btn primary" disabled={busy || !patch}>
            {busy ? tr("保存中") : tr("保存")}
          </button>
        </div>
      </form>
      {message}
    </Modal>
  );
}

function stepScheduleLabel(s: Schedule) {
  return s.planStart
    ? short(s.planStart) +
      (s.planEnd && s.planEnd !== s.planStart ? " – " + short(s.planEnd) : "") +
      (s.planFrom ? " " + displayTime(s.planFrom) + (s.planUntil ? "–" + displayTime(s.planUntil) : "") : "")
    : tr("未排期");
}

function StepSchedule({ s, schedule, day, error }: {
  s: Schedule;
  schedule: (p: Pick<StepPatch, "planStart" | "planEnd" | "planFrom" | "planUntil">) => void;
  day?: string;
  error?: string;
}) {
  return (
    <>
      <label>
        {tr("开始")}
        <DateInput label={tr("步骤开始日期")} type="date" value={s.planStart}
          save={(d) => schedule(changePlanStart(s, d))} />
      </label>
      <label>
        {tr("结束")}
        <DateInput label={tr("步骤结束日期")} type="date" min={s.planStart || ""} value={s.planEnd}
          save={(d) => schedule({ ...(!s.planStart ? { planStart: d } : {}), planEnd: d || s.planStart || "" })} />
      </label>
      <div className="timepair">
        <DateInput label={tr("步骤开始时刻")} type="time" value={s.planFrom}
          save={(h) => schedule({ ...(!s.planStart && h ? changePlanStart(s, day || iso()) : {}),
            planFrom: h, ...(!h ? { planUntil: "" } : {}) })} />
        {tr("至")}
        <DateInput label={tr("步骤结束时刻")} type="time" disabled={!s.planFrom}
          value={s.planUntil} save={(h) => schedule({ planUntil: h })} />
      </div>
      {error && <small role="alert" className="danger">{error}</small>}
      <button type="button" className="subtle"
        disabled={!s.planStart && !s.planEnd && !s.planFrom && !s.planUntil}
        onClick={() => schedule(changePlanStart(s, ""))}>
        {tr("清除排期")}
      </button>
    </>
  );
}

function Step({
  s,
  weight,
  editWeights,
  check,
  save,
}: {
  s: StepItem;
  weight: number;
  editWeights: () => void;
  check: () => void;
  save: (p: StepPatch) => void;
}) {
  const [show, expand] = useState(false);
  const [error, report] = useState("");
  function schedule(p: StepPatch) {
    const issue = planError({ ...s, ...p });
    report(issue === "请检查时间范围" ? tr("结束时间需要晚于开始时间。") : tr(issue));
    if (!issue) save(p);
  }
  return (
    <div className="stepcard">
      <div className="stepmain">
        <button
          className={"check " + (s.done ? "done" : "")}
          onClick={check}
          aria-label={tr("切换步骤 ") + s.title}
        >
          {s.done && <I name="Check" size={13} />}
        </button>
        <button className="stepopen" aria-expanded={show} onClick={() => expand(!show)}>
          <span>
            <b className={s.done ? "strike" : ""}>{s.title}</b>
            <small>
              {stepScheduleLabel(s)}{" "}
              {tr("· 占比")} {+weight.toFixed(1)}%
            </small>
          </span>
          <strong>{s.progress}%</strong>
          <I name={show ? "ChevronUp" : "ChevronDown"} size={14} />
        </button>
      </div>
      {show && (
        <div className="stepbox edittools">
          <Field
            label={tr("步骤名称")}
            placeholder={tr("步骤名称")}
            value={s.title}
            limit={300}
            onSave={(title) => save({ title })}
          />
          <div className="stepvalues">
            <button type="button" className="link edit-weights" onClick={editWeights}>
              {tr("调整占比")} · {+weight.toFixed(1)}%
            </button>
            <label>
              {tr("进度")}
              <input
                type="number"
                key={s.progress}
                min={0}
                max={100}
                defaultValue={s.progress}
                aria-label={tr("步骤进度")}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const box = e.currentTarget;
                  if (box.validity.valid && box.value && box.valueAsNumber !== s.progress) {
                    save({ progress: box.valueAsNumber });
                  }
                  box.value = String(s.progress);
                }}
              />
              %
            </label>
          </div>
          <Range n={s.progress} save={(progress) => save({ progress })} />
          <StepSchedule s={s} schedule={schedule} error={error} />
        </div>
      )}
    </div>
  );
}
