import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import * as api from "./api";
import type { ListItem, TaskPatch, TaskRow, TaskDetail } from "./api";
import { applyAppearance, normalizeMode, normalizeTheme, watchSystemMode } from "./theme";
import { Badge, CompletionPreview, Empty, I, IconBtn, Modal, Progress, TaskLine, type IconName } from "./ui";
import { compareDeadline, deadlineDate, iso, md, mean, move, occurs, overdue, pretty, scheduled, weekday } from "./lib/dates";
import { useSyncNotice } from "./SyncPanel";
import { belongsToToday, overdueOccurrence, scheduleOf, scheduleUndo } from "./lib/edits";
import { completedOn, compareTaskOrder } from "./lib/report";
import { CalendarPreferences, useCalendars } from "./calendarPreferences";
import { hasVolatileDrafts } from "./lib/noteDraft";
import "./App.css";
import "./sync.css";
import "./projects.css";
import { Detail, Composer, type NewTask } from "./Editor";
import { ProjectGantt } from "./Gantt";
import { VirtualList } from "./VirtualList";
import { Calendar } from "./Calendar";
import { Focus, MiniTimer, useFocus } from "./Focus";
import { Summary, Alerts, Settings, ListDialog } from "./Panels";
import logo from "./assets/Zhixing.svg";
import { Portfolio, Archives } from "./Portfolio";
import { tr, setLocale } from "./locale";
import { RemoveGroup, GroupTrash, ListActions } from "./GroupActions";
import { EmptyTrashDialog } from "./EmptyTrash";
import { CompletedTasks } from "./CompletedTasks";
import { usePersonalization } from "./Personalize";
import { ProjectNav } from "./ProjectNav";
import "./sunlight.css";
import { readPreference, setPreference, playCompletion, projectTab, saveProjectTab, type ProjectTab } from "./feedback";
import { RecoveryCenter, WorkspaceLoading } from "./Recovery";
import { errorText, readWorkspace, WorkspaceSession, type Snapshot } from "./lib/recovery";

const navigation = {
  today: ["今天", "Sun"],
  important: ["重要", "Star"],
  planned: ["计划中", "Clock3"],
  all: ["全部", "List"],
  completed: ["已完成", "Check"],
  calendar: ["日历", "CalendarDays"],
  project: ["项目概览", "ChartGantt"],
  archived: ["已归档", "Archive"],
  focus: ["专注", "Timer"],
  alerts: ["提醒中心", "Bell"],
  trash: ["回收站", "Trash2"],
  settings: ["设置", "Settings"],
} satisfies Record<string, [string, IconName]>;
type Nav = keyof typeof navigation;
type View = Nav | "list";
type Where = { view: View; listId: string };
type ContextTarget = { kind: "project" | "task"; id: string; x: number; y: number };
type Dialog = "quit" | "hint" | "archive" | "newproject" | "editlist" | "deletegroup" | "add" | "emptytrash" | null;
type Message = { text: string; action?: () => void; button?: string; error?: boolean };
type Screen =
  | { kind: "loading"; expected?: string }
  | { kind: "recovery"; error: string; status?: api.RecoveryStatus; appearance?: api.Appearance }
  | { kind: "readError"; expected: string; error: string }
  | { kind: "active"; data: Snapshot; opened: boolean };

export default function App() {
  const [screen, show] = useState<Screen>({ kind: "loading" });
  const enter = (expected: string) => show({ kind: "loading", expected: expected || "" });
  useEffect(() => {
    if (screen.kind !== "loading") return;
    let live = true;
    const { expected } = screen;
    async function start() {
      if (!live) return;
      let status: api.RecoveryStatus | undefined;
      try {
        // A failed startup has no database. Do not mount workspace hooks or
        // issue their commands until the backend reports an active workspace.
        if (expected === undefined) {
          status = await api.recoveryStatus();
          if (!live) return;
          if (!status.ready) throw new Error(status.error || "无法打开知行");
        }
        const data = await readWorkspace(expected);
        if (!live) return;
        api.acceptWorkspace(data.boot.workspaceId);
        setLocale(data.appearance.language || "zh");
        show({ kind: "active", data, opened: expected !== undefined });
      } catch (error) {
        if (!live) return;
        if (expected !== undefined) {
          show({ kind: "readError", expected, error: errorText(error) });
          return;
        }
        const appearance = await api.getAppearance().catch(() => undefined);
        if (!live) return;
        setLocale(appearance?.language || "zh");
        show({ kind: "recovery", error: errorText(error), status, appearance });
      }
    }
    void Promise.resolve().then(start);
    return () => { live = false; };
  }, [screen]);
  if (screen.kind === "recovery")
    return <RecoveryCenter {...screen} enter={enter} retry={() => show({ kind: "loading" })} />;
  if (screen.kind === "readError")
    return <WorkspaceLoading error={screen.error} retry={() => enter(screen.expected)} />;
  if (screen.kind === "loading") return <WorkspaceLoading switching={screen.expected !== undefined} />;
  const { data, opened } = screen;
  return (
    <CalendarPreferences key={data.boot.workspaceId}>
      <Workspace key={data.boot.workspaceId} data={data} opened={opened} enter={enter}
        publish={next => show({ kind: "active", data: next, opened: false })} />
    </CalendarPreferences>
  );
}

function ProjectTitle({ name, description }: { name: string; description: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <div className="flex project-title">
        <h1 className="clip" title={name}>{name}</h1>
        <button type="button" className="project-intro-toggle" aria-expanded={expanded}
          aria-controls="project-intro" onClick={() => setExpanded(value => !value)}>
          {tr("项目简介")}
          <I name={expanded ? "ChevronUp" : "ChevronDown"} size={15} />
        </button>
      </div>
      <div id="project-intro" className="project-intro" hidden={!expanded}>{description}</div>
    </>
  );
}

function Workspace({ data, opened, enter, publish }: {
  data: Snapshot; opened: boolean; enter: (id: string) => void; publish: (next: Snapshot) => void;
}) {
  const [session] = useState(() => new WorkspaceSession());
  const current = useRef(data);
  function accept(next: Snapshot) {
    if (next.appearance.language) setLocale(next.appearance.language);
    current.current = next;
    publish(next);
  }
  const refresh = () => session.refresh(accept);
  const refreshTask = (id: string) => session.refreshTask(id, () => current.current, accept);
  const [where, jump] = useState<Where>({ view: "today", listId: "" });
  const { view, listId } = where;
  const [q, search] = useState(""),
    [results, found] = useState<{ query: string; ids: Set<string> } | null>(null);
  const matches = results?.query === q ? results.ids : null;
  const [selected, select] = useState(""),
    [detail, show] = useState<TaskDetail>();
  const [tab, setTab] = useState<ProjectTab>("gantt");
  const [order, sort] = useState("default"),
    [menu, options] = useState(false);
  const [dialog, modal] = useState<Dialog>(null),
    [draftDate, date] = useState(""),
    [draftList, target] = useState("");
  const [messages, setMessages] = useState<Message[]>(() => opened ? [{
    text: tr("已打开资料库") + " · " + tr("任务") + " " + (data.open.length + data.done.length)
      + " · " + tr("回收站") + " " + data.trash.length,
  }] : []),
    [collapsed, fold] = useState(false),
    [hide, hideSide] = useState(false);
  const [context, contextAt] = useState<ContextTarget>();
  const syncNotice = useSyncNotice();
  const message = messages[0];
  function say(next?: Message) {
    setMessages(old => next ? [next, ...old.filter(m => m.action && !m.error)].slice(0, 8)
      : old.filter(m => m !== message));
  }
  const [actionId, act] = useState("");
  const [seeSuggestions, setSuggestions] = useState(() => readPreference("suggestions"));
  const [taskRecognition, setTaskRecognition] = useState(() => readPreference("taskRecognition"));

  const searchRef = useRef<HTMLInputElement>(null);
  const taskPage = useRef<HTMLElement>(null);
  const personal = usePersonalization();
  const f = useFocus(data.boot.workspaceId);
  const { removed, jobs, appearance, boot } = data;
  const inbox = boot.inboxId;
  const { lists, projects, archived, available } = useMemo(() => {
    const lists = data.lists.filter(l => !l.archived)
      .map(l => l.isInbox ? { ...l, name: tr("无项目") } : { ...l, isProject: true });
    return {
      lists,
      projects: lists.filter(l => !l.isInbox),
      archived: data.lists.filter(l => l.archived && !l.isInbox),
      available: new Set(lists.map(l => l.id)),
    };
  }, [data.lists, appearance.language]);
  const { open, done, trash, all, counts } = useMemo(() => {
    const label = (t: TaskRow) => t.listId === inbox ? { ...t, listName: "" } : t;
    const open = data.open.filter(t => available.has(t.listId)).map(label);
    const done = data.done.filter(t => available.has(t.listId)).map(label);
    const trash = data.trash.map(label);
    const counts = {
      today: open.filter(t => t.inToday), important: open.filter(t => t.importance === 2),
      planned: open.filter(scheduled), all: open, completed: done, trash,
    };
    return { open, done, trash, all: [...open, ...done], counts };
  }, [available, inbox, data.open, data.done, data.trash]);
  const today = boot.today;
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000));
  const list = lists.find((l) => l.id === listId);
  const acting = lists.find((l) => l.id === actionId);
  const contextList = context?.kind === "project" && projects.find((l) => l.id === context.id);
  const contextTask = context?.kind === "task" &&
    (view === "trash" ? trash : all).find((t) => t.id === context.id);
  function openContext(event: React.MouseEvent, kind: ContextTarget["kind"], id: string) {
    event.preventDefault();
    options(false);
    const bounds = event.currentTarget.getBoundingClientRect();
    const keyboard = !event.clientX && !event.clientY;
    contextAt({
      kind, id,
      x: Math.max(8, Math.min(innerWidth - 206, keyboard ? bounds.left : event.clientX)),
      y: Math.max(8, Math.min(innerHeight - (kind === "project" ? 185 : 118),
        keyboard ? bounds.bottom : event.clientY)),
    });
  }
  const groups = removed.filter((l) => l.name.toLowerCase().includes(q.trim().toLowerCase()));
  function groupAction(l: ListItem, op: "editlist" | "archive" | "deletegroup") {
    contextAt(undefined);
    options(false);
    act(l.id);
    modal(op);
  }
  const theme = normalizeTheme(appearance.theme),
    mode = normalizeMode(appearance.mode);
  const inProject = !!list && !list.isInbox && view === "list";
  const chart = inProject && tab === "gantt";
  const projectRows = useMemo(() => inProject ? all.filter(t => t.listId === listId) : [],
    [inProject, all, listId]);
  const searching = !!q.trim();
  const finished = useMemo(() => view === "today" ? completedOn(done, today) : [], [view, done, today]);
  const isNormal = view in counts || view === "list" || inProject;
  const aggregate = (id: string) => counts[id as keyof typeof counts] || [];
  const rows = useMemo(() => {
    const startRows = inProject ? projectRows
      : view === "list" ? open.filter(t => t.listId === listId)
      : view === "today" && searching ? [...counts.today, ...finished]
      : aggregate(view);
    const result = searching && matches ? startRows.filter(t => matches.has(t.id)) : startRows;
    if (inProject && (chart || order === "default")) return result.slice().sort(compareTaskOrder);
    if (order === "star") return result.slice().sort((a, b) => b.importance - a.importance);
    if (order === "due") return result.slice().sort(compareDeadline);
    if (order === "title") return result.slice().sort((a, b) => a.title.localeCompare(b.title, "zh-CN"));
    if (order === "progress") return result.slice().sort((a, b) => b.progress - a.progress);
    return result;
  }, [view, listId, counts, inProject, projectRows, open, finished, searching, matches, order, chart]);
  const name = list?.name || (view === "list" ? tr("项目") : tr(navigation[view][0]));
  const selectedTask = detail?.id === selected ? detail : undefined;
  const pending = useMemo(() => view !== "today" || searching ? [] : open
    .filter((t) => !t.inToday)
    .sort(
      (a, b) =>
        Number(!!overdue(b)) - Number(!!overdue(a)) ||
        Number(occurs(b, today)) - Number(occurs(a, today)) ||
        b.importance - a.importance,
    )
    .slice(0, 5), [view, searching, open, today, minute]);
  const { markFor } = useCalendars();
  const mark = view === "today" && markFor(today);
  const total = mean(projectRows);
  const near = projectRows
    .filter((t) => !t.completed && deadlineDate(t))
    .map((t) => t.dueDate!)
    .sort()[0];
  const updates = useRef(Promise.resolve());
  const prev = useRef<Where>({ view: "today", listId: "" });
  function chooseTab(next: ProjectTab) {
    saveProjectTab(boot.workspaceId, listId, next);
    setTab(next);
  }
  function navigate(v: View, id = "") {
    if (view !== "focus") prev.current = where;
    contextAt(undefined);
    jump({ view: v, listId: id });
    select("");
    search("");
    options(false);
    modal(null);
    if (v === "list") setTab(projectTab(boot.workspaceId, id));
    sort("default");
  }
  const go = (v: Nav) => navigate(v);
  function notify(text: string, undo?: () => void) {
    say({ text, action: undo, button: tr("撤销") });
  }
  function failed(e: unknown, again?: () => void) {
    say({ text: tr(String(e)), error: true, action: again, button: tr("重试") });
  }
  function refreshSafe() {
    void refresh().catch((e) => failed(e, refreshSafe));
  }
  async function run(fn: () => Promise<unknown>, text?: string, rowId?: string): Promise<boolean> {
    try {
      await fn();
    } catch (e) {
      failed(e, () => void run(fn, text, rowId));
      return false;
    }
    if (text) notify(text);
    try {
      if (rowId) await refreshTask(rowId);
      else await refresh();
    } catch (e) {
      failed(e, refreshSafe);
    }
    return true;
  }
  function patch(id: string, p: TaskPatch, undoable = true) {
    updates.current = updates.current.then(async () => {
      const changingTime = ["planStart", "planEnd", "planFrom", "planUntil", "dueDate",
        "dueTime", "advance", "remindAt", "repeatRule"].some((k) => k in p);
      if (!changingTime) {
        await run(() => api.patchTask(id, p), undefined, id);
        return;
      }
      try {
        // Read the pre-edit value inside this queue, not from an older render.
        const before = undoable ? scheduleOf(await api.getTask(id)) : undefined;
        const saved = await api.patchTask(id, before ? { ...p, expectedSchedule: before } : p);
        const restore = before && scheduleUndo(before, saved);
        if (restore) notify(tr("时间已更新"), () => patch(id, restore, false));
      } catch (e) {
        // A stale undo must not be replayed after a refresh.
        failed(e);
      }
      await refreshTask(id).catch(e => failed(e, refreshSafe));
    });
  }
  const jumping = useRef(new Set<string>());
  function jumpAction(t: TaskRow | TaskDetail) {
    const expected = overdueOccurrence(t, today);
    if (!expected) return;
    return () => {
      if (jumping.current.has(t.id) || completing.current.has(t.id)) return;
      jumping.current.add(t.id);
      updates.current = updates.current.then(async () => {
        try {
          const saved = await api.jumpToToday(t.id, expected);
          const due = saved.dueDate;
          notify(tr("已跳过往期，已加入今天") + (due && due > today ? " · " + pretty(due) + " " + tr("截止") : ""));
        } catch (e) {
          failed(e);
        }
        await refreshTask(t.id).catch(e => failed(e, refreshSafe));
        jumping.current.delete(t.id);
      });
    };
  }
  function saveNotes(id: string, p: TaskPatch) {
    const write = updates.current.then(() => api.patchTask(id, p));
    updates.current = write.then(() => refreshTask(id).catch(e => failed(e, refreshSafe)), () => {
      failed(tr("备注草稿未保存，请重新打开任务核对。"));
      refreshSafe();
    });
    return write;
  }
  function editSteps(edit: () => Promise<TaskDetail>) {
    const saved = updates.current.then(async () => {
      let task: TaskDetail;
      try {
        task = await edit();
      } catch (e) {
        failed(e, () => void editSteps(edit));
        return false;
      }
      await refreshTask(task.id).catch(e => failed(e, refreshSafe));
      return true;
    });
    updates.current = saved.then(() => {});
    return saved;
  }
  function updateStep(id: string, p: api.StepPatch) {
    return editSteps(() => api.editStep(id, p));
  }
  async function reorderTasks(ids: string[], previous: string[]) {
    await updates.current;
    try {
      await api.reorderTasks(listId, ids, previous);
      await refresh();
      notify(tr("任务顺序已更新"), () => void run(() => api.reorderTasks(listId, previous, ids)));
    } catch (e) {
      failed(e, refreshSafe);
      refreshSafe();
    }
  }
  const completing = useRef(new Map<string, boolean>());
  const lastCheck = useRef<{ at: number; x: number; y: number } | null>(null);
  function guardShiftedCheck(e: React.MouseEvent) {
    if (!e.detail || !(e.target instanceof Element) ||
        !e.target.closest("button.check, .alertline .primary")) return;
    // After a row disappears, the next checkbox may receive a fresh click
    // (detail=1) at the original coordinates during the same double-click.
    const previous = lastCheck.current;
    lastCheck.current = { at: e.timeStamp, x: e.clientX, y: e.clientY };
    if (previous && e.timeStamp - previous.at < 350 &&
      Math.hypot(previous.x - e.clientX, previous.y - e.clientY) < 6) {
      e.stopPropagation();
      e.preventDefault();
    }
  }
  const [previews, preview] = useState<ReadonlyMap<string, boolean>>(new Map());
  const toggle = (t: TaskRow | TaskDetail) => changeCompletion(t.id, !t.completed);
  const complete = (id: string) => changeCompletion(id, true);
  function changeCompletion(id: string, done: boolean) {
    if (completing.current.has(id)) return;
    completing.current.set(id, done);
    preview(new Map(completing.current));
    updates.current = updates.current.then(async () => {
      let generated = false;
      try {
        if (done) {
          generated = await api.completeTask(id);
          select(current => current === id ? "" : current);
        } else {
          await api.reopenTask(id);
        }
      } catch (e) {
        completing.current.delete(id);
        preview(new Map(completing.current));
        failed(e, () => changeCompletion(id, done));
        return;
      }
      // Do not expose Undo until it can be accepted. A failed re-read must
      // never repeat a committed write or generate a second occurrence.
      let readError: unknown;
      await refresh().catch(e => { readError = e; });
      completing.current.delete(id);
      preview(new Map(completing.current));
      if (!done) notify(tr("已重新打开"));
      else if (generated) notify(tr("已完成，已生成下一期"));
      else notify(tr("任务已完成"), () => changeCompletion(id, false));
      if (readError) failed(readError, refreshSafe);
    });
    return updates.current;
  }
  function remove(id: string) {
    contextAt(undefined);
    // A blur can enqueue the final edit just before a click on Delete.
    updates.current = updates.current.then(async () => {
      if (await run(() => api.deleteTask(id))) {
        select((current) => current === id ? "" : current);
        notify(tr("已移至回收站"), () => void run(() => api.restoreTask(id), tr("已恢复")));
      }
    });
  }
  function restore(id: string) {
    contextAt(undefined);
    void run(() => api.restoreTask(id), tr("任务已恢复"));
  }
  const create: NewTask = async (title, id, p, steps) => {
    const patch = { ...p };
    if (view === "important") patch.importance = 2;
    if (view === "planned" && !patch.repeatRule && !patch.planStart && !patch.dueDate && !patch.remindAt) {
      patch.planStart = today;
      patch.planEnd = today;
    }
    const dest = id || inbox;
    const inToday = belongsToToday(patch, view === "today", today);
    // The create command applies the patch after setting today's membership.
    delete patch.inToday;
    const ok = await run(() =>
      api.createTask(title, dest, inToday, patch, steps),
    );
    if (ok) {
      modal(null);
      search("");
      if (view === "today" && !inToday) notify(tr("任务已添加到计划中"));
      else if (!isNormal || view === "completed" || view === "trash" || (view === "list" && dest !== listId))
        notify(tr("任务已添加"));
    }
    return ok;
  };
  function add(s = "", id = "") {
    date(s);
    target(id || listId || inbox);
    modal("add");
  }
  function quick() {
    if (chart || !isNormal || view === "trash" || view === "completed" || searching) {
      add();
      return;
    }
    document.querySelector<HTMLInputElement>(".composebar input")?.focus();
  }
  function focus(id = "") {
    if (!f.session) {
      f.setTask(id);
      f.finish("");
    }
    go("focus");
  }
  function undo() {
    if (message?.error || !message?.action) return;
    say(undefined);
    message.action();
  }
  const handler = useRef<(e: string) => void>(() => {});
  handler.current = (event) => {
    if (session.switching) return;
    switch (event) {
      case "local-task-completed":
        playCompletion();
        break;
      case "show-close-hint":
        modal("hint");
        break;
      case "confirm-quit":
        modal("quit");
        break;
      case "show-missed-reminders":
      case "notification-activated":
        go("alerts");
        refreshSafe();
        break;
      case "open-focus":
        go("focus");
        break;
      case "navigate-today":
      case "focus-quick-input":
        go("today");
        refreshSafe();
        setTimeout(() => document.querySelector<HTMLInputElement>(".composebar input")?.focus(), 80);
        break;
      case "reminder-storage-error":
        failed(tr("无法读写提醒记录，请检查资料库。"));
        break;
      case "reminder-error":
        failed(tr("有一条提醒未能发送，请查看提醒中心。"));
        refreshSafe();
        break;
      case "reminder-fired":
        refreshSafe();
        break;
      default:
        refreshSafe();
    }
  };
  useEffect(() => {
    const events = [
      "local-task-completed",
      "navigate-today",
      "focus-quick-input",
      "show-close-hint",
      "confirm-quit",
      "show-missed-reminders",
      "open-focus",
      "notification-activated",
      "reminder-storage-error",
      "reminder-error",
      "reminder-fired",
      "app-refresh",
    ];
    const off = events.map((event) => listen(event, () => handler.current(event)));
    const timer = setInterval(() => {
      if (iso() !== today) handler.current("day");
      else setMinute(Math.floor(Date.now() / 60000));
    }, 15000);
    const resume = () => {
      if (!document.hidden) handler.current("resume");
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      off.forEach((p) => void p.then((fn) => fn()));
    };
  }, [today]);
  useEffect(() => {
    const apply = () => applyAppearance(theme, mode);
    apply();
    if (mode === "system") return watchSystemMode(apply);
  }, [theme, mode]);
  useEffect(() => {
    if (listId && !list && (view === "project" || view === "list")) navigate("today");
    if (dialog && ["editlist", "deletegroup", "archive"].includes(dialog) && !acting) modal(null);
  }, [data]);
  useEffect(() => {
    if (!selected || (!data.open.some(t => t.id === selected) && !data.done.some(t => t.id === selected))) {
      if (selected) select("");
      show(undefined);
      return;
    }
    let live = true;
    api
      .getTask(selected)
      .then((t) => {
        if (live) show(t);
      })
      .catch((e) => {
        if (live) failed(e);
      });
    return () => {
      live = false;
    };
  }, [selected, data]);
  useLayoutEffect(() => {
    if (taskPage.current) taskPage.current.scrollTop = 0;
  }, [q, order, chart]);
  useEffect(() => {
    if (!q.trim()) {
      found(null);
      return;
    }
    let live = true;
    const id = setTimeout(async () => {
      try {
        const results = await api.searchTaskIds(q.trim());
        if (live) found({ query: q, ids: new Set(results) });
      } catch (e) {
        if (live) failed(e);
      }
    }, 100);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [q, data]);
  useEffect(() => {
    if (!message || message.error) return;
    const id = setTimeout(() => say(undefined), message.action ? 10000 : 4200);
    return () => clearTimeout(id);
  }, [message]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (dialog || document.querySelector("dialog[open]") || e.isComposing) return;
      if ((e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) && e.target instanceof HTMLElement
          && !e.target.closest("input,textarea,[contenteditable=true]")) {
        const row = e.target.closest<HTMLElement>(".taskline,.project-nav .nav,.ganttrow,.gantt .chart");
        if (row) {
          e.preventDefault();
          row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
          return;
        }
      }
      if (e.key === "Escape") {
        if (context) contextAt(undefined);
        else if (menu) options(false);
        else if (selected) select("");
        else if (q) search("");
        else if (view === "focus") go("today");
      }
      if (e.ctrlKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.ctrlKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        quick();
      }
      if (
        e.ctrlKey &&
        e.key.toLowerCase() === "z" &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        undo();
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  function nav(key: Nav) {
    const [labelKey, icon] = navigation[key];
    const label = tr(labelKey);
    const count =
      key === "alerts" ? jobs.length : key === "archived" ? archived.length : aggregate(key).length;
    return (
      <button
        aria-current={view === key ? "page" : undefined}
        title={key === "settings" && syncNotice ? syncNotice : label}
        aria-label={key === "settings" && syncNotice ? label + " · " + syncNotice : undefined}
        key={key}
        data-view={key}
        className={"nav " + (view === key ? "active" : "")}
        onClick={() => {
          go(key);
          if (key === "settings" && syncNotice)
            requestAnimationFrame(() => document.getElementById("cloud-folder-sync")?.scrollIntoView({block: "center"}));
        }}
      >
        <I name={icon} size={19} />
        {key === "settings" && syncNotice && <i className="sync-attention" role="status" aria-label={syncNotice} />}
        <span>{label}</span>
        {count > 0 && <small>{count}</small>}
      </button>
    );
  }
  function line(t: TaskRow, suggest = false) {
    return (
      <TaskLine
        key={t.id}
        task={t}
        selected={t.id === selected}
        onContextMenu={(e) => openContext(e, "task", t.id)}
        remove={view === "trash" ? undefined : () => remove(t.id)}
        open={() => view !== "trash" && select(selected === t.id ? "" : t.id)}
        toggle={() => view === "trash" ? restore(t.id) : void toggle(t)}
        star={() => patch(t.id, { importance: t.importance === 2 ? 1 : 2 })}
        jumpToToday={view === "trash" ? undefined : jumpAction(t)}
        toggleToday={view === "important" || view === "planned" || view === "all" || inProject
          ? () => patch(t.id, { inToday: !t.inToday })
          : undefined}
        hideList={!!listId || t.listId === inbox}
        action={
          view === "trash" ? (
            <button
              className="btn small"
              onClick={() => restore(t.id)}
            >
              {tr("恢复")}
            </button>
          ) : suggest ? (
            <button className="btn small" onClick={() => patch(t.id, { inToday: true })}>
              {tr("加入今天")}
            </button>
          ) : undefined
        }
      />
    );
  }
  function content() {
    if (view === "completed" && searching && !matches) return null;
    if (!rows.length && searching)
      return (
        <Empty
          icon="SearchX"
          title={tr("当前视图中没有匹配的任务")}
          sub={tr("可以换个关键词，或切换到全部任务。")}
        />
      );
    if (view === "today" && !searching)
      return (
        <>
          <div className="sectionhead">
            {tr("今天要做")}
            <Badge>{rows.length}</Badge>
          </div>
          <VirtualList items={rows} renderItem={t => line(t)} />
          {!rows.length && (
            <Empty
              icon={finished.length ? "CircleCheck" : "Sun"}
              title={finished.length ? tr("今天的任务已完成") : tr("今天，想完成什么？")}
              sub={
                finished.length
                  ? tr("辛苦了，给自己留一点休息的时间吧。")
                  : pending.length && seeSuggestions
                    ? tr("从下方建议中选几项，或直接添加。")
                    : tr("在上方写下第一件事，按回车添加。")
              }
            />
          )}
          {!!finished.length && (
            <section className={"suggest today-finished" + (hide ? "" : " compact-only")}>
              <h3 className="sectionhead">{tr("今日完成")} <Badge>{finished.length}</Badge></h3>
              <VirtualList items={finished} renderItem={t => line(t)} estimatedHeight={60} />
            </section>
          )}
          {!!pending.length && (
            <section className="suggest">
              <button type="button" className="sectionhead" aria-expanded={seeSuggestions}
                onClick={() => {
                  setPreference("suggestions", !seeSuggestions);
                  setSuggestions(!seeSuggestions);
                }}>
                <I name={seeSuggestions ? "ChevronDown" : "ChevronRight"} size={16} />
                <I name="Lightbulb" size={17} />
                {tr("建议")} <Badge>{pending.length}</Badge>
                {seeSuggestions && <small>{tr("未计入今天")}</small>}
              </button>
              {seeSuggestions && pending.map((t) => line(t, true))}
            </section>
          )}
        </>
      );
    if (!rows.length)
      return (
        <Empty
          icon={view === "list" ? "FolderKanban" : navigation[view][1]}
          title={
            view === "trash"
              ? tr("回收站是空的")
              : view === "important"
                ? tr("还没有重要任务")
                : view === "planned"
                  ? tr("暂无安排")
                  : view === "completed"
                    ? tr("暂无已完成任务")
                    : tr("从一件小事开始")
          }
          sub={
            view === "important"
              ? tr("点击任务右侧的星标，即可在这里找到它。")
              : view === "planned"
                ? tr("设置计划、截止日期或提醒后，任务会显示在这里。")
                : undefined
          }
        />
      );
    if (view === "completed") {
      return <CompletedTasks key={q} rows={rows} searching={searching} renderTask={t => line(t)}
        move={async selection => {
          await updates.current;
          await api.trashCompleted(boot.workspaceId, selection);
          notify(tr("已移至回收站") + " · " + selection.length);
          refreshSafe();
        }} />;
    }
    if (view === "planned") {
      const groups = [tr("已逾期"), tr("今天"), tr("明天"), tr("未来"), tr("更早安排")];
      return groups.map((text, i) => {
        const parts = rows.filter((t) => {
          if (overdue(t)) return i === 0;
          if (occurs(t, today) || deadlineDate(t) === today) return i === 1;
          if (occurs(t, move(today, 1)) || deadlineDate(t) === move(today, 1)) return i === 2;
          const dates = t.repeatRule ? [deadlineDate(t), t.remindAt] : [t.planEnd || t.planStart, t.dueDate, t.remindAt];
          return dates.some((v) => v && v > today)
            ? i === 3
            : i === 4;
        });
        return parts.length ? (
          <section key={i}>
            <h3 className={"sectionhead " + (i === 0 ? "danger" : "")}>
              {text}
              <Badge>{parts.length}</Badge>
            </h3>
            <VirtualList items={parts} renderItem={t => line(t)} />
          </section>
        ) : null;
      });
    }
    return (
      <>
        <div className="sectionhead">
          {searching ? tr("搜索结果") : name}
          <Badge>{rows.length}</Badge>
        </div>
        <VirtualList items={rows} renderItem={t => line(t)} />
      </>
    );
  }
  const imm = view === "focus" && !!f.session;
  const summary = view === "today" && !hide;
  const toast = message && (
    <div className="toast" role="status">
      <I name={message.error ? "CircleAlert" : "CircleCheck"} />
      {message.text}
      {message.action && (
        <button onClick={() => {
          if (!message.error) undo();
          else {
            say(undefined);
            message.action?.();
          }
        }}>{message.button}</button>
      )}
      <IconBtn label={tr("关闭提示")} name="X" size={15} onClick={() => say(undefined)} />
    </div>
  );
  return (
    <div className={"shell " + (collapsed ? "collapsed " : "") + (imm ? "immersed " : "") + (personal.url ? "personal-bg" : "")}>
      {personal.url && (
        <img className="scene" src={personal.url} style={{ opacity: personal.prefs.opacity / 100 }} alt="" draggable={false} />
      )}
      {!imm && (
        <aside className="sidebar">
          <div className="between brandbar">
            <button
              className="brand"
              title={collapsed ? tr("展开侧栏") : "知行"}
              onClick={() => (collapsed ? fold(false) : go("today"))}
            >
              <img src={logo} alt="" />
              知行
            </button>
            <IconBtn label={tr("收起侧栏")} name="PanelLeft" size={17} onClick={() => fold(!collapsed)} />
          </div>
          <label className="search">
            <I name="Search" />
            <input
              aria-label={tr("搜索任务")}
              placeholder={tr("搜索")}
              ref={searchRef}
              value={q}
              onFocus={() => {
                if (!isNormal) go("all");
              }}
              onChange={(e) => search(e.target.value)}
            />
            {q ? (
              <IconBtn label={tr("清除搜索")} name="X" size={14} onClick={() => search("")} />
            ) : (
              <kbd>Ctrl K</kbd>
            )}
          </label>
          <div className="navscroll">
            <nav>{(["today", "important", "planned", "all", "completed"] as Nav[]).map(nav)}</nav>
            <nav>{(["calendar", "project", "archived"] as Nav[]).map(nav)}</nav>
            <div className="between listhead">
              <span>{tr("项目")}</span>
              <IconBtn label={tr("新建项目")} name="Plus" onClick={() => modal("newproject")} />
            </div>
            <ProjectNav
              items={projects}
              active={listId}
              open={(id) => navigate("list", id)}
              context={(e, id) => openContext(e, "project", id)}
              reorder={async (ids, previous) => {
                try {
                  await api.reorderProjects(ids, previous);
                  await refresh();
                  notify(tr("项目顺序已更新"), () => void run(() => api.reorderProjects(previous, ids)));
                } catch (e) {
                  failed(e, refreshSafe);
                  refreshSafe();
                }
              }}
            />
          </div>
          <footer>
            {f.session && <MiniTimer f={f} go={() => go("focus")} />}
            {nav("focus")}
            {nav("alerts")}
            <div className="between">
              {nav("settings")}
              <IconBtn
                label={tr("回收站")}
                name="Trash2"
                active={view === "trash"}
                onClick={() => go("trash")}
              />
            </div>
          </footer>
        </aside>
      )}
      <CompletionPreview.Provider value={previews}>
      <main className={"main " + (summary ? "hassummary" : "")} onClickCapture={guardShiftedCheck}>
        {view === "project" ? (
          <Portfolio
            projects={projects}
            tasks={all}
            open={select}
            enter={(id) => navigate("list", id)}
            create={() => modal("newproject")}
          />
        ) : view === "archived" ? (
          <Archives
            projects={archived}
            tasks={[...data.open, ...data.done]}
            restore={async (id) => {
              if (await run(() => api.archiveList(id, false), tr("已取消归档"))) navigate("list", id);
            }}
          />
        ) : view === "calendar" ? (
          <Calendar settings={() => navigate("settings")} tasks={all} lists={lists} open={select} patch={patch} toggle={toggle} add={add} />
        ) : view === "focus" ? (
          <Focus f={f} rows={open} back={() => navigate(prev.current.view, prev.current.listId)} />
        ) : view === "settings" ? (
          <Settings
            workspace={boot.workspaceId}
            taskRecognition={taskRecognition}
            changeTaskRecognition={(enabled) => {
              setPreference("taskRecognition", enabled);
              setTaskRecognition(enabled);
            }}
            restoreBackup={preview => session.restore(preview, updates.current, enter, refreshSafe)}
            focus={f}
            hideNotificationTitles={appearance.hideNotificationTitles !== false}
            personal={personal}
            language={appearance.language || "zh"}
            switchLanguage={async (lang) => {
              await run(async () => {
                await api.setLanguage(lang);
                setLocale(lang);
              });
            }}
            lists={data.lists}
            run={run}
            mode={mode}
            theme={theme}
            quit={() => modal("quit")}
          />
        ) : view === "alerts" ? (
            <Alerts jobs={jobs} run={run} open={select} complete={complete}
            onSnooze={(jobId: string) => void run(() => api.snoozeAlert(jobId))} />
        ) : (
          <section ref={taskPage} className={"page scroll taskpage " + (chart ? "projectpage" : "")} key={view + listId}>
            <header className="between pagehead">
              <div className="heading">
                {inProject && list?.description
                  ? <ProjectTitle name={name} description={list.description} />
                  : <h1 className="clip">{name}</h1>}
                <p className={mark ? "today-events" : undefined} title={mark ? mark.title : undefined}>
                  {view === "today"
                    ? md(today) + "　" + weekday(today) + (mark ? "　·　" + mark.title : "")
                    : inProject
                      ? projectRows.length +
                        tr(" 项任务　·　") +
                        projectRows.filter((t) => !t.completed).length +
                        tr(" 项未完成") +
                        (near ? tr("　·　最近截止 ") + pretty(near) : "")
                      : (view === "trash" && groups.length ? groups.length + tr(" 个项目　·　") : "") +
                        rows.length +
                        tr(" 项任务")}
                </p>
              </div>
              <div className="flex headtools">
                {view === "trash" && (
                  <button
                    className="btn clear-bin"
                    disabled={!trash.length && !removed.length}
                    onClick={() => modal("emptytrash")}
                  >
                    <I name="Trash2" size={16} />
                    {tr("清空回收站")}
                  </button>
                )}
                {inProject && (
                  <div className="projectprogress">
                    <small>{tr("项目进度")}</small>
                    <Progress value={total} />
                    <strong>{projectRows.length ? total + "%" : "—"}</strong>
                  </div>
                )}
                {!chart && (
                  <button className="btn" onClick={() => options(!menu)}>
                    <I name="ArrowUpDown" size={16} />
                    {tr("排序")}
                  </button>
                )}
                {list && !list.isInbox && (
                  <IconBtn label={tr("项目选项")} name="Ellipsis" onClick={() => options(!menu)} />
                )}
                {view === "today" && (
                  <IconBtn
                    name="PanelRight"
                    label={summary ? tr("隐藏概览") : tr("显示概览")}
                    onClick={() => {
                      if (selected) {
                        select("");
                        hideSide(false);
                      } else hideSide(!hide);
                    }}
                  />
                )}
                {menu && (
                  <>
                    <div className="dismiss" onClick={() => options(false)} />
                    <div className="menu">
                      {!chart &&
                        ["default", "star", "due", "title", "progress"].map((v, i) => (
                          <button
                            key={v}
                            onClick={() => {
                              sort(v);
                              options(false);
                            }}
                          >
                            {
                              [
                                tr("默认顺序"),
                                tr("重要优先"),
                                tr("截止日期"),
                                tr("任务名称"),
                                tr("完成程度"),
                              ][i]
                            }
                            {order === v && <I name="Check" size={16} />}
                          </button>
                        ))}
                      {list && !list.isInbox && <ListActions act={(op) => groupAction(list, op)} />}
                    </div>
                  </>
                )}
              </div>
            </header>
            {inProject && (
              <div className="projecttools between">
                <div className="tabs">
                  <button className={!chart ? "current" : ""} onClick={() => chooseTab("list")}>
                    <I name="List" size={16} />
                    {tr("列表")}
                  </button>
                  <button className={chart ? "current" : ""} onClick={() => chooseTab("gantt")}>
                    <I name="ChartGantt" size={16} />
                    {tr("推进图")}
                  </button>
                </div>
                <div className="flex">
                  {chart && (
                    <button className="btn primary small" onClick={() => add()}>
                      <I name="Plus" size={16} />
                      {tr("添加任务")}
                    </button>
                  )}
                </div>
              </div>
            )}
            {chart ? (
              <ProjectGantt
                key={boot.workspaceId + ":" + listId}
                listId={listId}
                projectRows={projectRows}
                rangeKey={"zhixing.range.v1." + boot.workspaceId + "." + listId}
                reorder={searching ? undefined : reorderTasks}
                step={updateStep}
                rows={rows}
                open={select}
                patch={patch}
                toggle={toggle}
                add={(day) => add(day, listId)}
              />
            ) : (
              <>
                {!["completed", "trash"].includes(view) && !searching && (
                  <Composer lists={lists} initialList={listId || inbox} taskRecognition={taskRecognition}
                    save={create} message={message?.error && toast} />
                )}
                {view === "trash" && groups.length > 0 && (
                  <GroupTrash
                    groups={groups}
                    restore={(id) => void run(() => api.restoreList(id), tr("已恢复项目与关联任务"))}
                  />
                )}
                {view === "trash" && groups.length > 0 && !rows.length ? null : content()}
              </>
            )}
          </section>
        )}
        {summary && <Summary finished={finished} remaining={counts.today.length}
          f={f} go={go} open={select} toggle={toggle} notice={jobs.length} />}
        {selectedTask && (
            <Detail
              message={toast}
              key={boot.workspaceId + "/" + selectedTask.id}
              task={selectedTask}
              workspaceId={boot.workspaceId}
              saveNotes={(p) => saveNotes(selectedTask.id, p)}
              lists={lists}
              save={(p) => patch(selected, p)}
              toggle={() => void toggle(selectedTask)}
              jumpToToday={jumpAction(selectedTask)}
              focus={() => focus(selected)}
              remove={() => remove(selectedTask.id)}
              close={() => select("")}
              step={(s) => editSteps(() => api.addStep(selected, s))}
              editStep={updateStep}
              check={(id) => void editSteps(() => api.toggleStep(id))}
            />
        )}
      </main>
      </CompletionPreview.Provider>
      {context && (contextList || contextTask) && (
        <>
          <div
            className="dismiss context-dismiss"
            onContextMenu={(e) => {
              e.preventDefault();
              contextAt(undefined);
            }}
            onClick={() => contextAt(undefined)}
          />
          <div className="menu contextmenu" style={{ top: context.y, left: context.x }}>
            {contextList && <ListActions act={(op) => groupAction(contextList, op)} />}
            {contextTask && (view === "trash" ? (
              <button className="task-action" autoFocus onClick={() => restore(contextTask.id)}>
                <I name="Undo2" size={16} />
                {tr("恢复")}
              </button>
            ) : (
              <>
                <button
                  className="task-action"
                  autoFocus
                  onClick={() => {
                    contextAt(undefined);
                    select(contextTask.id);
                  }}
                >
                  <I name="PanelRight" size={16} />
                  {tr("打开任务详情")}
                </button>
                <button className="danger task-action" onClick={() => remove(contextTask.id)}>
                  <I name="Trash2" size={16} />
                  {tr("删除任务")}
                </button>
              </>
            ))}
          </div>
        </>
      )}
      {dialog === "emptytrash" && (
        <EmptyTrashDialog
          workspace={boot.workspaceId}
          focus={f}
          close={() => modal(null)}
          cleared={(warning) => {
            modal(null);
            search("");
            notify(warning || tr("回收站已清空，已保留本机备份"));
            refreshSafe();
          }}
        />
      )}
      {dialog === "deletegroup" && acting && (
        <RemoveGroup
          list={acting}
          rows={all.filter((t) => t.listId === acting.id)}
          close={() => modal(null)}
          remove={async (trash, expected) => {
            const id = acting.id;
            await api.removeList(id, trash, expected);
            modal(null);
            if (id === listId) go("today");
            notify(tr("项目已移入回收站"), () => void run(() => api.restoreList(id), tr("已撤销删除")));
            refreshSafe();
          }}
        />
      )}
      {(dialog === "newproject" || (dialog === "editlist" && acting)) && (
        <ListDialog
          list={dialog === "editlist" ? acting : undefined}
          close={() => modal(null)}
          save={async (n, color, project, description) => {
            let id = actionId;
            try {
              if (dialog === "editlist") await api.editList(id, n, color, project, description);
              else id = (await api.createList(n, color, project, description)).id;
              await refresh();
              navigate("list", id);
              return true;
            } catch (e) {
              failed(e);
              modal(null);
              return false;
            }
          }}
        />
      )}
      {dialog === "add" && (
        <Composer auto close={() => modal(null)} lists={lists} initialList={draftList} taskRecognition={taskRecognition}
          day={draftDate} save={create} message={message?.error && <p className="danger">{message.text}</p>} />
      )}
      {(dialog === "hint" || dialog === "quit" || dialog === "archive") && (
        <Modal
          title={
            dialog === "hint"
              ? tr("知行将留在托盘")
              : dialog === "quit"
                ? tr("退出知行？")
                : tr("归档「{name}」？").replace("{name}", () => acting?.name || "")
          }
          close={() => modal(null)}
        >
          <p>
            {dialog === "hint"
              ? tr("关闭窗口后，知行仍会在后台提醒你。可从托盘或设置中完全退出。")
              : dialog === "quit"
                ? tr("退出后暂停本机提醒。下次打开时，可在提醒中心查看错过的任务。")
                : tr("项目和任务会从日常视图中隐藏。可在「已归档」中查看和恢复。原有提醒继续生效。")}
          </p>
          {dialog === "quit" && hasVolatileDrafts() && (
            <p className="danger" role="alert">{tr("草稿暂时只保留在此窗口，请在退出前复制或保存。")}</p>
          )}
          <div className="actions">
            <button className="btn" onClick={() => modal(null)}>
              {tr("取消")}
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                const op = dialog;
                modal(null);
                if (op === "hint") await run(() => api.acknowledgeCloseHint());
                else if (op === "quit") {
                  // Blurring an active editor can enqueue another write after
                  // the current one. Drain that queue before closing WebView2.
                  for (;;) {
                    const pending = updates.current;
                    await pending;
                    if (updates.current === pending) break;
                  }
                  await api.requestQuit();
                }
                else if (
                  (await run(() => api.archiveList(actionId, true), tr("已归档"))) &&
                  listId === actionId
                )
                  go("today");
              }}
            >
              {dialog === "hint" ? tr("最小化到托盘") : dialog === "quit" ? tr("退出知行") : tr("归档")}
            </button>
          </div>
        </Modal>
      )}

      {!selectedTask && toast}
    </div>
  );
}
