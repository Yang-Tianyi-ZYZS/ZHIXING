use crate::{
    AppState,
    db::{Database, now_utc},
    error::{AppError, AppResult},
    lock_db,
};
use rusqlite::params;
use serde::Serialize;
use std::collections::HashSet;

pub(crate) fn validate_description(text: &str) -> AppResult<()> {
    // The editor uses HTML maxlength, which counts UTF-16 code units.
    if text.encode_utf16().count() > 2000 {
        return Err(AppError::Message("项目简介最多 2000 个字符。".into()));
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovedList {
    id: String,
    name: String,
    color: String,
    is_project: bool,
    retained: i64,
    trashed: i64,
}

impl Database {
    pub fn edit_list(
        &mut self,
        list_id: &str,
        name: &str,
        color: &str,
        project: bool,
        description: Option<&str>,
    ) -> AppResult<()> {
        if color.len() != 7
            || !color.starts_with('#')
            || !color[1..].bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err(AppError::Message("颜色无效".into()));
        }
        let description = description.map(str::trim);
        if let Some(text) = description {
            validate_description(text)?;
        }
        self.atomic(|d| {
            d.rename_list(list_id, name)?;
            d.set_list_project(list_id, project)?;
            // Never manufacture a description field for an untouched project.
            // Clearing a previously set value must still reach other devices.
            d.conn.execute(
                "UPDATE lists SET color=?2, description=CASE
                    WHEN description IS NULL THEN NULLIF(?3, '')
                    ELSE COALESCE(?3, description) END WHERE id=?1",
                params![list_id, color, description],
            )?;
            Ok(())
        })
    }

    pub fn reorder_tasks(
        &mut self,
        list_id: &str,
        ids: &[String],
        expected_ids: &[String],
    ) -> AppResult<()> {
        self.atomic(|d| {
            let current = d.conn.prepare(
                "SELECT t.id FROM tasks t JOIN lists l ON l.id=t.list_id
                 WHERE t.list_id=?1 AND t.deleted_at IS NULL AND l.deleted_at IS NULL
                 AND l.archived_at IS NULL AND l.is_inbox=0 ORDER BY t.sort_order,t.id",
            )?.query_map([list_id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            let mut remaining: HashSet<_> = current.iter().collect();
            if current.is_empty()
                || current != expected_ids
                || ids.len() != current.len()
                || !ids.iter().all(|id| remaining.remove(id))
            {
                return Err(AppError::Message("任务列表已变化，请刷新后重试".into()));
            }
            if current == ids {
                return Ok(());
            }
            let reserved = d.conn.prepare(
                "SELECT sort_order FROM tasks WHERE list_id=?1 AND deleted_at IS NOT NULL",
            )?.query_map([list_id], |r| r.get::<_, i64>(0))?
                .collect::<Result<HashSet<_>, _>>()?;
            let slots = (1_i64..).filter(|n| !reserved.contains(n));
            let now = now_utc();
            let mut update = d.conn.prepare(
                "UPDATE tasks SET sort_order=?2, updated_at=?3, revision=revision+1
                 WHERE id=?1 AND list_id=?4 AND sort_order<>?2",
            )?;
            for (id, position) in ids.iter().zip(slots) {
                update.execute(params![id, position, now, list_id])?;
            }
            Ok(())
        })
    }

    pub fn reorder_projects(&mut self, ids: &[String], expected_ids: &[String]) -> AppResult<()> {
        self.atomic(|d| {
            // Reject a stale drag even if a peer only changed the order, not the membership.
            let current: Vec<_> = d
                .list_lists(false)?
                .into_iter()
                .filter(|list| !list.is_inbox)
                .map(|list| list.id)
                .collect();
            let mut remaining: HashSet<_> = current.iter().collect();
            if current != expected_ids
                || ids.len() != current.len()
                || !ids.iter().all(|id| remaining.remove(id))
            {
                return Err(AppError::Message("项目列表已变化，请刷新后重试".into()));
            }
            if current == ids {
                return Ok(());
            }

            // A restore can reclaim its slot. Renumbering also disambiguates positions
            // allocated independently by two devices while offline.
            let reserved = d
                .conn
                .prepare("SELECT sort_order FROM lists WHERE archived_at IS NOT NULL OR deleted_at IS NOT NULL")?
                .query_map([], |r| r.get::<_, i64>(0))?
                .collect::<Result<HashSet<_>, _>>()?;
            let slots = (1_i64..).filter(|n| !reserved.contains(n));
            let now = now_utc();
            let mut update = d.conn.prepare(
                "UPDATE lists SET sort_order=?2, updated_at=?3 WHERE id=?1 AND sort_order<>?2",
            )?;
            for (id, position) in ids.iter().zip(slots) {
                update.execute(params![id, position, now])?;
            }
            Ok(())
        })
    }

    pub fn live_list(&self, id: &str) -> AppResult<()> {
        if !self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM lists WHERE id=?1 AND deleted_at IS NULL)",
            [id],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(AppError::Message("清单已被移除，请重新选择。".into()));
        }
        Ok(())
    }

    pub fn remove_group(&mut self, id: &str, trash: bool, expected: i64) -> AppResult<()> {
        self.atomic(|d|{
            d.ensure_mutable_list(id)?;
            let at=now_utc();
            let ids=d.conn.prepare("SELECT id FROM tasks WHERE list_id=?1 AND deleted_at IS NULL")?
            .query_map([id],|r|r.get::<_,String>(0))?.collect::<Result<Vec<_>,_>>()?;
            if ids.len() as i64!=expected{return Err(AppError::Message("任务数有变动，请刷新后重新确认。".into()))}
            d.conn.execute("UPDATE lists SET archived_at=NULL,deleted_at=?2,updated_at=?2 WHERE id=?1",params![id,at])?;
            d.conn.execute("UPDATE tasks SET removed_from=?1, list_id=?2, deleted_at=?3,updated_at=?4,revision=revision+1 WHERE list_id=?1 AND deleted_at IS NULL",
                params![id,if trash{id}else{&d.inbox_id},trash.then_some(&at),at])?;
            if trash {for t in ids { d.sync_reminder(&t)?; }}
            Ok(())
        })
    }

    pub fn removed_groups(&self) -> AppResult<Vec<RemovedList>> {
        Ok(self.conn.prepare("SELECT l.id,l.name,COALESCE(l.color,'#315ACB'),l.icon='project',
            count(t.id) FILTER(WHERE t.deleted_at IS NULL), count(t.id) FILTER(WHERE t.deleted_at IS NOT NULL)
            FROM lists l LEFT JOIN tasks t ON t.removed_from=l.id AND (t.list_id=l.id OR t.list_id=?1)
            WHERE l.deleted_at IS NOT NULL AND l.is_inbox=0 GROUP BY l.id ORDER BY l.deleted_at DESC")?
            .query_map([&self.inbox_id],|r|Ok(RemovedList{id:r.get(0)?,name:r.get(1)?,color:r.get(2)?,is_project:r.get::<_,Option<bool>>(3)?.unwrap_or_default(),retained:r.get(4)?,trashed:r.get(5)?}))?.collect::<Result<Vec<_>,_>>()?)
    }

    pub fn restore_group(&mut self, id: &str) -> AppResult<()> {
        self.atomic(|d|{
            let now=now_utc();
            if d.conn.execute("UPDATE lists SET deleted_at=NULL,updated_at=?2 WHERE id=?1 AND is_inbox=0 AND deleted_at IS NOT NULL",params![id,now])?!=1{
                return Err(AppError::Message("找不到已删除的清单。".into()))
            }
            let ids=d.conn.prepare("SELECT id FROM tasks WHERE removed_from=?1 AND list_id=?1 AND deleted_at IS NOT NULL")?
                .query_map([id],|r|r.get::<_,String>(0))?.collect::<Result<Vec<_>,_>>()?;
            // Tasks restored individually or reassigned elsewhere have lost their group marker.
            d.conn.execute("UPDATE tasks SET list_id=?1,removed_from=NULL,deleted_at=NULL,updated_at=?2,revision=revision+1
             WHERE removed_from=?1 AND (list_id=?1 OR (list_id=?3 AND deleted_at IS NULL))",params![id,now,d.inbox_id])?;
            for t in ids {d.sync_reminder(&t)?;}
            Ok(())
        })
    }
}
#[tauri::command]
pub fn reorder_tasks(
    state: tauri::State<AppState>,
    list_id: String,
    ids: Vec<String>,
    expected_ids: Vec<String>,
) -> AppResult<()> {
    lock_db(&state)?.reorder_tasks(&list_id, &ids, &expected_ids)
}
#[tauri::command]
pub fn reorder_projects(
    state: tauri::State<AppState>,
    ids: Vec<String>,
    expected_ids: Vec<String>,
) -> AppResult<()> {
    lock_db(&state)?.reorder_projects(&ids, &expected_ids)
}
#[tauri::command]
pub fn edit_list(
    state: tauri::State<AppState>,
    list_id: String,
    name: String,
    color: String,
    project: bool,
    description: Option<String>,
) -> AppResult<()> {
    lock_db(&state)?.edit_list(&list_id, &name, &color, project, description.as_deref())
}
#[tauri::command]
pub fn remove_list(
    state: tauri::State<AppState>,
    list_id: String,
    trash: bool,
    expected: i64,
) -> AppResult<()> {
    lock_db(&state)?.remove_group(&list_id, trash, expected)
}
#[tauri::command]
pub fn deleted_lists(state: tauri::State<AppState>) -> AppResult<Vec<RemovedList>> {
    lock_db(&state)?.removed_groups()
}
#[tauri::command]
pub fn restore_list(state: tauri::State<AppState>, list_id: String) -> AppResult<()> {
    lock_db(&state)?.restore_group(&list_id)
}
