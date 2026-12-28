use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::db::{Database, now_utc, today_key};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListItem {
    pub id: String,
    pub name: String,
    pub description: String,
    pub color: String,
    pub sort_order: i64,
    pub is_inbox: bool,
    pub is_project: bool,
    pub archived: bool,
    pub open_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepItem {
    pub id: String,
    pub title: String,
    pub done: bool,
    pub progress: i64,
    pub weight: Option<i64>,
    pub plan_start: Option<String>,
    pub plan_end: Option<String>,
    pub plan_from: Option<String>,
    pub plan_until: Option<String>,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDetail {
    pub id: String,
    pub list_id: String,
    pub list_name: String,
    pub title: String,
    pub importance: i64,
    pub description: String,
    pub notes: String,
    pub progress: i64,
    pub completed: bool,
    pub in_today: bool,
    pub plan_from: Option<String>,
    pub plan_until: Option<String>,
    pub remind_at: Option<String>,
    pub advance: i64,
    pub repeat_rule: String,

    pub plan_start: Option<String>,
    pub plan_end: Option<String>,
    pub due_date: Option<String>,
    pub due_time: Option<String>,
    pub steps: Vec<StepItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRow {
    pub steps: Vec<StepItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step_start: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step_end: Option<String>,
    pub id: String,
    pub sort_order: i64,
    pub completed_at: Option<String>,
    pub list_id: String,
    pub list_name: String,
    pub list_color: String,
    pub title: String,
    pub importance: i64,
    pub progress: i64,
    pub completed: bool,
    pub in_today: bool,
    pub plan_from: Option<String>,
    pub plan_until: Option<String>,
    pub remind_at: Option<String>,
    pub advance: i64,
    pub repeat_rule: String,

    pub due_date: Option<String>,
    pub due_time: Option<String>,
    pub plan_start: Option<String>,
    pub plan_end: Option<String>,
}

#[derive(Default, Serialize)]
pub struct TaskSnapshot {
    pub open: Vec<TaskRow>,
    pub done: Vec<TaskRow>,
    pub trash: Vec<TaskRow>,
}

const TASK_FIELDS: &str = "
    t.id, t.list_id, l.name, COALESCE(l.color, '#315ACB'), t.title, t.importance, t.progress,
    t.completed_at IS NOT NULL,
    EXISTS(SELECT 1 FROM today_selections s WHERE s.task_id=t.id AND s.date=?1 AND s.selected=1),
    t.due_date, t.due_time, t.plan_start, t.plan_end, t.plan_from, t.plan_until,
    t.remind_at, t.advance, t.repeat_rule, t.sort_order, t.completed_at";

fn task_row(row: &rusqlite::Row) -> rusqlite::Result<TaskRow> {
    Ok(TaskRow {
        steps: Vec::new(),
        step_start: None,
        step_end: None,
        id: row.get(0)?,
        list_id: row.get(1)?,
        list_name: row.get(2)?,
        list_color: row.get(3)?,
        title: row.get(4)?,
        importance: row.get(5)?,
        progress: row.get(6)?,
        completed: row.get(7)?,
        in_today: row.get(8)?,
        due_date: row.get(9)?,
        due_time: row.get(10)?,
        plan_start: row.get(11)?,
        plan_end: row.get(12)?,
        plan_from: row.get(13)?,
        plan_until: row.get(14)?,
        remind_at: row.get(15)?,
        advance: row.get(16)?,
        repeat_rule: row.get(17)?,
        sort_order: row.get(18)?,
        completed_at: row.get(19)?,
    })
}

// The task ID is a primary key. The grouped projection keeps one row per task
// and only visits the indexed steps of that task for a single-row refresh.
const SUMMARY_FROM: &str = "
    FROM tasks t JOIN lists l ON l.id=t.list_id
    LEFT JOIN steps st ON st.task_id=t.id AND (st.plan_start IS NOT NULL OR st.plan_end IS NOT NULL)";
const STEP_BOUNDS: &str = "MIN(COALESCE(st.plan_start,st.plan_end)), MAX(COALESCE(st.plan_end,st.plan_start))";
fn summary_row(row: &rusqlite::Row) -> rusqlite::Result<TaskRow> {
    let mut item = task_row(row)?;
    item.step_start = row.get(20)?;
    item.step_end = row.get(21)?;
    Ok(item)
}

// Trashed tasks remain visible even when their containing list was deleted.
// Archived lists contribute to the archive view and are filtered in the UI.
const VISIBLE_TASKS: &str = "(t.deleted_at IS NOT NULL OR l.deleted_at IS NULL)";
const MATCH_TEXT: &str = "(t.title LIKE :pattern ESCAPE '!' OR t.description LIKE :pattern ESCAPE '!'
    OR t.notes LIKE :pattern ESCAPE '!' OR EXISTS(
        SELECT 1 FROM steps st WHERE st.task_id=t.id AND st.title LIKE :pattern ESCAPE '!'
    ))";
fn search_pattern(text: &str) -> String {
    let literal = text.replace('!', "!!").replace('%', "!%").replace('_', "!_");
    format!("%{literal}%")
}

// Undo compares the whole dependent group, including a calculated reminder.
// Edits to unrelated fields (e.g. a note) do not invalidate the operation.
#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleSnapshot {
    plan_start: Option<String>,
    plan_end: Option<String>,
    plan_from: Option<String>,
    plan_until: Option<String>,
    due_date: Option<String>,
    due_time: Option<String>,
    remind_at: Option<String>,
    advance: i64,
    repeat_rule: String,
}

impl From<&TaskDetail> for ScheduleSnapshot {
    fn from(t: &TaskDetail) -> Self {
        Self {
            plan_start: t.plan_start.clone(),
            plan_end: t.plan_end.clone(),
            plan_from: t.plan_from.clone(),
            plan_until: t.plan_until.clone(),
            due_date: t.due_date.clone(),
            due_time: t.due_time.clone(),
            remind_at: t.remind_at.clone(),
            advance: t.advance,
            repeat_rule: t.repeat_rule.clone(),
        }
    }
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TaskPatch {
    pub expected_notes: Option<String>,
    pub expected_description: Option<String>,
    pub expected_schedule: Option<ScheduleSnapshot>,
    pub title: Option<String>,
    pub list_id: Option<String>,
    pub importance: Option<i64>,
    pub description: Option<String>,
    pub notes: Option<String>,
    pub progress: Option<i64>,
    pub plan_start: Option<String>,
    pub plan_end: Option<String>,
    pub due_date: Option<String>,
    pub due_time: Option<String>,
    pub in_today: Option<bool>,
    pub plan_from: Option<String>,
    pub plan_until: Option<String>,
    pub remind_at: Option<String>,
    pub advance: Option<i64>,
    pub repeat_rule: Option<String>,
}

impl Database {
    pub fn list_lists(&self, include_archived: bool) -> AppResult<Vec<ListItem>> {
        let sql = if include_archived {
            "SELECT l.id, l.name, COALESCE(l.color, '#315ACB'), l.sort_order, l.is_inbox,
                    COALESCE(l.icon, '') = 'project', l.archived_at IS NOT NULL,
                    (SELECT COUNT(*) FROM tasks t WHERE t.list_id = l.id AND t.deleted_at IS NULL AND t.completed_at IS NULL),
                    COALESCE(l.description, '')
             FROM lists l WHERE l.deleted_at IS NULL
             ORDER BY l.is_inbox DESC, l.sort_order ASC, l.name ASC, l.id ASC"
        } else {
            "SELECT l.id, l.name, COALESCE(l.color, '#315ACB'), l.sort_order, l.is_inbox,
                    COALESCE(l.icon, '') = 'project', l.archived_at IS NOT NULL,
                    (SELECT COUNT(*) FROM tasks t WHERE t.list_id = l.id AND t.deleted_at IS NULL AND t.completed_at IS NULL),
                    COALESCE(l.description, '')
             FROM lists l WHERE l.deleted_at IS NULL AND l.archived_at IS NULL
             ORDER BY l.is_inbox DESC, l.sort_order ASC, l.name ASC, l.id ASC"
        };
        let mut stmt = self.conn.prepare(sql)?;
        let rows = stmt.query_map([], |row| {
            Ok(ListItem {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                sort_order: row.get(3)?,
                is_inbox: row.get::<_, i64>(4)? == 1,
                is_project: row.get::<_, i64>(5)? == 1,
                archived: row.get::<_, i64>(6)? == 1,
                open_count: row.get(7)?,
                description: row.get(8)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    #[cfg(test)]
    pub fn create_list(&mut self, name: &str, color: Option<&str>) -> AppResult<ListItem> {
        self.create_list_with_details(name, color, None, false)
    }

    pub fn create_list_with_details(
        &mut self,
        name: &str,
        color: Option<&str>,
        description: Option<&str>,
        project: bool,
    ) -> AppResult<ListItem> {
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::Message("请输入清单名称。".into()));
        }
        let description = description.map(str::trim).filter(|s| !s.is_empty());
        if let Some(text) = description {
            crate::projects::validate_description(text)?;
        }
        let icon = if project { "project" } else { "list" };
        let id = Uuid::new_v4().to_string();
        let now = now_utc();
        // Keep the positions of archived and recoverable projects available on restore.
        let sort_order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM lists",
            [],
            |row| row.get(0),
        )?;
        let color = color.unwrap_or("#315ACB");
        if color.len() != 7 || !color.starts_with('#') || !color[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(AppError::Message("颜色无效".into()));
        }
        self.atomic(|d| {
            d.conn.execute(
                "INSERT INTO lists (id, name, color, icon, sort_order, is_inbox, created_at, updated_at, description)
                 VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6, ?6, ?7)",
                params![id, name, color, icon, sort_order, now, description],
            )?;
            d.record_change(&id, "list.create", name)?;
            d.list_lists(true)?
                .into_iter()
                .find(|item| item.id == id)
                .ok_or_else(|| AppError::Message("清单创建后未能读取。".into()))
        })
    }

    pub fn rename_list(&mut self, list_id: &str, name: &str) -> AppResult<()> {
        self.ensure_mutable_list(list_id)?;
        let name = name.trim();
        if name.is_empty() {
            return Err(AppError::Message("请输入清单名称。".into()));
        }
        self.conn.execute(
            "UPDATE lists SET name = ?1, updated_at = ?2 WHERE id = ?3",
            params![name, now_utc(), list_id],
        )?;
        self.record_change(list_id, "list.rename", name)?;
        Ok(())
    }

    pub fn set_list_project(&mut self, list_id: &str, enabled: bool) -> AppResult<()> {
        self.ensure_mutable_list(list_id)?;
        let icon = if enabled { "project" } else { "list" };
        self.conn.execute(
            "UPDATE lists SET icon = ?1, updated_at = ?2 WHERE id = ?3",
            params![icon, now_utc(), list_id],
        )?;
        Ok(())
    }

    pub fn archive_list(&mut self, list_id: &str, archived: bool) -> AppResult<()> {
        self.ensure_mutable_list(list_id)?;
        let stamp = if archived { Some(now_utc()) } else { None };
        self.conn.execute(
            "UPDATE lists SET archived_at = ?1, updated_at = ?2 WHERE id = ?3",
            params![stamp, now_utc(), list_id],
        )?;
        Ok(())
    }

    pub fn task_snapshot(&self) -> AppResult<TaskSnapshot> {
        // One statement gives all three tabs the same SQLite read snapshot.
        // Completed tasks sort by completion time and ID. Trashed tasks,
        // including formerly completed ones, keep their original list order.
        let sql = format!(
            "SELECT {TASK_FIELDS}, {STEP_BOUNDS}, t.deleted_at IS NOT NULL
             {SUMMARY_FROM} WHERE {VISIBLE_TASKS} GROUP BY t.id
             ORDER BY CASE WHEN t.deleted_at IS NULL THEN t.completed_at END DESC,
                      CASE WHEN t.deleted_at IS NOT NULL OR t.completed_at IS NULL THEN t.sort_order END,
                      CASE WHEN t.deleted_at IS NOT NULL OR t.completed_at IS NULL THEN t.created_at END,
                      t.id"
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let mut rows = stmt.query([today_key()])?;
        let mut snapshot = TaskSnapshot::default();
        while let Some(row) = rows.next()? {
            let task = summary_row(row)?;
            if row.get::<_, bool>(22)? {
                snapshot.trash.push(task);
            } else if task.completed {
                snapshot.done.push(task);
            } else {
                snapshot.open.push(task);
            }
        }
        Ok(snapshot)
    }

    pub fn task_summary(&self, id: &str) -> AppResult<Option<TaskRow>> {
        let sql = format!(
            "SELECT {TASK_FIELDS}, {STEP_BOUNDS} {SUMMARY_FROM}
             WHERE t.id=?2 AND t.deleted_at IS NULL AND l.deleted_at IS NULL GROUP BY t.id"
        );
        Ok(self.conn.query_row(&sql, params![today_key(), id], summary_row).optional()?)
    }

    pub fn search_task_ids(&self, text: &str) -> AppResult<Vec<String>> {
        let text = text.trim();
        if text.is_empty() {
            return Ok(Vec::new());
        }
        // Display ordering and view selection come from the current snapshot.
        let sql = format!(
            "SELECT t.id FROM tasks t JOIN lists l ON l.id=t.list_id
             WHERE {VISIBLE_TASKS} AND {MATCH_TEXT}"
        );
        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map([search_pattern(text)], |row| row.get(0))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    }

    // Full rows are the reference for snapshot and search regression tests.
    #[cfg(test)]
    pub fn query_tasks(
        &self,
        view: &str,
        list_id: Option<&str>,
        search: Option<&str>,
    ) -> AppResult<Vec<TaskRow>> {
        let mut args = vec![today_key()];
        let mut sql = format!("SELECT {TASK_FIELDS} FROM tasks t JOIN lists l ON l.id=t.list_id");
        if view == "trash" {
            sql.push_str(" WHERE t.deleted_at IS NOT NULL");
        } else {
            sql.push_str(" WHERE t.deleted_at IS NULL AND l.deleted_at IS NULL");
            match view {
                "today" => sql.push_str(" AND t.completed_at IS NULL AND EXISTS(SELECT 1 FROM today_selections s WHERE s.task_id=t.id AND s.date=?1 AND s.selected=1)"),
                "important" => sql.push_str(" AND t.completed_at IS NULL AND t.importance=2"),
                "planned" => sql.push_str(" AND t.completed_at IS NULL AND (t.remind_at IS NOT NULL OR (t.due_date IS NOT NULL AND t.due_time IS NOT NULL) OR (t.repeat_rule='' AND (t.plan_start IS NOT NULL OR t.due_date IS NOT NULL)))"),
                "completed" => sql.push_str(" AND t.completed_at IS NOT NULL"),
                "list" => {
                    sql.push_str(" AND t.completed_at IS NULL AND t.list_id=?2");
                    args.push(list_id.unwrap_or("").to_owned());
                }
                _ => sql.push_str(" AND t.completed_at IS NULL"),
            }
        }
        if let Some(term) = search.map(str::trim).filter(|s| !s.is_empty()) {
            sql.push_str(" AND ");
            sql.push_str(MATCH_TEXT);
            args.push(search_pattern(term));
        }
        if view == "completed" {
            sql.push_str(" ORDER BY t.completed_at DESC, t.id ASC");
        } else {
            sql.push_str(" ORDER BY t.sort_order ASC, t.created_at ASC, t.id ASC");
        }

        let mut stmt = self.conn.prepare(&sql)?;
        let rows = stmt.query_map(rusqlite::params_from_iter(args), task_row)?;
        let mut tasks = rows.collect::<Result<Vec<_>, _>>()?;
        self.load_task_steps(&mut tasks)?;
        Ok(tasks)
    }

    pub fn get_task(&self, task_id: &str) -> AppResult<TaskDetail> {
        let today = today_key();
        let mut detail = self.conn.query_row(
            "SELECT t.id, t.list_id, l.name, t.title, t.importance, t.description, t.notes, t.progress,
                    t.completed_at IS NOT NULL,
                    EXISTS(SELECT 1 FROM today_selections s WHERE s.task_id = t.id AND s.date = ?1 AND s.selected = 1),
                    t.plan_start, t.plan_end, t.due_date, t.due_time, t.plan_from, t.plan_until, t.remind_at, t.advance, t.repeat_rule
             FROM tasks t JOIN lists l ON l.id = t.list_id
             WHERE t.id = ?2",
            params![today, task_id],
            |row| {
                Ok(TaskDetail {
                    id: row.get(0)?,
                    list_id: row.get(1)?,
                    list_name: row.get(2)?,
                    title: row.get(3)?,
                    importance: row.get(4)?,
                    description: row.get(5)?,
                    notes: row.get(6)?,
                    progress: row.get(7)?,
                    completed: row.get::<_, i64>(8)? == 1,
                    in_today: row.get::<_, i64>(9)? == 1,
                    plan_start: row.get(10)?,
                    plan_end: row.get(11)?,
                    due_date: row.get(12)?,
                    due_time: row.get(13)?,
                plan_from: row.get(14)?,
                plan_until: row.get(15)?,
                remind_at: row.get(16)?,
                advance: row.get(17)?,
                repeat_rule: row.get(18)?,

                    steps: Vec::new(),
                })
            },
        )?;
        detail.steps = self.list_steps(task_id)?;
        Ok(detail)
    }

    pub fn create_task_in_list(
        &mut self,
        title: &str,
        list_id: Option<&str>,
        in_today: bool,
    ) -> AppResult<TaskDetail> {
        let title = title.trim();
        if title.is_empty() {
            return Err(AppError::Message("请输入任务名称。".into()));
        }
        let list_id = list_id.unwrap_or(&self.inbox_id).to_string();
        self.live_list(&list_id)?;
        let id = Uuid::new_v4().to_string();
        let now = now_utc();
        let sort_order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM tasks WHERE list_id = ?1 AND deleted_at IS NULL",
            params![list_id],
            |row| row.get(0),
        )?;
        let tx = self.conn.savepoint()?;
        tx.execute(
            "INSERT INTO tasks (id, list_id, title, importance, description, notes, sort_order, progress, created_at, updated_at, revision)
             VALUES (?1, ?2, ?3, 1, '', '', ?4, 0, ?5, ?5, 1)",
            params![id, list_id, title, sort_order, now],
        )?;
        if in_today {
            tx.execute(
                "INSERT INTO today_selections (task_id, date, selected) VALUES (?1, ?2, 1)",
                params![id, today_key()],
            )?;
        }
        tx.commit()?;
        self.record_change(&id, "task.create", title)?;
        self.get_task(&id)
    }

    pub fn patch_task(&mut self, task_id: &str, patch: TaskPatch) -> AppResult<TaskDetail> {
        self.atomic(|db| {
            if let Some(n) = patch.progress {
                db.set_all_steps(task_id, n)?;
            }
            db.patch_inner(task_id, patch)
        })
    }

    pub(crate) fn patch_inner(&mut self, task_id: &str, patch: TaskPatch) -> AppResult<TaskDetail> {
        let current = self.get_task(task_id)?;
        // Check under the same write transaction as the update; the editor
        // may have been typing while sync committed a different note.
        if patch.expected_notes.as_ref().is_some_and(|v| *v != current.notes)
            || patch.expected_description.as_ref().is_some_and(|v| *v != current.description)
        {
            return Err(AppError::Message("备注已更改，请核对两个版本后再保存。".into()));
        }
        if patch.expected_schedule.as_ref().is_some_and(|v| *v != ScheduleSnapshot::from(&current)) {
            return Err(AppError::Message("时间设置已变更，已取消本次操作。".into()));
        }
        let old_reminder = current.remind_at.clone();
        let force_reminder = patch.remind_at.is_some();
        let before = current.completed;
        let title = patch.title.unwrap_or(current.title);
        let title = title.trim().to_string();
        if title.is_empty() || title.chars().count() > 300 {
            return Err(AppError::Message("任务名称需为 1–300 个字符。".into()));
        }
        let list_id = patch.list_id.unwrap_or(current.list_id);
        self.live_list(&list_id)?;
        let importance = patch.importance.unwrap_or(current.importance).clamp(0, 2);
        let description = patch.description.unwrap_or(current.description);
        let notes = patch.notes.unwrap_or(current.notes);
        let mut progress = patch.progress.unwrap_or(current.progress);
        if !(0..=100).contains(&progress) {
            return Err(AppError::Message("进度必须是 0 到 100 的整数。".into()));
        }
        let plan_start = empty_to_none(patch.plan_start.or(current.plan_start));
        let plan_end = empty_to_none(patch.plan_end.or(current.plan_end));
        if let (Some(start), Some(end)) = (&plan_start, &plan_end) {
            if end < start {
                return Err(AppError::Message("结束日不得早于开始日。".into()));
            }
        }
        let due_date = empty_to_none(patch.due_date.or(current.due_date));
        let due_time = due_date
            .as_ref()
            .and_then(|_| empty_to_none(patch.due_time.or(current.due_time)));
        let from = plan_start
            .as_ref()
            .and_then(|_| empty_to_none(patch.plan_from.or(current.plan_from)));
        let until = from
            .as_ref()
            .and_then(|_| empty_to_none(patch.plan_until.or(current.plan_until)));
        let advance = patch.advance.unwrap_or(current.advance);
        let repeat_rule = patch.repeat_rule.unwrap_or(current.repeat_rule);
        let mut remind_at = empty_to_none(patch.remind_at.or(current.remind_at));
        if advance >= 0 {
            remind_at = crate::schedule::relative_reminder(&due_date, &due_time, advance)?;
        }
        crate::schedule::validate(
            &plan_start,
            &plan_end,
            &from,
            &until,
            &due_date,
            &due_time,
            &remind_at,
            &repeat_rule,
        )?;
        let now = now_utc();
        let completed_at = if progress == 100 {
            Some(now.clone())
        } else {
            None
        };
        if progress == 100 && current.progress < 100 {
            self.conn.execute(
                "UPDATE tasks SET progress_before_complete = ?1 WHERE id = ?2",
                params![current.progress, task_id],
            )?;
        }
        if progress < 100 && current.completed {
            let restored: i64 = self
                .conn
                .query_row(
                    "SELECT COALESCE(progress_before_complete, 0) FROM tasks WHERE id = ?1",
                    params![task_id],
                    |row| row.get(0),
                )
                .unwrap_or(0);
            if patch.progress.is_none() {
                progress = restored;
            }
        }
        self.conn.execute(
            "UPDATE tasks SET title=?1, removed_from=CASE WHEN list_id=?2 THEN removed_from END, list_id=?2, importance=?3, description=?4, notes=?5, progress=?6,
                    plan_start=?7, plan_end=?8, due_date=?9, due_time=?10, completed_at=COALESCE(CASE WHEN ?11 IS NOT NULL THEN completed_at END,?11),
                    plan_from=?14,plan_until=?15,remind_at=?16,advance=?17,repeat_rule=?18,
                    updated_at=?12, revision = revision + 1
             WHERE id=?13",
            params![
                title, list_id, importance, description, notes, progress, plan_start, plan_end, due_date, due_time,
                completed_at, now, task_id, from, until, remind_at, advance, repeat_rule
            ],
        )?;
        if let Some(in_today) = patch.in_today {
            self.set_today(task_id, in_today)?;
        }
        if force_reminder || old_reminder != remind_at || advance != current.advance || before != (progress == 100) {
            self.sync_reminder(task_id)?;
        } else {
            self.conn.execute(
                "UPDATE reminder_jobs SET title=?1 WHERE kind='task:'||?2 AND status='pending'",
                params![title, task_id],
            )?;
        }
        if !before && progress == 100 && !repeat_rule.is_empty() {
            self.repeat_next(task_id)?;
        }
        self.record_change(task_id, "task.patch", &title)?;
        self.get_task(task_id)
    }

    pub fn set_today(&mut self, task_id: &str, selected: bool) -> AppResult<()> {
        self.conn.execute(
            "INSERT INTO today_selections (task_id, date, selected) VALUES (?1, ?2, ?3)
             ON CONFLICT(task_id, date) DO UPDATE SET selected = excluded.selected",
            params![task_id, today_key(), if selected { 1 } else { 0 }],
        )?;
        Ok(())
    }

    pub fn add_step(&mut self, task_id: &str, title: &str) -> AppResult<TaskDetail> {
        self.atomic(|db| db.insert_step(task_id, title))
    }
    fn insert_step(&mut self, task_id: &str, title: &str) -> AppResult<TaskDetail> {
        let title = crate::steps::validated_title(title)?;
        let sort_order: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM steps WHERE task_id = ?1",
            params![task_id],
            |row| row.get(0),
        )?;
        self.conn.execute(
            "INSERT INTO steps (id, task_id, title, done, sort_order) VALUES (?1, ?2, ?3, 0, ?4)",
            params![Uuid::new_v4().to_string(), task_id, title, sort_order],
        )?;
        self.roll_up(task_id)?;
        self.get_task(task_id)
    }

    pub fn delete_task(&mut self, task_id: &str) -> AppResult<()> {
        self.conn.execute(
            "UPDATE tasks SET removed_from=NULL, deleted_at = ?1, updated_at = ?1, revision = revision + 1 WHERE id = ?2 AND deleted_at IS NULL",
            params![now_utc(), task_id],
        )?;
        self.sync_reminder(task_id)?;
        self.record_change(task_id, "task.delete", "")?;
        Ok(())
    }

    pub fn restore_task(&mut self, task_id: &str) -> AppResult<()> {
        let list_exists: Option<String> = self
            .conn
            .query_row(
                "SELECT l.id FROM tasks t JOIN lists l ON l.id = t.list_id WHERE t.id = ?1 AND l.deleted_at IS NULL",
                params![task_id],
                |row| row.get(0),
            )
            .optional()?;
        if list_exists.is_none() {
            self.conn.execute(
                "UPDATE tasks SET list_id = ?1 WHERE id = ?2",
                params![self.inbox_id, task_id],
            )?;
        }
        self.conn.execute(
            "UPDATE tasks SET removed_from=NULL, deleted_at = NULL, updated_at = ?1, revision = revision + 1 WHERE id = ?2",
            params![now_utc(), task_id],
        )?;
        self.sync_reminder(task_id)
    }

    pub fn reopen_task(&mut self, task_id: &str) -> AppResult<TaskDetail> {
        if !self.list_steps(task_id)?.is_empty() {
            return self.reopen_steps(task_id);
        }
        let restored: i64 = self.conn.query_row(
            "SELECT COALESCE(progress_before_complete, 0) FROM tasks WHERE id = ?1",
            params![task_id],
            |row| row.get(0),
        )?;
        self.conn.execute(
            "UPDATE tasks SET completed_at = NULL, progress = ?1, updated_at = ?2, revision = revision + 1 WHERE id = ?3",
            params![restored, now_utc(), task_id],
        )?;
        self.sync_reminder(task_id)?;
        self.get_task(task_id)
    }

    pub(crate) fn ensure_mutable_list(&self, list_id: &str) -> AppResult<()> {
        let inbox: i64 = self.conn.query_row(
            "SELECT is_inbox FROM lists WHERE id = ?1 AND deleted_at IS NULL",
            params![list_id],
            |row| row.get(0),
        )?;
        if inbox == 1 {
            return Err(AppError::Message("收集箱不能改名、归档或删除。".into()));
        }
        Ok(())
    }

    fn record_change(&self, entity_id: &str, kind: &str, payload: &str) -> AppResult<()> {
        self.conn.execute(
            "INSERT INTO changes (id, entity_id, kind, payload, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![Uuid::new_v4().to_string(), entity_id, kind, payload, now_utc()],
        )?;
        Ok(())
    }
}

fn empty_to_none(value: Option<String>) -> Option<String> {
    value.and_then(|v| {
        let trimmed = v.trim().to_string();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed)
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::TEST_ENV as TEST_LOCK;
    use crate::clock;
    use std::fs;

    fn with_temp_db<T>(f: impl FnOnce() -> T) -> T {
        let _guard = TEST_LOCK.lock().unwrap();
        let dir = std::env::temp_dir().join(format!("zhixing-m1-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        unsafe {
            std::env::set_var("ZHIXING_DATA_DIR", &dir);
            std::env::set_var("ZHIXING_PROFILE", "test");
        }
        let result = f();
        clock::set_today_override(None);
        unsafe {
            std::env::remove_var("ZHIXING_DATA_DIR");
            std::env::remove_var("ZHIXING_PROFILE");
        }
        let _ = fs::remove_dir_all(dir);
        result
    }

    #[test]
    fn completed_batch_is_scoped_atomic_and_recoverable() {
        use crate::trash::CompletedItem;
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let workspace = db.workspace_id.clone();
            let project = db.create_list("项目", None).unwrap();
            let a = db.create_task_in_list("A", None, false).unwrap();
            let b = db.create_task_in_list("B", Some(&project.id), false).unwrap();
            let c = db.create_task_in_list("C", None, false).unwrap();
            db.complete_task(&a.id).unwrap();
            db.complete_task(&b.id).unwrap();
            let items: Vec<_> = db.task_snapshot().unwrap().done.into_iter().map(|t| CompletedItem {
                id: t.id, list_id: t.list_id, completed_at: t.completed_at.unwrap(),
            }).collect();
            assert_eq!(items.len(), 2);
            assert!(db.trash_completed("other", &items).is_err());
            assert!(db.trash_completed(&workspace, &[]).is_err());
            db.archive_list(&project.id, true).unwrap();
            assert!(db.trash_completed(&workspace, &items).is_err());
            db.archive_list(&project.id, false).unwrap();
            db.reopen_task(&items[1].id).unwrap();
            assert!(db.trash_completed(&workspace, &items).is_err());
            assert!(db.task_snapshot().unwrap().trash.is_empty());
            db.complete_task(&c.id).unwrap();
            db.trash_completed(&workspace, &items[..1]).unwrap();
            let snapshot = db.task_snapshot().unwrap();
            assert_eq!(snapshot.done[0].id, c.id);
            assert_eq!(snapshot.open[0].id, items[1].id);
            assert_eq!(snapshot.trash[0].id, items[0].id);
            assert!(db.trash_completed(&workspace, &items[..1]).is_err());
            db.restore_task(&items[0].id).unwrap();
            let restored = db.task_snapshot().unwrap();
            assert_eq!(restored.done.len(), 2);
            assert!(restored.trash.is_empty());
        });
    }

    #[test]
    fn stale_note_cannot_replace_an_incoming_edit() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let t = db.create_task_in_list("同时编辑", None, false).unwrap();
            let draft = || TaskPatch {
                notes: Some("本机草稿".into()),
                description: Some(String::new()),
                expected_notes: Some(t.notes.clone()),
                expected_description: Some(t.description.clone()),
                ..Default::default()
            };
            db.patch_task(&t.id, TaskPatch {
                description: Some("另一台电脑保留的描述".into()),
                ..Default::default()
            }).unwrap();
            assert!(db.patch_task(&t.id, draft()).is_err());
            let remote = db.patch_task(&t.id, TaskPatch {
                notes: Some("远程修改".into()),
                description: Some(String::new()),
                ..Default::default()
            }).unwrap();
            assert!(db.patch_task(&t.id, draft()).is_err());
            assert_eq!(db.get_task(&t.id).unwrap().notes, "远程修改");
            let merged = db.patch_task(&t.id, TaskPatch {
                expected_notes: Some(remote.notes),
                notes: Some("远程修改 + 本机草稿".into()),
                ..draft()
            }).unwrap();
            assert_eq!(merged.notes, "远程修改 + 本机草稿");
        })
    }

    #[test]
    fn undo_checks_the_schedule_including_independent_reminders() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let t = db.create_task_in_list("截止时间", None, false).unwrap();
            let saved = db.patch_task(&t.id, TaskPatch {
                due_date: Some("2090-02-10".into()),
                ..Default::default()
            }).unwrap();
            let undo = |after: &TaskDetail| TaskPatch {
                due_date: Some(String::new()),
                expected_schedule: Some(ScheduleSnapshot::from(after)),
                ..Default::default()
            };
            let newer = db.patch_task(&t.id, TaskPatch {
                remind_at: Some("2090-02-09T10:00".into()),
                ..Default::default()
            }).unwrap();
            assert!(db.patch_task(&t.id, undo(&saved)).is_err());
            let kept = db.get_task(&t.id).unwrap();
            assert_eq!(kept.remind_at, newer.remind_at);
            assert_eq!(kept.due_date, saved.due_date);
            db.patch_task(&t.id, TaskPatch {
                notes: Some("无关修改".into()),
                ..Default::default()
            }).unwrap();
            let restored = db.patch_task(&t.id, undo(&newer)).unwrap();
            assert!(restored.due_date.is_none());
            assert_eq!(restored.notes, "无关修改");
        })
    }

    #[test]
    fn project_description_is_optional_bounded_and_saved_with_the_project() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let long = "📅".repeat(1000);
            let invalid = format!("{long}末");
            assert!(db.create_list_with_details("无效", None, Some(&invalid), true).is_err());
            assert_eq!(db.list_lists(true).unwrap().len(), 1);
            let item = db.create_list_with_details(
                "摄影展", None, Some(" 现场布置\n灯光调试 "), true,
            ).unwrap();
            assert!(item.is_project);
            assert_eq!(item.description, "现场布置\n灯光调试");
            let id = &item.id;
            db.edit_list(id, "展览", "#123456", true, None).unwrap();
            assert_eq!(db.list_lists(false).unwrap()[1].description, item.description);
            assert!(db.edit_list(id, "异常", "#654321", false, Some(&invalid)).is_err());
            let current = &db.list_lists(false).unwrap()[1];
            assert_eq!((&current.name[..], &current.color[..]), ("展览", "#123456"));
            assert!(current.is_project);
            db.edit_list(id, "展览", "#123456", true, Some(&long)).unwrap();
            db.archive_list(id, true).unwrap();
            drop(db);
            let db = Database::open().unwrap();
            assert_eq!(db.list_lists(true).unwrap()[1].description, long);
        });
    }

    #[test]
    fn new_project_task_preserves_step_order_schedule_and_weights() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let project = db.create_list("发布", None).unwrap();
            let steps = serde_json::from_value(serde_json::json!([
                {"title": " 起草 ", "weight": 35, "planStart": "2090-02-09",
                 "planFrom": "09:00", "planUntil": "10:00"},
                {"title": "复核", "planStart": "2090-02-10", "planEnd": "2090-02-12"},
                {"title": "提交"}
            ])).unwrap();
            let patch = TaskPatch {
                plan_start: Some("2090-02-09".into()),
                plan_end: Some("2090-02-09".into()),
                notes: Some("备注".into()),
                ..Default::default()
            };
            let task = db.create_task_with_steps(
                "报告", Some(&project.id), true, Some(patch), steps,
            ).unwrap();
            assert_eq!(task.list_id, project.id);
            assert!(task.in_today);
            assert_eq!(task.notes, "备注");
            assert_eq!(task.plan_start.as_deref(), Some("2090-02-09"));
            assert_eq!(task.steps.len(), 3);
            drop(db);
            let mut db = Database::open().unwrap();
            let tasks = db.project_steps(&project.id).unwrap();
            let rows = &tasks[&task.id];
            assert_eq!(rows[0].title, "起草");
            assert_eq!(rows[0].plan_end.as_deref(), Some("2090-02-09"));
            assert_eq!(rows[0].plan_from.as_deref(), Some("09:00"));
            assert_eq!(rows[0].plan_until.as_deref(), Some("10:00"));
            assert_eq!(rows[1].title, "复核");
            assert_eq!(rows[1].plan_end.as_deref(), Some("2090-02-12"));
            assert_eq!(rows[2].title, "提交");
            assert!(rows[2].plan_start.is_none());
            assert_eq!(db.toggle_step(&rows[0].id).unwrap().progress, 35);
        })
    }

    #[test]
    fn invalid_new_step_rolls_back_task_today_and_prior_steps() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            for invalid in [
                serde_json::json!({"title": "  "}),
                serde_json::json!({"title": "超长".repeat(151)}),
                serde_json::json!({"title": "占比", "weight": 100}),
                serde_json::json!({"title": "日期", "planStart": "2090-02-09", "planEnd": "2090-02-08"}),
                serde_json::json!({"title": "时间", "planStart": "2090-02-09", "planFrom": "10:00", "planUntil": "09:00"}),
            ] {
                let steps = serde_json::from_value(serde_json::json!([
                    {"title": "起草"}, invalid
                ])).unwrap();
                assert!(db.create_task_with_steps("报告", None, true, None, steps).is_err());
            }
            for table in ["tasks", "today_selections", "steps"] {
                let count: i64 = db.conn.query_row(
                    &format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0),
                ).unwrap();
                assert_eq!(count, 0, "{table}");
            }
        })
    }

    #[test]
    fn step_creation_and_rename_share_a_limit_but_legacy_steps_remain_usable() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let task = db.create_task_in_list("步骤长度", None, false).unwrap();
            let long = "字".repeat(301);
            assert!(db.add_step(&task.id, &long).is_err());
            let row = db.add_step(&task.id, &"🎯".repeat(300)).unwrap();
            assert_eq!(row.steps.len(), 1);
            let id = &row.steps[0].id;
            assert!(db.update_step(id, crate::steps::StepPatch {
                title: Some(long.clone()), ..Default::default()
            }).is_err());
            db.conn.execute("UPDATE steps SET title=?1 WHERE id=?2", params![long, id]).unwrap();
            let legacy = db.toggle_step(id).unwrap();
            assert!(legacy.steps[0].done);
            assert_eq!(legacy.steps[0].title, long);
        })
    }

    #[test]
    fn lists_keep_task_id_after_move_and_restart() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let work = db.create_list("工作", Some("#315ACB")).unwrap();
            let life = db.create_list("生活", Some("#11664F")).unwrap();
            db.rename_list(&life.id, "个人生活").unwrap();
            let task = db
                .create_task_in_list("移动任务", Some(&work.id), false)
                .unwrap();
            db.patch_task(
                &task.id,
                TaskPatch {
                    title: None,
                    list_id: Some(life.id.clone()),
                    importance: None,
                    description: None,
                    notes: None,
                    progress: None,
                    plan_start: None,
                    plan_end: None,
                    due_date: None,
                    due_time: None,
                    in_today: None,
                    ..Default::default()
                },
            )
            .unwrap();
            drop(db);
            let db = Database::open().unwrap();
            let moved = db.get_task(&task.id).unwrap();
            assert_eq!(moved.id, task.id);
            assert_eq!(moved.list_name, "个人生活");
        });
    }

    #[test]
    fn unassigned_tasks_survive_trash_restore_and_restart() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let task = db.create_task_in_list("普通任务", None, true).unwrap();
            let id = &task.id;
            db.add_step(id, "保留这个步骤").unwrap();
            db.patch_task(
                id,
                TaskPatch {
                    notes: Some("保留备注".into()),
                    remind_at: Some("2090-02-09T10:00".into()),
                    importance: Some(2),
                    ..Default::default()
                },
            )
            .unwrap();
            let pending = |db: &Database| {
                db.conn
                    .query_row(
                        "SELECT COUNT(*) FROM reminder_jobs WHERE kind=?1 AND status='pending'",
                        [format!("task:{id}")],
                        |r| r.get::<_, i64>(0),
                    )
                    .unwrap()
            };
            assert_eq!(pending(&db), 1);
            db.atomic(|db| db.delete_task(id)).unwrap();
            drop(db);
            let mut db = Database::open().unwrap();
            for view in ["today", "all", "important", "planned", "completed"] {
                assert!(db.query_tasks(view, None, None).unwrap().is_empty());
            }
            let trash = db.query_tasks("trash", None, Some("普通")).unwrap();
            assert_eq!(trash.len(), 1);
            assert_eq!(&trash[0].id, id);
            assert_eq!(pending(&db), 0);
            db.atomic(|db| db.restore_task(id)).unwrap();
            let restored = db.get_task(id).unwrap();
            assert_eq!(restored.list_id, task.list_id);
            assert_eq!(restored.notes, "保留备注");
            assert_eq!(restored.steps[0].title, "保留这个步骤");
            assert!(restored.in_today);
            assert_eq!(pending(&db), 1);
            db.complete_task(id).unwrap();
            db.atomic(|db| db.delete_task(id)).unwrap();
            assert!(db.query_tasks("completed", None, None).unwrap().is_empty());
            db.atomic(|db| db.restore_task(id)).unwrap();
            assert!(db.query_tasks("trash", None, None).unwrap().is_empty());
            assert_eq!(db.query_tasks("completed", None, None).unwrap()[0].id, *id);
            assert_eq!(pending(&db), 0);
        });
    }

    #[test]
    fn upgrade_v2_retains_progress_today_and_existing_schedule() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let first = db.create_task_in_list("旧库任务", None, true).unwrap();
            db.patch_task(
                &first.id,
                TaskPatch {
                    plan_start: Some("2027-03-12".into()),
                    plan_end: Some("2027-03-15".into()),
                    progress: Some(45),
                    ..Default::default()
                },
            )
            .unwrap();
            db.complete_task(&first.id).unwrap();
            db.conn
                .execute_batch(
                    "DROP INDEX ix_previous;
                ALTER TABLE tasks DROP COLUMN previous_id;
                ALTER TABLE tasks DROP COLUMN plan_from;
                ALTER TABLE tasks DROP COLUMN plan_until;
                ALTER TABLE tasks DROP COLUMN remind_at;
                ALTER TABLE tasks DROP COLUMN advance;
                ALTER TABLE tasks DROP COLUMN repeat_rule;
                UPDATE meta SET value='2' WHERE key='schema_version'",
                )
                .unwrap();
            drop(db);
            let mut upgraded = Database::open().unwrap();
            let t = upgraded.get_task(&first.id).unwrap();
            assert!(t.in_today && t.completed);
            assert_eq!(t.plan_end.as_deref(), Some("2027-03-15"));
            assert_eq!(upgraded.reopen_task(&first.id).unwrap().progress, 45);
        })
    }

    #[test]
    fn missed_alert_roundtrip_and_rollback() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let invalid = db.atomic(|db| {
                let item = db.create_task_in_list("错误时间", None, true)?;
                db.patch_task(
                    &item.id,
                    TaskPatch {
                        remind_at: Some("invalid".into()),
                        ..Default::default()
                    },
                )
            });
            assert!(invalid.is_err());
            assert_eq!(db.task_count().unwrap(), 0);
            let task = db.create_task_in_list("测试提醒", None, true).unwrap();
            db.patch_task(
                &task.id,
                TaskPatch {
                    remind_at: Some("2020-03-15T12:30".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            drop(db);
            let db = Database::open().unwrap();
            assert_eq!(db.collect_missed().unwrap(), 1);
            assert_eq!(db.collect_missed().unwrap(), 0);
            let jobs = db.alerts().unwrap();
            assert_eq!(jobs.len(), 1);
            assert_eq!(jobs[0].title, "测试提醒");
            db.dismiss_alert(&jobs[0].id).unwrap();
            assert!(db.alerts().unwrap().is_empty());
        })
    }

    #[test]
    fn repeating_without_an_alert_is_not_a_planned_task() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let task = db.create_task_in_list("每周整理", None, false).unwrap();
            db.patch_task(
                &task.id,
                TaskPatch {
                    due_date: Some("2030-02-01".into()),
                    repeat_rule: Some("weekly".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert!(db.query_tasks("planned", None, None).unwrap().is_empty());
            assert_eq!(db.query_tasks("all", None, None).unwrap().len(), 1);
            db.patch_task(
                &task.id,
                TaskPatch {
                    remind_at: Some("2030-02-01T08:30".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(db.query_tasks("planned", None, None).unwrap().len(), 1);
        })
    }

    #[test]
    fn reminders_and_recurring_edits_are_atomic() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let t = db.create_task_in_list("周报", None, true).unwrap();
            db.patch_task(
                &t.id,
                TaskPatch {
                    due_date: Some("2030-01-31".into()),
                    due_time: Some("09:00".into()),
                    advance: Some(30),
                    repeat_rule: Some("monthly:31".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            assert_eq!(
                db.get_task(&t.id).unwrap().remind_at.as_deref(),
                Some("2030-01-31T08:30")
            );
            assert!(
                db.patch_task(
                    &t.id,
                    TaskPatch {
                        due_date: Some("2030-02-30".into()),
                        ..Default::default()
                    }
                )
                .is_err()
            );
            db.patch_task(
                &t.id,
                TaskPatch {
                    progress: Some(100),
                    ..Default::default()
                },
            )
            .unwrap();
            let open = db.query_tasks("all", None, None).unwrap();
            assert_eq!(open.len(), 1);
            assert_eq!(open[0].remind_at.as_deref(), Some("2030-02-28T08:30"));
            db.delete_task(&open[0].id).unwrap();
            assert_eq!(
                db.conn
                    .query_row(
                        "SELECT count(*) FROM reminder_jobs WHERE status='pending'",
                        [],
                        |r| r.get::<_, i64>(0)
                    )
                    .unwrap(),
                0
            );
        })
    }

    #[test]
    fn search_treats_wildcards_as_typed_characters() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            for title in ["hello", "完成 75%", "a_b", "go!", "100!%"] {
                db.create_task_in_list(title, None, true).unwrap();
            }
            for (term, count) in [("%", 2), ("_", 1), ("!", 2), ("!%", 1), ("HELLO", 1)] {
                assert_eq!(db.query_tasks("all", None, Some(term)).unwrap().len(), count);
                assert_eq!(db.search_task_ids(term).unwrap().len(), count);
            }
        });
    }

    #[test]
    fn task_snapshot_and_search_match_visible_groups_and_sort_orders() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let archive = db.create_list("已归档", None).unwrap().id;
            let removed = db.create_list("已移除", None).unwrap().id;
            let archived = db.create_task_in_list("匹配归档", Some(&archive), false).unwrap().id;
            db.archive_list(&archive, true).unwrap();
            let trash = db.create_task_in_list("已删除", Some(&removed), false).unwrap().id;
            db.add_step(&trash, "匹配子步骤 20!%_").unwrap();
            db.add_step(&trash, "匹配子步骤二").unwrap();
            db.remove_group(&removed, true, 1).unwrap();
            let note = db.create_task_in_list("在今天", None, true).unwrap().id;
            db.patch_task(&note, TaskPatch {
                notes: Some("匹配备注".into()), ..Default::default()
            }).unwrap();
            let done = db.create_task_in_list("完成", None, false).unwrap().id;
            db.patch_task(&done, TaskPatch {
                progress: Some(100), description: Some("匹配描述".into()), ..Default::default()
            }).unwrap();
            for i in 0..5 {
                let id = db.create_task_in_list(&format!("其他任务 {i}"), None, false).unwrap().id;
                db.patch_task(&id, TaskPatch { progress: Some(100), ..Default::default() }).unwrap();
                if i >= 3 {
                    db.delete_task(&id).unwrap();
                }
            }

            let snapshot = db.task_snapshot().unwrap();
            for (view, rows) in [("all", &snapshot.open), ("completed", &snapshot.done), ("trash", &snapshot.trash)] {
                let mut full = db.query_tasks(view, None, None).unwrap();
                for row in &mut full {
                    row.steps.clear();
                }
                assert_eq!(serde_json::to_value(rows).unwrap(), serde_json::to_value(full).unwrap());
            }
            assert_eq!((snapshot.open.len(), snapshot.done.len(), snapshot.trash.len()), (2, 4, 3));
            assert!(db.task_summary(&note).unwrap().unwrap().in_today);
            assert!(db.task_summary(&done).unwrap().unwrap().completed);
            assert!(db.task_summary(&archived).unwrap().is_some());
            assert!(db.task_summary(&trash).unwrap().is_none());
            assert!(db.task_summary("missing").unwrap().is_none());
            assert!(db.project_steps(&removed).unwrap().is_empty());
            assert!(db.search_task_ids("   ").unwrap().is_empty());
            assert_eq!(db.search_task_ids("20!%_").unwrap(), [trash.clone()]);
            assert_eq!(db.query_tasks("trash", None, Some("匹配")).unwrap()[0].steps.len(), 2);
            let mut matches = db.search_task_ids("  匹配  ").unwrap();
            let mut expected = vec![archived, trash, note, done];
            matches.sort();
            expected.sort();
            assert_eq!(matches, expected);
        });
    }

    #[test]
    fn project_steps_match_details_and_summaries_keep_step_bounds_after_edits() {
        use crate::steps::StepPatch;
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let list = db.create_list("项目", None).unwrap().id;
            let id = db.create_task_in_list("设计", Some(&list), true).unwrap().id;
            let other = db.create_task_in_list("不属于项目", None, false).unwrap().id;
            let deleted = db.create_task_in_list("已删除", Some(&list), false).unwrap().id;
            db.add_step(&other, "无关").unwrap();
            db.add_step(&deleted, "回收站").unwrap();
            db.delete_task(&deleted).unwrap();
            let first = db.add_step(&id, "详细设计").unwrap().steps[0].id.clone();
            let last = db.add_step(&id, "初稿").unwrap().steps[1].id.clone();
            db.update_step(&first, StepPatch {
                plan_start: Some("2030-01-10".into()), plan_end: Some("2030-01-20".into()),
                plan_from: Some("09:00".into()), plan_until: Some("12:00".into()),
                weight: Some(40), progress: Some(50), ..Default::default()
            }).unwrap();
            let task = db.update_step(&last, StepPatch {
                plan_start: Some("2030-01-01".into()), ..Default::default()
            }).unwrap();
            let map = db.project_steps(&list).unwrap();
            assert_eq!(map.len(), 1);
            assert_eq!(serde_json::to_vec(&map[&id]).unwrap(), serde_json::to_vec(&task.steps).unwrap());
            let row = db.task_summary(&id).unwrap().unwrap();
            assert!(row.steps.is_empty());
            assert_eq!(row.progress, 20);
            assert_eq!(row.step_start.as_deref(), Some("2030-01-01"));
            assert_eq!(row.step_end.as_deref(), Some("2030-01-20"));
            let snapshot = db.task_snapshot().unwrap();
            let entry = snapshot.open.iter().find(|x| x.id == id).unwrap();
            assert_eq!(serde_json::to_vec(entry).unwrap(), serde_json::to_vec(&row).unwrap());

            db.update_step(&first, StepPatch {
                plan_start: Some(String::new()), ..Default::default()
            }).unwrap();
            assert_eq!(db.task_summary(&id).unwrap().unwrap().step_end.as_deref(), Some("2030-01-01"));
            db.patch_task(&id, TaskPatch { progress: Some(100), ..Default::default() }).unwrap();
            assert!(db.project_steps(&list).unwrap()[&id].iter().all(|s| s.done));
            assert_eq!(db.task_snapshot().unwrap().done[0].progress, 100);
        });
    }

    #[test]
    fn task_payloads_at_50_projects_2500_tasks_6000_steps() {
        with_temp_db(|| {
            let db = Database::open().unwrap();
            db.conn.execute_batch(
                "WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<50)
                 INSERT INTO lists(id,name,sort_order,created_at,updated_at)
                 SELECT printf('project-%028d',x),'项目 '||x,x,'2026-01-01','2026-01-01' FROM n;
                 WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<2500)
                 INSERT INTO tasks(id,list_id,title,sort_order,created_at,updated_at)
                 SELECT printf('task-%031d',x),printf('project-%028d',(x-1)%50+1),
                     '样本任务 '||x,x,'2026-01-01','2026-01-01' FROM n;
                 WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<6000)
                 INSERT INTO steps(id,task_id,title,sort_order)
                 SELECT printf('step-%031d',x),printf('task-%031d',(x-1)%2500+1),
                     '保密步骤 '||x,x FROM n;"
            ).unwrap();
            db.conn.execute(
                "INSERT INTO today_selections(task_id,date,selected)
                 SELECT id,?1,1 FROM tasks WHERE sort_order<=10", [today_key()]
            ).unwrap();
            let snapshot = db.task_snapshot().unwrap();
            assert_eq!(snapshot.open.len(), 2500);
            assert_eq!(snapshot.open.iter().filter(|t| t.in_today).count(), 10);
            assert!(snapshot.open.iter().all(|t| t.steps.is_empty()));
            let project = db.project_steps(&snapshot.open[0].list_id).unwrap();
            assert_eq!(project.len(), 50);
            assert_eq!(project.values().map(Vec::len).sum::<usize>(), 120);
            let matches = db.search_task_ids("保密步骤").unwrap();
            assert_eq!(matches.len(), 2500);
            let full = db.query_tasks("all", None, None).unwrap();
            assert_eq!(full.iter().map(|t| t.steps.len()).sum::<usize>(), 6000);
            // Wire size is deterministic, unlike a wall-clock timing threshold.
            let old = serde_json::to_vec(&full).unwrap().len();
            let compact = serde_json::to_vec(&snapshot).unwrap().len();
            let ids = serde_json::to_vec(&matches).unwrap().len();
            eprintln!("JSON bytes: full={old} snapshot={compact} search={ids}");
            assert!(compact * 10 < old * 6);
            assert!(ids * 10 < old);
        });
    }

    #[test]
    fn today_query_accepts_only_needed_parameters() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            db.create_task_in_list("今日任务", None, true).unwrap();
            let inbox = db
                .list_lists(false)
                .unwrap()
                .into_iter()
                .find(|item| item.is_inbox)
                .unwrap();
            assert_eq!(db.query_tasks("today", None, None).unwrap().len(), 1);
            assert_eq!(db.query_tasks("all", None, None).unwrap().len(), 1);
            assert_eq!(
                db.query_tasks("list", Some(&inbox.id), None).unwrap().len(),
                1
            );
            assert_eq!(
                db.query_tasks("today", None, Some("今日")).unwrap()[0].title,
                "今日任务"
            );
            assert_eq!(
                db.query_tasks("list", Some(&inbox.id), Some("今日"))
                    .unwrap()
                    .len(),
                1
            );
        });
    }

    #[test]
    fn progress_complete_and_reopen_roundtrip() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            let task = db.create_task_in_list("写方案", None, true).unwrap();
            db.add_step(&task.id, "列提纲").unwrap();
            db.add_step(&task.id, "写正文").unwrap();
            let patched = db
                .patch_task(
                    &task.id,
                    TaskPatch {
                        title: None,
                        list_id: None,
                        importance: Some(2),
                        description: Some("提交终稿".into()),
                        notes: Some("客户要一页说明".into()),
                        progress: Some(45),
                        plan_start: None,
                        plan_end: None,
                        due_date: None,
                        due_time: None,
                        in_today: None,
                        ..Default::default()
                    },
                )
                .unwrap();
            assert_eq!(patched.progress, 45);
            db.complete_task(&task.id).unwrap();
            assert_eq!(db.get_task(&task.id).unwrap().progress, 100);
            let reopened = db.reopen_task(&task.id).unwrap();
            assert_eq!(reopened.progress, 45);
            assert_eq!(reopened.steps.len(), 2);
        });
    }

    #[test]
    fn backup_restores_into_isolated_library() {
        with_temp_db(|| {
            let mut db = Database::open().unwrap();
            db.create_task_in_list("备份任务", None, true).unwrap();
            let info = crate::backup::create_backup(&db).unwrap();
            let preview = crate::backup::restore_to_isolated(&info.path).unwrap();
            assert_eq!(preview.task_count, 1);
            assert!(preview.titles.iter().any(|title| title == "备份任务"));
            assert_ne!(preview.isolated_dir, db.db_path.to_string_lossy());
        });
    }
}
