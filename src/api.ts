import { invoke } from "@tauri-apps/api/core";
import type { UserCalendar } from "./lib/userCalendars";

// A restore replaces the connection for this window. Block delayed edits
// until the receipt and the newly read workspace have matching IDs.
let pendingWrites = 0;
let switching: true | string | undefined;
async function write<T>(name: string, args?: Record<string, unknown>) {
  if (switching !== undefined) throw "正在切换资料库，请稍候。";
  ++pendingWrites;
  try {
    return await invoke<T>(name, args);
  } finally {
    --pendingWrites;
  }
}

export function acceptWorkspace(workspaceId: string) {
  if (switching === workspaceId) switching = undefined;
}

export const getCalendars = () => invoke<UserCalendar[]>("get_calendars");
export const saveCalendars = (calendars: UserCalendar[]) => write<void>("save_calendars", { calendars });
export const exportCalendarFile = (name: string, bytes: Uint8Array) =>
  invoke<boolean>("export_calendar_file", { name, bytes: Array.from(bytes) });

export type BootstrapInfo = {
  workspaceId: string;
  timezone: string;
  today: string;
  inboxId: string;
  sqliteVersion: string;
  schemaVersion: number;
  closeHintAcknowledged: boolean;
  dbPath: string;
};

export type TaskItem = {
  id: string;
  listId: string;
  listName: string;
  title: string;
  completed: boolean;
  createdAt: string;
};

export type ReminderJob = {
  id: string;
  kind: string;
  taskId: string | null;
  title: string;
  fireAt: string;
  status: string;
};

export type ListItem = {
  id: string;
  name: string;
  description?: string;
  color: string;
  sortOrder: number;
  isInbox: boolean;
  isProject: boolean;
  archived: boolean;
  openCount: number;
};

export type TaskRow = {
  steps?: StepItem[];
  // The project overview only needs the date bounds of the task's steps.
  stepStart?: string;
  stepEnd?: string;
  id: string;
  sortOrder: number;
  completedAt: string | null;
  listId: string;
  listName: string;
  listColor: string;
  title: string;
  importance: number;
  progress: number;
  completed: boolean;
  inToday: boolean;
  planFrom: string | null;
  planUntil: string | null;
  remindAt: string | null;
  advance: number;
  repeatRule: string;
  dueDate: string | null;
  dueTime: string | null;
  planStart: string | null;
  planEnd: string | null;
};

export type StepPatch = Partial<{
  title: string;
  progress: number;
  weight: number;
  weights: { id: string; before: number | null; weight: number | null }[];
  planStart: string;
  planEnd: string;
  planFrom: string;
  planUntil: string;
}>;
export type NewStep = { title: string } &
  Pick<StepPatch, "weight" | "planStart" | "planEnd" | "planFrom" | "planUntil">;
export const editStep = (stepId: string, patch: StepPatch) =>
  write<TaskDetail>("edit_step", { stepId, patch });
export const setLanguage = (language: string) => invoke<void>("set_language", { language });
export type StepItem = {
  progress: number;
  weight: number | null;
  planStart: string | null;
  planEnd: string | null;
  planFrom: string | null;
  planUntil: string | null;
  id: string;
  title: string;
  done: boolean;
  sortOrder: number;
};

export type TaskDetail = {
  id: string;
  listId: string;
  listName: string;
  title: string;
  importance: number;
  description: string;
  notes: string;
  progress: number;
  completed: boolean;
  inToday: boolean;
  planFrom: string | null;
  planUntil: string | null;
  remindAt: string | null;
  advance: number;
  repeatRule: string;
  planStart: string | null;
  planEnd: string | null;
  dueDate: string | null;
  dueTime: string | null;
  steps: StepItem[];
};

export type TaskPatch = Partial<{
  expectedNotes: string;
  expectedDescription: string;
  expectedSchedule: Pick<TaskDetail, "planStart" | "planEnd" | "planFrom" | "planUntil" | "dueDate" | "dueTime" | "advance" | "remindAt" | "repeatRule">;
  title: string;
  listId: string;
  importance: number;
  description: string;
  notes: string;
  progress: number;
  planStart: string;
  planEnd: string;
  dueDate: string;
  dueTime: string;
  inToday: boolean;
  planFrom: string;
  planUntil: string;
  remindAt: string;
  advance: number;
  repeatRule: string;
}>;

export type Appearance = {
  closeHintAcknowledged: boolean;
  hideNotificationTitles: boolean;
  language?: string;
  theme: string;
  mode: string;
};

export type BackupInfo = {
  kind: string;
  path: string;
  createdAt: string;
  taskCount: number;
  trashCount: number;
  listCount: number;
  schemaVersion: number;
};

export type RestorePreview = {
  backupPath: string;
  token: string;
  taskCount: number;
  trashCount: number;
  listCount: number;
  titles: string[];
};

export type RecoveryStatus = { ready: boolean; error: string; root: string };
export type RecoveryCandidate = Omit<BackupInfo, "schemaVersion"> & {
  id: string;
  valid: boolean;
  problem: string;
};
export type RecoveryPreview = { candidate: RecoveryCandidate; titles: string[]; token: string };
export type RestoreProgress = "waiting" | "checking" | "preparing" | "saving" | "switching" | "ready";

export const recoveryStatus = () => invoke<RecoveryStatus>("recovery_status");
export const recoveryCandidates = () => invoke<RecoveryCandidate[]>("recovery_candidates");
export const recoveryPreview = (id: string) => invoke<RecoveryPreview>("recovery_preview", { id });
export const recoveryApply = (id: string, token: string) => invoke<string>("recovery_apply", { id, token });
export const recoveryRetry = () => invoke<string>("recovery_retry");
export const recoveryEmpty = () => invoke<string>("recovery_empty");
export const recoveryFolder = () => invoke<void>("recovery_folder");
export const recoveryQuit = () => invoke<void>("recovery_quit");

export const bootstrap = () => invoke<BootstrapInfo>("bootstrap");
export const listTodayTasks = () => invoke<TaskItem[]>("list_today_tasks");
export const createTodayTask = (title: string) => write<TaskItem>("create_today_task", { title });
export const completeTask = (taskId: string) => write<boolean>("complete_task", { taskId });
export const jumpToToday = (taskId: string, expectedDate: string) =>
  write<TaskDetail>("jump_to_today", { taskId, expectedDate });
export const scheduleTestReminder = (delaySeconds = 60) =>
  write<ReminderJob>("schedule_test_reminder", { delaySeconds });
export const pendingTestReminder = () => invoke<ReminderJob | null>("pending_test_reminder");
export const acknowledgeCloseHint = () => invoke<void>("acknowledge_close_hint");
export const hideToTray = () => invoke<void>("hide_to_tray");
export const requestQuit = () => invoke<void>("request_quit");
export const sendTestNotification = () => invoke<void>("send_test_notification");
export const listLists = (includeArchived = false) =>
  invoke<ListItem[]>("list_lists", { includeArchived });
export const createList = (name: string, color?: string, project = false, description?: string) =>
  write<ListItem>("create_list", { name, color, project, description });
export const renameList = (listId: string, name: string) => write<void>("rename_list", { listId, name });
export const setListProject = (listId: string, enabled: boolean) =>
  write<void>("set_list_project", { listId, enabled });
export const archiveList = (listId: string, archived: boolean) =>
  write<void>("archive_list", { listId, archived });
export const queryTasks = (view: string, listId?: string, search?: string) =>
  invoke<TaskRow[]>("query_tasks", { view, listId, search });
export type TaskSnapshot = { open: TaskRow[]; done: TaskRow[]; trash: TaskRow[] };
export const taskSnapshot = () => invoke<TaskSnapshot>("task_snapshot");
export const taskSummary = (taskId: string) => invoke<TaskRow | null>("task_summary", { taskId });
export const projectSteps = (listId: string) => invoke<Record<string, StepItem[]>>("project_steps", { listId });
export const searchTaskIds = (search: string) => invoke<string[]>("search_task_ids", { search });
export const getTask = (taskId: string) => invoke<TaskDetail>("get_task", { taskId });
export const createTask = (title: string, listId?: string, inToday?: boolean, patch?: TaskPatch, steps?: NewStep[]) =>
  write<TaskDetail>("create_task", { title, listId, inToday, patch, steps });
export const patchTask = (taskId: string, patch: TaskPatch) =>
  write<TaskDetail>("patch_task", { taskId, patch });
export const addStep = (taskId: string, title: string) =>
  write<TaskDetail>("add_step", { taskId, title });
export const toggleStep = (stepId: string) => write<TaskDetail>("toggle_step", { stepId });
export const deleteTask = (taskId: string) => write<void>("delete_task", { taskId });
export const trashCompleted = (workspace: string, rows: readonly TaskRow[]) =>
  write<void>("trash_completed", {
    workspace,
    items: rows.map(({ id, listId, completedAt }) => ({ id, listId, completedAt })),
  });
export const restoreTask = (taskId: string) => write<void>("restore_task", { taskId });
export type TrashPreview = {
  tasks: number; projects: number; token: string; focus: number; namedFocus: number; taskIds: string[];
};
export type FocusTreatment = "keep" | "anonymous" | "clear";
export const trashPreview = () => invoke<TrashPreview>("trash_preview");
export const emptyTrash = (token: string, focus: FocusTreatment = "keep", focusOnly = false) =>
  write<BackupInfo>("empty_trash", {
    token, clearFocus: focus === "clear", anonymizeFocus: focus === "anonymous", focusOnly,
  });
export const installedFonts = () => invoke<string[]>("installed_fonts");
export const reorderProjects = (ids: string[], expectedIds: string[]) =>
  write<void>("reorder_projects", { ids, expectedIds });
export const reorderTasks = (listId: string, ids: string[], expectedIds: string[]) =>
  write<void>("reorder_tasks", { listId, ids, expectedIds });
export const reopenTask = (taskId: string) => write<TaskDetail>("reopen_task", { taskId });
export const getAppearance = () => invoke<Appearance>("get_appearance");
export const setHideNotificationTitles = (hide: boolean) =>
  invoke<Appearance>("set_hide_notification_titles", { hide });
export const setAppearance = (theme: string, mode: string) =>
  invoke<Appearance>("set_appearance", { theme, mode });
export const createBackup = () => write<BackupInfo>("create_backup");
export const licenseNotices = () => invoke<string>("license_notices");
export const listBackups = () => invoke<BackupInfo[]>("list_backups");
export type BackupRetentionPolicy = { days: number; enabled: boolean };
// null means no policy has been chosen yet. Explicitly disabled policies keep the saved period.
export const getBackupRetention = () => invoke<BackupRetentionPolicy | null>("get_backup_retention");
export const setBackupRetention = (days: number, enabled: boolean, confirmed: boolean) =>
  write<BackupRetentionPolicy>("set_backup_retention", { days, enabled, confirmed });
export const restoreBackupIsolated = (backupPath: string) =>
  invoke<RestorePreview>("restore_backup_isolated", { backupPath });
export async function restoreBackup(backupPath: string, token: string) {
  if (switching !== undefined || pendingWrites)
    throw "资料库或同步正在忙，未切换资料库，请稍后重试。";
  switching = true;
  try {
    const id = await invoke<string>("restore_backup", { backupPath, token });
    switching = id;
    return id;
  } catch (error) {
    switching = undefined;
    throw error;
  }
}

export type TaskAlert = ReminderJob & { taskId: string };
export const alerts = () => invoke<TaskAlert[]>("alerts");
export const snoozeAlert = (id: string) => write<void>("snooze_alert", { id });
export const dismissAlert = (id: string) => write<void>("dismiss_alert", { id });
export const focusChime = (message: string) => invoke<void>("focus_chime", { message });

export type RemovedList = Pick<ListItem, "name" | "color" | "id" | "isProject"> & {
  retained: number;
  trashed: number;
};
export const editList = (listId: string, name: string, color: string, project: boolean, description?: string) =>
  write<void>("edit_list", { listId, name, color, project, description });
export const removeList = (listId: string, trash: boolean, expected: number) =>
  write<void>("remove_list", { listId, trash, expected });
export const deletedLists = () => invoke<RemovedList[]>("deleted_lists");
export const restoreList = (listId: string) => write<void>("restore_list", { listId });
export type FocusLog = { id: string; at: string; title: string; seconds: number; full: boolean };
export const focusRecords = (logs: FocusLog[]) => write<FocusLog[]>("focus_records", { logs });
export type SyncConflict = {
  key: string;
  title: string;
  field: string;
  token: string;
  choices: { device: string; at: string; number: number; value: unknown }[];
};
export type SyncStatus = {
  workspaceId: string;
  path: string;
  library: string;
  device: string;
  paused: boolean;
  pending: number;
  peers: number;
  sent: string | null;
  received: string | null;
  problem: string | null;
  conflicts: SyncConflict[];
};
export type FolderPreview = {
  path: string;
  confirmation: string;
  library: string;
  tasks: number;
  lists: number;
  localTasks: number;
  localLists: number;
  focus: number;
  localFocus: number;
};
export const syncStatus = () => invoke<SyncStatus>("sync_status");
export const chooseFolder = () => invoke<string | null>("choose_folder");
export const inspectFolder = (path: string) => invoke<FolderPreview>("inspect_folder", { path });
export const syncAction = (
  action: "connect" | "pause" | "resume" | "scan" | "resolve" | "disconnect",
  args: Pick<SyncStatus, "workspaceId" | "device"> & {
    path?: string; library?: string; token?: string; choice?: number; text?: string;
  },
) => write<SyncStatus>("sync_action", { action, ...args });
