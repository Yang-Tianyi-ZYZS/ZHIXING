//! Final deletion is distinct from moving a task or project to the trash.
//! Keep only the type and ID of each removed item to reject delayed sync edits.
use crate::{
    AppState,
    backup::{self, BackupInfo},
    db::{Database, now_utc},
    error::{AppError, AppResult},
    lock_db,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::Manager;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CompletedItem {
    pub id: String,
    pub list_id: String,
    pub completed_at: String,
}

// Accept the exact selection the user confirmed, never "all completed now".
// A sync, restore or reopen between selection and confirmation cancels the batch.
#[tauri::command]
pub(crate) fn trash_completed(
    state: tauri::State<AppState>,
    workspace: String,
    items: Vec<CompletedItem>,
) -> AppResult<()> {
    lock_db(&state)?.trash_completed(&workspace, &items)
}

impl Database {
    pub(crate) fn trash_completed(&mut self, workspace: &str, items: &[CompletedItem]) -> AppResult<()> {
        let changed = || AppError::Message("任务或资料库已变更，请重新选择。".into());
        if workspace != self.workspace_id || items.is_empty() {
            return Err(changed());
        }
        self.atomic(|db| {
            for item in items {
                let eligible: bool = db.conn.prepare_cached(
                    "SELECT EXISTS(SELECT 1 FROM tasks t JOIN lists l ON t.list_id=l.id
                     WHERE t.id=?1 AND t.list_id=?2 AND t.completed_at=?3
                     AND t.deleted_at IS NULL AND l.deleted_at IS NULL AND l.archived_at IS NULL)"
                )?.query_row([&item.id, &item.list_id, &item.completed_at], |row| row.get(0))?;
                if !eligible {
                    return Err(changed());
                }
                db.delete_task(&item.id)?;
            }
            Ok(())
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashPreview {
    pub tasks: usize,
    pub projects: usize,
    pub task_ids: Vec<String>,
    pub focus: usize,
    pub named_focus: usize,
    pub token: String,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum FocusChange {
    Keep,
    Anonymize,
    Clear,
}

impl Database {
    pub(crate) fn was_purged_task(&self, id: &str) -> AppResult<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM purged WHERE kind='b' AND id=?1)",
            [id],
            |r| r.get(0),
        )?)
    }

    pub(crate) fn trash_preview(&self) -> AppResult<TrashPreview> {
        // The selection is the entire trash, regardless of any frontend search.
        // A count alone cannot detect a simultaneous restore and new deletion.
        let mut q = self.conn.prepare(
            "SELECT 'a', json_array(id, name, deleted_at, updated_at), NULL
               FROM lists WHERE is_inbox=0 AND deleted_at IS NOT NULL
             UNION ALL
             SELECT 'b', json_array(id, list_id, deleted_at, revision), id
               FROM tasks WHERE deleted_at IS NOT NULL
             UNION ALL
             SELECT 'c', json_array(id, task_id, title, progress, weight, plan_start,
                                   plan_end, plan_from, plan_until), NULL
               FROM steps WHERE task_id IN (SELECT id FROM tasks WHERE deleted_at IS NOT NULL)
             ORDER BY 1, 2",
        )?;
        let mut rows = q.query([])?;
        let mut digest = Sha256::new();
        digest.update(self.workspace_id.as_bytes());
        let mut task_ids = Vec::new();
        let mut projects = 0;
        while let Some(row) = rows.next()? {
            let kind: String = row.get(0)?;
            match kind.as_str() {
                "a" => projects += 1,
                "b" => task_ids.push(row.get::<_, String>(2)?),
                _ => {}
            }
            digest.update(kind.as_bytes());
            digest.update(row.get::<_, String>(1)?.as_bytes());
        }
        // A session's time and duration are immutable. A rename to the empty
        // title is the only supported edit. Include it in the confirmation.
        let mut sessions = self.conn.prepare("SELECT id, title<>'' FROM focus_history ORDER BY id")?;
        let mut records = sessions.query([])?;
        let (mut focus, mut named_focus) = (0, 0);
        while let Some(row) = records.next()? {
            let named: bool = row.get(1)?;
            digest.update([b'e', u8::from(named)]);
            digest.update(row.get::<_, String>(0)?.as_bytes());
            focus += 1;
            named_focus += usize::from(named);
        }
        Ok(TrashPreview {
            tasks: task_ids.len(),
            projects,
            task_ids,
            focus,
            named_focus,
            token: digest
                .finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
        })
    }

    #[cfg(test)]
    pub(crate) fn empty_trash(&mut self, token: &str) -> AppResult<BackupInfo> {
        self.clear_selection(token, true, FocusChange::Keep)
    }

    pub(crate) fn clear_selection(
        &mut self,
        token: &str,
        include_trash: bool,
        focus: FocusChange,
    ) -> AppResult<BackupInfo> {
        let before = self.trash_preview()?;
        if before.token != token {
            return Err(changed());
        }
        if include_trash && before.tasks + before.projects == 0 {
            return Err(AppError::Message("回收站已经为空。".into()));
        }
        if !include_trash
            && match focus {
                FocusChange::Keep => true,
                FocusChange::Clear => before.focus == 0,
                FocusChange::Anonymize => before.named_focus == 0,
            }
        {
            return Err(AppError::Message("没有可处理的专注记录。".into()));
        }
        // The DB mutex is held from the preview check to the commit. The backup
        // uses a separate output connection and must run outside a write transaction.
        let saved = backup::create_backup(self)
            .map_err(|_| AppError::Message("清空前备份失败，未删除任何内容。".into()))?;
        self.atomic(|d| {
            if d.trash_preview()?.token != token {
                return Err(changed());
            }
            if include_trash {
                d.conn.execute_batch(
                    "INSERT INTO purged SELECT 'a',id FROM lists
                         WHERE is_inbox=0 AND deleted_at IS NOT NULL;
                     INSERT INTO purged SELECT 'b',id FROM tasks WHERE deleted_at IS NOT NULL;",
                )?;
            }
            match focus {
                FocusChange::Keep => {}
                FocusChange::Anonymize => {
                    d.conn.execute("UPDATE focus_history SET title='' WHERE title<>''", [])?;
                }
                FocusChange::Clear => {
                    d.conn.execute("INSERT INTO focus_purged SELECT id FROM focus_history", [])?;
                    d.conn.execute("DELETE FROM focus_history", [])?;
                }
            }
            if include_trash {
                d.apply_purges()?;
            }
            crate::sync::capture_purges(d)
        })?;
        Ok(saved)
    }

    /// Common transaction body for a confirmed local purge and a received purge.
    /// A surviving task can still reference a project deleted on another machine.
    /// Detach it instead of cascading the project deletion to such tasks.
    pub(crate) fn apply_purges(&self) -> AppResult<()> {
        self.conn.execute_batch(
            "DELETE FROM delivery_log WHERE unique_key IN
                (SELECT 'job:'||id FROM reminder_jobs
                 WHERE kind IN (SELECT 'task:'||id FROM purged WHERE kind='b'));
             DELETE FROM reminder_jobs WHERE kind IN (SELECT 'task:'||id FROM purged WHERE kind='b');
             DELETE FROM changes WHERE entity_id IN (SELECT id FROM purged);
             DELETE FROM today_selections WHERE task_id IN (SELECT id FROM purged WHERE kind='b');
             DELETE FROM steps WHERE task_id IN (SELECT id FROM purged WHERE kind='b');
             DELETE FROM tasks WHERE id IN (SELECT id FROM purged WHERE kind='b');",
        )?;
        self.conn.execute(
            "UPDATE tasks SET
               list_id=CASE WHEN list_id IN (SELECT id FROM purged WHERE kind='a')
                            THEN ?1 ELSE list_id END,
               removed_from=NULL, updated_at=?2, revision=revision+1
             WHERE list_id IN (SELECT id FROM purged WHERE kind='a')
                OR removed_from IN (SELECT id FROM purged WHERE kind='a')",
            rusqlite::params![self.inbox_id, now_utc()],
        )?;
        self.conn.execute(
            "DELETE FROM lists WHERE is_inbox=0 AND id IN (SELECT id FROM purged WHERE kind='a')",
            [],
        )?;
        Ok(())
    }
}

fn changed() -> AppError {
    AppError::Message("回收站或专注记录已变化，请刷新后重新确认。".into())
}

#[tauri::command]
pub fn trash_preview(state: tauri::State<AppState>) -> AppResult<TrashPreview> {
    lock_db(&state)?.trash_preview()
}

#[tauri::command]
pub async fn empty_trash(
    app: tauri::AppHandle,
    token: String,
    clear_focus: Option<bool>,
    anonymize_focus: Option<bool>,
    focus_only: Option<bool>,
) -> AppResult<BackupInfo> {
    let focus = match (clear_focus.unwrap_or(false), anonymize_focus.unwrap_or(false)) {
        (false, false) => FocusChange::Keep,
        (true, false) => FocusChange::Clear,
        (false, true) => FocusChange::Anonymize,
        (true, true) => return Err(changed()),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = crate::startup::available(&app)?;
        let service = app.state::<crate::sync::Service>();
        // A sync scan releases the DB mutex during filesystem I/O. Use the same
        // order as sync_action so that scan cannot commit an obsolete ledger.
        let _gate = service.lock()?;
        lock_db(&state)?.clear_selection(&token, !focus_only.unwrap_or(false), focus)
    })
    .await
    .map_err(|_| AppError::Message("清空操作失败，请重试。".into()))?
}
